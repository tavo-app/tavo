import {onConfirmedQuit} from '../runtime/quitBoundary.ts'
import { tm } from '../../shared/i18n/current.ts'
import {supportsJevDecisionsV2,jevAutomationAllowed} from '../pluginConnections/jevProtocol.ts'
import {pauseJevSafely} from '../pluginConnections/jevPause.ts'
import {createJevRecovery} from '../pluginConnections/jevRecovery.ts'
import {withJevAutomation} from '../pluginConnections/jevAutomation.ts'
import {approveJevDecision} from '../pluginConnections/jevDecisionConsent.ts'
import {runJevJudge,jevAvailabilityOf,type JevPanelState} from '../pluginConnections/jevInplaceJudge.ts'
import {isolatedApplicationHome,applicationHome} from '../appHome.ts'
import { capturePluginActivity } from '../usage/activityCapture.ts'
import {jevTimelineReady} from '../pluginConnections/jevTimeline.ts'
import {activateDeferredConfiguration} from '../pluginConnections/deferredConfiguration.ts'
import {startupConfiguration} from '../pluginConnections/configurationStartup.ts'
import { connectPluginConfiguration, connectPluginBearer, canRestoreJevConfiguration, markJevConfigurationVerified, clearPluginConfiguration, forgetJevRecovery } from './pluginConfiguration'
import { getPluginAuthorization } from './pluginAuthorization'
import { RemotePluginClient } from '../pluginConnections/remoteClient.ts'
import { createPluginNetwork } from '../pluginConnections/pluginNetwork.ts'
import { guardedHandle, guardedOn } from '../ipcGuard'
import {createToolActivity} from '../runtime/toolActivity.ts'
import { runtimeStateStore } from '../runtime/persistentState.ts'
import { createManualStopLatch } from '../runtime/manualStop.ts'
import { stopHost } from '../runtime/stopHost.ts'
import { projectServiceOwners, canStopHostRefs } from '../runtime/serviceProjection.ts'
import type { RuntimeObservedService } from '../../shared/runtimeResources.ts'
import { watchPluginFiles } from './pluginLifecycle.ts'
import { initPluginEvents, eventPanel, eventProjects, invalidatePluginEvents, eventGrantFile, eventGrantEpoch } from './pluginEventHost.ts'
import { markPluginTurnRecorded, observePluginPlanMilestone } from './pluginEvents.ts'
import { MilestoneTracker, planMilestoneVersionReady } from '../../shared/planMilestones.ts'
import { currentLangValue } from '../../shared/i18n/current.ts'
// 插件面板的**宿主**：起插件进程（一个插件一个，面板与会话共用）、取面板 HTML、
// 面板桥的主进程半边、给转发 shim 的 RPC 入口、`eas-plugin://` 协议。
// 设计稿：docs/superpowers/specs/2026-09-05-插件面板宿主-design.md §H
//
// ── 进程模型 ──────────────────────────────────────────────────────────────
// hostRegistry 按插件名计数：面板打开 acquire('panel:<session>')，会话里的 shim 握手
// acquire('shim:<shimId>')；都释放后宽限 30s 再 kill。shim 靠心跳保活（45s 没心跳当它没了），
// 不依赖会话内部实现（核对结论 §八.4）。
//
// ── 安全 ──────────────────────────────────────────────────────────────────
// · 插件进程 env 里**没有** EAS_TERM_TOKEN：它要画布能力只能经面板桥的 eas/canvas.call，
//   那条路走 mcpHandler 同一执行体与路径白名单
// · 面板 HTML 走 eas-plugin://<panelSession>/，CSP 用响应头（panelHtml.ts）
// · 面板只能调**本插件** server 的工具；resources/read 只许 ui://
import { app, protocol, webContents, BrowserWindow, dialog, session, clipboard, shell } from 'electron'
import { clipboardTextOf, revealPathOf } from '../../shared/panelHostActions.ts'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { HostRegistry } from './hostRegistry.ts'
import { startManagedSession } from '../runtime/sessionStartup.ts'
import { BuiltinCapabilityHost, type BuiltinHosted } from '../builtinCapabilityHost.ts'
import { McpClient, type McpToolDef } from './mcpClient.ts'
import { panelCspWithOrigin, preparePanelHtml } from './panelHtml.ts'
import { recipients } from './panelFanout.ts'
import { findPlugin, onPluginDisabled, pluginIdEnabled } from './plugins'
import { emitPluginChanged, invalidatePluginConfiguration } from './pluginChangeHub.ts'
import { panelCanvasCapabilities, panelMayCallCanvas, type PanelSurfaceContext } from '../../shared/pluginPanelSurface.ts'
import { resolveCommand } from '../nodeBin.ts'
import { PROBE_ENV } from '../probeEnv'
import { APPS_PROTOCOL_VERSION, CANVAS_CALL_ALLOWLIST, JSONRPC_INVALID_PARAMS, JSONRPC_METHOD_NOT_FOUND } from '../../shared/pluginProtocol.ts'
import { JSONRPC_PHONE_PAY_REQUIRED, PHONE_PANEL_IDLE_MS, PHONE_PANEL_MAX_PER_DEVICE, PHONE_PANEL_QUEUE_MAX, phonePanelDeclared, phonePanelIcon, phonePanelInitializeResult, phonePanelMethodAllowed, phonePanelMethodIgnored, phonePanelViewOf } from '../../shared/phonePanel.ts'
import { panelDataImmutable, panelDataRelPath, phonePanelDataBase } from '../../shared/panelDataUrl.ts'
import { IMMUTABLE_MAX_AGE } from '../phone/assetRoute.ts'
import { sweepTick, type SweepClock } from './shimSweep.ts'
import { rewritePanelDataUrls } from '../../shared/panelDataRewrite.ts'
import { resolvePanelDataFile } from './panelDataFile.ts'
import { localeOf } from '../../shared/i18n/index.ts'
import { toolSpends } from '../../shared/pluginSpends.ts'
import type { PluginInfo } from '../../shared/types'
import { guardDir, guardPath } from '../fileAccess/fsGuard.ts'
import { timelineRuntime, timelineGuidance } from './timelineRuntime.ts'
import { projectRootOf } from '../../shared/roleWorktree.ts'
import { projectToolParams, resolveProjectRoot } from './pluginProjectMeta.ts'
import { autoOpenPanelOf, autoOpenDecision, explicitPanelOf, AUTO_OPEN_SETTLE_MS, type AutoOpenRequest } from './pluginAutoOpen.ts'
import { guideShim } from './pluginGuides.ts'
import type { CapabilityContext, CapabilityLease } from '../capabilitySessions.ts'
import { declarePrivilegedScheme } from '../privilegedSchemes'
import { authorizePlanCall, allowedPlanPanelMethod, planShimMayCall, preparePlanPanelParams, preparePlanToolParams } from '../executionPlan/executionPlanAuthorization.ts'
import { showPluginCard } from './pluginCardHook.ts'
import { withPluginCallSignal } from './pluginCallSignal.ts'
import { captureSpendCaller, paymentBlockFor, SpendBlockedError } from '../secrets/spendGate.ts'
import { activePlanTurn, notePlanReceipt, publishPlanEvent } from '../agentChat/executionPlanTurns.ts'
import { t, currentLang } from '../i18n.ts'
import { localizePlugin } from './pluginManifest.ts'
import { runDrop, createDropRegistry, panelDropGate, type DropFileResult, type PanelDropRefusal } from './pluginDrop.ts'
import os from 'node:os'

export const PLUGIN_SCHEME = 'eas-plugin'
const manualStops=createManualStopLatch({load:()=>runtimeStateStore.read().stoppedPlugins,save:stoppedPlugins=>runtimeStateStore.write({...runtimeStateStore.read(),stoppedPlugins})})

interface Hosted {
  startedAt: number
  kind: 'plugin'
  name: string
  info: PluginInfo
  client: McpClient | RemotePluginClient
  /** Process exit for stdio, local connection shutdown for remote (not upstream cancellation). */
  stopped: Promise<void>
  tools: McpToolDef[]
  configurationActive?: boolean
  configurationConnecting?: boolean
  stopWatching?: () => void
  ready: Promise<void>
}

export interface PanelCtx extends PanelSurfaceContext {
  nodeId: string
  frameId: string
  projectId: string | null
  cwd: string
}

interface Panel {
  session: string
  pluginName: string
  panelId: string
  ctx: PanelCtx
  /** 停靠在哪条 AI 对话的侧面板里（渲染层报的 leafId，P2）：autoOpenAfterCall 据此判「已开在调用者对话里」。
   *  故意不放进 ctx——ctx 会作为 `_meta.eas.context` 交给插件，这是宿主内部身份 */
  dockLeafId?: string
  /** 打开它的渲染进程，通知往这里发。**手机面板没有渲染进程**（surface `'phone'`，宿主是手机网页上的壳页）→ null，
   *  通知改为攒进 `phone.queue` 等 `panelPoll` 取走（notifyPanel） */
  webContentsId: number | null
  /** 手机面板（2026-11-11，P1）：哪台配过对的设备在看、攒着的通知、最后一次轮询的时刻（当心跳用，见 sweepPhonePanels） */
  phone?: { deviceId: string; queue: { method: string; params: unknown }[]; lastPoll: number; /** 上次经 panelChatSend 发进对话的时刻（限频，P2） */ lastSend?: number; /** 这块面板的付费授权到期时刻（P4：用户在手机上输过操作口令；只属于这一块面板、这一台设备） */ spendUntil?: number }
  html: string
  stale?: boolean
  headers: Record<string, string>
}

/** 谁开的这块面板。手机那侧没有 webContents，也不该假装有一个（给个假 id 会让通知静默发到别人家窗口） */
type PanelClient = { kind: 'renderer'; wcId: number } | { kind: 'phone'; deviceId: string }

interface Shim {
  pluginName: string
  lastBeat: number
}

const SHIM_STALE_MS = 45_000
const GRACE_MS = 30_000

/** 画布工具的执行入口，由 index.ts 在注册时注入（mcpBridge 的 invokeRenderer）——
 *  这里不 import mcpBridge，否则和它 import 本模块成环 */
let invokeCanvas: ((tool: string, args: unknown, ctx: { project?: string }) => Promise<{ ok: boolean; data?: unknown; error?: string }>) | null = null

const registry = new HostRegistry<Hosted | BuiltinHosted>({
  graceMs: GRACE_MS,
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as NodeJS.Timeout),
  onIdle: (name, h) => {
    console.log(`[plugin] ${name} 没人用了，回收进程`)
    if (h.kind === 'builtin') h.close()
    else { h.stopWatching?.(); h.client.close() }
  }
})
/** Main-only binding API, not exposed through plugin RPC or renderer IPC. */
export const builtinCapabilityHost = new BuiltinCapabilityHost<Hosted>(registry)

const panels = new Map<string, Panel>()
let jevSuggestionsPending=0
// 执行清单里程碑（立项 / 50% / 90% / 完成）：每次清单工具回执后算「新到了哪个点」，推给时间线（见 shared/planMilestones.ts）
const planMilestones = new MilestoneTracker()
/** 时间线 1.1.0 起才认 events/plan-milestone；老版本收到会报未知方法 */
const planMilestoneReady = (version?: string): boolean => planMilestoneVersionReady(version)
const shims = new Map<string, Shim>()
const toolActivity=createToolActivity(()=>performance.now())
export const installPluginAdmission=toolActivity.setAdmission
export const observedPluginTasks=toolActivity.list
export const cancelPluginTask=toolActivity.cancel

/** 某个插件的数据目录（userData/plugin-data/<名>/）。宿主负责建，插件只管用。 */
function pluginDataDir(name: string): string {
  const d = path.join(app.getPath('userData'), 'plugin-data', name)
  try {
    fs.mkdirSync(d, { recursive: true })
  } catch {
    /* 建不出来插件那边会自己退回临时目录 */
  }
  return d
}

