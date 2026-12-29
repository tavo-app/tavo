import {scopeBotPlugin,withCurrentBotPlugin} from './projectBot/botPluginScope.ts'
import {BOT_PROPOSAL_TOOL} from './projectBot/toolProposal.ts'
import { ACP_LEASE_ROUTES, handleAcpLeaseRoute } from './agentChat/acp/pluginLease.ts'
import {BOT_CREW_START_MS,botCrewStarted,botPluginToolAllowed,botSessionCurrent,botSessionKey,botSessionPane,botSessionParked,botSessionRequest,botToolAllowed,holdBotSession,proposeBotWork,waitBotSession} from './agentChat/botSession.ts'
import {botToolView} from '../shared/botTeamTools.ts'
import {supportsTextPair} from '../shared/botTextTransport.ts'
import {onConfirmedQuit} from './runtime/quitBoundary.ts'
import {recoveryAdmission} from './runtime/recoveryAdmission.ts'
// MCP 桥：把画板能力开放给跑在本 app 终端里的 AI（Claude Code / Codex）。
//
// 链路：Claude ──stdio──▸ mcp/eas-mcp.mjs ──HTTP+token──▸ 这里 ──IPC──▸ 渲染进程 store
//
// 安全三道锁：① 只监听 127.0.0.1；② 随机 token，只经 PTY env 注入给本 app 自己起的终端；
// ③ 路径白名单（open_file/open_html 只允许项目目录内），防止把 ~/.ssh 之类渲染出来。
//
// 同一个 server 上还挂着「会话内核」的审批闭环（/agent-approval/request、
// /agent-approval/request；决定只经 IPC 写回，见 agentChat/approvalRoute.ts）：hook 脚本
// （resources/agent-hooks/eas-pretooluse.mjs，独立 Node 进程）POST request 后阻塞等决定，
// 渲染层 POST resolve 把决定写回来唤醒它。同源复用这里的 127.0.0.1 + token，没有新开端口。
import { guardedHandle, guardedOn } from './ipcGuard'
import { app, BrowserWindow } from 'electron'
import { findPlugin, listPlugins, pluginIdEnabled } from './plugins/plugins'
import { planSessionPlugins } from './plugins/sessionPluginPlan.ts'
import type { SkippedPlugin } from '../shared/chatPlugin.ts'
import type { PluginInfo } from '../shared/types'
import { stripDshRegion, DSH_BEGIN } from './legacyDshCleanup'
import http from 'http'
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { secretsForRun } from './secrets/secrets'
import { mainWindow } from './island/island'
import { approvalIdOf, waitForApproval } from './agentChat/approvalRoute.ts'
import { shouldAutoInstall, optOutPayload } from './agentInject/mcpOptOut'
import { ingestStatusline } from './quotaStore'
import { callScheduleToolFromBridge } from './schedule/service.ts'
import { callWikiToolFromBridge, MAIN_WIKI_TOOLS } from './wiki/tools.ts'
import { DESKTOP_TOOLS } from './desktop/tools.ts'
import { callDesktopTool, desktopToolsListed } from './desktop/service.ts'
import { isDesktopToolName } from '../shared/desktop.ts'
import { callChatToolFromBridge, callFileToolFromBridge, callMemoryToolFromBridge } from './assistant/service.ts'
import { MEMORY_TOOLS } from './assistant/tools.ts'
import { ASSISTANT_FILE_TOOLS } from './assistant/files.ts'
import { ASSISTANT_CHAT_TOOLS } from './assistant/chatTools.ts'
import { assistantAllowsTool } from '../shared/assistantTools.ts'
import {mergerToolAllowed} from '../shared/roleAccessSummary.ts'
import { agentSessionCli, agentSessionRole, agentSessionOwner, agentSessionWritable, askChatCard, callCloudToolFromBridge, cloudToolLive, noteBotAway, planCardSessionForHost, promptSessionView } from './agentChat/session.ts'
import { callRemoteTaskTool } from './agentChat/remoteTaskTools.ts'
import { isCloudTurnToolName, isOwnRemoteTaskToolName } from '../shared/cloudTasks.ts'
import { handlePermissionPrompt, permissionPromptListed, promptToolResult, PERMISSION_PROMPT_NAME, PERMISSION_PROMPT_TOOL_DEF, PROMPT_DENY } from './agentChat/permissionPrompt.ts'
import { cloudExecution, cloudErrorCode, cloudMachineReasonText, remoteTasks } from './cloudExecution/index.ts'
import { readBases, updateBase } from './wiki/paths.ts'
import { indexJobs } from './wiki/index'
import { builtinCapabilityHost, pluginBye, pluginHeartbeat, pluginRpcFromShim, releaseBotPluginLease } from './plugins/pluginHost.ts'
import { writeCapabilitySnapshot } from './capabilitySnapshot.ts'
import { selectedNativeServers, capabilityMcpConfig } from './selectedCapabilityServers.ts'
import { prepareOmpPtyConfig } from './externalCli/ompPtyConfig.ts'
import { hostPaths as ompHostPaths } from './agentChat/omp/host.ts'
import { assembleCapabilityServers, type SessionMcpServer } from '../shared/builtinCapabilities.ts'
import { handleCardTool } from './chatCards.ts'
import { chatCardsEnabled } from './chatCardPolicy.ts'
import { runTeamTool, TEAM_TOOLS } from './teamTools.ts'
import { handlePluginCheck } from './plugins/pluginCheckTool.ts'
import { handlePluginInstallLocal } from './plugins/pluginInstallLocalMain.ts'
import { cardPauseRefusal } from './cardPause.ts'
import { cardKindOfTool } from '../shared/chatCard.ts'
import { focusKeeps, focusListTools, focusAllowsCall, dropCollidingPluginTools, memberOnlyTools, type PluginFocus } from '../shared/pluginFocus.ts'
import { capPluginToolResult } from '../shared/pluginToolResultCap.ts'
import { CapabilitySessions, type CapabilityContext, type CapabilityLease } from './capabilitySessions.ts'
import { captureSpendCaller } from './secrets/spendGate.ts'
import { capabilityBundleRoot, capabilityGuidanceDir } from './capabilityBundlePaths.ts'
import { CapabilityPreferenceStore, readCapabilityBundle } from './capabilityPreferences.ts'
import { buildCapabilityGuidance } from './capabilityGuidance.ts'
import type { CapabilityBundleStatus, CapabilityModule, CapabilityPreferences } from '../shared/builtinCapabilities.ts'
import { nodeRunner } from './nodeBin.ts'
import { buildPtyCapabilityCommand, capabilityInvocationCwd, type PtyCapabilityInvocation } from './capabilityPtyCommand.ts'
import { createBizoneRuntime } from './bizone/bizoneRuntime.ts'
import { discoverBizoneWindowsInstallation } from './bizone/bizoneWindowsDiscovery.ts'
import { createBizoneHosted } from './bizone/bizoneHosted.ts'
import { createBizoneOnDemand, BIZONE_ATTACH_TOOL, bizoneAttachTool, withMcpCatalogTag, mcpCatalogConnection, type BizoneAttachSource } from './bizone/bizoneOnDemand.ts'
import { CapabilityMigrationService } from './capabilityMigrationService.ts'
import { expectedCodexRegion } from './agentInject/agentRules.ts'
import { guardDir } from './fileAccess/fsGuard.ts'
import { createOmpCapabilityPlugin } from './ompCapabilityPlugin.ts'
import { legacyInvokeCtx } from './legacyInvokeCtx.ts'
import { queryAssistantUsage } from './usage/index.ts'
import { createRoomAgentTools } from './room/roomAgentTools.ts'
import { resolveRoomScope, readBoundTask, checkRoomScope, resolveReviewDraftScope, checkReviewDraftScope, checkRoomAgentResult, createLocalReviewDraft } from './room/index.ts'

const roomResponseChecks = new WeakMap<object, () => boolean>()
/** Bot 的窗格在换视图时空多久以内算「马上回来」 */
const BOT_REMOUNT_MS = 3000
const BOT_AWAY_TEXT = '用户关掉了 Bot 的窗格，这次调用没有执行。派出去的成员照常干活，交付会留着。不要重试，也不要换别的工具绕，直接结束这一轮；用户回来后你会接着收到消息。' // i18n-allow: 回给 AI 的工具结果
const { roomAgentToolVisible, roomAgentToolDecision, checkRoomAgentDecision, callRoomAgentTool, checkRoomAgentToolResult } = createRoomAgentTools({
  // room/index -> session -> bridge is an existing cycle: do not read its const exports during evaluation.
  resolveRoomScope: (ctx, purpose) => resolveRoomScope(ctx, purpose),
  readBoundTask: ctx => readBoundTask(ctx),
  checkRoomScope: stamp => checkRoomScope(stamp),
  resolveReviewDraftScope: ctx => resolveReviewDraftScope(ctx),
  checkReviewDraftScope: stamp => checkReviewDraftScope(stamp),
  checkResult: result => checkRoomAgentResult(result),
  createLocalReviewDraft: (ctx, input) => createLocalReviewDraft(ctx, input)
})

/** 标题栏「MCP 接入」开关在主进程的影子。
 *  渲染层那份只挡得住 /invoke（它是在 onInvoke 回调里查的），
 *  /secret-env 走主进程直通、一步都不进渲染层，所以必须在这边也有一份。
 *  开关文案写的是「关掉后所有工具调用立刻被拒」—— 安全开关撒谎比没有开关更糟。 */
let mcpEnabled = true

interface Ctx {
  botPlugins?:readonly string[]
  botConversation?:import('../shared/botConversation.ts').BotConversationKey
  /** 这个会话是团队派生的，值是它的角色名。**只有成员有**，主 agent 一律没有 */
  teamRole?: string
  /** 调用方所在终端的 ptyId：渲染层据此反查「我在哪个 Frame / 哪个节点」
   *  （终端是先创建 pty、之后才挂到 Frame 节点上的，spawn 时还不知道 frameId，所以注入 ptyId 更可靠） */
  ptyId?: string
  agentSessionId?: string
  /** Stable transport request identity, lease-bound in /capability/rpc, never from tool arguments. */
  cloudToolCallId?: string
  agentLeafId?: string
  /** Existing canvas agent node; independent of split-pane leaf identity. */
  agentNodeId?: string
  project?: string
  focus?: PluginFocus
  /** 宿主替上级派活（协作面板 P2b，teamTriggers.ts）：只有主进程**进程内**调 invokeRenderer 时填（session.ts 的派活桥）。
   *  模型 / CLI 子进程填不进来，靠的是两个入口各自不收它：租约入口（/capability/rpc）的 ctx 由 capabilitySessions 从租约解析；
   *  老入口 /invoke 的 ctx 经 legacyInvokeCtx 只留 ptyId / project / teamRole（2026-10-21 前是原样透传，带上它就能免确认派活）。
   *  'user' = 花名册里等待开工、但对不上用户点头时的指纹的成员：退回成弹批次确认卡（teamTriggers.ts） */
  hostTrigger?: 'handoff' | 'after' | 'user'
}
interface InvokeResult {
  ok: boolean
  data?: unknown
  error?: string
}

let server: http.Server | null = null
let port = 0
let token = ''
let seq = 1
const capabilitySessions = new CapabilitySessions(crypto.randomUUID(), crypto.randomUUID())
const capabilityLeases = new Map<string, { lease: CapabilityLease; context: string; botPluginBound?:true }>()
/** 令牌 ①（ACP 通用化 P2b 任务 3b）：哪些对话的密钥柜令牌是零预授权、取密钥只认本会话租约的（第三方 ACP 会话）。
 *  /secret-env 的租约入口只放这种对话的租约。判据由会话层注册（`session.ts` 的 registerAgentChatHandlers，现查 live 上记的 secretGrants）——
 *  桥不为它新增对会话层的 import。没注册 = 谁都不是，租约入口一律拒 */
let leaseSecretPolicy: { isRequestOnlySession(id: string): boolean } = { isRequestOnlySession: () => false }
export function setLeaseSecretPolicy(policy: { isRequestOnlySession(id: string): boolean }): void {
  leaseSecretPolicy = policy
}
/** omp 会话的笔纵按需载入（见 bizoneOnDemand.ts）。只有 omp 起进程时登记，其余会话不受影响。 */
const bizoneOnDemand = createBizoneOnDemand()
/** 会话层在发消息前用：这条消息看得出要生成，就提前载入（之后由 transport 原地重配 MCP）。
 *  返回 true = 这一次真的从待用切到了已载入。 */
export function attachBizoneOnDemand(sessionKey: string): boolean {
  return bizoneOnDemand.attach(sessionKey, 'host')
}
function sessionKeyOfLease(leaseId: string): string | undefined {
  for (const [key, entry] of capabilityLeases) if (entry.lease.id === leaseId) return key
  return undefined
}

const bizoneRuntime = createBizoneRuntime({ ...(process.platform === 'win32' ? {
  discover: () => discoverBizoneWindowsInstallation(url => app.getApplicationInfoForProtocol(url))
} : {}) })
let capabilityPreferenceStore: CapabilityPreferenceStore | undefined
let migrationService: CapabilityMigrationService | undefined
function capabilityMigrationService(): CapabilityMigrationService {
  migrationService ??= new CapabilityMigrationService({
    appOwnedRoot: app.getPath('userData'), homeDirectory: app.getPath('home'),
    expectedRegion: expectedCodexRegion,
    isEnabled: () => mcpEnabled && capabilityPreferences().preferences.workbench && capabilityPreferences().preferences.guidance,
    isTrustedProject: project => guardDir(project).ok
  })
  return migrationService
}
/** Trusted main callers pass an app-issued identity; target paths come from the manifest. */
export function rollbackBuiltinCapabilityMigration(migrationId: string) {
  return capabilityMigrationService().rollback(migrationId)
}
const bundlePaths = () => ({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, appPath: app.getAppPath() })
function capabilityPreferences() {
  capabilityPreferenceStore ??= new CapabilityPreferenceStore(app.getPath('userData'), { legacyMcpOptOut: !shouldAutoInstall(readOptOut()) })
  return capabilityPreferenceStore.read()
}
export function capabilityGuidanceEnabled(): boolean { return capabilityPreferences().preferences.guidance }
export function cloudGatewayEnabled(): boolean { return mcpEnabled && capabilityPreferences().preferences.workbench }
/** 「MCP 接入」总开关此刻开着没（审批工具 permissionPromptArgFor 用：关着就不给 Claude 拼 --permission-prompt-tool） */
export function mcpAccessEnabled(): boolean { return mcpEnabled }
function notifyCapabilityPreferencesChanged(): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('capabilities:changed')
  }
}
/** 能力指引的事实（开关、指引目录、版本、笔纵是否已装、包根目录）。旧拼装和总纲领影子模式共用这一份，免得两边各读各的。 */
export function capabilityFacts(): { prefs: CapabilityPreferences; directory: string; version: string; bizoneInstalled: boolean; bundleRoot: string } {
  const bundleRoot = capabilityBundleRoot(bundlePaths())
  const bundle = readCapabilityBundle(path.join(bundleRoot, 'bundle.json'))
  return { prefs: capabilityPreferences().preferences, directory: capabilityGuidanceDir(bundlePaths()), version: bundle.version, bizoneInstalled: !!bizoneRuntime.installed(), bundleRoot }
}
export function sessionCapabilityGuidance(opts?: { bizoneOnDemand?: boolean; focus?: PluginFocus; cards?: boolean; assistant?: boolean; noImage?: boolean }): string {
  const facts = capabilityFacts()
  return buildCapabilityGuidance({ preferences: facts.prefs, directory: facts.directory, version: facts.version, bizoneInstalled: facts.bizoneInstalled, bizoneOnDemand: opts?.bizoneOnDemand, focus: opts?.focus, cards: opts?.cards, assistant: opts?.assistant, noImage: opts?.noImage, chatCards: chatCardsEnabled(), wikiBaseNames: readBases().map((b) => b.name) })
}
function capabilityStatus(): CapabilityBundleStatus {
  const bundle = readCapabilityBundle(path.join(capabilityBundleRoot(bundlePaths()), 'bundle.json'))
  const preferences = capabilityPreferences()
  return { id: bundle.id, version: bundle.version, displayName: bundle.displayName,
    ...(preferences.error ? { error: '能力设置无法读取，已停止启用；请保留配置文件以便恢复。' } : {}),
    modules: {
      workbench: { enabled: preferences.preferences.workbench, dependency: 'available', ...builtinCapabilityHost.status('workbench') },
      bizone: { enabled: preferences.preferences.bizone, dependency: bizoneRuntime.installed() ? 'available' : 'missing', ...builtinCapabilityHost.status('bizone') },
      guidance: { enabled: preferences.preferences.guidance, dependency: 'available', session: 'not-requested' }
    }
  }
}

/** Called only by a managed session owner, never an IPC payload or an external MCP caller. */
export function capabilitySessionEnv(sessionKey: string, ctx: Ctx, opts?: {
  /** omp 专用：笔纵先只列 `bizone_attach`，模型调用后才放出完整工具。`attached` 为真表示这场已载入过 */
  bizoneOnDemand?: { attached: boolean; onAttach?: (source: BizoneAttachSource) => void }
}): Record<string, string> {
  if (!port || !token) throw new Error('内置能力网关尚未就绪')
  // Each owned process gets a fresh generation; a retired process cannot keep using its lease.
  revokeCapabilitySession(sessionKey)
  const entry = { lease: capabilitySessions.issue(ctx), context: JSON.stringify(ctx), ...(ctx.botPlugins?{botPluginBound:true as const}:{}) }
  capabilityLeases.set(sessionKey, entry)
  if (opts?.bizoneOnDemand) bizoneOnDemand.register(sessionKey, opts.bizoneOnDemand)
  return { EAS_TERM_PORT: String(port), EAS_CAPABILITY_LEASE: JSON.stringify(entry.lease), ...(ctx.botPlugins?{EAS_BOT_PLUGIN_SCOPED:'1'}:{}) }
}

/** One parent belongs to the PTY shell; each CLI launch exchanges it for a child. */
export function capabilityPtyEnv(ptyId: string, project: string): Record<string, string> {
  if (!port || !token) throw new Error('内置能力网关尚未就绪')
  const key = 'pty:' + ptyId
  revokeCapabilitySession(key)
  const context = { ptyId, project }
  const lease = capabilitySessions.issue(context, 'launcher')
  capabilityLeases.set(key, { lease, context: JSON.stringify(context) })
  return { EAS_TERM_PORT: String(port), EAS_CAPABILITY_PARENT: JSON.stringify(lease) }
}

export function revokeCapabilitySession(sessionKey: string, expectedLease?: string): void {
  const entry = capabilityLeases.get(sessionKey)
  if (!entry || (expectedLease !== undefined && expectedLease !== JSON.stringify(entry.lease))) return
  for (const id of capabilitySessions.revoke(entry.lease.id)) {
    builtinCapabilityHost.releaseSession(id)
    if(entry.botPluginBound)releaseBotPluginLease(id)
  }
  capabilityLeases.delete(sessionKey)
  bizoneOnDemand.forget(sessionKey)
}
const pending = new Map<number, (r: InvokeResult) => void>()

export function mcpEnv(ctx: Ctx): Record<string, string> {
  if (!port || !token) return {}
  const env: Record<string, string> = {
    EAS_TERM_PORT: String(port),
    EAS_TERM_TOKEN: token
  }
  if (ctx.ptyId) env.EAS_PTY_ID = ctx.ptyId
  if (ctx.project) env.EAS_PROJECT = ctx.project
  // **团队派生的会话自报身份。** 在此之前只能靠「这个 cwd 下有没有活的 team 会话」
  // 反推，那是个会误伤的猜测：主 agent 自己开在同一个项目里时也会被当成成员。
  // 对 team_spawn 那道拦截无所谓（一批在跑时限流闸本来就会拒），
  // 但 team_send 恰恰要在「有 agent 在跑」时用 —— 猜错就是 100% 挡住合法调用。
  // 2026-08-19 隔离环境实测撞到：主 agent 调 team_send 被当成成员拒了。
  if (ctx.teamRole) env.EAS_TEAM_ROLE = ctx.teamRole
  return env
}

// 把一次工具调用转给渲染进程执行（store action 都在那边），等它回结果
export function invokeRenderer(tool: string, args: unknown, ctx: Ctx): Promise<InvokeResult> {
  // Main-originated MCP work has no renderer IPC admission event of its own.
  // Keep it visible to idle recovery from dispatch until result/timeout settles.
  const done = recoveryAdmission.enter(-2, 'mcp:invoke')
  try { return invokeRendererUnchecked(tool, args, ctx).finally(done) }
  catch (error) { done(); throw error }
}
/** 宿主接着派人时等渲染层多久（和另外两层的关系见下面「三层超时」那段） */
const HOST_SPAWN_WAIT_MS = 20 * 60 * 1000
function invokeRendererUnchecked(tool: string, args: unknown, ctx: Ctx): Promise<InvokeResult> {
  // 宿主替它接着派工（等着开工的人，用户早就在卡上点过头）：窗格正好不在也放行，不然那个人就没了。hostTrigger 只有主进程自己能带，见 session.ts 的 triggerHost
  if(ctx.botConversation&&(!ctx.agentSessionId||!(botSessionCurrent(ctx.agentSessionId)||ctx.hostTrigger&&botSessionParked(ctx.agentSessionId))))return Promise.resolve({ok:false,error:'Bot tool session is no longer current'})

  if(!mergerToolAllowed(agentSessionRole(ctx.agentSessionId),'workbench',tool))return Promise.resolve({ok:false,error:'Role is limited to merge preflight.'})
  // 对话征询卡：主进程直接处理（要进对话的事件流，渲染层的 mcpHandler 够不着），见 chatCards.ts
  if (cardKindOfTool(tool)) {
    if (!mcpEnabled) return Promise.resolve({ ok: false, error: '内置能力已禁用' })
    if (!capabilityPreferences().preferences.workbench) return Promise.resolve({ ok: false, error: '工作台模块已禁用' })
    // cwd：卡片 files 里的相对路径按这条对话的工作目录解析（chatCards.ts / cardFiles.ts）
    const r = handleCardTool(tool, args, { ...ctx, cwd: ctx.agentSessionId ? planCardSessionForHost(ctx.agentSessionId)?.cwd : undefined })
    return Promise.resolve(r.ok ? { ok: true, data: r.data } : { ok: false, error: r.error })
  }
  // 征询卡摆出后到用户回应前：拒绝非卡片工具（spec 5.3）。CLI 自带工具不经这里，靠会话层结束本轮兜住。
  // 宿主替它接着派人不算它在调工具：用户这时在面板上验收了上游，等着的人该照样开工 —— 挡掉的话点过的头已经用掉，那位再也起不来
  const paused = ctx.hostTrigger ? undefined : cardPauseRefusal(ctx.agentSessionId, 'workbench', tool)
  if (paused) return Promise.resolve({ ok: false, error: paused })
  // Generic / verify contexts are not lease authority; never forward any room_ name to renderer.
  if (tool.startsWith('room_')) return Promise.resolve({ ok: false, error: 'not-managed' })
  // 团队上下游协议（P2）：账本与收件箱都在主进程，这两个工具在这里执行，不进渲染层（teamTools.ts）
  if (TEAM_TOOLS.has(tool)) {
    if (!mcpEnabled) return Promise.resolve({ ok: false, error: '内置能力已禁用' })
    if (!capabilityPreferences().preferences.workbench) return Promise.resolve({ ok: false, error: '工作台模块已禁用' })
    return runTeamTool(tool, args, ctx).then((r) => (r.ok ? { ok: true, data: r.data } : { ok: false, error: r.error }))
  }
  // 自建插件草稿体检：只读，纯主进程（要用 guardDir / 已装插件列表，渲染层不碰），见 pluginCheck.ts / pluginCheckTool.ts
  if (tool === 'plugin_check') {
    if (!mcpEnabled) return Promise.resolve({ ok: false, error: '内置能力已禁用' })
    if (!capabilityPreferences().preferences.workbench) return Promise.resolve({ ok: false, error: '工作台模块已禁用' })
    const r = handlePluginCheck(args)
    return Promise.resolve(r.ok ? { ok: true, data: r.data } : { ok: false, error: r.error })
  }
  // 把自建插件草稿「装给自己」：主进程直处理，会弹原生确认框（用户点了才装）。长等待，见 LONG_WAITS 与 pluginInstallLocal.ts
  if (tool === 'plugin_install_local') {
    if (!mcpEnabled) return Promise.resolve({ ok: false, error: '内置能力已禁用' })
    if (!capabilityPreferences().preferences.workbench) return Promise.resolve({ ok: false, error: '工作台模块已禁用' })
    if (ctx.teamRole) return Promise.resolve({ ok: false, error: '团队成员不能安装插件：让上级对话把这件事交给用户。' })
    return handlePluginInstallLocal(args, { agentSessionId: ctx.agentSessionId }).then((r) => (r.ok ? { ok: true, data: r.data } : { ok: false, error: r.error }))
  }
  // 必须是主窗口，不能随便挑一扇。灵动岛也是一个 BrowserWindow，但它是独立的精简
  // preload，没有注册 mcp:invoke 的监听——挑到它，这次调用只会一直等到下面的超时。
  // 灵动岛的建出条件是「有终端在跑」，也就是本函数最常被调用的时候恰恰最容易挑错。
  const win = mainWindow()
  if (!win) return Promise.resolve({ ok: false, error: '窗口未就绪' })
  const id = seq++
  // 大多数工具是纯 store 操作，15 秒绰绰有余。
  // 但**要等人在界面上点确认**的那几个，几十秒到几分钟都正常 ——
  // 用 15 秒卡它们等于这个功能永远超时。
  //
  // 加一个就要往这个清单里补一条。2026-08-19 team_spawn 就是漏了这条：
  // 端到端第一次验证时清单确实弹出来了，MCP 那侧却在 15 秒后先超时返回，
  // 用户点什么都没意义了。判据是「这个工具会不会阻塞等人点」，不是它有多重要。
  //
  // ── 这条链路一共有**三层**超时，不是两层 ──────────────────────────
  // 这段注释原来只提渲染层和主进程，漏了最外面那层，而它恰恰是最短的：
  //
  //   ① MCP shim（mcp/eas-mcp.mjs 的 fetch）  ← 最外，也最容易被忘
  //   ② 主进程（这里）
  //   ③ 渲染层（features/team/batchRequest.ts 的 WAIT_MS）
  //
  // **正确的关系是 ①  >  ②  >  ③** —— 让最靠里的那层先判超时，
  // 用户才能收到一句写清楚的话，而不是一个 fetch 报错。
  // 三处任何一个数字动了，都要回来核对这个不等式。
  // （2026-08-19：shim 那层没设超时，吃 undici 默认值，成了实际最短的一道闸，
  //   于是「清单能等 10 分钟」是假的。由一个 cross-checker agent 实测抓到。）
  // 名字从 WAITS_FOR_HUMAN 改成 LONG_WAITS：team_status 的等待模式**不是等人**，
  // 是挂着等某个子 agent 交活（渲染层 8 分钟）。判据统一成「这个工具会不会阻塞着等」，
  // 不管等的是人还是别的进程 —— 按「等人」命名会让下一个加长等待工具的人以为不适用。
  // merge_preflight / repo_impact 不等人也不等进程，是**慢**：merge-tree 给了 30s、
  // analyzeProject 大仓库要几秒到几十秒，都超过普通的 15s 闸。名单与 mcp/eas-mcp.mjs 同改。
  const LONG_WAITS = new Set(['execution_run', 'execution_status', 'secret_check', 'request_secret', 'report_secret_invalid', 'wiki_archive_plan', 'team_spawn', 'team_status', 'merge_preflight', 'repo_impact', 'plugin_install_local', 'remote_task_start', 'remote_task_cancel', 'desktop_act', 'desktop_open'])
  // 宿主接着派的那条路没有 ①，③ 最多等两轮：前面有卡时先排队 9 分钟、轮到后自己那张再等 9 分钟（batchRequest.ts 的 askInTurn），所以给得更长
  const ms = ctx.hostTrigger ? HOST_SPAWN_WAIT_MS : LONG_WAITS.has(tool) ? 10 * 60 * 1000 : 15000
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (pending.delete(id))
        resolve({
          ok: false,
          error:
            tool === 'wiki_archive_plan'
              ? '用户一直没有确认这份归档计划（已等 10 分钟）。先别动文件，等他回来再说。'
              : tool === 'team_spawn'
                ? `用户一直没有处理那张派活清单（已等 ${ms / 60_000} 分钟）。当成他没同意，按单会话继续做。`
                : '渲染层超时未响应'
        })
    }, ms)
    pending.set(id, (r) => {
      clearTimeout(timer)
      resolve(r)
    })
    win.webContents.send('mcp:invoke', { id, tool, args, ctx })
  })
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let b = ''
    req.on('data', (c) => {
      b += c
      if (b.length > 1_000_000) reject(new Error('body 过大'))
    })
    req.on('end', () => resolve(b))
    req.on('error', reject)
  })
}