function spawnHosted(info: PluginInfo): Hosted {
  let client: McpClient | RemotePluginClient
  let stopped: Promise<void>
  if(info.remote){
    const authorization=info.remote.auth==='oauth'?getPluginAuthorization(info).connect():info.remote.auth==='bearer'?connectPluginBearer(info,createPluginNetwork(info.remote.approvedOrigins,session.defaultSession)):undefined
    const remoteClient=new RemotePluginClient({url:info.remote.url,approvedOrigins:info.remote.approvedOrigins,version:app.getVersion(),fetch:authorization?.fetch??createPluginNetwork(info.remote.approvedOrigins,session.defaultSession)})
    client=remoteClient
    stopped=remoteClient.connectionClosed
    if(authorization){
      const revoke=()=>{void remoteClient.close()}
      authorization.signal.addEventListener('abort',revoke,{once:true})
      if(authorization.signal.aborted)revoke()
      void stopped.then(()=>{authorization.signal.removeEventListener('abort',revoke);authorization.close()})
    }
  } else {
  if (!info.mcp) throw new Error(tm('errPlugin.host.e01',{name:info.name}))
  // 裸 `node` 在 Dock 启动的 app 里 spawn 不到（PATH 贫瘠）—— 2026-09-05 正式版事故。
  // 解析走 nodeBin.ts（和 MCP shim 同一份规则）；PATH 用探过登录 shell 的 PROBE_ENV。
  const run = resolveCommand(info.mcp.command, info.mcp.args)
  const env: Record<string, string> = {
    PATH: PROBE_ENV.PATH ?? process.env.PATH ?? '',
    HOME: isolatedApplicationHome() ?? process.env.HOME ?? '',
    ...(process.platform === 'win32' && process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}),
    ...(run.env ?? {}),
    // 插件要往 userData 下写东西时的落点（今天只有「电脑视野」的截图用）。
    // 由宿主给，插件自己不该去猜 userData 在哪。
    EAS_PLUGIN_DATA: pluginDataDir(info.name),
    EAS_COMPUTER_SHOTS: path.join(pluginDataDir(info.name), 'shots'),
    ...info.mcp.env,
    EAS_EVENT_GRANTS_FILE: eventGrantFile(),
    EAS_EVENT_PLUGIN_NAME: info.name
  }
  const configuration=startupConfiguration(info.config,()=>connectPluginConfiguration(info))
  try{
    if(configuration)env.EAS_PLUGIN_CONFIG=configuration.environment
    client = new McpClient({ name: info.name, command: run.command, args: run.args, env, cwd: info.mcp.cwd, suppressStderr:!!info.config })
  }catch(error){configuration?.close();throw error}
  finally{delete env.EAS_PLUGIN_CONFIG;if(configuration)configuration.environment=''}
  stopped=client.exited
  if(configuration){
    const revoke=()=>{client.close()}
    configuration.signal.addEventListener('abort',revoke,{once:true})
    if(configuration.signal.aborted)revoke()
    void stopped.then(()=>{configuration.signal.removeEventListener('abort',revoke);configuration.close()})
  }
  }
  const hosted: Hosted = { startedAt: performance.now(), kind: 'plugin', name: info.name, info, client, stopped, tools: [], ready: Promise.resolve() }
  hosted.ready = (async () => {
    await client.initialize(app.getVersion())
    if(supportsJevDecisionsV2(info)&&info.config?.startup==='deferred'){
      const recovery=createJevRecovery({stop:()=>{client.close()},restore:async()=>{
      let lease:ReturnType<typeof connectPluginConfiguration>|undefined
      try{
        lease=connectPluginConfiguration(info)
        if(canRestoreJevConfiguration(info,lease.environment)){
          await activateDeferredConfiguration({mode:'restore',connect:()=>lease!,request:(method,params)=>client.request(method,params,30000),valid:()=>client.alive&&findPlugin(info.id)?.enabled!==false&&findPlugin(info.id)?.root===info.root,stop:()=>{client.close()},stopped})
          hosted.configurationActive=true
          lease=undefined // activator owns the lease until process exit
        }
      }catch{/* Unconfigured/locked stays disconnected; never read raw error into the UI. */}
      finally{if(lease){lease.environment='';lease.close()}}
      }})
      void stopped.then(()=>recovery.revoke())
      await recovery.recover()
    }
    hosted.tools = await client.listTools()
  })()
  hosted.ready.catch((e) => console.error(`[plugin] ${info.name} 握手失败`, info.config?'配置插件握手失败（原始诊断已隐藏）':e))
  const onEnded = () => {
    hosted.stopWatching?.()
    if (registry.get(info.name) !== hosted) return
    registry.drop(info.name, hosted)
    // 进程没了，挂在它上面的面板要知道（渲染层显示「插件进程退出」并给重开）
    for (const p of panels.values()) if (p.pluginName === info.name) notifyPanel(p, 'ui/resource-teardown', { reason: info.remote ? 'connection-closed' : 'process-exit' })
  }
  if(client instanceof RemotePluginClient)client.onClose=onEnded
  else client.onExit=onEnded
  client.onNotification = (method, params) => {
    if (registry.get(info.name) !== hosted) return
    // server 主动通知（如 notifications/resources/updated）→ 转给这个插件的所有面板
    for (const p of panels.values()) if (p.pluginName === info.name) notifyPanel(p, method, params)
  }
  // 文件被换了：停掉旧进程、面板标 stale，同时广播 updated（P2，spec 7.8）——接着它的对话重发状态，渲染层页签重拉清单。
  // id 用清单里的完整 id（eas:<name>），跟会话 rec.pluginIds 的写法一致
  try { hosted.stopWatching = watchPluginFiles(info.root, () => { retirePlugin(hosted, 'plugin-files-changed'); emitPluginChanged({ id: info.id, kind: 'updated' }) }) }
  catch (e) { client.close(); throw e }
  return hosted
}

function retirePlugin(h: Hosted, reason: string): void {
  if (registry.get(h.name) !== h) return
  invalidatePluginEvents(h.name)
  registry.drop(h.name, h)
  h.stopWatching?.()
  for (const p of panels.values()) if (p.pluginName === h.name) {
    p.stale = true
    notifyPanel(p, 'ui/resource-teardown', { reason })
  }
  for (const [id, shim] of shims) if (shim.pluginName === h.name) { shims.delete(id); console.log(`[plugin] 注销连接 ${h.name}/${id}：插件停用（${reason}）`) }
  h.client.close()
}


/** 插件服务器进程的首版启动预留：一个 node 进程 + 握手。不是实测峰值，不是硬上限。 */
const PLUGIN_START_COST = { cpu: 5, memoryBytes: 256 * 1024 ** 2 }
/** 并发面板 / shim 合并启动，所有 ref 仍由 HostRegistry 管理。 */
const startingPlugins = new Map<string, Promise<void>>()
const packageMutations = new Set<string>()

const PLAN_CARD_METHODS = new Set(['host/card-history','host/card-read', 'host/card-accept', 'host/card-complete', 'host/card-terminate'])
/** Main-only bridge. Never exposed through the model shim or panel RPC. */
export async function requestExecutionPlanCard(method: string, trusted: { root: string; ownerKey: string }, args: Record<string, unknown> = {}): Promise<unknown> {
  if (!PLAN_CARD_METHODS.has(method)) throw Error('未知执行清单卡片方法')
  const info = findPlugin('eas:execution-plan')
  if (!info || info.name !== 'execution-plan' || !pluginIdEnabled(info.id)) throw Error('执行清单插件未启用或已卸载')
  const checked = guardDir(projectRootOf(trusted.root))
  if (!checked.ok) throw Error(checked.error)
  const target = guardPath(path.join(checked.path, '.eas', 'execution-plans.json'))
  if (!target.ok) throw Error(target.error)
  if (method === 'host/card-history' && !fs.existsSync(target.path)) return {items:[],next:null}
  if (method === 'host/card-read' && !fs.existsSync(target.path)) return null
  if (!/^(node|session):[^:]+$/.test(trusted.ownerKey)) throw Error('执行清单归属无效')
  const ref = `card:${crypto.randomUUID()}`
  try {
    const h = await acquire(info, ref)
    if (!pluginIdEnabled(info.id) || findPlugin(info.id)?.root !== info.root || registry.get(info.name) !== h) throw Error('执行清单插件已关闭或替换')
    const result = await h.client.request(method, { ...args, _meta: { eas: { context: { cwd: checked.path, ownerKey: trusted.ownerKey } } } }, 30_000)
    if (!pluginIdEnabled(info.id) || findPlugin(info.id)?.root !== info.root || registry.get(info.name) !== h) throw Error('执行清单插件已关闭或替换')
    return result
  } finally { registry.release(info.name, ref) }
}

async function acquire(info: PluginInfo, ref: string): Promise<Hosted> {
  if(packageMutations.has(info.name))throw Error(tm('errPlugin.host.e02'))
  if (info.config && info.remote && info.remote.auth!=='bearer') throw Error(tm('errPlugin.host.e03'))
  const previous=registry.get(info.name)
  if(previous?.kind==='plugin'&&previous.info.root!==info.root)retirePlugin(previous,'plugin-replaced')
  if(manualStops.stamp(info.name)!==null)throw new Error(tm('errPlugin.host.e04'))
  if (!registry.get(info.name)) {
    let starting = startingPlugins.get(info.name)
    if (!starting) {
      starting = startManagedSession<void>({
        id: 'plugin-start:' + info.name, windowId: null, name: tm('errCore.rt.pluginStart', { name: info.displayName }), immediate: true, projectId: null, cost: PLUGIN_START_COST,
        start: async signal => {
          if (signal.aborted) throw new Error(tm('errPlugin.host.e05'))
          if(packageMutations.has(info.name))throw Error(tm('errPlugin.host.e02'))
          if (manualStops.stamp(info.name) !== null) throw new Error(tm('errPlugin.host.e04'))
          const started = registry.acquire(info.name, ref, () => spawnHosted(info))
          return { value: undefined, completed: started.kind === 'plugin' ? started.stopped : Promise.resolve() }
        }
      }).finally(() => { if (startingPlugins.get(info.name) === starting) startingPlugins.delete(info.name) })
      startingPlugins.set(info.name, starting)
    }
    await starting
  }
  // 准入回调里已经 spawn 过；这里只登记 ref。进程若在这一瞬间已死（onExit→drop），不能绕过准入再起一个。
  const h = registry.acquire(info.name, ref, () => { throw new Error(tm('errPlugin.host.e06',{name:info.name})) })
  if (h.kind !== 'plugin') throw new Error(tm('errPlugin.host.e07'))
  await h.ready
  if (!h.client.alive) throw new Error(tm('errPlugin.host.e06',{name:info.name}))
  return h
}

function notifyPanel(p: Panel, method: string, params: unknown): void {
  // 手机面板：没有渲染进程可推，攒进队列等 panelPoll 取（队列满了丢最旧的——面板该靠 tools/call 自己兜底，不靠通知补历史）
  if (p.phone) {
    p.phone.queue.push({ method, params })
    if (p.phone.queue.length > PHONE_PANEL_QUEUE_MAX) p.phone.queue.splice(0, p.phone.queue.length - PHONE_PANEL_QUEUE_MAX)
    return
  }
  if (p.webContentsId == null) return
  const wc = webContents.fromId(p.webContentsId)
  if (!wc || wc.isDestroyed()) return
  wc.send('plugin:panelNotify', { panelSession: p.session, method, params })
}

/** 这块面板所属的渲染进程 id。**只有电脑上的面板有** —— 要开原生对话框 / 找宿主窗口的那几个方法
 *  本来就不在手机最小集里（shared/phonePanel.ts），这里把「可能没有」说明白，而不是让 null 悄悄流进 electron API。 */
function panelWcId(p: Panel): number {
  if (p.webContentsId == null) throw Error(tm('errPlugin.host.phoneNoWindow'))
  return p.webContentsId
}

/** 一次 tools/call 完成 → 这个插件的面板收到 tool-result。**调用者面板自己不收**（panelFanout.ts：
 *  否则 refresh → tools/call → 广播 → refresh 无限循环，2026-09-05 真机撞到）。模型那边调的传 null。 */
function broadcastToolResult(pluginName: string, name: string, args: unknown, result: unknown, excludeSession: string | null,originProject?:string): void {
  for (const p of recipients(panels.values(), pluginName, excludeSession)) if(!originProject||p.ctx.cwd===originProject) notifyPanel(p, 'ui/notifications/tool-result', { name, arguments: args, result })
}

/** 渲染层的「自动打开插件面板」入口，由 index.ts 注入（主窗口 webContents.send）—— 这里不 import island，避免成环 */
let requestAutoOpen: ((req: AutoOpenRequest) => void) | null = null
const autoOpenSent = new Map<string, number>()

/** 绑定了插件的对话调完工具：工具指名了某个面板，或清单里有 autoOpen 面板 → 请渲染层在调用方所在 Frame 打开 / 闪一下（pluginAutoOpen.ts） */
function autoOpenAfterCall(h: Hosted, toolName: string, project: unknown, caller: CapabilityContext | undefined, isError: boolean): void {
  if (!requestAutoOpen) return
  const info = h.info
  const explicit = explicitPanelOf(info.panels, h.tools, toolName), auto = autoOpenPanelOf(info.panels)
  if (!explicit && !auto) return
  const checked = guardDir(project)
  const root = checked.ok ? guardDir(projectRootOf(checked.path)) : checked
  const cwd = root.ok ? root.path : null
  const now = Date.now()
  // Bound to the originating leaf AND panel, never swallow a sibling chat's first request.
  const key = JSON.stringify([cwd, info.name, (explicit ?? auto)!.id, caller?.agentLeafId ?? null, caller?.agentLeafId ? null : caller?.agentNodeId ?? null])
  for (const [k, ts] of autoOpenSent) if (now - ts >= AUTO_OPEN_SETTLE_MS) autoOpenSent.delete(k)
  const openPanels = [...panels.values()].filter((p) => !p.stale).map((p) => ({ pluginName: p.pluginName, panelId: p.panelId, nodeId: p.ctx.nodeId, cwd: p.ctx.cwd, ...(p.dockLeafId ? { dockLeafId: p.dockLeafId } : {}) }))
  const d = autoOpenDecision({ pluginName: info.name, explicit, auto, project: cwd, ...(caller?.agentLeafId ? { callerLeafId: caller.agentLeafId } : {}), callerNodeId: caller?.agentNodeId, openPanels, lastSent: autoOpenSent.get(key), now, isError })
  if (!d) return
  autoOpenSent.set(key, now)
  requestAutoOpen({ pluginId: info.id, panelId: d.panel.id, project: cwd!, ...(d.action === 'flash' ? { flash: true } : {}), ...(caller?.agentNodeId ? { agentNodeId: caller.agentNodeId } : {}), ...(caller?.agentLeafId ? { agentLeafId: caller.agentLeafId } : {}),
    ...(caller?.botConversation?{botConversation:caller.botConversation,agentSessionId:caller.agentSessionId}:{}) })
}