function readWorkbenchTools(): { name: string }[] {
  return JSON.parse(fs.readFileSync(path.join(path.dirname(serverScriptPath()), 'workbench-tools.json'), 'utf8'))
}
let workbenchNames: Set<string> | undefined
function workbenchToolNames(): Set<string> { return workbenchNames ??= new Set(readWorkbenchTools().map(t => t.name)) }
function serverScriptPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'mcp', 'eas-mcp.mjs')
    : path.join(app.getAppPath(), 'mcp', 'eas-mcp.mjs')
}
/** 自家插件在会话里的转发 shim（设计稿 2026-09-05 决定 #2），和 eas-mcp.mjs 同目录分发 */
function pluginShimPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'mcp', 'eas-plugin-shim.mjs')
    : path.join(app.getAppPath(), 'mcp', 'eas-plugin-shim.mjs')
}

/** MCP server 的运行方式：优先用系统 node（纯脚本零依赖，进程轻）；
 *  找不到就用 app 自带的 Electron 以 node 模式跑，保证任何机器上都能启动。
 *  注意主进程在 GUI 启动时 PATH 很贫瘠（/usr/bin:/bin:...），所以是探路径而不是 which。 */
function runnerFor(scriptArgs: string[]): { command: string; args: string[]; env?: Record<string, string> } {
  // 规则本体在 nodeBin.ts（插件宿主也用它，两边一致）
  return nodeRunner(scriptArgs, { electron: process.execPath })
}

/** 开发时跑的实例**不许改用户的全局 CLI 配置**。
 *
 *  否则每次 `npm run dev` 或者拿 out/ 起一个测试实例，都会把 ~/.claude.json 里的
 *  eas-term 指向开发目录 —— 用户日常在 /Applications 那个版本里用的 MCP
 *  就被悄悄换成了源码树里的那份。改坏了还很难联想到是「开发时顺手起的实例」干的
 *  （2026-08-06 实测撞到：验证功能跑了几次 dev，回头发现全局配置被改了）。
 *
 *  判据用 app.isPackaged：打包版才写。想在开发时也测这条链路，
 *  设 EAS_WRITE_GLOBAL_MCP=1 显式打开。 */
function skipGlobalWrite(): boolean {
  if (app.isPackaged) return false
  if (process.env.EAS_WRITE_GLOBAL_MCP === '1') return false
  console.log('[mcp] 开发实例，跳过写用户全局 CLI 配置（EAS_WRITE_GLOBAL_MCP=1 可强制写）')
  return true
}

/** 笔纵画板 MCP 启动包装器（mcp/bizone-mcp.mjs）。它负责「调用前确保画板在跑」，
 *  真正的工具实现仍然是画板包里那个 mcpServer.js。 */
function bizoneWrapperPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'mcp', 'bizone-mcp.mjs')
    : path.join(app.getAppPath(), 'mcp', 'bizone-mcp.mjs')
}

/** 笔纵画板的 MCP server 路径。**跑不起来就返回 null，一个字都不往用户配置里写。**
 *
 *  为什么由我们来写：笔纵那边没有自动配置用户 CLI 的机制，而两个 app 都是同一个人的，
 *  用户装了画板却要手工去 ~/.claude.json 里加一条才能让 agent 生图 —— 那道门槛
 *  足以让绝大多数人止步。
 *
 *  路径能这么推是因为笔纵**没打 asar**（build.asar 未开），资源直接躺在
 *  Contents/Resources/app/ 下。哪天它改成 asar，这里要跟着改 —— 所以下面
 *  existsSync 不通过时是静默返回 null，不会写一条指向空文件的坏配置。
 *
 *  **光有文件不够，还要它的依赖在。** 2026-08-11 实测：1.21.18 那个包
 *  Contents/Resources/app/ 底下压根没有 node_modules（package.json 的 dependencies
 *  也是空的），直接跑那个 mcpServer.js 会 `ERR_MODULE_NOT_FOUND: Cannot find package
 *  '@modelcontextprotocol/sdk'`。而老代码只查 mcpServer.js 在不在 —— 于是给每个装了
 *  旧版画板的用户都写了一条**必然失败**的配置，用户看到的只有一句「MCP 连接失败」，
 *  根本联想不到是画板该更新了。宁可不配：不配至少还能从界面上看出「没接上」。 */
function bizoneServerPath(): string | null {
  // Windows 上笔纵装在哪还没核实过，先只做 macOS —— 宁可不配，也不写个猜的路径
  if (process.platform !== 'darwin') return null
  const appRoot = '/Applications/笔纵画板.app/Contents/Resources/app'
  const p = path.join(appRoot, 'electron', 'mcpServer.js')
  try {
    if (!fs.existsSync(p)) return null
    // 只查这一个包：mcpServer.js 的外部依赖实测就只有它（其余全是 node 内置模块），
    // 逐个校验整棵依赖树既慢又会随画板版本漂移。
    if (!fs.existsSync(path.join(appRoot, 'node_modules', '@modelcontextprotocol', 'sdk'))) {
      console.warn('[mcp] 画板版本太旧（包里没带 MCP 依赖），跳过配置 bizone-canvas')
      return null
    }
    return p
  } catch {
    return null
  }
}

interface McpRun {
  command: string
  args: string[]
  env?: Record<string, string>
}

/** 笔纵那条的运行方式。**按画板官方集成文档来**（taptv 的 docs/MCP_INTEGRATION.md，
 *  本仓库 docs/笔纵画板-MCP集成.md 有存档）：用画板自带的 Electron 以 node 模式跑。
 *
 *  为什么不沿用 runnerFor 那套「优先系统 node」：
 *   · 分发用户机器上不一定装了 node；Intel Mac 的 Homebrew 也不在 /opt/homebrew
 *   · 就算装了，版本可能太老 —— 画板的 mcpServer.js 和我们的包装器都是 ESM + 顶层 await
 *  画板自带的 Electron 内置 node v22，装了画板就一定有，是这条链路上最稳的运行时。
 *
 *  代价是这条配置绑死画板的安装位置：把画板改名或移出 /Applications 就会断。
 *  这一点文档里也写了，接受 —— 那种情况下 bizoneServerPath() 本来也会返回 null。 */
function bizoneRunner(server: string): McpRun {
  return {
    command: '/Applications/笔纵画板.app/Contents/MacOS/笔纵画板',
    // 中间夹一层我们的包装器：画板没开着时它先把画板拉起来再交棒。
    // 画板那个 server 自己不会拉（实测：整个文件里没有 spawn / open -a），
    // 而它的每一个工具都要打到画板本体的 HTTP 接口上。
    args: [bizoneWrapperPath(), server],
    env: { ELECTRON_RUN_AS_NODE: '1' }
  }
}

/** 这一轮要写进用户 CLI 的所有 MCP 条目。eas-term 恒有，笔纵按装没装决定。
 *  直接给出完整运行方式 —— 两条的运行时不一样，不能共用一个 runnerFor。 */
function mcpEntries(serverPath: string): { name: string; run: McpRun }[] {
  const list: { name: string; run: McpRun }[] = [
    { name: 'eas-term', run: runnerFor([serverPath]) }
  ]
  const bz = bizoneServerPath()
  if (bz) list.push({ name: 'bizone-canvas', run: bizoneRunner(bz) })
  return list
}

/** 把 eas-term 写进用户级 Claude 配置（~/.claude.json 的 mcpServers）。
 *
 *  为什么敢写全局：MCP server 在检测不到 TAVO 环境（没有 PTY 注入的端口/令牌）时
 *  tools/list 直接返回空 —— 用户在 app 外面起 claude 看不到任何多余工具，零认知负担。
 *  端口/令牌不写进配置，只走 PTY 环境变量，所以这条配置本身不含任何敏感信息。
 *
 *  为什么不靠 PATH shim：shim 目录是在 shell 启动**之前**塞进 PATH 的，用户 .zshrc 里
 *  一句 export PATH="$HOME/.local/bin:$PATH" 就能把它挤到后面——而 Claude Code 官方安装
 *  脚本默认就装在 ~/.local/bin。实测确认会被绕过，所以那条路走不通。 */
function writeClaudeConfig(serverPath: string): void {
  try {
    if (skipGlobalWrite()) return
    const home = app.getPath('home')
    const cfgFile = path.join(home, '.claude.json')
    // 没装 Claude Code 就别碰用户的 home——否则从没用过 claude 的人也会凭空
    // 多出一个 ~/.claude.json。判据取「配置文件或 ~/.claude 目录任一存在」，
    // 跟 writeCodexConfig 检查 ~/.codex 目录是一个道理。
    if (!fs.existsSync(cfgFile) && !fs.existsSync(path.join(home, '.claude'))) return
    let cfg: Record<string, unknown> = {}
    if (fs.existsSync(cfgFile)) {
      // 关键：文件存在但读不动/解析失败时**绝不写**——否则会把用户整份 Claude 配置覆盖没
      try {
        cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')) as Record<string, unknown>
      } catch (e) {
        console.error('[mcp] ~/.claude.json 解析失败，跳过自动配置(不冒险覆盖)', e)
        return
      }
      if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
        console.error('[mcp] ~/.claude.json 结构异常，跳过自动配置')
        return
      }
    }
    const servers = (cfg.mcpServers ?? {}) as Record<string, unknown>
    let dirty = false
    for (const { name, run: r } of mcpEntries(serverPath)) {
      const desired = { type: 'stdio', command: r.command, args: r.args, ...(r.env ? { env: r.env } : {}) }
      if (JSON.stringify(servers[name]) === JSON.stringify(desired)) continue
      servers[name] = desired
      dirty = true
    }
    if (!dirty) return // 全都没变就不写盘
    cfg.mcpServers = servers
    if (fs.existsSync(cfgFile)) {
      try {
        fs.copyFileSync(cfgFile, cfgFile + '.eas-backup')
      } catch {
        /* 备份失败不阻断：下面写的是「已解析成功的完整对象」，不会丢字段 */
      }
    }
    fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2))
    console.log('[mcp] 已配置 Claude Code（~/.claude.json）')
  } catch (e) {
    console.error('[mcp] 写 Claude 配置失败(可手动配置)', e)
  }
}

/** 把 eas-term 写进 ~/.codex/config.toml。
 *  没有 TOML 库，所以**不解析整个文件**——只按行定位自己那一段做替换/追加，
 *  用户的其它配置一个字符都不碰（解析再序列化会丢注释和格式）。
 *
 *  这里刻意不用正则：`[^[]*` 那种写法会被 `args = [...]` 里的方括号截断，
 *  导致只替换掉半段、把后半截留成一行孤立的 `["..."]`（TOML 里那是个 table header，
 *  等于每次启动往用户配置里塞一行垃圾）。按行扫描没有这个坑。 */
/** 【历史残留清理】0.4.27–0.4.30 往 DeepSeek Harness 每个 profile 的
 *  cordis.patch.yml 里写过 MCP 配置。支持已移除，这两个函数只为找出并清掉它们。
 *  跟随 `$DSH_HOME`（用户改过的话，东西就在他改的位置）。 */
const legacyDshProfilesDir = (): string =>
  path.join(process.env.DSH_HOME || path.join(app.getPath('home'), '.dsh'), 'profiles')