/** 插件握手时自报的 instructions，限长 4000 字（只认本地 stdio 插件的 McpClient） */
function pluginInstructions(h: Hosted): string | undefined {
  const text = h.client instanceof McpClient ? h.client.instructions?.trim() : undefined
  return text ? text.slice(0, 4000) : undefined
}

function withEasMeta(params: unknown, ctx: { cwd: string; frameId?: string; nodeId?: string; projectId?: string | null }): Record<string, unknown> {
  const p = params && typeof params === 'object' ? { ...(params as Record<string, unknown>) } : {}
  const meta = p._meta && typeof p._meta === 'object' ? { ...(p._meta as Record<string, unknown>) } : {}
  meta.eas = { context: ctx }
  p._meta = meta
  return p
}

/** Timeline is a project writer: authorize at the host before handing cwd to stdio. */
function timelineParams(params: Record<string, unknown>, cwd: unknown): Record<string, unknown> {
  const checked = guardDir(cwd)
  if (!checked.ok) throw new Error(checked.error)
  const root = guardDir(projectRootOf(checked.path))
  if (!root.ok) throw new Error(root.error)
  const file = guardPath(path.join(root.path, '.eas', 'timeline.json'))
  if (!file.ok) throw new Error(file.error)
  const full = withEasMeta(params, { cwd: root.path }); (full._meta as Record<string, unknown>).projects = eventProjects('timeline'); return full
}

/** 声明了 permissions.project 的本地插件（2026-10-05 视频导演台）：AI 调工具时附上会话所在项目的根目录。
 *  同时间线插件：宿主先 guardDir（只认 projects.json 里的项目根），过不了就不给 cwd，由插件自己报「缺少项目上下文」。
 *  只给目录路径，不放宽任何写边界 —— 插件进程本来就没有 OS 沙箱，它写哪里由插件自己的代码约束（视频导演台只写 <项目>/video/）。
 *
 *  **「过不了就不给」要真的不给**（2026-10-08 导演台 D3）：以前这里 `return params`，而 params 里已经躺着
 *  shim 写进去的 `_meta.eas.context.cwd`（会话启动目录，没人校验）—— 等于校验不过反而把未校验的目录原样交了出去。
 *  现在宿主是 `_meta.eas` 的唯一写入者：带来的一律剥掉，校验过了才由宿主写（pluginProjectMeta.ts）。 */
function projectParams(params: Record<string, unknown>, project: unknown): Record<string, unknown> {
  return projectToolParams(params, project, guardDir, projectRootOf)
}

async function readEntry(h: Hosted, info: PluginInfo, entry: string): Promise<string> {
  if (entry.startsWith('ui://')) {
    const r = (await h.client.request('resources/read', { uri: entry })) as { contents?: { text?: string; mimeType?: string; uri?: string }[] } | undefined
    const c = r?.contents?.[0]
    if (!c || typeof c.text !== 'string') throw new Error(tm('errPlugin.host.e08',{entry}))
    if (c.mimeType && !c.mimeType.startsWith('text/html')) throw new Error(tm('errPlugin.host.e09',{entry,mimeType:c.mimeType}))
    return c.text
  }
  // 清单里已经校验过：只能是插件目录内的相对路径
  return fs.readFileSync(path.join(info.root, entry), 'utf8')
}

// ── 渲染层 IPC：面板 ────────────────────────────────────────────────────────
type PanelOpenResult =
  | { ok: true; panelSession: string; url: string; tools: McpToolDef[]; canvasAllow: string[]; title: string; version: string; media: boolean; drop: { ext: string[]; maxBytes: number }[] | null }
  | { ok: false; error: string }

/** 渲染层报的停靠 leafId：只收短字符串（它只拿来和会话租约里的 agentLeafId 比相等，不当路径、不进插件） */
function dockLeafOf(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 && v.length <= 200 ? v : undefined
}

async function panelOpen(client: PanelClient, args: { pluginId: string; panelId: string; ctx: PanelCtx; dockLeafId?: unknown }): Promise<PanelOpenResult> {
  const info = findPlugin(args.pluginId)
  if (!info || info.cli !== 'eas') return { ok: false, error: tm('errPlugin.host.e10') }
  if (args.ctx.surface === 'popup' && !pluginIdEnabled(info.id)) return {ok:false,error:tm('errPlugin.host.e11')}
  const panel = info.panels?.find((p) => p.id === args.panelId)
  if (!panel) return { ok: false, error: tm('errPlugin.host.e12',{displayName:info.displayName,panelId:args.panelId}) }
  // 声明了 permissions.project 的插件：面板所在目录当场过 guardDir，不是「先收下、调用时再说」。
  // ctx 是渲染层自报的 —— 不在项目列表里的目录不该拿到这个插件的面板（D3）。
  if (info.permissions?.project && !resolveProjectRoot(args.ctx?.cwd, guardDir, projectRootOf).ok) return { ok: false, error: tm('errPlugin.host.projectOnly', { displayName: info.displayName }) }
  const session = crypto.randomBytes(12).toString('hex')
  const ref = `panel:${session}`
  try {
    const h = await acquire(info, ref)
    // Installation/enablement can change while the plugin process starts.
    if (args.ctx.surface === 'popup' && (!pluginIdEnabled(info.id) || findPlugin(info.id)?.root !== info.root)) {
      registry.release(info.name, ref)
      return { ok: false, error: tm('errPlugin.host.e13') }
    }
    const html = await readEntry(h, info, panel.entry)
    // 第 3a 期：只有声明了 permissions.media 的本地面板才放开 media-src blob:（remote 在清单解析时就已丢弃，这里再兜一道）
    const media = !!info.permissions?.media && !info.remote
    const prep = preparePanelHtml(html, undefined, { media, drop: !!dropRulesOf(info), customTheme: !!panel.customTheme })
    if (!prep.ok) {
      registry.release(info.name, ref)
      return { ok: false, error: prep.why }
    }
    capturePluginActivity(info.name,'open')
    const dockLeafId = dockLeafOf(args.dockLeafId)
    panels.set(session, {
      session, pluginName: info.name, panelId: panel.id, ctx: args.ctx, ...(dockLeafId ? { dockLeafId } : {}),
      webContentsId: client.kind === 'renderer' ? client.wcId : null,
      ...(client.kind === 'phone' ? { phone: { deviceId: client.deviceId, queue: [], lastPoll: Date.now() } } : {}),
      html: prep.html, headers: prep.headers
    })
    return { ok: true, panelSession: session, url: `${PLUGIN_SCHEME}://${session}/`, tools: h.tools, canvasAllow: panelCanvasCapabilities(args.ctx, info.permissions?.canvas ?? []), title: localizePlugin(info, currentLang()).panels?.find((x) => x.id === panel.id)?.title ?? panel.title, version: app.getVersion(), media, drop: dropRulesOf(info) }
  } catch (e) {
    registry.release(info.name, ref)
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

function panelClose(session: string): void {
  const p = panels.get(session)
  if (!p) return
  dropJobs.get(session)?.abort()
  toolActivity.closeSource(`panel:${session}`)
  panels.delete(session)
  registry.release(p.pluginName, `panel:${session}`)
}

// ── 外部文件拖入（清单 drop，2026-10-12）────────────────────────────────────
// 渲染层投放区（PluginPanel）取到真实路径交过来；这里复制进 `<项目根>/<rule.dest>/`（pluginDrop.runDrop），
// 只把**项目内相对路径**经 eas/drop-progress / eas/drop 通知面板。面板（iframe）调不到这条 IPC，也永远拿不到真实路径。
// 护栏见 03b「外部文件拖入」。
const dropJobs = new Map<string, AbortController>()

/** 渲染层与握手只拿扩展名和上限，不给 dest；远程插件一律没有（清单解析时已丢，这里再兜一道） */
function dropRulesOf(info: PluginInfo): { ext: string[]; maxBytes: number }[] | null {
  if (info.remote || !info.drop?.length) return null
  return info.drop.map((r) => ({ ext: [...r.ext], maxBytes: r.maxBytes }))
}

/** 验收专用（只在 EAS_VERIFY=1 且未打包时生效，正式包恒不认）：EAS_VERIFY_DROP_FREE_BYTES 模拟磁盘剩余空间；EAS_VERIFY_DROP_CHUNK_DELAY_MS 放慢复制好测进度与取消 */
function dropVerifyNumber(name: string): number | undefined {
  const raw = process.env.EAS_VERIFY === '1' && !app.isPackaged ? process.env[name] : undefined
  const n = raw ? Number(raw) : NaN
  return Number.isFinite(n) && n >= 0 ? n : undefined
}
function dropFreeBytesOverride(): ((dir: string) => number) | undefined {
  const n = dropVerifyNumber('EAS_VERIFY_DROP_FREE_BYTES')
  return n === undefined ? undefined : () => n
}

type PanelDropResult = { ok: true; results: DropFileResult[]; cancelled: boolean } | { ok: false; code: PanelDropRefusal }

/** 一次性登记：preload 在真实（isTrusted）drop 时把那次的路径报上来；panelDrop 只收它的子集（03b「外部文件拖入」） */
const dropRegistry = createDropRegistry()

/** 凭证拒收的上下文，同对话附件（attachments/runtime.ts）：三个主目录 + 应用数据目录（原样与 realpath） */
function dropRefuseCtx(): { homes: string[]; platform: NodeJS.Platform; denyRoots: string[] } {
  const ud = app.getPath('userData')
  const roots = [ud]
  try { roots.push(fs.realpathSync.native(ud)) } catch { /* 还没建 */ }
  return { homes: [...new Set([os.homedir(), os.userInfo().homedir, applicationHome()])], platform: process.platform, denyRoots: [...new Set(roots)] }
}

async function panelDrop(senderId: number, args: { panelSession?: unknown; paths?: unknown }): Promise<PanelDropResult> {
  const p = typeof args?.panelSession === 'string' ? panels.get(args.panelSession) : undefined
  const info = p ? findPlugin('eas:' + p.pluginName) : undefined
  // 目标根 = 面板所在项目的根，过 guardDir（只认 projects.json 里的项目根）；过不了就不复制
  const root = p ? resolveProjectRoot(p.ctx.cwd, guardDir, projectRootOf) : null
  const gate = panelDropGate({ panel: p, senderId, rules: info?.drop ?? [], remote: !!info?.remote, rootOk: !!root?.ok, busy: !!p && dropJobs.has(p.session) })
  if (!gate.ok || !p || !info || !root?.ok) return { ok: false, code: gate.ok ? 'no-panel' : gate.code }
  const paths = Array.isArray(args.paths) ? args.paths.filter((x): x is string => typeof x === 'string') : []
  // 只收最近一次真实 drop 带来的路径（渲染层被注入脚本也喂不进别的路径）
  if (!dropRegistry.consume(senderId, paths, Date.now())) return { ok: false, code: 'not-registered' }
  const ac = new AbortController()
  dropJobs.set(p.session, ac)
  try {
    const r = await runDrop({
      paths,
      rules: info.drop ?? [],
      root: root.path,
      refuse: dropRefuseCtx(),
      signal: ac.signal,
      freeBytes: dropFreeBytesOverride(),
      chunkDelayMs: dropVerifyNumber('EAS_VERIFY_DROP_CHUNK_DELAY_MS'),
      onProgress: (pr) => notifyPanel(p, 'eas/drop-progress', pr)
    })
    notifyPanel(p, 'eas/drop', { files: r.results.flatMap((x) => (x.ok ? [x.path] : [])), results: r.results, cancelled: r.cancelled })
    return { ok: true, ...r }
  } finally {
    dropJobs.delete(p.session)
  }
}

/** `reinit`：这个错误重新 initialize 就能好（连接被注销 / 插件进程换过）。shim 认它自动重连并把这次调用重发一遍（2026-11-20） */
type RpcResult = { ok: true; result: unknown } | { ok: false; code: number; error: string; reinit?: true }

async function panelRpc(args: { panelSession: string; method: string; params: unknown }): Promise<RpcResult> {
  const p = panels.get(args.panelSession)
  if (!p || p.stale) return { ok: false, code: JSONRPC_INVALID_PARAMS, error: '面板已失效，请重新打开插件' }
  const h = registry.get(p.pluginName)
  if (!h || h.kind !== 'plugin' || !h.client.alive) return { ok: false, code: -32603, error: '插件进程不在' }
  const installed = findPlugin('eas:' + p.pluginName)
  if (!installed || installed.root !== h.info.root) {
    retirePlugin(h, 'plugin-removed-or-replaced')
    return { ok: false, code: -32603, error: '插件已卸载或替换，请重新打开' }
  }
  if (p.ctx.surface === 'popup' && !pluginIdEnabled(installed.id)) {
    panelClose(p.session)
    return {ok:false,code:JSONRPC_INVALID_PARAMS,error:'插件已关闭，弹窗面板已退出'}
  }
    const params = (args.params ?? {}) as Record<string, unknown>
  try {
    if (p.pluginName === 'execution-plan' && allowedPlanPanelMethod(args.method)) {
      if (!pluginIdEnabled(installed.id)) throw Error('执行清单插件已停用')
      const checked = guardDir(projectRootOf(p.ctx.cwd))
      if (!checked.ok) throw Error(checked.error)
      const target = guardPath(path.join(checked.path, '.eas', 'execution-plans.json'))
      if (!target.ok) throw Error(target.error)
      const result = await h.client.request(args.method, preparePlanPanelParams(params, checked.path), 30_000)
      if (p.stale || panels.get(p.session) !== p || registry.get(p.pluginName) !== h) throw Error('原执行清单面板已失效')
      if (['panel/accept', 'panel/update', 'panel/archive'].includes(args.method)) broadcastToolResult(p.pluginName, args.method, params, result, p.session)
      return { ok: true, result }
    }
    switch (args.method) {
      case 'panel/configuration': {
        if (!h.info.config) throw Error('插件没有连接设置')
        const observed = observedPluginServices(panelWcId(p)).find(service => service.id.startsWith('plugin:' + p.pluginName + ':'))
        if (!observed) throw Error('插件状态已改变')
        const stopped = await stopObservedPlugin(observed.id, panelWcId(p), async name => {
          // 验收专用（只在 EAS_VERIFY=1 且未打包时生效，正式包恒弹框）：原生确认框 CDP 点不了，EAS_VERIFY_PLUGIN_STOP=1 视为点了「停止」；停止、重启等其余流程照常走
          if (process.env.EAS_VERIFY === '1' && !app.isPackaged && process.env.EAS_VERIFY_PLUGIN_STOP === '1') return true
          const wc = webContents.fromId(panelWcId(p))
          const owner = wc ? BrowserWindow.fromWebContents(wc) : null
          if (!owner) return false
          const answer = await dialog.showMessageBox(owner, { type: 'question', title: t('dialogs.host.secureTitle'), message: t('dialogs.host.secureMsg', { name }), detail: t('dialogs.host.secureDetail'), buttons: [t('dialogs.cancel'), t('dialogs.host.secureBtn')], defaultId: 0, cancelId: 0 })
          return answer.response === 1
        })
        if (!stopped.ok) throw Error(stopped.reason)
        await h.stopped
        assertPluginPackageIdle(p.pluginName)
        return { ok: true, result: { pluginId: h.info.id } }
      }
      case 'panel/timeline-report': {
        if(p.pluginName!=='timeline')throw Error('仅时间线插件支持成果周报')
        if(params.week!==undefined&&params.week!==0&&params.week!==-1)throw Error('仅支持本周或上周')
        const authorized=timelineParams({week:params.week??0,projectIds:params.projectIds},p.ctx.cwd)
        const result=await h.client.request(args.method,authorized)
        if(p.stale||panels.get(p.session)!==p||registry.get(p.pluginName)!==h)throw Error('原时间线面板已失效')
        return {ok:true,result}
      }
      case 'ping':
        return { ok: true, result: {} }
      // 插件的**面板私有方法**（`panel/` 前缀）：只有面板走得到，会话里的转发 shim 那条路
      // 不认这个前缀（见 pluginRpcFromShim 的 switch）。用途是「只有用户真手点才能做的事」——
      // 电脑操作的授权就是这样：工具面里根本没有 grant，模型给自己授权是不可能的。
      case 'panel/grant':
      case 'panel/revoke':
      case 'panel/state':
        if (h.info.permissions?.events?.includes('agent.turn.completed')) return { ok: true, result: eventPanel(p.pluginName, args.method, params) }
        if(p.pluginName==='jev'&&args.method==='panel/revoke'){
          const result=await pauseJevSafely({pause:()=>h.client.request('panel/revoke',{}),blockRecovery:()=>forgetJevRecovery(h.info),stop:()=>{h.client.close()}})
          h.tools=await h.client.listTools()
          return {ok:true,result}
        }
        if(p.pluginName==='jev'&&args.method==='panel/grant'&&params.action==='logout'){
          const wc=webContents.fromId(panelWcId(p)),owner=wc?BrowserWindow.fromWebContents(wc):null
          if(!owner)throw Error('原窗口已关闭')
          const answer=await dialog.showMessageBox(owner,{type:'warning',title:t('dialogs.host.jevTitle'),message:t('dialogs.host.jevMsg'),detail:t('dialogs.host.jevDetail'),buttons:[t('dialogs.cancel'),t('dialogs.host.jevBtn')],defaultId:0,cancelId:0})
          if(answer.response!==1)throw Error('已取消')
          if(p.stale||registry.get('jev')!==h)throw Error('原面板已失效')
          await pauseJevSafely({pause:()=>h.client.request('panel/revoke',{}),blockRecovery:()=>forgetJevRecovery(h.info),stop:()=>{h.client.close()}})
          clearPluginConfiguration(h.info)
          return {ok:true,result:{connected:false,enabled:false,enabledIntent:false,selected:{},calls:0,pending:0}}
        }
        if (h.info.config?.startup === 'deferred' && args.method === 'panel/grant' && params.action === 'connect') {
          if (h.configurationActive || h.configurationConnecting) throw Error('连接已建立或正在验证')
          h.configurationConnecting = true
          try {
            const wc = webContents.fromId(panelWcId(p))
            const owner = wc ? BrowserWindow.fromWebContents(wc) : null
            if (!owner) throw Error('原窗口已关闭')
            if(supportsJevDecisionsV2(h.info)){
              let saved:ReturnType<typeof connectPluginConfiguration>|undefined
              try{
                saved=connectPluginConfiguration(h.info)
                if(canRestoreJevConfiguration(h.info,saved.environment)){
                  await activateDeferredConfiguration({mode:'restore',connect:()=>saved!,request:(method,params)=>h.client.request(method,params,30000),valid:()=>!p.stale&&registry.get('jev')===h&&h.client.alive,stop:()=>{h.client.close()},stopped:h.stopped})
                  saved=undefined;h.configurationActive=true;h.tools=await h.client.listTools()
                  return {ok:true,result:{...await h.client.request('panel/state',{}) as object,timelineReady:jevTimelineReady(findPlugin('eas:timeline')?.version)}}
                }
              }finally{if(saved){saved.environment='';saved.close()}}
            }
            const confirmation = await dialog.showMessageBox(owner, { type: 'question', title: t('dialogs.host.verifyTitle'), message: t('dialogs.host.verifyMsg', { name: h.info.displayName }), detail: t('dialogs.host.verifyDetail'), buttons: [t('dialogs.cancel'), t('dialogs.host.verifyBtn')], defaultId: 0, cancelId: 0 })
            if (confirmation.response !== 1) throw Error('已取消连接验证')
            const valid = () => !p.stale && panels.get(p.session) === p && registry.get(p.pluginName) === h && h.client.alive
            if (!valid()) throw Error('原面板已失效')
            await activateDeferredConfiguration({ verified:environment=>markJevConfigurationVerified(h.info,environment), connect: () => connectPluginConfiguration(h.info), request: (method, params) => h.client.request(method, params, 30_000), valid, stop: () => { h.client.close() }, stopped: h.stopped })
            h.configurationActive = true
            return { ok: true, result: { ...await h.client.request('panel/state', {}) as object, timelineReady: jevTimelineReady(findPlugin('eas:timeline')?.version) } }
          } finally { h.configurationConnecting = false }
        }
        {
          const {projectIds:_ignoredScope,...safeParams}=params
          // project 插件的 panel/* 若带 cwd：改写成宿主校验过的根（不在项目里就拒绝）。插件自己的「verified 集合」
          // 只是「见过」，不是授权 —— 授权在这里（D3）
          if(h.info.permissions?.project&&'cwd' in safeParams){const root=resolveProjectRoot(safeParams.cwd,guardDir,projectRootOf);if(!root.ok)throw Error(root.error);safeParams.cwd=root.path}
          const grant=supportsJevDecisionsV2(h.info)&&args.method==='panel/grant'&&params.enabled===true&&(params.action==='all'||['milestone','project'].includes(String(params.capability)))?{projectIds:eventProjects('timeline').slice(0,32).map(x=>x.id)}:{}
          if('projectIds' in grant){
            const wc=webContents.fromId(panelWcId(p)),owner=wc?BrowserWindow.fromWebContents(wc):null
            if(!owner)throw Error('原窗口已关闭')
            const selected=eventProjects('timeline').filter(x=>grant.projectIds?.includes(x.id))
            if(!selected.length)throw Error('请先在时间线授权项目，再开启增强')
            const approval=await dialog.showMessageBox(owner,{type:'question',title:t('dialogs.host.timelineTitle'),message:t('dialogs.host.timelineMsg'),detail:t('dialogs.host.timelineDetail')+'\n'+selected.map(x=>x.name).join('\n'),buttons:[t('dialogs.cancel'),t('dialogs.host.timelineBtn')],defaultId:0,cancelId:0})
            if(approval.response!==1)throw Error('已取消')
            if(p.stale||registry.get('jev')!==h)throw Error('原面板已失效')
          }
          const result = await h.client.request(args.method, { ...safeParams,...grant, by: p.session }, 30_000)
          if (h.info.config?.startup === 'deferred' && args.method !== 'panel/state') h.tools = await h.client.listTools()
          return { ok: true, result: p.pluginName==='jev'?{...result as object,timelineReady:jevTimelineReady(findPlugin('eas:timeline')?.version)}:result }
        }
      case 'panel/resolve-candidate': {
        if (p.pluginName !== 'timeline') throw Error('不支持的候选操作')
        const authorized=timelineParams(params, p.ctx.cwd)
        const project=eventProjects('timeline').find(x=>x.id===params.projectId)
        if(!project)throw Error('项目未授权')
        for(const file of ['timeline.json','timeline-candidates.json']){const checked=guardPath(path.join(project.cwd,'.eas',file));if(!checked.ok)throw Error(checked.error)}
        const result = await h.client.request(args.method, authorized)
        broadcastToolResult(p.pluginName, 'timeline_capture', {}, result, null)
        return {ok:true,result}
      }
      case 'tools/call': {
        const name = String(params.name ?? '')
        if (!h.tools.some((t) => t.name === name)) return { ok: false, code: JSONRPC_INVALID_PARAMS, error: `本插件没有工具 ${name}` }
        // 声明了 permissions.project 的插件：cwd 用宿主校验过的项目根，不把渲染层自报的 ctx.cwd 原样写进 _meta（D3）
        const projectRoot = h.info.permissions?.project ? resolveProjectRoot(p.ctx.cwd, guardDir, projectRootOf) : null
        if (projectRoot && !projectRoot.ok) return { ok: false, code: JSONRPC_INVALID_PARAMS, error: projectRoot.error }
        let full = p.pluginName === 'timeline'
          ? timelineParams({ name, arguments: params.arguments ?? {} }, p.ctx.cwd)
          : withEasMeta({ name, arguments: params.arguments ?? {} }, projectRoot ? { ...p.ctx, cwd: projectRoot.path } : p.ctx)
        if(supportsJevDecisionsV2(h.info)&&name!=='jev_show'){
          const before=await h.client.request('panel/state',{}) as {generation:number;enabled:boolean}
          if(!before.enabled)throw Error('Jev 已暂停')
          const approved=await approveJevDecision({name,arguments:params.arguments},{valid:()=>!p.stale&&panels.get(p.session)===p&&registry.get(p.pluginName)===h&&h.client.alive,confirm:async preview=>{
            const wc=webContents.fromId(panelWcId(p)),owner=wc?BrowserWindow.fromWebContents(wc):null
            if(!owner)return false
            return (await dialog.showMessageBox(owner,{type:'question',title:t('dialogs.host.sendTitle'),message:t('dialogs.host.sendMsg'),detail:t('dialogs.host.sendDetail')+'\n\n'+preview,buttons:[t('dialogs.cancel'),t('dialogs.host.sendBtn')],defaultId:0,cancelId:0})).response===1
          }})
          full={...approved,authorizationGeneration:before.generation}
        }
        const result = await toolActivity.track({id:crypto.randomUUID(),name:p.pluginName+' / '+name,projectId:p.ctx.projectId,windowId:p.webContentsId,sourceKey:`panel:${p.session}`},()=>{if(panels.get(p.session)!==p||registry.get(p.pluginName)!==h||!h.client.alive)throw Error('原面板或插件已关闭，排队任务不再执行');return h.client.requestTracked('tools/call', full, 10 * 60 * 1000)})
        broadcastToolResult(p.pluginName, name, params.arguments ?? {}, result, p.session)
        return { ok: true, result }
      }
      case 'resources/read': {
        const uri = String(params.uri ?? '')
        if (!uri.startsWith('ui://')) return { ok: false, code: JSONRPC_INVALID_PARAMS, error: '面板只能读 ui:// 资源' }
        return { ok: true, result: await h.client.request('resources/read', { uri }) }
      }
      case 'eas/canvas.call': {
        if (!panelMayCallCanvas(p.ctx)) return {ok:false,code:JSONRPC_METHOD_NOT_FOUND,error:'弹窗面板没有画布节点权限'}
        const tool = String(params.tool ?? '')
        const allow = h.info.permissions?.canvas ?? []
        // 双白名单：宿主全局 ∩ 清单声明
        if (!(CANVAS_CALL_ALLOWLIST as readonly string[]).includes(tool) || !allow.includes(tool))
          return { ok: false, code: JSONRPC_METHOD_NOT_FOUND, error: `插件未被允许调用 ${tool}` }
        if (!invokeCanvas) return { ok: false, code: -32603, error: '画布执行体未就绪' }
        const r = await invokeCanvas(tool, params.args ?? {}, { project: p.ctx.cwd })
        return r.ok ? { ok: true, result: r.data ?? null } : { ok: false, code: -32603, error: r.error ?? '调用失败' }
      }
      // 2026-09-29 发布台：渲染层已过闸门（本地插件 + 焦点 + 真实点击），这里再做内容判定
      case 'panel/clipboard.write': {
        if (h.info.remote) throw Error('远程插件不能使用剪贴板')
        const text = clipboardTextOf(params)
        if (!text.ok) return { ok: false, code: JSONRPC_INVALID_PARAMS, error: text.error }
        clipboard.writeText(text.value)
        return { ok: true, result: { copied: text.value.length } }
      }
      case 'panel/reveal': {
        if (h.info.remote) throw Error('远程插件不能使用访达定位')
        const target = revealPathOf(params)
        if (!target.ok) return { ok: false, code: JSONRPC_INVALID_PARAMS, error: target.error }
        const checked = guardPath(target.value)
        if (!checked.ok) return { ok: false, code: JSONRPC_INVALID_PARAMS, error: checked.error }
        if (!fs.statSync(checked.path, { throwIfNoEntry: false })?.isFile()) return { ok: false, code: JSONRPC_INVALID_PARAMS, error: '文件不存在' }
        shell.showItemInFolder(checked.path)
        return { ok: true, result: { revealed: true } }
      }
      case 'ui/open-link': {
        const url = String(params.url ?? '')
        if (!/^https?:\/\//.test(url)) return { ok: false, code: JSONRPC_INVALID_PARAMS, error: '只能打开 http(s) 链接' }
        if (!invokeCanvas) return { ok: false, code: -32603, error: '画布执行体未就绪' }
        const r = await invokeCanvas('canvas_open_url', { url }, { project: p.ctx.cwd })
        return r.ok ? { ok: true, result: {} } : { ok: false, code: -32603, error: r.error ?? '打不开' }
      }
      default:
        return { ok: false, code: JSONRPC_METHOD_NOT_FOUND, error: `宿主不支持 ${args.method}` }
    }
  } catch (e) {
    const err = e as Error & { code?: number }
    return { ok: false, code: typeof err.code === 'number' ? err.code : -32603, error: err.message || String(e) }
  }
}

// ── 手机上的插件面板（2026-11-11，P1）────────────────────────────────────────
// 电脑这侧的入口，**不经 IPC、不碰 webContents**：调用方是 main/phone/server.ts 收到的那台手机的请求。
// 闸门都在这一段里（手机是不可信客户端，它界面上没有的东西协议层面也必须没有）：
//  ① 清单声明了 `panels[].mobile` 才给开（phonePanelDeclared）② 只有开它的那台设备能驱动这个会话
//  ③ 方法过最小集（phonePanelMethodAllowed）④ **项目路径一律在电脑这侧按 projectId 查**，不收手机传来的 cwd
//  ⑤ 只读档整个拦在 server.ts 的白名单上（E3：这几个动作全算写操作）
// 面板那份 HTML 的 CSP 与注入桥与电脑逐字相同（panelOpen → preparePanelHtml），手机那边只是换了个宿主壳。
type PhonePanelOpenResult =
  | { ok: true; session: string; pluginId: string; pluginName: string; panelId: string; title: string; version: string; projectId: string | null; projectName: string | null; icon?: string; iconMono?: boolean }
  | { ok: false; error: string }

/** 手机报的 projectId → 电脑上那个项目的根。查 `projects.json` 再过 guardDir，与 pluginEventHost.eventProjects 同一条路子。
 *  手机**没有**传路径的口子：它只报 id，哪个 id 对应哪个目录由电脑说了算。 */
function phoneProjectRoot(projectId: unknown): { id: string; name: string; cwd: string } | null {
  if (typeof projectId !== 'string' || !projectId || projectId.length > 64) return null
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'projects.json'), 'utf8')) as { id?: unknown; name?: unknown; path?: unknown }[]
    if (!Array.isArray(raw)) return null
    const row = raw.find((p) => typeof p?.id === 'string' && p.id === projectId)
    if (!row || typeof row.path !== 'string') return null
    const root = guardDir(projectRootOf(row.path))
    // 名字只给手机的标题栏看（「你看的是哪个项目的数据」），取电脑登记表里的那个，截断
    return root.ok ? { id: projectId, name: String(row.name ?? projectId).slice(0, 60), cwd: root.path } : null
  } catch { return null }
}