function legacyDshProfiles(): string[] {
  try {
    return fs
      .readdirSync(legacyDshProfilesDir(), { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name !== 'node_modules')
      .map((d) => path.join(legacyDshProfilesDir(), d.name))
      .filter((d) => fs.existsSync(path.join(d, 'cordis.patch.yml')))
  } catch {
    return []
  }
}

/** 清掉 0.4.27–0.4.30 写进 DeepSeek Harness 的 MCP 配置。安装和卸载都会调 ——
 *  装过的人升级到这一版就自动清掉，不必为了清残留专门去点一次卸载。
 *  清干净之后这个函数连同 legacyDshCleanup.ts 一起删。 */
function purgeLegacyDshMcp(): void {
  // 0.4.27–0.4.30 写进去的，每个 profile 的 patch 层各摘一次围栏段。
  // **围栏外一个字不碰**，全空之后把 `[]` 还回去（空文件不是合法的 patch 层）
  for (const dir of legacyDshProfiles()) {
    const f = path.join(dir, 'cordis.patch.yml')
    try {
      const raw = fs.readFileSync(f, 'utf8')
      if (!raw.includes(DSH_BEGIN)) continue
      const next = stripDshRegion(raw)
      if (next === raw) continue
      try {
        fs.copyFileSync(f, f + '.eas-backup')
      } catch {
        /* 备份失败不阻断 */
      }
      fs.writeFileSync(f, next)
      console.log(`[mcp] 已清掉 dsh 的 MCP 残留（${f}）`)
    } catch (e) {
      console.error('[mcp] 清 dsh 残留失败', e)
    }
  }
}


function writeCodexConfig(serverPath: string): void {
  for (const { name, run } of mcpEntries(serverPath)) writeCodexSection(name, run)
}

/** 写 ~/.codex/config.toml 里的一段 [mcp_servers.<name>]。逐段处理而不是一次写完：
 *  这个文件是按行扫描改的（没有 TOML 库），一段一段来最不容易碰坏别人的内容。 */
function writeCodexSection(name: string, r: McpRun): void {
  try {
    if (skipGlobalWrite()) return
    const dir = path.join(app.getPath('home'), '.codex')
    const cfgFile = path.join(dir, 'config.toml')
    if (!fs.existsSync(dir)) return // 没装/没用过 Codex 就别给人家建目录

    const q = (v: string): string => JSON.stringify(v) // TOML 基本字符串的转义规则与 JSON 兼容
    const HEAD = `[mcp_servers.${name}]`
    const blockLines = [HEAD, `command = ${q(r.command)}`, `args = [${r.args.map(q).join(', ')}]`]
    if (r.env) {
      blockLines.push(
        `env = { ${Object.entries(r.env).map(([k, v]) => `${k} = ${q(v)}`).join(', ')} }`
      )
    }

    const raw = fs.existsSync(cfgFile) ? fs.readFileSync(cfgFile, 'utf8') : ''
    const lines = raw.length ? raw.split('\n') : []
    const at = lines.findIndex((l) => l.trim() === HEAD)

    let next: string[]
    if (at >= 0) {
      // 段尾 = 下一个「行首是 [」的行（TOML 的 table header 必须顶格起）
      let end = at + 1
      while (end < lines.length && !lines[end].trimEnd().startsWith('[')) end++
      // 段尾的空行和注释要退回去：注释惯例是写在**下一个** table 上方（用户那句
      // 「# ─── 笔纵画板 ───」就属于下面的 bizone-canvas），吃掉它等于删用户的注释
      while (end > at + 1) {
        const prev = lines[end - 1].trim()
        if (prev === '' || prev.startsWith('#')) end--
        else break
      }
      const cur = lines.slice(at, end).map((l) => l.trimEnd()).filter(Boolean)
      if (cur.join('\n') === blockLines.join('\n')) return // 无变化不写盘
      const after = lines.slice(end)
      // 后面还有内容且不是以空行起头，补一个空行隔开
      if (after.length && after[0].trim()) after.unshift('')
      next = [...lines.slice(0, at), ...blockLines, ...after]
    } else {
      next = [...lines]
      while (next.length && !next[next.length - 1].trim()) next.pop()
      if (next.length) next.push('')
      next.push(...blockLines, '')
    }

    if (raw) {
      try {
        fs.copyFileSync(cfgFile, cfgFile + '.eas-backup')
      } catch {
        /* 备份失败不阻断 */
      }
    }
    fs.writeFileSync(cfgFile, next.join('\n'))
    console.log(`[mcp] 已配置 Codex 的 ${name}（~/.codex/config.toml）`)
  } catch (e) {
    console.error('[mcp] 写 Codex 配置失败(可手动配置)', e)
  }
}

// ── 状态与移除：MCP 条目是**静默**写进用户全局配置的（画板工具不配它就完全不能用），
// 所以必须在界面上如实告知动了哪个文件，并且给一键移除。
// 静默写入 + 不可见 + 不可撤 三者同时成立才是问题，只要后两条补上就是可接受的。

const claudeCfg = (): string => path.join(app.getPath('home'), '.claude.json')
const codexCfg = (): string => path.join(app.getPath('home'), '.codex', 'config.toml')
/** 我们会写进用户配置的所有 MCP 名字。状态与移除都按这份清单来 ——
 *  漏一个，用户点「移除」就只清掉一半，剩下的成了删不掉的残留。 */
const MANAGED = ['eas-term', 'bizone-canvas'] as const
const codexHead = (name: string): string => `[mcp_servers.${name}]`

export function mcpConfigStatus(): { claude: boolean; codex: boolean; files: string[] } {
  const files: string[] = []
  let claude = false
  let codex = false
  try {
    const cfg = JSON.parse(fs.readFileSync(claudeCfg(), 'utf8')) as Record<string, unknown>
    const servers = cfg.mcpServers as Record<string, unknown> | undefined
    claude = MANAGED.some((n) => !!servers?.[n])
    if (claude) files.push(claudeCfg())
  } catch {
    /* 没装或读不到 */
  }
  try {
    const lines = fs.readFileSync(codexCfg(), 'utf8').split('\n')
    codex = MANAGED.some((n) => lines.some((l) => l.trim() === codexHead(n)))
    if (codex) files.push(codexCfg())
  } catch {
    /* 没装或读不到 */
  }
  return { claude, codex, files }
}

/** 移除我们写进去的那条 MCP 条目。用户自己的配置一个字不动。 */
export function removeMcpConfig(): void {
  // Claude：解析失败就别写——宁可不删也不能把用户整份配置弄坏
  try {
    const f = claudeCfg()
    const cfg = JSON.parse(fs.readFileSync(f, 'utf8')) as Record<string, unknown>
    const servers = cfg.mcpServers as Record<string, unknown> | undefined
    const hit = servers ? MANAGED.filter((n) => n in servers) : []
    if (servers && hit.length) {
      for (const n of hit) delete servers[n]
      try {
        fs.copyFileSync(f, f + '.eas-backup')
      } catch {
        /* 备份失败不阻断 */
      }
      fs.writeFileSync(f, JSON.stringify(cfg, null, 2))
    }
  } catch {
    /* 没有就算了 */
  }
  // Codex：同写入时的逐行做法，只摘自己那一段（不解析整个 TOML，免得丢注释和格式）
  try {
    const f = codexCfg()
    let lines = fs.readFileSync(f, 'utf8').split('\n')
    let removed = false
    // 先在内存里把每一段都摘掉，最后统一落盘一次 —— 逐段写盘的话，
    // 备份文件会被后一段的写入覆盖成「已经删了一半」的中间态，回滚就不完整了
    for (const name of MANAGED) {
      const at = lines.findIndex((l) => l.trim() === codexHead(name))
      if (at < 0) continue
      let end = at + 1
      while (end < lines.length && !lines[end].trimEnd().startsWith('[')) end++
      // 段尾的空行/注释退回去——注释惯例属于下一个 table，吃掉等于删用户的注释
      while (end > at + 1) {
        const prev = lines[end - 1].trim()
        if (prev === '' || prev.startsWith('#')) end--
        else break
      }
      lines = [...lines.slice(0, at), ...lines.slice(end)]
      removed = true
    }
    if (removed) {
      try {
        fs.copyFileSync(f, f + '.eas-backup')
      } catch {
        /* 备份失败不阻断 */
      }
      fs.writeFileSync(f, lines.join('\n').replace(/\n{3,}/g, '\n\n'))
    }
  } catch {
    /* 没有就算了 */
  }

  purgeLegacyDshMcp()
  // 记下这个决定，让它活过重启 —— 否则下次启动 setupAgents 又把配置写回去，
  // 用户会觉得「我明明关了，它自己又装上了」。
  writeOptOut(true)
}

/** 清掉上一版留下的 claude / codex 包装脚本（PATH shim 方案已废弃，见 writeClaudeConfig 注释）。
 *  只删自己写的那两个文件，同目录的 open shim 还在用，不能碰。 */
function removeLegacyAgentShims(): void {
  for (const name of ['claude', 'codex']) {
    try {
      const f = path.join(app.getPath('userData'), 'bin', name)
      if (!fs.existsSync(f)) continue
      if (!fs.readFileSync(f, 'utf8').includes('Eas-Term')) continue // 不是自己写的就别删
      fs.unlinkSync(f)
      console.log('[mcp] 已移除旧的 ' + name + ' 包装脚本')
    } catch {
      /* 删不掉也无害：脚本本身能正常转发，只是多一层 */
    }
  }
}

/** 用户「我不要 MCP 接入」这个决定存在哪。**必须落盘** —— 它要活过重启，
 *  否则界面上那颗「移除」只管当次，下次启动 setupAgents 又写回去了。 */
const optOutFile = (): string => path.join(app.getPath('userData'), 'mcp-optout.json')

function readOptOut(): string | null {
  try {
    return fs.readFileSync(optOutFile(), 'utf8')
  } catch {
    return null // 文件不存在 = 从没拒绝过，这是绝大多数用户的情况
  }
}

function writeOptOut(optedOut: boolean): void {
  try {
    fs.writeFileSync(optOutFile(), optOutPayload(optedOut, Date.now()), { mode: 0o600 })
  } catch (e) {
    // 写不进去只影响「这个决定能不能活过重启」，不该让移除/安装本身失败
    console.error('[mcp] 记录 opt-out 状态失败', e)
  }
}

/** 用户有没有明确关掉过。给 footprint 面板判断该显示「安装」还是「移除」。 */
export function mcpOptedOut(): boolean {
  return !shouldAutoInstall(readOptOut())
}

/** Eas business plugins keep the shared host shim. Native selected plugins are
 * normalized separately and never gain the global gateway token.
 * 按插件**对象**取（P2：装配时清单只扫一次盘，逐个插件取 server 不再各自 findPlugin）。 */
export function easPluginServerFor(
  plug: PluginInfo | undefined
): { name: string; command: string; args: string[]; env: Record<string, string> } | null {
  if (plug?.cli !== 'eas' || (!plug.mcp && !plug.remote)) return null
  const r = runnerFor([pluginShimPath()])
  return { name: plug.name, command: r.command, args: r.args, env: { ...(r.env ?? {}), EAS_PLUGIN: plug.name } }
}

/** 按 id 取（pluginHost / 执行清单等别处在用）：= easPluginServerFor(findPlugin(id)) 的薄包装 */
export function easPluginMcpServer(
  pluginId?: string
): { name: string; command: string; args: string[]; env: Record<string, string> } | null {
  return pluginId ? easPluginServerFor(findPlugin(pluginId)) : null
}

/** 一条对话的 MCP 装配（P2：多个插件）。Explicit base + selected business servers. Native configuration values stay in
 * an app-owned 0600 snapshot instead of Codex command-line arguments.
 *
 * 插件清单只扫一次盘（listPlugins 每次都读盘 + 解码图标，逐个 findPlugin 会放大 N 倍）。
 * 坏插件交给 planSessionPlugins 逐个跳过并标原因（缺失 / 停用 / 撞名 / 配置无效，spec 7.2）——不再整体抛「所选业务插件不可用」让对话起不来；
 * 原生插件仍各写一份 `selected:${id}` 快照，且只在接受之后写（先校验再写快照，撞名 / 无效的不留孤儿快照）。
 * 最终的 assembleCapabilityServers 仍是撞名断言（它不吞错，selectedCapabilityServers.test.ts 钉着）；上游 plan 已把会撞的插件挑掉，所以这里不会再抛。
 * `installed`：调用方这个拼装点已经扫好的清单快照（终审 I3：session 的拼装点专线 / 装配 / 绑定行共用一份），传了就不再扫。 */
export function assembleSessionMcp(pluginIds: readonly string[] = [], installed?: readonly PluginInfo[]): { servers: SessionMcpServer[]; skipped: SkippedPlugin[] } {
  const preferences = capabilityPreferences().preferences
  const envVars = ['EAS_TERM_PORT', 'EAS_TERM_TOKEN', 'EAS_PTY_ID', 'EAS_PROJECT', 'EAS_TEAM_ROLE', 'EAS_CAPABILITY_LEASE', 'EAS_TIMELINE_SESSION', 'EAS_BOT_PLUGIN_SCOPED']
  const scoped = runnerFor([path.join(path.dirname(serverScriptPath()), 'eas-capability-shim.mjs')])
  const base = (['workbench', 'bizone'] as const).map(module => ({
    enabled: preferences[module] && (module !== 'bizone' || process.platform === 'win32' || !!bizoneRuntime.installed()),
    server: { name: module === 'workbench' ? 'eas-term' : 'bizone-canvas', ...scoped,
      env: { ...scoped.env, EAS_CAPABILITY_MODULE: module },
      envVars: ['EAS_TERM_PORT', 'EAS_CAPABILITY_LEASE'] }
  }))
  const list = pluginIds.length ? (installed ?? listPlugins()) : []
  const plan = planSessionPlugins<PluginInfo, SessionMcpServer>(pluginIds, {
    find: id => list.find(p => p.id === id),
    serversOf: p => {
      const selected = easPluginServerFor(p)
      return selected ? [{ ...selected, envVars }] : p.cli === 'eas' ? [] : selectedNativeServers(p)
    },
    // Validate collisions (accepted + this plugin) before persisting a selected plugin snapshot.
    check: servers => { assembleCapabilityServers(base, servers) }
  })
  const selected = plan.accepted.flatMap(({ plugin, servers }) => {
    if (!servers.length || plugin.cli === 'eas') return servers
    const snapshotPath = writeCapabilitySnapshot(path.join(app.getPath('userData'), 'capability-snapshots'),
      `selected:${plugin.id}`, capabilityMcpConfig(servers))
    return servers.map(server => {
      if (server.nativeRemote) return server
      const runner = runnerFor([path.join(path.dirname(serverScriptPath()), 'eas-selected-mcp-launcher.mjs'), snapshotPath, server.name])
      return { name: server.name, ...runner, ...(server.envVars ? { envVars: server.envVars } : {}) }
    })
  })
  return { servers: assembleCapabilityServers(base, selected), skipped: plan.skipped }
}

/** = assembleSessionMcp(...).servers。无参调用（PTY launcher）照旧可用。 */
export function sessionMcpServers(pluginIds: readonly string[] = []): SessionMcpServer[] {
  return assembleSessionMcp(pluginIds).servers
}

/** Unlike sessionMcpServers(), this is never used by the PTY CLI launcher.
 *  `installed`：调用方已扫好的**完整**清单快照（内置的执行清单也得在里面）；不传就当场扫一次。 */
export function executionPlanEnabled(installed?: readonly PluginInfo[]): boolean {
  const plugin = installed ? installed.find(p => p.id === 'eas:execution-plan') : findPlugin('eas:execution-plan')
  return !!plugin && plugin.cli === 'eas' && !!plugin.mcp && pluginIdEnabled(plugin.id)
}

/** 受管会话（Claude / Codex / omp 对话）的 MCP 装配：已接插件列表 + 按专线收窄笔纵 + 自动追加后台执行清单。
 *  返回里带 skipped（被跳过的已接插件及原因），调用方记在 live.pluginSkipped 上给状态事件用。
 *  清单只扫一次盘（终审 I3）：已接插件、执行清单开关、执行清单 server 都从同一份取；`installed` 是调用方拼装点已扫好的完整快照，传了就一次都不扫。 */
export function managedSessionMcp(pluginIds: readonly string[], focus?: PluginFocus, installed?: readonly PluginInfo[], opts: { executionPlan?: boolean } = {}): { servers: SessionMcpServer[]; skipped: SkippedPlugin[] } {
  const list = installed ?? listPlugins()
  // 专线：笔纵不在 focus.servers 里就不装配（和网关过滤是同一个 focusKeeps 判据，两处不会各说各话）
  // 执行清单 server 由下面无条件追加（开着且专线保留时），所以接入列表里的 eas:execution-plan 要滤掉，免得重复装配而撞名
  const assembled = assembleSessionMcp(pluginIds.filter(id => id !== 'eas:execution-plan'), list)
  const ordinary = assembled.servers.filter(s => s.name !== 'bizone-canvas' || focusKeeps(focus, 'bizone-canvas'))
  // executionPlan:false = 这条对话不接执行清单（个人助理：不属于任何项目，清单无处归属）
  if (opts.executionPlan === false || !executionPlanEnabled(list) || !focusKeeps(focus, 'execution-plan')) return { servers: ordinary, skipped: assembled.skipped }
  const plan = easPluginServerFor(list.find(p => p.id === 'eas:execution-plan'))
  if (!plan) throw Error('执行清单插件配置不可用')
  return { servers: assembleCapabilityServers(ordinary.map(server => ({ enabled: true, server })), [{
    ...plan,
    envVars: ['EAS_TERM_PORT', 'EAS_TERM_TOKEN', 'EAS_CAPABILITY_LEASE','EAS_BOT_PLUGIN_SCOPED']
  }]), skipped: assembled.skipped }
}

/** = managedSessionMcp(...).servers */
export function managedSessionMcpServers(pluginIds: readonly string[], focus?: PluginFocus, installed?: readonly PluginInfo[], opts: { executionPlan?: boolean } = {}): SessionMcpServer[] {
  return managedSessionMcp(pluginIds, focus, installed, opts).servers
}

export function agentMcpConfigPath(pluginIds?: readonly string[], sessionKey = 'preview', snapshot?: readonly SessionMcpServer[]): string {
  if (!fs.existsSync(serverScriptPath())) throw new Error('内置 MCP 执行文件缺失，无法启动能力会话')
  try {
    // 每条配置并上清单标记 = 本次租约的哈希（+ 笔纵载入状态）：引擎 19 的落盘清单缓存按配置 env 做键，
    // 不加的话同一 cwd 的别的会话、同一进程 resume 之后都会拿到旧清单（见 bizoneOnDemand.ts「MCP 清单标记」）
    const entry = capabilityLeases.get(sessionKey)
    return writeCapabilitySnapshot(path.join(app.getPath('userData'), 'capability-snapshots'), sessionKey,
      capabilityMcpConfig(withMcpCatalogTag(snapshot ?? sessionMcpServers(pluginIds ?? []),
        entry ? mcpCatalogConnection(entry.lease) : undefined, bizoneOnDemand.catalogState(sessionKey))))
  } catch {
    // Never fall back to a strict Claude/ACP session with a silently empty tool list.
    throw new Error('会话 MCP 配置无法装配或保存；请检查所选插件和应用数据目录')
  }
}

/**
 * @param force 用户刚在界面上点了「安装」—— 这时无视 opt-out 标记（他正在收回那个决定）
 */
function setupAgents(force = false): void {
  // Builtin capabilities are injected per managed invocation. Startup must not
  // replace global server tables (which may contain user deny/allow lists).
  // Legacy removal is a separate, backed-up migration after the new link passes.
  if (!force) return
  const serverPath = serverScriptPath()
  if (!fs.existsSync(serverPath)) return
  // **用户明确关过就不自动装回来。** 判定在 mcpOptOut.ts，那里写了为什么任何异常
  // 都倒向「装」：不装的后果是画板工具整个不可用，误装只是让他再点一次移除。
  if (!force && !shouldAutoInstall(readOptOut())) {
    console.log('[mcp] 用户关过 MCP 接入，跳过自动配置（在「扩展能力」面板里可以重新安装）')
    return
  }
  removeLegacyAgentShims()
  writeClaudeConfig(serverPath)
  writeCodexConfig(serverPath)
  // 清掉 0.4.27–0.4.30 写进 dsh 的 MCP 配置。**另一半在 agentRules 的
  // purgeLegacyDsh**（AGENTS.md 常驻区 + skill 目录），由 index.ts 在启动时调 ——
  // 不在这里一起调是因为 agentRules 已经 import 了本模块，反向再引就成环。
  // 只清一半就是「删不掉的残留」，两处都要跑。
  purgeLegacyDshMcp()
}

/** 界面上点「安装」：收回之前的拒绝，并立刻把配置写回去 ——
 *  不能只清标记等下次启动，那样用户点完什么都没发生。 */
export function installMcpConfig(): void {
  writeOptOut(false)
  setupAgents(true)
}

export function registerMcpBridge(): void {
  void bizoneRuntime.refreshInstallation()
  guardedHandle('capabilities:status', async () => { await bizoneRuntime.refreshInstallation(); return capabilityStatus() })
  guardedHandle('capabilities:cloudGatewayEnabled', () => cloudGatewayEnabled())
  guardedHandle('capabilities:setModule', (_event, module: CapabilityModule, enabled: boolean) => {
    capabilityPreferences()
    capabilityPreferenceStore!.set(module, enabled)
    notifyCapabilityPreferencesChanged()
    return capabilityStatus()
  })
  guardedHandle('mcp:removeConfig', () => removeMcpConfig())
  guardedHandle('mcp:installConfig', () => installMcpConfig())
  // 渲染层的开关同步一份过来，好让 /secret-env 也能被它关掉
  guardedOn('mcp:setEnabled', (_e, v: boolean) => {
    const enabled = v !== false
    if (mcpEnabled !== enabled) {
      mcpEnabled = enabled
      notifyCapabilityPreferencesChanged()
    }
  })

  guardedOn('mcp:result', (_e, r: { id: number; ok: boolean; data?: unknown; error?: string }) => {
    const done = pending.get(r.id)
    if (done) {
      pending.delete(r.id)
      done({ ok: r.ok, data: r.data, error: r.error })
    }
  })

  builtinCapabilityHost.register('bizone', () => createBizoneHosted({ appOwnedDataDir: app.getPath('userData'), version: app.getVersion(), runtime: bizoneRuntime }))
  builtinCapabilityHost.register('workbench', () => {
    const tools = readWorkbenchTools()
    return {
      kind: 'builtin',
      tools: async () => tools,
      call: async (name, args, ctx, assertAuthorized) => {
        // 等卡中：定时任务与知识库工具在这里直接执行、不经 invokeRendererUnchecked，同样要拦（判据与那里一致）
        const paused = cardPauseRefusal(ctx.agentSessionId, 'workbench', name)
        if (paused) return { content: [{ type: 'text', text: paused }], isError: true }
        // Only this lease-backed workbench dispatcher can reach the room facade.
        if (name.startsWith('room_')) {
          assertAuthorized()
          const result = await callRoomAgentTool(name, args, ctx)
          assertAuthorized() // Scope/read may await renderer host facts; a logical Live is not a current lease.
          const gate = checkRoomAgentToolResult(result)
          const checked = gate.ok ? result : gate
          const response = { content: [{ type: 'text' as const, text: JSON.stringify(checked) }], ...(!checked.ok ? { isError: true } : {}) }
          if (checked.ok) roomResponseChecks.set(response, () => checkRoomAgentToolResult(result).ok)
          return response
        }
        if (name === 'execution_run' || name === 'execution_status') {
          try {
            const data = await callCloudToolFromBridge(name, args, ctx.agentSessionId, ctx.cloudToolCallId)
            // A concurrent human-confirmation card must still pause this conversation.
            const pausedAfter = cardPauseRefusal(ctx.agentSessionId, 'workbench', name)
            if (pausedAfter) return { content: [{ type: 'text', text: pausedAfter }], isError: true }
            return { content: [{ type: 'text', text: JSON.stringify(data) }] }
          } catch (error) {
            const machine = cloudMachineReasonText(error)
            const body = machine
              ? { category: cloudErrorCode(error), reason: machine.reason, message: machine.text, recovery: '这次没有投递任何任务。把 message 原话转告用户，等用户处理后再试；不要改在本机执行。' } // i18n-allow: 给 AI 的工具结果
              : { category: cloudErrorCode(error), recovery: '只用 execution_status 查询原任务；不得重投、改 ID 或在本机并行执行。' } // i18n-allow: 给 AI 的工具结果，不向 renderer 伪造回复
            return { content: [{ type: 'text', text: JSON.stringify(body) }], isError: true }
          }
        }
        // 远程 AI 子任务（第二期）：身份只认租约 ctx；派活会等同意卡（长等待），失败一律带固定错误码 + 机器专用原因的人话
        if (isOwnRemoteTaskToolName('mcp__eas-term__' + name)) {
          try {
            // 会话校验同 execution_*（cloudToolLive）；执行体在 agentChat/remoteTaskTools.ts（session.ts 只减不增）
            const live = cloudToolLive(ctx.agentSessionId), sid = live.rec.id, conversationId = live.rec.resumeId
            const data = await callRemoteTaskTool(name, args, { sessionId: sid, conversationId, toolCallId: ctx.cloudToolCallId, turn: () => cloudExecution().currentTurn(sid, conversationId),
              tasks: remoteTasks(), ask: (spec, ms) => askChatCard(sid, spec, ms) })
            const pausedAfter = cardPauseRefusal(ctx.agentSessionId, 'workbench', name)
            if (pausedAfter) return { content: [{ type: 'text', text: pausedAfter }], isError: true }
            return { content: [{ type: 'text', text: JSON.stringify(data) }] }
          } catch (error) {
            const machine = cloudMachineReasonText(error)
            const body = machine
              ? { category: cloudErrorCode(error), reason: machine.reason, message: machine.text, recovery: '这次没有派出子任务。把 message 原话转告用户，等用户处理后再试；不要改在本机做，也不要用 execution_run 去跑 claude / codex。' } // i18n-allow: 发给 AI 的远程子任务说明
              : { category: cloudErrorCode(error), recovery: name === 'remote_task_start' ? '派活状态未知时先用 remote_task_status 查本对话的任务，确认没有再派；不要换标题重投。' : '用 remote_task_status 查看本对话的任务。' } // i18n-allow: 发给 AI 的远程子任务说明
            return { content: [{ type: 'text', text: JSON.stringify(body) }], isError: true }
          }
        }
        // 定时任务工具在主进程里执行（任务的存储与调度本来就在这里，不绕渲染层）。身份只认租约解析出的 ctx，不认参数
        // 操作电脑：执行体与全部闸在 desktop/（授权、窗口名单、点头）；身份只认租约
        if (DESKTOP_TOOLS.has(name)) return callDesktopTool(name, args, ctx.agentSessionId)
        if (name.startsWith('schedule_')) return callScheduleToolFromBridge(name, args, { agentSessionId: ctx.agentSessionId, teamRole: ctx.teamRole, project: ctx.project })
        // 知识库的主进程工具（wiki_list 等）同理：身份只认租约 ctx；旧的 wiki_* 仍落到渲染层
        // 记忆工具同理在主进程执行；闸在 assistant/tools.ts：按会话归哪份记忆放行（scopes.ts 的 scopeOfSession——非无痕的助理 → 助理那份，项目 Bot → 它自己那份；
        // 成员 / 普通对话 / 无痕一律拒），清单里是否列出另见下面 tools/list 的 memberOnlyTools
        if (MEMORY_TOOLS.has(name)) return callMemoryToolFromBridge(name, args, { agentSessionId: ctx.agentSessionId, teamRole: ctx.teamRole, project: ctx.project })
        // 助理的产出文件同理在主进程写（只写助理目录的 files/），闸在 assistant/files.ts（owner:'assistant' 才放行）
        if (ASSISTANT_FILE_TOOLS.has(name)) return callFileToolFromBridge(name, args, { agentSessionId: ctx.agentSessionId, teamRole: ctx.teamRole })
        if (name === 'assistant_usage') {
          if (agentSessionOwner(ctx.agentSessionId) !== 'assistant') return { content: [{ type: 'text', text: '用量汇总只在个人助理对话里可用' }], isError: true }
          try { return { content: [{ type: 'text', text: JSON.stringify(queryAssistantUsage(args)) }] } }
          catch (error) { return { content: [{ type: 'text', text: String(error) }], isError: true } }
        }
        // 助理读画布 / 读对话：身份在主进程执行体里判（owner:'assistant'），渲染层数据走 phone 查询通道，不经下面的 invokeRenderer 兜底
        if (ASSISTANT_CHAT_TOOLS.has(name)) return callChatToolFromBridge(name, args, { agentSessionId: ctx.agentSessionId, teamRole: ctx.teamRole })
        if (MAIN_WIKI_TOOLS.has(name)) return callWikiToolFromBridge(name, args, { agentSessionId: ctx.agentSessionId, teamRole: ctx.teamRole, project: ctx.project }, { readBases, updateBase, isFillRunning: (id) => indexJobs?.isFillRunning(id) === true, sessionWritable: (id) => agentSessionWritable(id) && agentSessionOwner(id) !== 'schedule' })
        const result = await invokeRenderer(name, args, ctx)
        return { content: [{ type: 'text', text: JSON.stringify(result.ok ? result.data ?? null : result.error) }], ...(!result.ok ? { isError: true } : {}) }
      },
      close() {}
    }
  })
  onConfirmedQuit(() => {
    capabilitySessions.revokeAll()
    capabilityLeases.clear()
  })
  token = crypto.randomBytes(24).toString('hex')
  server = http.createServer(async (req, res) => {
    const send = (code: number, obj: unknown): void => {
      const body = JSON.stringify(obj)
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' })
      res.end(body)
    }
    try {
      // token 校验（health 除外，方便排查）
      if (req.url === '/health') return send(200, { ok: true, port })
      if (req.method === 'POST' && (req.url === '/capability/launch' || req.url === '/capability/launch/close')) {
        const body = JSON.parse(await readBody(req)) as PtyCapabilityInvocation & { parent: CapabilityLease; leaseId?: string }
        try { capabilitySessions.authenticateLauncher(body.parent) }
        catch { return send(401, { ok: false, error: '终端能力授权无效或已撤销' }) }
        if (req.url === '/capability/launch/close') {
          for (const id of capabilitySessions.revokeChild(body.parent, String(body.leaseId ?? ''))) builtinCapabilityHost.releaseSession(id)
          return send(200, { ok: true, result: {} })
        }
        if (!['claude', 'codex', 'omp'].includes(body.kind) || typeof body.binary !== 'string' || !path.isAbsolute(body.binary) ||
            typeof body.cwd !== 'string' || !path.isAbsolute(body.cwd) || !Array.isArray(body.args) || body.args.some(arg => typeof arg !== 'string' || arg.includes('\0'))) {
          return send(400, { ok: false, error: 'CLI 启动参数无效' })
        }
        const cwd = capabilityInvocationCwd(body)
        if (!fs.statSync(cwd).isDirectory() || !fs.statSync(body.binary).isFile()) return send(400, { ok: false, error: 'CLI 或工作目录不可用' })
        // issueChild authenticates after reading the entire request body.
        const child = capabilitySessions.issueChild(body.parent, { project: cwd })
        try {
          const servers = sessionMcpServers()
          const configPath = agentMcpConfigPath(undefined, child.id) ?? writeCapabilitySnapshot(path.join(app.getPath('userData'), 'capability-snapshots'), child.id, {})
          const host = { isPackaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath, electron: process.execPath }
          const preferences = capabilityPreferences().preferences
          const ompEnv = body.kind === 'omp' ? prepareOmpPtyConfig(ompHostPaths(), body.binary, body.args, preferences.guidance) : {}
          const ompExtension = body.kind === 'omp' ? createOmpCapabilityPlugin({
            appOwnedRoot: app.getPath('userData'),
            runner: runnerFor([path.join(path.dirname(serverScriptPath()), 'eas-capability-shim.mjs')]),
            enabled: { workbench: preferences.workbench, bizone: preferences.bizone },
            version: '1.0.0'
          })?.root : undefined
          const launch = buildPtyCapabilityCommand(body, { servers, configPath, guidance: sessionCapabilityGuidance({ cards: false }), ompExtension }, host)
          return send(200, { ok: true, result: { leaseId: child.id, command: launch.command, args: launch.args,
            env: { ...launch.env, ...ompEnv, EAS_TERM_PORT: String(port), EAS_CAPABILITY_LEASE: JSON.stringify(child) } } })
        } catch (error) {
          for (const id of capabilitySessions.revoke(child.id)) builtinCapabilityHost.releaseSession(id)
          throw error
        }
      }
      // Scoped route has its own authority. A legacy gateway token cannot authorize it.
      if (req.method === 'POST' && req.url === '/capability/rpc') {
        let lease: CapabilityLease
        let ctx: Ctx
        try {
          lease = JSON.parse(String(req.headers['x-eas-capability'] ?? '')) as CapabilityLease
          ctx = capabilitySessions.authenticate(lease)
        } catch { return send(401, { ok: false, error: '能力会话授权无效或已撤销' }) }
        const botId=ctx.agentSessionId&&agentSessionOwner(ctx.agentSessionId)==='bot'?ctx.agentSessionId:undefined
        // settled = 工具已经执行完、只剩把结果交回去：Bot 的窗格这会儿正好在换（挂起）也照交。派工要等用户点头，几分钟里切个视图很平常；
        // 已经派出去的人若报成失败，模型会再派一遍
        const authenticate=(settled=false)=>{
          const checked=capabilitySessions.authenticate(lease)
          if(botId&&!botSessionCurrent(botId)&&!(settled&&botSessionParked(botId)))throw Error('Bot tool session is no longer current')
          return checked
        }
        const spendCaller = captureSpendCaller(ctx) // 租约首次认证后、readBody 等待之前，不读调用方自报来源
        // 「MCP 接入」开关关着：一律 403——审批工具除外，它要回格式正确的拒绝 JSON（见下面 isPrompt），所以这道判断挪到读完请求体之后
        const mcpOffAtEntry = !mcpEnabled
        const body = JSON.parse(await readBody(req)) as { module?: string; connectionId?: string; callId?: string; method?: string; params?: { name?: string; arguments?: unknown; protocolVersion?: string; _meta?: unknown } }
        const module = String(body.module ?? '')
        const params = body.params ?? {}
        const connectionId = String(body.connectionId ?? '')
        // 审批工具（首启 B 期任务 5，agentChat/permissionPrompt.ts）：Claude 用 --permission-prompt-tool 调它。**所有不满足都回拒绝 JSON**
        // （正常工具结果、不带 isError），绝不回 403 / isError / JSON-RPC 错误——Claude 拿到出错的审批结果怎么处理没验过
        // 按名字认（不看 module）：连接身份不对 / 模块不是 workbench 的审批请求同样回拒绝 JSON，不回 400
        const isPrompt = body.method === 'tools/call' && params.name === PERMISSION_PROMPT_NAME
        const sendPrompt = (text: string) => send(200, { ok: true, result: promptToolResult(text) })
        if (mcpOffAtEntry || !mcpEnabled) return isPrompt ? sendPrompt(JSON.stringify({ behavior: 'deny', message: PROMPT_DENY.disabled })) : send(403, { ok: false, error: '内置能力已禁用' })
        if (isPrompt && (!connectionId || module !== 'workbench')) return sendPrompt(JSON.stringify({ behavior: 'deny', message: PROMPT_DENY.mismatch }))
        if (!connectionId || !['workbench', 'bizone'].includes(module)) return send(400, { ok: false, error: '能力连接身份无效' })
        if(isPrompt&&botId&&!botSessionCurrent(botId))return sendPrompt(JSON.stringify({behavior:'deny',message:PROMPT_DENY.mismatch}))
        // 切视图 / 换空间时 Bot 的窗格卸一下马上再挂：空档里来的请求等一等（审批请求不等，上一行已经按拒绝回了）。等不回来 = 用户把窗格关了
        if(botId&&botSessionParked(botId)&&!await waitBotSession(botId,BOT_REMOUNT_MS)&&body.method==='tools/call'){
          noteBotAway(botId) // 正处理的那份成员消息没办成：这一轮说完放回去，窗口回来再投
          return send(200,{ok:true,result:{isError:true,content:[{type:'text',text:BOT_AWAY_TEXT}]}})
        }
        ctx = authenticate()
        // 租约里的窗格是起会话那一刻的。Bot 的会话跟着窗格走，换过视图就不是那一个了：渲染层凭它找 Frame，拿旧的会找不到
        if(botId){const pane=botSessionPane(botId);ctx={...ctx,botConversation:botSessionKey(botId),...(pane?{agentLeafId:pane.leafId,agentNodeId:pane.nodeId}:{})}}
        if (!capabilityPreferences().preferences[module as 'workbench' | 'bizone'])
          return isPrompt ? sendPrompt(JSON.stringify({ behavior: 'deny', message: PROMPT_DENY.disabled })) : send(403, { ok: false, error: '内置模块已禁用' })
        if (body.method === 'close') {
          builtinCapabilityHost.releaseModule(lease.id, module, connectionId)
          return send(200, { ok: true, result: {} })
        }
        if (body.method === 'initialize' || body.method === 'tools/list') {
          // Bizone is optional: discovery failure must not abort an OMP conversation.
          // The host retains its failed status; only discovery becomes an empty catalog.
          // Never apply this fallback to authorization or tools/call (no generation retry).
          let tools: Awaited<ReturnType<typeof builtinCapabilityHost.list>>
          // 助理会话不接笔纵（允许清单里没有它的工具）：直接空清单，也不去拉起笔纵
          if (module === 'bizone' && agentSessionOwner(ctx.agentSessionId) === 'assistant') tools = []
          // omp 按需：载入前只列一个 bizone_attach，也不去拉起笔纵（host.list 会启动它）
          else if (module === 'bizone' && bizoneOnDemand.deferred(sessionKeyOfLease(lease.id))) tools = [bizoneAttachTool] as unknown as typeof tools
          else try {
            tools = await builtinCapabilityHost.list(module, lease.id, connectionId)
          } catch (error) {
            if (module !== 'bizone') throw error
            tools = []
          }
          // Room discovery and calls use one main-held scope policy. Other modules cannot own room_.
          const decisions = await Promise.all(tools.map(tool => tool.name.startsWith('room_') && module === 'workbench' ? roomAgentToolDecision(tool.name, ctx) : undefined))
          tools = tools.filter((tool, index) => !tool.name.startsWith('room_') || (module === 'workbench' && !!decisions[index] && checkRoomAgentDecision(decisions[index]!).ok))
          authenticate()
          if (!mcpEnabled || !capabilityPreferences().preferences[module as 'workbench' | 'bizone']) return send(403, { ok: false, error: '内置能力已禁用' })
          tools=tools.filter(tool=>mergerToolAllowed(agentSessionRole(ctx.agentSessionId),module,tool.name))
          if(agentSessionOwner(ctx.agentSessionId)==='bot')tools=botToolView(tools.filter(tool=>botToolAllowed(agentSessionOwner(ctx.agentSessionId),!!ctx.agentSessionId&&botSessionCurrent(ctx.agentSessionId),tool.name)))
          if (module === 'workbench') tools = tools.filter(t => !isCloudTurnToolName(t.name) || cloudExecution().enabled(ctx.agentSessionId))
          if (module === 'workbench') tools = tools.filter(t => !isDesktopToolName(t.name) || desktopToolsListed(ctx.agentSessionId))
          // 审批工具只给「起参真带了 --permission-prompt-tool 的 claude 会话」列出（不进 workbench-tools.json：终端里的 CLI、受管 Codex / omp、
          // owner 会话、合并官都看不到）。追加在专线 / 成员过滤之后——它不受专线限制，否则专线会话的审批全落空
          // memory_* 列给助理与项目 Bot（统一记忆第一期：Bot 读写它自己那份；Bot 没挂着时上面 botToolAllowed 已经一个不剩），闸在 assistant/tools.ts
          const listed = body.method === 'tools/list' ? memberOnlyTools(focusListTools(module as 'workbench' | 'bizone', tools, ctx.focus), ctx.teamRole, agentSessionOwner(ctx.agentSessionId) === 'assistant', agentSessionOwner(ctx.agentSessionId) === 'bot') : []
          // 文字岗位提案只在引擎真支持时列（别家列了也只会被拒），派真成员走 team_spawn
          if(body.method==='tools/list'&&module==='workbench'&&agentSessionOwner(ctx.agentSessionId)==='bot'&&ctx.agentSessionId&&botSessionCurrent(ctx.agentSessionId)&&supportsTextPair(agentSessionCli(ctx.agentSessionId))&&focusAllowsCall('workbench','bot_propose_work',ctx.focus))listed.push(BOT_PROPOSAL_TOOL as unknown as (typeof listed)[number])
          if (body.method === 'tools/list' && module === 'workbench' && ctx.agentSessionId && permissionPromptListed(promptSessionView(ctx.agentSessionId)))
            listed.push(PERMISSION_PROMPT_TOOL_DEF as unknown as (typeof listed)[number])
          const result = body.method === 'tools/list' ? { tools: listed } : {
            protocolVersion: params.protocolVersion || '2025-06-18', capabilities: { tools: {} },
            serverInfo: { name: `eas-capabilities-${module}`, version: app.getVersion() }
          }
          return send(200, { ok: true, result })
        }
        if (body.method === 'tools/call') {
          // 审批工具最先分流：在合并官 / 助理 / 专线 / 卡片暂停各道闸**之前**（那几道闸回 403 / isError，审批工具要的是拒绝 JSON）。
          // 合并官、助理、卡片暂停、非电脑来源各自在 handlePermissionPrompt 里判、回拒绝；决定只经 IPC（session.ts），这里没有 resolve
          if (isPrompt) {
            const authorized = () => {
              authenticate()
              if (!mcpEnabled || !capabilityPreferences().preferences.workbench) throw new Error('内置能力已禁用')
            }
            const focused = !focusAllowsCall('workbench', PERMISSION_PROMPT_NAME, ctx.focus)
            const text = await handlePermissionPrompt(params, { agentSessionId: ctx.agentSessionId, focused }, authorized, {
              session: (id) => { const v = promptSessionView(id); return v && v.promptToolOn ? v : null },
              newId: () => `pp-${crypto.randomUUID()}`
            })
            return sendPrompt(text)
          }
          if(!mergerToolAllowed(agentSessionRole(ctx.agentSessionId),module,String(params.name??'')))return send(403,{ok:false,error:'Role is limited to merge preflight.'})
          if(agentSessionOwner(ctx.agentSessionId)==='bot'&&!botToolAllowed(agentSessionOwner(ctx.agentSessionId),!!ctx.agentSessionId&&botSessionCurrent(ctx.agentSessionId),String(params.name??'')))return send(200,{ok:true,result:{isError:true,content:[{type:'text',text:'Bot 没有这个工具。派人用 team_spawn，验收 / 退回 / 追加用 team_send，看进度用 team_status，解散用 team_dissolve。'}]}}) // i18n-allow: 发给 AI
          if(params.name==='bot_propose_work'){
            if(module!=='workbench'||!ctx.agentSessionId||agentSessionOwner(ctx.agentSessionId)!=='bot'||!botSessionCurrent(ctx.agentSessionId))return send(403,{ok:false,error:'Bot proposal unavailable'})
            const refusal=cardPauseRefusal(ctx.agentSessionId,'workbench','bot_propose_work')
            if(refusal||!focusAllowsCall('workbench','bot_propose_work',ctx.focus))return send(200,{ok:true,result:{isError:true,content:[{type:'text',text:refusal??'Bot proposal is not available in this tool focus'}]}})
            try{return send(200,{ok:true,result:await proposeBotWork(ctx.agentSessionId,params.arguments)})}
            catch{return send(200,{ok:true,result:{isError:true,content:[{type:'text',text:'提案无效或当前轮次已失效；未启动岗位。'}]}})} // i18n-allow: 模型协议
          }
          // remote_task_start 同样要一个由宿主派生的调用 id：同一次调用重放回同一个任务，绝不二次派活
          if (module === 'workbench' && (params.name === 'execution_run' || params.name === 'remote_task_start'))
            ctx = { ...ctx, cloudToolCallId: typeof body.callId === 'string' && /^[a-f0-9]{64}$/.test(body.callId)
              ? crypto.createHash('sha256').update(JSON.stringify([lease.id, connectionId, body.callId])).digest('hex') : undefined }
          // 助理会话只能调允许清单里的工作台工具（shared/assistantTools.ts）；清单里不列只是少看见，这里才是闸。笔纵整个不给
          if (agentSessionOwner(ctx.agentSessionId) === 'assistant' && (module === 'bizone' || !assistantAllowsTool(String(params.name ?? ''))))
            return send(200, { ok: true, result: { isError: true, content: [{ type: 'text', text: '个人助理对话不能用这个工具（只开放记忆、知识库查询、定时任务、卡片、通知和打开页面这几类）。' }] } }) // i18n-allow: 回给 AI 的工具结果
          // 按需载入的开关工具：租约与模块开关已在上面校验，这里只把本会话标成已载入。
          // omp 的工具集在一轮开始时就定了，新工具下一轮才出现 —— 会话层会在这一轮结束后自动续一句。
          if (module === 'bizone' && params.name === BIZONE_ATTACH_TOOL) {
            const changed = bizoneOnDemand.attach(sessionKeyOfLease(lease.id), 'model')
            const text = changed
              ? '已申请载入笔纵工具，下一轮生效：本轮不要再调用其他工具，用一句话告诉用户正在载入笔纵并结束本轮，TAVO 会自动发起下一轮让你继续完成请求。' // i18n-allow: 回给 AI 的工具结果
              : '笔纵工具已在清单中，直接使用。' // i18n-allow: 回给 AI 的工具结果
            return send(200, { ok: true, result: { content: [{ type: 'text', text }] } })
          }
          // Context is resolved above from the lease. Ignore all caller-supplied context/_meta.
          if (!focusAllowsCall(module as 'workbench' | 'bizone', String(params.name ?? ''), ctx.focus))
            return send(200, { ok: true, result: { isError: true, content: [{ type: 'text', text: '这条对话当前是插件专线，该工具不在专线内；用户可在对话顶部点「恢复完整工具」。' }] } }) // i18n-allow: 回给 AI 的工具结果
          // 等卡中：笔纵（含付费生图）同 /plugin/rpc 的插件工具一样拒；会话只认租约 ctx，没有 agentSessionId（终端里的 CLI）就放行。
          // workbench 不在这里判：它在 register('workbench') 的 call 与 invokeRendererUnchecked 里各自拦
          if (module === 'bizone') {
            const paused = cardPauseRefusal(ctx.agentSessionId, 'plugin', 'bizone-canvas')
            if (paused) return send(200, { ok: true, result: { isError: true, content: [{ type: 'text', text: paused }] } })
          }
          const name = String(params.name ?? '')
          if (name.startsWith('room_')) {
            const paused = cardPauseRefusal(ctx.agentSessionId, 'workbench', name)
            if (paused) return send(200, { ok: true, result: { isError: true, content: [{ type: 'text', text: paused }] } })
            const decision = module === 'workbench' ? await roomAgentToolDecision(name, ctx) : undefined
            const allowed = !!decision && checkRoomAgentDecision(decision).ok
            authenticate()
            if (!allowed) return send(200, { ok: true, result: { isError: true, content: [{ type: 'text', text: 'forbidden' }] } })
          }
          // Omitted MCP arguments mean {}, but explicit null must reach the strict room schema unchanged.
          const args = name.startsWith('room_') && Object.prototype.hasOwnProperty.call(params, 'arguments') ? params.arguments : params.arguments ?? {}
          // 派工要等用户在确认卡上点头：这段时间会话不能因为切了视图就停掉，不然点完头没人接
          const release = botId && module === 'workbench' && name === 'team_spawn' ? holdBotSession(botId) : undefined
          let result: Awaited<ReturnType<typeof builtinCapabilityHost.call>>
          try {
            result = await builtinCapabilityHost.call(module, lease.id, connectionId, name, args, module === 'bizone' ? { ...ctx, ...spendCaller } : ctx, () => {
              authenticate()
              if (!mcpEnabled || !capabilityPreferences().preferences[module as 'workbench' | 'bizone']) throw new Error('内置能力已禁用')
            })
            // 派成了：成员的窗格先开、会话稍后才起，多占一会儿等会话表上有人。用户没点头的不占
            if (release && !(result as { isError?: boolean })?.isError && botCrewStarted(result)) release(BOT_CREW_START_MS)
          } finally { release?.() }
          authenticate(true)
          if (!mcpEnabled || !capabilityPreferences().preferences[module as 'workbench' | 'bizone']) return send(403, { ok: false, error: '内置能力已禁用' })
          if (module === 'workbench' && !(result as { isError?: boolean })?.isError) {
            try { capabilityMigrationService().onSuccessfulWorkbenchCall(ctx.project) }
            catch { console.warn('[capabilities] legacy rule migration deferred; tool result preserved') }
          }
          if (name.startsWith('room_') && !(result as {isError?: boolean})?.isError && !roomResponseChecks.get(result as object)?.())
            return send(200, {ok:true,result:{isError:true,content:[{type:'text',text:'stale'}]}})
          return send(200, { ok: true, result })
        }
        if (body.method === 'ping') {
          const connected = builtinCapabilityHost.heartbeat(module, lease.id, connectionId)
          return send(connected ? 200 : 409, { ok: connected, ...(connected ? { result: {} } : { error: '能力连接已释放，请重新握手' }) })
        }
        return send(400, { ok: false, error: '不支持的内置能力方法' })
      }
      // eas-secret 取值的租约入口（令牌 ①，ACP 通用化 P2b 任务 3b）：第三方 ACP 会话的进程里没有全局令牌，只有本会话的能力租约
      // 与一张零预授权的密钥令牌（用到哪组只能 request_secret 当场授权）。所以排在全局令牌闸前面。
      // 带了 x-eas-capability 头就只走这条：认不出、没有会话身份、不是第三方会话（内置三家的租约、终端里 CLI 的子租约）一律 401，
      // 不回落到下面令牌那条路；密钥令牌还必须和租约是同一个会话的（secretsForRun 的 leaseSession）。内置三家留在令牌那条路，那条一字不改
      if (req.method === 'POST' && req.url === '/secret-env' && req.headers['x-eas-capability'] !== undefined) {
        let lease: CapabilityLease
        let leaseSession: string | undefined
        try {
          lease = JSON.parse(String(req.headers['x-eas-capability'])) as CapabilityLease
          leaseSession = capabilitySessions.authenticate(lease).agentSessionId
        } catch { return send(401, { ok: false, error: '能力会话授权无效或已撤销' }) }
        if (!leaseSession || !leaseSecretPolicy.isRequestOnlySession(leaseSession)) return send(401, { ok: false, error: '这条能力租约不能取密钥' }) // i18n-allow: 回给 eas-secret 包装命令（AI 读它的 stderr）
        const sel = JSON.parse((await readBody(req)) || '{}') as { group?: string; vars?: string[] }
        // 等请求体期间进程可能已退出、租约已撤：取值前再认一次
        try { if (capabilitySessions.authenticate(lease).agentSessionId !== leaseSession) throw new Error('lease changed') }
        catch { return send(401, { ok: false, error: '能力会话授权无效或已撤销' }) }
        const r = secretsForRun(sel, { secretToken: String(req.headers['x-eas-secret-token'] ?? ''), mcpEnabled, leaseSession })
        return send(r.ok ? 200 : 400, r)
      }
      // Bot business plugin shims use a process lease, not the app-wide gateway token.
      if(req.method==='POST'&&['/plugin/scoped/rpc','/plugin/scoped/heartbeat','/plugin/scoped/bye'].includes(req.url??'')){
        try{
          const lease=JSON.parse(String(req.headers['x-eas-capability']??'')) as CapabilityLease
          const before=capabilitySessions.authenticate(lease),sid=before.agentSessionId
          if(sid&&botSessionParked(sid))await waitBotSession(sid,BOT_REMOUNT_MS) // 窗格正好在换：同 /capability/rpc，等一等再认
          const key=sid?botSessionKey(sid):undefined
          if(!sid||!key||agentSessionOwner(sid)!=='bot')throw Error('Bot plugin lease is not current')
          const request=botSessionRequest(sid),caller=captureSpendCaller({...before,botConversation:key})
          const body=JSON.parse(await readBody(req)) as Parameters<typeof pluginRpcFromShim>[0]
          const name=typeof body.plugin==='string'?body.plugin:''
          const tool=String((body.params as {name?:unknown}|undefined)?.name??'')
          const rpc=req.url==='/plugin/scoped/rpc',calling=rpc&&body.method==='tools/call'
          const check=()=>{
            const pane=botSessionPane(sid) // 换过视图就不是起会话时的那个窗格了，面板开在哪、清单挂在哪都看它
            const ctx={...capabilitySessions.authenticate(lease),...(pane?{agentLeafId:pane.leafId,agentNodeId:pane.nodeId}:{})}
            const scoped=scopeBotPlugin(ctx,botSessionKey(sid),lease.id,name,body.shimId,mcpEnabled&&pluginIdEnabled('eas:'+name))
            if(!scoped||ctx.agentSessionId!==sid||calling&&(!request||request!==botSessionRequest(sid)))throw Error('Bot plugin lease is not current')
            return scoped
          }
          const {shimId,caller:identity}=check()
          if(!rpc){
            if(req.url==='/plugin/scoped/bye')pluginBye(shimId)
            else pluginHeartbeat(shimId)
            return send(200,{ok:true})
          }
          if(calling){
            if(tool.startsWith('room_')||!botPluginToolAllowed(true,tool)||workbenchToolNames().has(tool))throw Error('This tool belongs to the workbench, not a Bot business plugin')
            const paused=cardPauseRefusal(sid,'plugin',name)
            if(paused)return send(200,{ok:true,result:{content:[{type:'text',text:paused}],isError:true}})
          }
          const binding=()=>{
            const live=check()
            if(calling&&cardPauseRefusal(sid,'plugin',name))throw Error('The Bot is waiting for the user')
            return live.caller
          }
          const result=await withCurrentBotPlugin(check,()=>pluginRpcFromShim(
            {plugin:name,shimId,project:identity.project,method:body.method,params:body.params,...(name==='timeline'?{timelineSession:sid}:{})},
            name==='execution-plan'?{identity,revalidate:binding}:undefined,caller,()=>{binding()},true))
          if(body.method==='tools/list'&&result.ok){
            const r=result.result as {tools?:{name:string}[]}|undefined
            if(r&&Array.isArray(r.tools))return send(200,{...result,result:{...r,tools:dropCollidingPluginTools(r.tools.filter(t=>!t.name.startsWith('room_')&&botPluginToolAllowed(true,t.name)),workbenchToolNames())}})
          }
          return send(200,body.method==='tools/call'&&result.ok?{...result,result:capPluginToolResult(result.result)}:result)
        }catch(error){return send(403,{ok:false,error:error instanceof Error?error.message:String(error)})}
      }
      // 第三方 ACP 会话（OpenCode 等，P2e）的业务插件 shim：同上面 Bot 那条，用本进程的能力租约，不用全局令牌（它们拿不到）。
      // 判据全在 agentChat/acp/pluginLease.ts（Bot 会话一律拒、只认这次真装上且在名单里的插件、每段复核）；这里只接真依赖
      if (req.method === 'POST' && ACP_LEASE_ROUTES.includes(req.url ?? '')) {
        const r = await handleAcpLeaseRoute(req.url ?? '', req.headers['x-eas-capability'], () => readBody(req), {
          authenticate: (lease) => capabilitySessions.authenticate(lease),
          owner: agentSessionOwner,
          pluginEnabled: (name) => mcpEnabled && pluginIdEnabled('eas:' + name),
          workbenchToolNames,
          cardPauseRefusal,
          captureCaller: captureSpendCaller,
          rpc: pluginRpcFromShim,
          heartbeat: pluginHeartbeat,
          bye: pluginBye
        })
        return send(r.status, r.body)
      }
      if (req.headers['x-eas-token'] !== token) return send(401, { ok: false, error: 'token 无效' })

      // eas-secret 包装命令取值。**这是明文离开主进程的第二条路**（第一条是 PTY env 注入），
      // 所以它不走 invokeRenderer —— 值一步都不进渲染层，直接主进程算完回给本机 shim。
      //
      // 门比注入还紧两档：
      //   · 要解锁态
      //   · 认 x-eas-secret-token（每个 PTY 一张，spawn 时发），据此判断这个终端被授权哪几组。
      //     **不能只认上面那个全局 token** —— 它每个终端都一样、还明文落在 mcp-endpoint.json 里，
      //     拿它当门等于没门：一个零密钥终端里的 npm postinstall 就能拿走整柜。
      if (req.method === 'POST' && req.url === '/secret-env') {
        const raw = await readBody(req)
        const sel = JSON.parse(raw || '{}') as { group?: string; vars?: string[] }
        const r = secretsForRun(sel, {
          secretToken: String(req.headers['x-eas-secret-token'] ?? ''),
          mcpEnabled
        })
        return send(r.ok ? 200 : 400, r)
      }

      // statusline 回传：真实的订阅额度百分比与「和 /context 一致」的上下文占用，
      // **只在 statusline 的 stdin 里**（2026-08-18 实测：headless 事件流里没有
      // rate_limits / context_window）。转发脚本见 resources/agent-hooks/eas-statusline.mjs。
      //
      // 收到就原样广播给渲染层 —— 这里不做任何解释或换算，那是渲染层的事。
      // 额度是**账号级**的，不属于某个会话，所以走全窗口广播而不是按 sessionId 定向。
      if (req.method === 'POST' && req.url === '/statusline') {
        const raw = await readBody(req)
        try {
          const j = JSON.parse(raw || '{}') as unknown
          for (const w of BrowserWindow.getAllWindows()) {
            if (!w.isDestroyed()) w.webContents.send('statusline:data', j)
          }
          // 同一份数据也喂给额度存储 —— 它要落盘 + 给右上角那个常驻 bar 用。
          // **不改上面那条广播**：对话工具栏那套还照旧走 statusline:data。
          // 放在循环**外**：ingest 跟窗口数量无关，一次回传只该记一次。
          // （原来写在循环体内：多开一个窗口就重复落盘一次，而一个窗口都没有时
          //   连一次都不记 —— 后者正是启动早期最容易丢数据的时刻。）
          ingestStatusline(j)
        } catch {
          /* 坏 JSON 忽略 —— 状态栏每次刷新都发，偶发一次坏包不值得报错 */
        }
        return send(200, { ok: true })
      }

      // 审批闭环的两个端点（会话内核 Task 7）：hook 脚本（外部 Node 进程，见
      // resources/agent-hooks/eas-pretooluse.mjs）POST /agent-approval/request 后**阻塞**
      // 等这里的响应——Claude Code 会等 hook 进程退出才继续，这正是审批卡片成立的前提。
      // 人工决定由渲染层经 IPC（agentChat:resolveApproval）写回来，把上面的等待唤醒（没有 HTTP 版，见下面那段注释）。
      // 挂起/超时/归一化的实际逻辑都在 approvalRoute.ts 里（可单测的纯部分已单测），
      // 这里只做「读 body → 调用 → 回 HTTP」的胶水，与 /secret-env 那段是同一个套路。
      //
      // 完整 payload（不只是 approvalId）原样传给 waitForApproval——它需要 tool_name/
      // tool_input/cwd 这些字段，通过 approvalRoute.ts 的 onApprovalRequest() 广播给
      // 订阅者（Task 8 的 session.ts），拼成审批卡片要显示的内容。这里不解构、不裁剪，
      // 只做 approvalIdOf 这一次早退校验（校验用的是同一份 payload，不影响后面的转发）。
      if (req.method === 'POST' && req.url === '/agent-approval/request') {
        const raw = await readBody(req)
        let payload: unknown
        try {
          payload = JSON.parse(raw || '{}')
        } catch {
          return send(400, { decision: 'deny', reason: 'hook 请求体解析失败' })
        }
        // 拿不到 approvalId 就没法登记等待者，直接兜底 deny——不能悬在这里不回应，
        // 那会让 Claude Code 的 hook 进程无限期卡住。（waitForApproval 内部也会做这个
        // 检查，这里提前做只是为了能回一个 400 而不是 200，属于 HTTP 层的状态码判断。）
        if (!approvalIdOf(payload)) return send(400, { decision: 'deny', reason: '请求缺少 tool_use_id' })
        const decision = await waitForApproval(payload)
        return send(200, decision)
      }

      // ── 自家插件的转发 shim（mcp/eas-plugin-shim.mjs）→ 宿主里的插件进程 ──
      // 同一把 token；RPC 本体在 pluginHost.ts。心跳/告别用来释放对进程的引用。
      if (req.method === 'POST' && req.url === '/plugin/rpc') {
        const body = JSON.parse((await readBody(req)) || '{}') as Parameters<typeof pluginRpcFromShim>[0]
        // room_ is exclusively main workbench authority, never a same-name plugin/server escape.
        if (body.method === 'tools/call' && String((body.params as { name?: unknown } | undefined)?.name ?? '').startsWith('room_'))
          return send(200, { ok: true, result: { isError: true, content: [{ type: 'text', text: 'forbidden' }] } })
        if (body.plugin === 'execution-plan') {
          try {
            const lease = body.planLease as CapabilityLease
            const identity = capabilitySessions.authenticate(lease)
            if(identity.botPlugins||identity.acpPlugins)return send(403,{ok:false,error:'Scoped plugin leases must use their own route'})
            const rpc = await pluginRpcFromShim(body, {
              identity,
              revalidate: () => capabilitySessions.authenticate(lease)
            })
            // 两边都保留：主线这次加的「同名工具摘掉」管 tools/list，这次加的大小闸管 tools/call
            if (body.method === 'tools/list' && rpc.ok) {
              const r = rpc.result as { tools?: { name: string }[] } | undefined
              if (r && Array.isArray(r.tools)) return send(200, { ...rpc, result: { ...r, tools: dropCollidingPluginTools(r.tools, new Set()) } })
            }
            // 同下面那道大小闸：执行清单的计划本来就进不到 32KB（20 步 × 标题 160 + 判据 500），
            // 这里只是不让它成为唯一一条绕过闸门的 AI 路径
            if (body.method === 'tools/call' && rpc.ok) return send(200, { ...rpc, result: capPluginToolResult(rpc.result) })
            return send(200, rpc)
          } catch (error) {
            return send(200, { ok: false, code: -32603, error: error instanceof Error ? error.message : String(error) })
          }
        }
        // 其余插件：会话租约只用来认出「是哪个对话节点在调」（自动打开面板时放到它所在的 Frame）。
        // 认不出就当没有 —— 不拒绝调用，也不信任工具参数里自报的身份。
        let caller: CapabilityContext | undefined
        try { if (body.callerLease) caller = captureSpendCaller(capabilitySessions.authenticate(body.callerLease as CapabilityLease)) } catch { caller = undefined }
        if(caller?.botPlugins||caller?.acpPlugins)return send(403,{ok:false,error:'Scoped plugin leases must use their own route'})
        // 征询卡摆出后到用户回应前：插件工具同样拒（顺带挡住「摆卡后直接调付费插件工具」）。认不出 caller 的调用不在任何对话里，不受影响
        if (body.method === 'tools/call') {
          const paused = cardPauseRefusal(caller?.agentSessionId, 'plugin', String(body.plugin))
          if (paused) return send(200, { ok: true, result: { content: [{ type: 'text', text: paused }], isError: true } })
        }
        const rpc = await pluginRpcFromShim(body, undefined, caller, caller && body.callerLease ? () => { capabilitySessions.authenticate(body.callerLease!) } : undefined)
        // 同名摘掉：插件自己的工具里和宿主工具同名的不给 AI 看 —— 会被当成宿主那个（冒充 request_secret 之类）。
        // 专线收窄后工具很少，更容易混；P2 多插件接入时一律摘（spec 7.2），不再只在专线时做 —— 任何带有效会话租约的调用方都做
        if (caller && body.method === 'tools/list' && rpc.ok) {
          const r = rpc.result as { tools?: { name: string }[] } | undefined
          if (r && Array.isArray(r.tools)) return send(200, { ...rpc, result: { ...r, tools: dropCollidingPluginTools(r.tools, workbenchToolNames()) } })
        }
        // 两边都保留：主线这次加的「认不出 caller 时也摘同名工具」管 tools/list，这次加的大小闸管 tools/call
        if (!caller && body.method === 'tools/list' && rpc.ok) {
          const r = rpc.result as { tools?: { name: string }[] } | undefined
          if (r && Array.isArray(r.tools)) return send(200, { ...rpc, result: { ...r, tools: dropCollidingPluginTools(r.tools, new Set()) } })
        }
        // 返回大小闸（2026-11-13）：**只在这条 AI 的路上**截，面板那条（pluginHost.panelRpc）一个字不能截 ——
        // 面板取的是要渲染的数据（base64 图块之类），截了面板直接坏掉。见 shared/pluginToolResultCap.ts 的头注。
        if (body.method === 'tools/call' && rpc.ok) return send(200, { ...rpc, result: capPluginToolResult(rpc.result) })
        return send(200, rpc)
      }
      if (req.method === 'POST' && req.url === '/plugin/heartbeat') {
        const body = JSON.parse((await readBody(req)) || '{}') as { shimId?: string }
        pluginHeartbeat(String(body.shimId ?? ''))
        return send(200, { ok: true })
      }
      if (req.method === 'POST' && req.url === '/plugin/bye') {
        const body = JSON.parse((await readBody(req)) || '{}') as { shimId?: string }
        pluginBye(String(body.shimId ?? ''))
        return send(200, { ok: true })
      }
      // **这里没有 /agent-approval/resolve，是故意的（2026-10-12 安全评估）。**
      // 审批的「决定」只能由渲染层经 IPC（agentChat:resolveApproval，guardedHandle 只认工作台主 frame）写回。
      // 原来这里有一条 HTTP 版，只认全局令牌 + approvalId —— 而全局令牌注入到每个 CLI 子进程的环境变量里，
      // approvalId 就是 CLI 的 tool_use_id（写在它自己的会话文件里）。被提示注入的 agent 可以拿这两样给自己的
      // 待审批请求回 allow，等于审批形同虚设。那条路又没有任何正当调用方（渲染层从来没用过它），所以直接删掉。
      // 不要加回来；要给审批加新入口，必须是「CLI 子进程拿不到的凭证」。

      if (req.method !== 'POST' || req.url !== '/invoke')
        return send(404, { ok: false, error: '未知路径' })

      const raw = await readBody(req)
      const { tool, args, ctx } = JSON.parse(raw || '{}') as {
        tool: string
        args?: unknown
        /** 调用方自报的上下文：**不可信**，下面经 legacyInvokeCtx 只留 shim 会发的三个字段 */
        ctx?: unknown
      }
      if (!tool || typeof tool !== 'string') return send(400, { ok: false, error: '缺少 tool' })
      if (tool.startsWith('room_')) return send(400, { ok: false, error: 'not-managed' })
      // 定时任务工具只走受管会话的租约通道（身份来自租约，在主进程执行）。这条老入口认的是全局令牌、没有会话身份，明确拒绝
      if (tool.startsWith('schedule_')) return send(400, { ok: false, error: '定时任务工具只在 TAVO 管理的 AI 对话里可用' }) // i18n-allow: 回给 AI 的错误
      // 助理记忆工具同理：身份只来自租约，老入口一律拒
      if (MEMORY_TOOLS.has(tool)) return send(400, { ok: false, error: '记忆工具只在 TAVO 的个人助理和项目 Bot 对话里可用' }) // i18n-allow: 回给 AI 的错误
      // 所有 assistant_ 前缀的工具（保存文件 / 读画布 / 读对话 / 以后的代发）都只走租约通道，老入口一律拒
      if (tool.startsWith('assistant_')) return send(400, { ok: false, error: '助理工具只在 TAVO 的个人助理对话里可用' }) // i18n-allow: 回给 AI 的错误
      // team_read（团队空间只读）名字不带 assistant_ 前缀，单独拒：同样只走租约通道
      if (tool === 'team_read') return send(400, { ok: false, error: '助理工具只在 TAVO 的个人助理对话里可用' }) // i18n-allow: 回给 AI 的错误
      // 同上：知识库的主进程工具也只走租约通道，老入口不认
      if (MAIN_WIKI_TOOLS.has(tool)) return send(400, { ok: false, error: '知识库工具只在 TAVO 管理的 AI 对话里可用' }) // i18n-allow: 回给 AI 的错误
      // 全局令牌在每个 CLI 子进程的 env 里，凭它不能声明宿主身份（hostTrigger）或冒充别的会话（agentSessionId）——
      // 原样透传 ctx 时，被注入的 agent 一条 curl 就能免确认派活、替上级验收（2026-10-21 审查 B1，见 legacyInvokeCtx.ts）。
      // 会话身份只走租约入口（/capability/rpc）；验收实例（EAS_VERIFY=1 且未打包）多放三个节点 / 会话字段给 verify-*.mjs 模拟用
      const r = await invokeRenderer(tool, args ?? {}, legacyInvokeCtx(ctx, { verify: process.env.EAS_VERIFY === '1' && !app.isPackaged }))
      send(r.ok ? 200 : 400, r)
    } catch (e) {
      send(500, { ok: false, error: e instanceof Error ? e.message : String(e) })
    }
  })

  server.listen(0, '127.0.0.1', () => {
    const addr = server?.address()
    port = typeof addr === 'object' && addr ? addr.port : 0
    // 端口/token 落盘，供外部（如手动配置 MCP）读取；权限 600
    try {
      const f = path.join(app.getPath('userData'), 'mcp-endpoint.json')
      fs.writeFileSync(f, JSON.stringify({ port, token }), { mode: 0o600 })
    } catch (e) {
      console.error('[mcp] 写 endpoint 文件失败', e)
    }
    setupAgents()
    console.log('[mcp] bridge listening on 127.0.0.1:' + port)
  })

  app.on('will-quit', () => {
    server?.close()
    server = null
  })
}