/** 这台设备开着的手机面板（最旧在前） */
function phonePanelsOf(deviceId: string): Panel[] {
  return [...panels.values()].filter((p) => p.phone?.deviceId === deviceId)
}

/** 手机开一块面板。插件进程由 acquire 共享（和电脑上开同一块面板是同一个进程、同一个数据目录 —— 所以数据本来就是通的）。 */
export async function phonePanelOpen(args: { deviceId: string; pluginId: string; panelId: string; projectId?: unknown }): Promise<PhonePanelOpenResult> {
  const info = findPlugin(String(args.pluginId ?? ''))
  if (!info || info.cli !== 'eas' || !pluginIdEnabled(info.id)) return { ok: false, error: tm('errPlugin.host.phoneNoPanel') }
  // 连接器型（remote）插件 2026-11-12 起也能上手机（原 D2「只做本机」放开）：面板文档与 tools/call 都由**电脑**
  // 转给远端 MCP server（RemotePluginClient），手机仍然只跟自己的电脑说话 —— 电脑照样得醒着。
  // 往对话里发话那两条仍只给本地插件（phonePanelSendGate / phonePanelChatOpenGate 里判 info.remote）
  if (!phonePanelDeclared(info.panels, String(args.panelId ?? ''))) return { ok: false, error: tm('errPlugin.host.phoneNotMobile') }
  // 先收掉这台设备上已经没人轮询的旧会话（换页 / 断网不会发 panelClose），再看还有没有额度
  sweepPhonePanels()
  const live = phonePanelsOf(args.deviceId)
  if (live.length >= PHONE_PANEL_MAX_PER_DEVICE) phonePanelClose({ deviceId: args.deviceId, session: live[0].session })
  const project = phoneProjectRoot(args.projectId)
  const ctx: PanelCtx = { nodeId: '', frameId: '', projectId: project?.id ?? null, cwd: project?.cwd ?? '', surface: 'phone' }
  const opened = await panelOpen({ kind: 'phone', deviceId: args.deviceId }, { pluginId: info.id, panelId: String(args.panelId), ctx })
  if (!opened.ok) return { ok: false, error: opened.error }
  return { ok: true, session: opened.panelSession, pluginId: info.id, pluginName: info.name, panelId: String(args.panelId), title: opened.title, version: opened.version, projectId: project?.id ?? null, projectName: project?.name ?? null, ...(phonePanelIcon(info.iconDataUrl) ?? {}) }
}

/** 只认开它的那台设备 —— 另一台配过对的手机拿到会话号也驱动不了它 */
function phonePanelOf(deviceId: string, session: unknown): Panel | null {
  const p = typeof session === 'string' ? panels.get(session) : undefined
  return p && p.phone?.deviceId === deviceId && !p.stale ? p : null
}

/** 手机面板的一次 RPC。`ui/initialize` / `ping` / 收下即忽略的在这里就地答复，其余交给电脑那条现成的 panelRpc。 */
export async function phonePanelRpc(args: {
  deviceId: string
  session: unknown
  method: unknown
  params?: unknown
  /** 壳页量到的视口与主题（只用于握手，会被夹到合理范围） */
  view?: unknown
}): Promise<RpcResult> {
  const p = phonePanelOf(args.deviceId, args.session)
  if (!p) return { ok: false, code: JSONRPC_INVALID_PARAMS, error: tm('errPlugin.host.phoneStale') }
  const method = String(args.method ?? '')
  if (!phonePanelMethodAllowed(method)) return { ok: false, code: JSONRPC_METHOD_NOT_FOUND, error: tm('errPlugin.host.phoneMethod', { method }) }
  if (p.phone) p.phone.lastPoll = Date.now() // 调用也算活着：面板一直在用、只是没轮到下一次 poll
  if (phonePanelMethodIgnored(method)) return { ok: true, result: {} }
  // **会花钱的工具手机上不给点**（2026-11-12）：电脑上「面板里用户亲手点的不拦」，前提是人就在那台机器前；
  // 手机是远端表面，一下点出去可能人在几公里外。这里失败关闭，让用户到电脑上的面板里点。
  // 手机的完整付费路径（在手机上输操作口令开授权窗口）还没接 —— 接之前宁可不给，也不默默花钱。
  if (method === 'tools/call') {
    const info = findPlugin('eas:' + p.pluginName)
    const tool = String(((args.params ?? {}) as { name?: unknown }).name ?? '')
    // 没授权就回**这个专用错误码**：壳页据此弹「输操作口令」，用户输对了再重放这次调用。
    // 授权只属于这一块面板、这一台设备、这一小段时间（phonePanelPayAuth）——不是 AI 那个全局窗口
    if (info && toolSpends(info.spends, tool) && !(p.phone && (p.phone.spendUntil ?? 0) > Date.now()))
      return { ok: false, code: JSONRPC_PHONE_PAY_REQUIRED, error: tm('errPlugin.host.phoneSpend') }
  }
  if (method === 'ui/initialize') {
    const info = findPlugin('eas:' + p.pluginName)
    return { ok: true, result: phonePanelInitializeResult({
      hostVersion: app.getVersion(),
      locale: localeOf(currentLangValue() === 'en' ? 'en' : 'zh'),
      // 同电脑：清单声明了 permissions.chatSend 的本地插件才声明这个能力位（手机上发送要用户在壳页里选对话 + 确认）
      chatSend: info?.permissions?.chatSend === true && !info.remote && !!p.ctx.cwd,
      // 同电脑的 chatOpenAllowed：自家本地插件 + 没关 + 有 mcp；手机上还要求面板有项目（新对话得落在某个项目里）
      chatOpen: !!info && info.cli === 'eas' && !info.remote && !!info.mcp && pluginIdEnabled(info.id) && !!p.ctx.projectId,
      // 静态资源通道（P2，2026-11-13）：手机上会话号在**路径**里，所以 base 和电脑的 `/data/` 不一样。
      // 面板运行时拼 URL 一律用握手给的这个 base；静态 HTML 里的 `/data/` 由 phonePanelDoc 改写
      dataBase: phonePanelDataBase(p.session),
      ...phonePanelViewOf(args.view),
      ctx: { ...p.ctx }
    }, APPS_PROTOCOL_VERSION) }
  }
  return panelRpc({ panelSession: p.session, method, params: args.params })
}

/** 攒着的宿主→面板通知，取走即清。**同时是心跳**：没人轮询的会话过 PHONE_PANEL_IDLE_MS 就被回收。 */
export function phonePanelPoll(args: { deviceId: string; session: unknown }): { ok: boolean; notices?: { method: string; params: unknown }[]; error?: string } {
  const p = phonePanelOf(args.deviceId, args.session)
  if (!p?.phone) return { ok: false, error: tm('errPlugin.host.phoneStale') }
  p.phone.lastPoll = Date.now()
  const notices = p.phone.queue
  p.phone.queue = []
  return { ok: true, notices }
}

/** 手机面板要把一句话交给 AI 对话（P2，2026-11-12）：**这里只做「这块面板有没有资格发」的检查**，
 *  不碰文本、不挑对话、不入队 —— 那三件在 phone/server.ts 里做（文本清洗与前缀复用 shared/panelHostActions，
 *  对话由**用户在手机上选**，入队走电脑手机共用的 enqueueExternal）。
 *  规矩与电脑那条（PluginPanel 的 panel/chat.send）对齐：本地插件 + 清单声明 permissions.chatSend + 限频；
 *  电脑上还有「焦点在本面板 + 真实点击」，手机证明不了，换成**每次发送都要用户在壳页里选一次、点一次**。 */
export function phonePanelSendGate(args: { deviceId: string; session: unknown }): { ok: true; pluginName: string; pluginTitle: string; cwd: string; lastSend: number } | { ok: false; error: string } {
  const p = phonePanelOf(args.deviceId, args.session)
  if (!p) return { ok: false, error: tm('errPlugin.host.phoneStale') }
  const info = findPlugin('eas:' + p.pluginName)
  if (!info || !pluginIdEnabled(info.id) || info.remote || info.permissions?.chatSend !== true) return { ok: false, error: tm('errPlugin.host.phoneNoChatSend') }
  // 手机上只能发给**同一个项目**里的对话：面板没有项目上下文就没有「发给谁」的边界
  if (!p.ctx.cwd) return { ok: false, error: tm('errPlugin.host.phoneChatProject') }
  return { ok: true, pluginName: p.pluginName, pluginTitle: localizePlugin(info, currentLang()).displayName, cwd: p.ctx.cwd, lastSend: p.phone?.lastSend ?? 0 }
}

/** 手机面板要在项目里新开一条接好本插件的对话（P3，2026-11-12；电脑上那条是 `panel/chat.open`）。
 *  判定同电脑的 `chatOpenAllowed`（自家本地插件 + 没关 + 有 mcp 启动方式），外加手机这侧的「面板得有项目上下文」
 *  —— 手机上「新开一条对话」必须落在某个项目的 Frame 里，不新建 Frame、不新建项目（同 phone/provider.ts 那条边界）。 */
export function phonePanelChatOpenGate(args: { deviceId: string; session: unknown }): { ok: true; pluginId: string; pluginTitle: string; projectId: string } | { ok: false; error: string } {
  const p = phonePanelOf(args.deviceId, args.session)
  if (!p) return { ok: false, error: tm('errPlugin.host.phoneStale') }
  const info = findPlugin('eas:' + p.pluginName)
  if (!info || !pluginIdEnabled(info.id) || info.remote || info.cli !== 'eas' || !info.mcp) return { ok: false, error: tm('errPlugin.host.phoneNoChatOpen') }
  if (!p.ctx.projectId) return { ok: false, error: tm('errPlugin.host.phoneChatProject') }
  return { ok: true, pluginId: info.id, pluginTitle: localizePlugin(info, currentLang()).displayName, projectId: p.ctx.projectId }
}

/** 手机上给**这一块面板**开一段付费授权（P4，2026-11-12）。
 *  · 口令校验用电脑上那同一份 `spendAuth`（`verify`：只验不开 AI 的授权窗口，错误计数与锁定共用）——注入进来，这里不 import IPC 层
 *  · 开出来的授权**只属于这块面板 + 这台设备 + 这几分钟**，换面板 / 换设备 / 到点都不算
 *  · 口令一个字都不落盘、不进留痕、不回给面板 */
export function phonePanelPayAuth(
  args: { deviceId: string; session: unknown; passcode: unknown; minutes: number },
  verify: (code: unknown) => { ok: true } | { ok: false; reason: 'unset' | 'bad' | 'locked' | 'invalid'; retryMs?: number }
): { ok: true; until: number } | { ok: false; reason: string; retryMs?: number } {
  const p = phonePanelOf(args.deviceId, args.session)
  if (!p?.phone) return { ok: false, reason: 'stale' }
  const info = findPlugin('eas:' + p.pluginName)
  // 不声明 spends 的插件没有「要授权」这回事，别给它开窗（省得被拿来当试口令的口子）
  if (!info || !info.spends) return { ok: false, reason: 'no-spend' }
  const r = verify(args.passcode)
  if (!r.ok) return { ok: false, reason: r.reason, ...(r.retryMs ? { retryMs: r.retryMs } : {}) }
  p.phone.spendUntil = Date.now() + args.minutes * 60_000
  return { ok: true, until: p.phone.spendUntil }
}

/** 真发出去之后才盖时间戳（限频按「发成了几次」算，不按「试了几次」） */
export function phonePanelMarkSent(args: { deviceId: string; session: unknown; at: number }): void {
  const p = phonePanelOf(args.deviceId, args.session)
  if (p?.phone) p.phone.lastSend = args.at
}

/** 面板那份文档（手机的 `GET /panel/doc` 用）。**HTML 与响应头里的 CSP 都是 panelOpen 那一刻准备好的**
 *  （preparePanelHtml：剥掉插件自带的 CSP meta、注入宿主桥与零出站那道门），和电脑上逐字相同 —— 手机只是换了个宿主壳。
 *
 *  唯一的差别是 `/data/` 要带上会话前缀（P2，2026-11-13）：电脑上会话号在 origin 里，手机上所有面板共用一个源，
 *  不改写的话 `<img src="/data/…">` 在手机上必然 404（panelDataRewrite.ts 的头注写了为什么不能在面板里用脚本改）。 */
export function phonePanelDoc(args: { deviceId: string; session: unknown }): { html: string; headers: Record<string, string> } | null {
  const p = phonePanelOf(args.deviceId, args.session)
  return p ? { html: rewritePanelDataUrls(p.html, phonePanelDataBase(p.session)), headers: p.headers } : null
}

/** 手机那条 `GET /panel/data/<会话>/<相对路径>` 的查表（server.ts 的 handlePanelData 用）。
 *  **只认手机会话**（`p.phone`）：电脑上开的面板会话号不该能从 HTTP 口拿来读文件。
 *  这里只回「是谁的、从哪个目录找」，闸门（白名单 / 只读档 / 隧道体积）留在 server.ts，和 `/asset`、`/media` 同一种分法。 */
export function phonePanelDataLookup(session: unknown): { deviceId: string; baseDir: string; pluginName: string } | null {
  const p = typeof session === 'string' ? panels.get(session) : undefined
  if (!p || !p.phone) return null
  return { deviceId: p.phone.deviceId, baseDir: pluginDataDir(p.pluginName), pluginName: p.pluginName }
}

export function phonePanelClose(args: { deviceId: string; session: unknown }): { ok: boolean } {
  const p = phonePanelOf(args.deviceId, args.session)
  if (!p) return { ok: false }
  panelClose(p.session)
  return { ok: true }
}

/** 没人轮询的手机面板：释放插件引用（不然一个关掉的标签页能把插件进程一直吊着）。挂在 sweepShims 那个 15 秒的定时器上。 */
function sweepPhonePanels(now = Date.now()): void {
  for (const p of [...panels.values()]) if (p.phone && now - p.phone.lastPoll > PHONE_PANEL_IDLE_MS) panelClose(p.session)
}

// ── 网关：转发 shim 的 RPC ─────────────────────────────────────────────────
export async function pluginRpcFromShim(body: {
  plugin?: string
  shimId?: string
  project?: string
  timelineSession?: string
  planLease?: CapabilityLease
  /** 非执行清单插件：调用方会话租约，只由 mcpBridge 认证后换成 caller，本函数不读 */
  callerLease?: CapabilityLease
  method?: string
  params?: unknown
}, planCaller?: { identity: CapabilityContext; revalidate: () => CapabilityContext }, caller?: CapabilityContext, revalidateCaller?: () => void,botScoped=false): Promise<RpcResult> {
  if (caller) caller = captureSpendCaller(caller)
  const name = String(body.plugin ?? '')
  const shimId = String(body.shimId ?? '')
  if (!name || !shimId) return { ok: false, code: JSONRPC_INVALID_PARAMS, error: '缺 plugin / shimId' }
  const info = findPlugin(`eas:${name}`)
  if (!info || info.cli !== 'eas') return { ok: false, code: JSONRPC_INVALID_PARAMS, error: `没有插件 ${name}` }
  if (name === 'execution-plan' && (!planCaller || !pluginIdEnabled(info.id))) return { ok: false, code: JSONRPC_INVALID_PARAMS, error: '执行清单插件未授权或已关闭' }
  // 2026-09-30：所有插件都查开关。关掉的插件不许再被 AI 调（原先只有执行清单查，别的插件关掉后已绑定的会话还能调）
  if (!pluginIdEnabled(info.id)) return { ok: false, code: JSONRPC_INVALID_PARAMS, error: `插件 ${name} 已关闭` }
  const params = {...(body.params ?? {})} as Record<string, unknown>
  const checkBot=botScoped?revalidateCaller:undefined
  if(botScoped)delete params._meta // Only the host may provide project context to a scoped plugin.
  try {
    checkBot?.()
    if (body.method === 'initialize') {
      const h = await acquire(info, `shim:${shimId}`)
      try{checkBot?.()}catch(e){registry.release(name,`shim:${shimId}`);throw e}
      shims.set(shimId, { pluginName: name, lastBeat: Date.now() })
      return {
        ok: true,
        result: {
          protocolVersion: (params.protocolVersion as string) || '2024-11-05',
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: `eas-plugin-${h.name}`, version: app.getVersion() },
          // 插件自己写给 AI 的工作说明（2026-10-06）：原先只有时间线带宿主那份，别的插件的说明全被丢掉——
          // 视频导演台「每个阶段先 video_progress」的说明 AI 从没收到过，真机两轮都没汇报进度。限长，时间线仍用宿主那份。
          ...(name === 'timeline' ? { instructions: timelineGuidance('eas:timeline') } : pluginInstructions(h) ? { instructions: pluginInstructions(h) } : {})
        }
      }
    }
    const h = registry.get(name)
    // 这三种都是「重新 initialize 就能好」：带 reinit 标记，shim 自己重连并重发，不把这句话丢给 AI（AI 没法 initialize，只会一遍遍失败）
    if (!h || h.kind !== 'plugin' || !h.client.alive) return { ok: false, code: -32603, error: '插件进程不在（先 initialize）', reinit: true }
    if (h.info.root !== info.root) { retirePlugin(h,'plugin-replaced'); return { ok:false, code:-32603, error:'插件已替换，请重新 initialize', reinit: true } }
    if (!shims.has(shimId) || shims.get(shimId)!.pluginName !== name) return { ok: false, code: -32603, error: '插件连接已失效，请重新 initialize', reinit: true }
    shims.get(shimId)!.lastBeat = Date.now()
    if (name === 'execution-plan' && !planShimMayCall(String(body.method ?? ''), { enabled: pluginIdEnabled(info.id), sameRoot: h.info.root === info.root, live: h.client.alive })) return { ok: false, code: JSONRPC_METHOD_NOT_FOUND, error: '执行清单方法不可用' }
    // 插件指引（P1b-1）：声明了 guides 的插件，`tools/list` 多一个宿主虚拟工具 plugin_guide，`tools/call` 在付费闸门 / 转发给插件进程之前就地答复。
    // 只读插件自己的 guides/ 目录，不进插件进程、不记「调用了插件」的活动。别把这几行挪到 switch 里面：tools/call 分支前面还有付费闸门。
    const guided = guideShim(info, h.tools, String(body.method ?? ''), params)
    if (guided !== undefined) return { ok: true, result: guided }
    switch (body.method) {
      case 'tools/list':
        return { ok: true, result: { tools: h.tools } }
      case 'tools/call': {
        const toolName = String(params.name ?? '')
        // 付费闸门：清单声明会花钱的工具，没有用户用口令开的授权窗口就不调插件（fail-closed，见 spendGate.ts）
        const payBlock = paymentBlockFor(info, toolName, caller)
        if (payBlock) return { ok: true, result: payBlock }
        const planIdentity = name === 'execution-plan' ? planCaller!.identity : null
        const planTurn = planIdentity?.agentSessionId ? activePlanTurn(planIdentity.agentSessionId) : null
        const checkedRoot = planIdentity?.project ? guardDir(projectRootOf(planIdentity.project)) : null
        let planContext: ReturnType<typeof authorizePlanCall> | null = null
        if (name === 'execution-plan') {
          if (!checkedRoot?.ok || !planTurn) throw Error('执行清单缺少有效项目或轮次')
          planContext = authorizePlanCall(planIdentity!, planTurn, checkedRoot.path, app.getPath('userData'))
        }
        if (planContext) { const target = guardPath(path.join(planContext.cwd, '.eas', 'execution-plans.json')); if (!target.ok) throw Error(target.error) }
        let full = name === 'timeline' ? timelineParams(params, body.project) : planContext ? preparePlanToolParams(params, planContext) : h.info.permissions?.project || caller?.acpPlugins ? projectParams(params, body.project) : params // 第三方会话（租约路由，P2e）：shim 带的 _meta 已被删，项目根由宿主按租约给
        if(supportsJevDecisionsV2(h.info)&&toolName!=='jev_show'){
          const before=await h.client.request('panel/state',{}) as {generation:number;enabled:boolean}
          if(!before.enabled)throw Error('Jev 已暂停')
          full=await approveJevDecision(full,{valid:()=>{try{checkBot?.()}catch{return false}return shims.get(shimId)?.pluginName===name&&registry.get(name)===h&&h.client.alive&&findPlugin(info.id)?.enabled!==false},confirm:async preview=>{
            const owner=BrowserWindow.getFocusedWindow()
            if(!owner)return false
            return (await dialog.showMessageBox(owner,{type:'question',title:t('dialogs.host.sendTitle'),message:t('dialogs.host.sendStructMsg'),detail:t('dialogs.host.sendStructDetail')+'\n\n'+preview,buttons:[t('dialogs.cancel'),t('dialogs.host.sendBtn')],defaultId:0,cancelId:0})).response===1
          }})
          const after=await h.client.request('panel/state',{}) as {generation:number;enabled:boolean}
          if(!after.enabled||after.generation!==before.generation)throw Error('判断授权已变化，请重新确认')
          full={...full,authorizationGeneration:before.generation}
        }
        // 徽标「正在调用」（2026-10-19，pluginCallSignal.ts）：转发前后告诉调用方那条对话（会话 id 只取会话租约）。omp 的 exec 不带工具名，界面只能认这个；
        // 执行清单是系统插件、没有徽标，不报
        const callSid = name === 'execution-plan' ? undefined : caller?.agentSessionId
        const result = await withPluginCallSignal(callSid, info.id, () => toolActivity.track({id:crypto.randomUUID(),name:name+' / '+toolName,projectId:null,windowId:null,sourceKey:`shim:${shimId}`},()=>{
          checkBot?.()
          if(shims.get(shimId)?.pluginName!==name||registry.get(name)!==h||!h.client.alive)throw Error('原会话或插件已关闭，排队任务不再执行')
          if (planContext) {
            if (!pluginIdEnabled(info.id) || findPlugin(info.id)?.root !== info.root) throw Error('执行清单插件已关闭或替换')
            const renewed = planCaller!.revalidate()
            const renewedContext = authorizePlanCall(renewed, activePlanTurn(planContext.sessionId), planContext.cwd, app.getPath('userData'))
            if (renewedContext.ownerKey !== planContext.ownerKey) throw Error('执行清单归属已变化')
            if (activePlanTurn(planContext.sessionId)?.turnId !== planContext.turnId) throw Error('执行清单原轮次已结束')
          }
          // 工具平台授权/资源准入可能等待过；快照仍属原轮，真正转发前再问中心闸。
          const latePayBlock = paymentBlockFor(info, toolName, caller)
          if (latePayBlock) return { result: Promise.resolve(latePayBlock), completed: Promise.resolve(), cancel() {} }
          const spends = info.spends === true || (Array.isArray(info.spends) && info.spends.includes(toolName))
          return h.client.requestTracked('tools/call', full, 10 * 60 * 1000, spends || botScoped ? () => {
            revalidateCaller?.()
            const block = paymentBlockFor(info, toolName, caller)
            if (block) throw new SpendBlockedError(block)
          } : undefined)
        }))
        checkBot?.()
        if(botScoped&&(registry.get(name)!==h||!h.client.alive))throw Error('Bot plugin generation is no longer current')
        if (!(result as {isError?:boolean})?.isError) capturePluginActivity(name,'call')
        if (name === 'timeline' && typeof body.timelineSession === 'string' && typeof body.project === 'string') { timelineRuntime.receipt(body.timelineSession, body.project, toolName, result); if (toolName === 'timeline_record' && !(result as {isError?:boolean})?.isError && typeof (result as {structuredContent?:{id?:string}})?.structuredContent?.id === 'string') markPluginTurnRecorded(body.timelineSession) }
        if (planContext && !((result as {isError?: boolean})?.isError)) {
          const receipt = (result as { structuredContent?: unknown }).structuredContent
          if (receipt && typeof receipt === 'object' && !Array.isArray(receipt)) {
            const plan = receipt as { planId?: unknown; version?: unknown; steps?: unknown }
            if (typeof plan.planId === 'string' && typeof plan.version === 'number' && Array.isArray(plan.steps)) {
              const event = notePlanReceipt(planContext.sessionId, planContext.turnId, {
                tool: toolName as 'plan_create' | 'plan_get' | 'step_update' | 'plan_archive',
                planId: plan.planId,
                version: plan.version,
                steps: plan.steps as { stepId: string; title: string; status: string }[]
              })
              if (event) publishPlanEvent(planContext.sessionId, event)
              try {
                const steps = plan.steps as { status: string; accepted?: boolean }[]
                const done = steps.filter((s) => s.status === 'reported_done' || s.status === 'accepted').length
                const milestone = planMilestones.next(String(plan.planId), toolName, done, steps.length)
                const planTitle = (receipt as { title?: unknown }).title
                if (milestone && typeof planTitle === 'string' && planTitle.trim()) {
                  const now = new Date(), date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
                  observePluginPlanMilestone(planContext.cwd, { eventId: `${plan.planId}:${milestone}`, planId: String(plan.planId), planTitle, milestone, done, total: steps.length,
                    allAccepted: steps.length > 0 && steps.every((s) => s.accepted === true), lang: currentLangValue() === 'en' ? 'en' : 'zh', date, completedAt: now.toISOString(), sessionId: planContext.sessionId })
                }
              } catch (e) { console.warn('[planMilestone]', e) }
            }
          }
        }
        if (name !== 'execution-plan' || !(result as {isError?:boolean})?.isError) broadcastToolResult(name, toolName, params.arguments ?? {}, result, null,botScoped&&caller?.project?projectRootOf(caller.project):undefined)
        autoOpenAfterCall(h, toolName, body.project, caller, !!(result as {isError?:boolean})?.isError)
        try { showPluginCard(info.id, info.displayName, info.cards, toolName, result, caller) } catch (e) { console.warn('[pluginCard]', e) }
        return { ok: true, result }
      }
      case 'resources/read':
      case 'resources/list': {
        const result=await h.client.request(body.method, params)
        checkBot?.()
        return { ok: true, result }
      }
      default:
        return { ok: false, code: JSONRPC_METHOD_NOT_FOUND, error: `不支持 ${body.method}` }
    }
  } catch (e) {
    if (e instanceof SpendBlockedError) return { ok: true, result: e.result }
    const err = e as Error & { code?: number }
    return { ok: false, code: typeof err.code === 'number' ? err.code : -32603, error: err.message || String(e) }
  }
}

export function releaseBotPluginLease(leaseId:string):void {
  for(const id of shims.keys())if(id.startsWith('bot-'+leaseId+'-'))pluginBye(id)
}

export function pluginHeartbeat(shimId: string): void {
  const s = shims.get(shimId)
  if (s) s.lastBeat = Date.now()
}

export function pluginBye(shimId: string): void {
  const s = shims.get(shimId)
  if (!s) return
  toolActivity.closeSource(`shim:${shimId}`)
  shims.delete(shimId)
  registry.release(s.pluginName, `shim:${shimId}`)
}

const SWEEP_INTERVAL_MS = 15_000
let sweepClock: SweepClock = { lastSweepAt: 0, graceUntil: 0 }
function sweepShims(): void {
  builtinCapabilityHost.sweep()
  const now = Date.now()
  // 刚从睡眠 / 长时间卡顿里醒来：这一轮不清，等各连接的心跳重新报到（规则与原因在 shimSweep.ts）
  const tick = sweepTick(sweepClock, now, SWEEP_INTERVAL_MS, SHIM_STALE_MS)
  if (tick.stalled) console.log(`[plugin] 清理暂缓：距上次清理 ${Math.round((now - sweepClock.lastSweepAt) / 1000)} 秒（多半是电脑睡过），等心跳重新报到`)
  sweepClock = tick.clock
  if (!tick.sweep) return
  for (const [id, s] of [...shims]) if (now - s.lastBeat > SHIM_STALE_MS) {
    console.log(`[plugin] 注销连接 ${s.pluginName}/${id}：${Math.round((now - s.lastBeat) / 1000)} 秒没有心跳`)
    pluginBye(id)
  }
}

// ── 注册 ──────────────────────────────────────────────────────────────────
/** 必须在 app ready **之前**调（同 easfile / bizone-media） */
export function registerPluginScheme(): void {
  declarePrivilegedScheme({ scheme: PLUGIN_SCHEME, privileges: { standard: true, secure: true } })
}

/** ready 之后调。`invoke` 是 mcpBridge 的 invokeRenderer —— 由调用方注入，避免成环 */
export function registerPluginHostHandlers(invoke: NonNullable<typeof invokeCanvas>, autoOpen?: (req: AutoOpenRequest) => void): void {
  requestAutoOpen = autoOpen ?? null
  // 关插件 = 立刻停掉它在跑的连接 / 进程（面板收到 ui/resource-teardown，shim 下次调用须重新 initialize，而入口会因已关闭拒绝）
  onPluginDisabled((name) => { const h = registry.get(name); if (h?.kind === 'plugin') retirePlugin(h, 'plugin-disabled') })   // 内置能力走自己的开关，不在这里停
  invokeCanvas = invoke
  initPluginEvents(name => !!findPlugin('eas:' + name)?.permissions?.events?.includes('agent.turn.completed'), async (name, event, project, signal) => {
    const info = findPlugin('eas:' + name)
    if (!info || signal.aborted) return
    if (event.kind === 'agent.plan.milestone') {
      // 里程碑只送给认得它的时间线版本；记录写进项目自己的 .eas/timeline.json（插件按固定路径写，宿主先过路径守卫）
      if (name !== 'timeline' || !planMilestoneReady(info.version)) return
      const checked = guardPath(path.join(project.cwd, '.eas', 'timeline.json')); if (!checked.ok) throw Error(checked.error)
      const mref = 'event:' + crypto.randomUUID()
      // acquire 之后无论成功 / 中止 / 抛错都要 release，否则插件进程的引用计数只增不减、永远回收不掉（同下面 turn 分支的 try/finally）
      try {
        const mh = await acquire(info, mref)
        if (signal.aborted) return
        const mres = await mh.client.request('events/plan-milestone', withEasMeta({ event, grantEpoch: eventGrantEpoch(name) }, { cwd: project.cwd }), 10000)
        if ((mres as { isError?: boolean })?.isError) throw Error('插件里程碑写入失败')
        broadcastToolResult(name, 'timeline_capture', {}, mres, null)
      } finally { registry.release(name, mref) }
      return
    }
    if (name === 'timeline') { const checked=guardPath(path.join(project.cwd,'.eas','timeline-candidates.json')); if(!checked.ok)throw Error(checked.error) }
    const ref = 'event:' + crypto.randomUUID()
    try {
      const h = await acquire(info, ref)
      if (signal.aborted) return
      const result = await h.client.request('events/turn-completed', withEasMeta({ event, grantEpoch: eventGrantEpoch(name) }, { cwd: project.cwd }), 10000)
      if ((result as {isError?:boolean})?.isError) throw Error('插件候选写入失败')
      broadcastToolResult(name, 'timeline_capture', {}, result, null)
      if(name==='timeline'&&jevTimelineReady(h.info.version)&&(result as {captured?:boolean})?.captured&&jevSuggestionsPending<2){
        jevSuggestionsPending++
        void (async()=>{
        const jevInfo=findPlugin('eas:jev')
        if(!jevInfo||jevInfo.enabled===false||signal.aborted)return
        // Legacy authorization was process-scoped; never wake it for background events.
        if(!supportsJevDecisionsV2(jevInfo)&&!registry.get('jev'))return
        const eventRef='jev-event:'+crypto.randomUUID()
        await withJevAutomation({acquire:()=>acquire(jevInfo,eventRef),release:()=>registry.release('jev',eventRef),run:async jev=>{
        const timelineRef='jev-source:'+crypto.randomUUID()
        await acquire(info,timelineRef)
        try{
        if(jev.kind==='plugin'&&jev.client.alive&&jevInfo.root===jev.info.root){
          try{
            const support=await h.client.request('host/jev-capabilities',{}) as {suggestions?:boolean}
            if(support.suggestions!==true)return
            const before=await jev.client.request('panel/state',{}) as {enabled:boolean;connected:boolean;generation:number;projectIds?:string[];automationScopes?:{milestone:string[];project:string[]};selected:{milestone:boolean;project:boolean}}
            if(jevAutomationAllowed(jevInfo,before,project.id)&&!signal.aborted){
              // Existing timeline authorization defines the project boundary, never model-supplied paths.
              // @ts-expect-error standalone plugin library
              const {candidates}=await import('../../../resources/plugins/timeline/lib/candidates.mjs')
              const id=(result as {id:string}).id,candidate=candidates(project.cwd).find((c:{id:string})=>c.id===id)
              const authorized=eventProjects('timeline')
              if(candidate&&!signal.aborted&&registry.get('jev')===jev&&jev.client.alive&&authorized.some(p=>p.id===project.id&&p.cwd===project.cwd)){
                const request=jev.client.requestTracked('host/timeline',{authorizationGeneration:before.generation,candidate,sourceProjectId:project.id,allowedCapabilities:{milestone:before.automationScopes?.milestone.includes(project.id)===true,project:before.automationScopes?.project.includes(project.id)===true},projects:[...authorized.filter(p=>p.id===project.id),...authorized.filter(p=>p.id!==project.id)].slice(0,32).map(p=>({id:p.id,name:p.name}))},35000)
                const cancel=()=>request.cancel();signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel()
                let advice:unknown
                try{advice=await request.result}finally{signal.removeEventListener('abort',cancel)}
                const after=await jev.client.request('panel/state',{}) as {enabled:boolean;generation:number}
                if(!signal.aborted&&registry.get('jev')===jev&&after.enabled&&after.generation===before.generation&&eventProjects('timeline').some(p=>p.id===project.id&&p.cwd===project.cwd)){
                  const checked=guardPath(path.join(project.cwd,'.eas','timeline-candidates.json'));if(!checked.ok)throw Error(checked.error)
                  if(signal.aborted||registry.get(name)!==h||!h.client.alive)return
                  await h.client.request('host/attach-jev-suggestion',withEasMeta({id,advice,projectId:project.id,grantEpoch:eventGrantEpoch(name)},{cwd:project.cwd}),10000)
                  broadcastToolResult(name,'timeline_capture',{},result,null)
                }
              }
            }
          }catch{console.warn('[jev] 时间线建议未完成；原始候选保留，未自动重试')}
        }
        }finally{registry.release(name,timelineRef)}
        }})
        })().catch(()=>{console.warn('[jev] 可选建议已停止')}).finally(()=>{jevSuggestionsPending--})
      }

    } finally { registry.release(name, ref) }
  })
  protocol.handle(PLUGIN_SCHEME, async (request) => {
    let session = '', pathname = '/'
    try {
      const u = new URL(request.url)
      session = u.host
      pathname = u.pathname
    } catch {
      return new Response('bad request', { status: 400 })
    }
    const p = panels.get(session)
    if (!p) return new Response('no such panel', { status: 404 })
    // ── /data/<相对路径>：面板只读自己插件数据目录的静态资源（2026-11-13）──
    // 设计与边界见 shared/panelDataUrl.ts 的头注。这里负责 fs 这一半：realpath 之后必须仍落在该插件的
    // 数据目录里、必须是普通文件、不跟符号链接、有大小上限。**只给 GET**。
    const rel = panelDataRelPath(pathname)
    if (rel === 'bad') return new Response('bad path', { status: 400 })
    if (rel) {
      if (request.method !== 'GET') return new Response('method not allowed', { status: 405 })
      // fs 那一半（realpath / 软链 / 类型 / 大小）在 panelDataFile.ts —— **手机那条路用的是同一份**，不许各写一套
      const f = resolvePanelDataFile(pluginDataDir(p.pluginName), rel)
      if (!f.ok) return new Response(f.status === 413 ? 'too large' : f.status === 403 ? 'forbidden' : 'not found', { status: f.status })
      try {
        return new Response(fs.readFileSync(f.path), {
          status: 200,
          headers: {
            'content-type': f.contentType,
            'content-length': String(f.size),
            // 面板每次打开都是新会话号（新 origin），缓存给这一会话内复用就够。
            // 带 `?v=<记号>` 的按不可变档走（和手机那条同一个判据，面板的地址两个表面可以一模一样）
            ...(panelDataImmutable(new URL(request.url).searchParams.get('v'))
              ? { 'cache-control': `private, max-age=${IMMUTABLE_MAX_AGE}, immutable` }
              : { 'cache-control': 'no-cache' })
          }
        })
      } catch {
        return new Response('not found', { status: 404 })
      }
    }
    // CSP 里把**这块面板自己的来源**写明白，不靠引擎对 `'self'` 的解释（panelCspWithOrigin 的注释写了为什么）
    return new Response(p.html, { status: 200, headers: { ...p.headers, 'Content-Security-Policy': panelCspWithOrigin(p.headers['Content-Security-Policy'], `${PLUGIN_SCHEME}://${session}`) } })
  })
  guardedHandle('plugin:panelOpen', async (e, args: { pluginId: string; panelId: string; ctx: PanelCtx; resumeStopped?:boolean; dockLeafId?: unknown }) => {
    const win=BrowserWindow.fromWebContents(e.sender)
    if(!win||e.senderFrame!==e.sender.mainFrame)return {ok:false,error:tm('errPlugin.host.e14')}
    // 手机表面只能从 main/phone/server.ts 那条路进来（phonePanelOpen）：从 IPC 报 surface:'phone' 一律拒 ——
    // 否则会出现一块「自称手机、却绑着渲染进程」的面板，两条路的闸门就都不作数了
    if(args?.ctx?.surface==='phone')return {ok:false,error:tm('errPlugin.host.e14')}
    try {
    const info=findPlugin(args.pluginId),stamp=info?manualStops.stamp(info.name):null
    if(info&&stamp!==null&&args.resumeStopped===true){
      if(registry.get(info.name))return {ok:false,error:tm('errPlugin.host.e15')}
      // 验收专用（只在 EAS_VERIFY=1 且未打包时生效）：同 panel/configuration 的停止确认，EAS_VERIFY_PLUGIN_STOP=1 视为点了「重新启动」
      const result=process.env.EAS_VERIFY==='1'&&!app.isPackaged&&process.env.EAS_VERIFY_PLUGIN_STOP==='1'?{response:1}:await dialog.showMessageBox(win,{type:'question',title:t('dialogs.host.restartTitle'),message:t('dialogs.host.restartMsg',{name:info.displayName}),detail:t('dialogs.host.restartDetail'),buttons:[t('dialogs.cancel'),t('dialogs.host.restartBtn')],defaultId:0,cancelId:0})
      if(result.response!==1||win.isDestroyed())return {ok:false,error:tm('errPlugin.host.e16')}
      if(!manualStops.resume(info.name,stamp))return {ok:false,error:tm('errPlugin.host.e17')}
    }
    return await panelOpen({kind:'renderer',wcId:e.sender.id},args)
    } catch(error) { return {ok:false,error:error instanceof Error?error.message:String(error)} }
  })
  guardedHandle('plugin:panelClose', (_e, session: string) => {
    panelClose(String(session))
    return { ok: true }
  })
  guardedHandle('plugin:panelRpc', (_e, args: { panelSession: string; method: string; params: unknown }) => panelRpc(args))
  // 外部文件拖入：只收主窗口主框架（面板 iframe 是 OOPIF，没有 preload，本来就调不到；这里再兜一道）
  guardedHandle('plugin:panelDrop', (e, args: { panelSession?: unknown; paths?: unknown }) => {
    if (e.senderFrame !== e.sender.mainFrame) return { ok: false, code: 'no-panel' }
    return panelDrop(e.sender.id, args ?? {})
  })
  // preload 的隔离世界在 window 捕获阶段看到 isTrusted 的 drop 时发来；只认主框架
  guardedOn('plugin:dropRegister', (e, paths: unknown) => {
    if (e.senderFrame !== e.sender.mainFrame || !Array.isArray(paths)) return
    dropRegistry.register(e.sender.id, paths.filter((x): x is string => typeof x === 'string'), Date.now())
  })
  guardedHandle('plugin:panelDropCancel', (e, session: unknown) => {
    const p = typeof session === 'string' ? panels.get(session) : undefined
    if (!p || p.webContentsId !== e.sender.id) return { ok: false }
    dropJobs.get(p.session)?.abort()
    return { ok: true }
  })
  // Jev 就地判断（右键「用 Jev 判断…」，2026-10-07）：第三条判断入口，同样必经 approveJevDecision + generation。
  // 编排在 jevInplaceJudge.ts（可单测）；这里只注入 electron / registry。护栏见 03b「Jev 就地判断」。
  const mainFrameOwner=(e:Electron.IpcMainInvokeEvent)=>{const win=BrowserWindow.fromWebContents(e.sender);return win&&e.senderFrame===e.sender.mainFrame?win:null}
  const jevAvailability=()=>{const info=findPlugin('eas:jev');return jevAvailabilityOf(info,!!info&&pluginIdEnabled(info.id),supportsJevDecisionsV2)}
  guardedHandle('jev:available',(e)=>mainFrameOwner(e)?jevAvailability():{installed:false,enabled:false,v2:false})
  guardedHandle('jev:judge',(e,req:unknown)=>{
    const owner=mainFrameOwner(e),info=findPlugin('eas:jev'),senderId=e.sender.id
    const live=(h:Hosted)=>!!info&&registry.get('jev')===h&&h.client.alive&&findPlugin(info.id)?.enabled!==false&&findPlugin(info.id)?.root===info.root
    return runJevJudge<Hosted>(req,{
      trusted:()=>!!owner,
      availability:jevAvailability,
      acquire:ref=>acquire(info!,ref),
      release:ref=>registry.release('jev',ref),
      panelState:h=>h.client.request('panel/state',{}) as Promise<JevPanelState>,
      live,
      confirm:async preview=>{
        if(!owner||owner.isDestroyed())return false
        return (await dialog.showMessageBox(owner,{type:'question',title:t('dialogs.host.sendTitle'),message:t('dialogs.host.sendMsg'),detail:t('dialogs.host.sendDetail')+'\n\n'+preview,buttons:[t('dialogs.cancel'),t('dialogs.host.sendBtn')],defaultId:0,cancelId:0})).response===1
      },
      call:(h,params,toolName)=>toolActivity.track({id:crypto.randomUUID(),name:'jev / '+toolName,projectId:null,windowId:senderId,sourceKey:'jev-inplace'},()=>{
        if(!live(h))throw Error('Jev 已关闭或替换，排队任务不再执行')
        return h.client.requestTracked('tools/call',params,60_000)
      }),
      uuid:()=>crypto.randomUUID()
    })
  })
  const sweepTimer = setInterval(() => { sweepShims(); sweepPhonePanels() }, SWEEP_INTERVAL_MS)
  sweepTimer.unref()
  onConfirmedQuit(() => {
    for (const name of registry.keys()) {
      const h = registry.drop(name)
      if (h?.kind === 'builtin') h.close()
      else if (h) { h.stopWatching?.(); h.client.close() }
    }
  })
}

/** Read-only projection of actual hosted plugin processes, not all app services.
 * Shim identities currently lack project metadata; preserve unknown ownership.
 */
export function observedPluginServices(callerWindowId:number):RuntimeObservedService[]{
  // 手机面板不进这张表：它没有宿主窗口，电脑界面上的「停止」不该能掐掉手机正在看的那块面板拉着的插件进程
  const windows=new Map([...panels.values()].flatMap(p=>p.webContentsId==null?[]:[['panel:'+p.session,p.webContentsId] as const]))
  const owners=new Map<string,string>()
  for(const panel of panels.values())if(panel.ctx.projectId)owners.set('panel:'+panel.session,panel.ctx.projectId)
  return registry.keys().flatMap(key=>{
    const hosted=registry.get(key),stamp=registry.leaseSnapshot(key)
    if(!hosted||hosted.kind!=='plugin'||!stamp)return []
    return [{id:'plugin:'+key+':'+stamp.generation,name:hosted.info.displayName,kind:'plugin' as const,
      ...projectServiceOwners(stamp.refs,owners),uptimeMs:Math.max(0,performance.now()-hosted.startedAt),
      state:hosted.client.alive?'running' as const:'stopping' as const,canStop:hosted.client.alive&&canStopHostRefs(stamp.refs,windows,callerWindowId)}]
  })
}

/** Confirmation is UI-owned; final authority is the actual host lease stamp. */
export async function stopObservedPlugin(serviceId:string,callerWindowId:number,confirm:(name:string,projects:readonly string[])=>Promise<boolean>):Promise<{ok:boolean;reason?:string}>{
 const find=()=>registry.keys().find(key=>{const stamp=registry.leaseSnapshot(key);return stamp&&'plugin:'+key+':'+stamp.generation===serviceId})
 const key=find();if(!key)return {ok:false,reason:tm('errPlugin.host.e18')}
 const scope=()=>new Map([...panels.values()].flatMap(p=>p.webContentsId==null?[]:[['panel:'+p.session,p.webContentsId] as const]))
 return stopHost(registry,key,
  (host,refs)=>host.kind==='plugin'&&host.client.alive&&canStopHostRefs(refs,scope(),callerWindowId),
  host=>host.kind==='plugin'?confirm(host.info.displayName,observedPluginServices(callerWindowId).find(s=>s.id===serviceId)?.projectIds??[]):Promise.resolve(false),
  host=>{if(host.kind==='plugin')host.client.close()},
  host=>{if(host.kind==='plugin')manualStops.stop(host.name)})
}

/** Read-only explicit connectivity probe. Reuses managed admission and shared host. */
export async function testPluginConnection(info:PluginInfo):Promise<number>{
 const ref='test:'+crypto.randomUUID()
 try{
  const hosted=await acquire(info,ref)
  const tools=await hosted.client.listTools()
  return tools.length
 }finally{registry.release(info.name,ref)}
}

/** Synchronous disk mutation gate: do not replace files while any host or admission is live. */
export function assertPluginPackageIdle(name:string):void{
 if(startingPlugins.has(name)||registry.get(name))throw Error(tm('errPlugin.host.e19'))
}

/** Market-owned, per-plugin mutation fence. Never stops another plugin or an
 * unrelated app service. The decision is made in the owning workbench window;
 * a changed host lease during the dialog aborts rather than killing a new host. */
export async function withPluginPackageMutation<T>(name:string,confirm:(displayName:string,refs:number)=>Promise<boolean>,mutate:()=>T):Promise<T>{
 if(packageMutations.has(name))throw Error(tm('errPlugin.host.e20'))
 packageMutations.add(name)
 invalidatePluginConfiguration() // revoke old explicit previews before any asynchronous stop/dialog/mutation
 try{
  const starting=startingPlugins.get(name)
  if(starting)await starting.catch(()=>{})
  const hosted=registry.get(name)
  if(hosted){
   if(hosted.kind!=='plugin')throw Error(tm('errPlugin.host.e21'))
   const stamp=registry.leaseSnapshot(name)
   const result=await stopHost(registry,name,
    (host)=>host===hosted&&host.kind==='plugin'&&host.client.alive,
    host=>host.kind==='plugin'?confirm(host.info.displayName,stamp?.refs.length??0):Promise.resolve(false),
    host=>{if(host.kind==='plugin')host.client.close()})
   if(!result.ok)throw Error(result.reason??tm('errPlugin.host.e22'))
   let timer:NodeJS.Timeout|undefined
   try{await Promise.race([hosted.stopped,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error(tm('errPlugin.host.e23'))),6000);timer.unref()})])}
   finally{if(timer)clearTimeout(timer)}
  }
  assertPluginPackageIdle(name)
  return mutate()
 }finally{packageMutations.delete(name)}
}
