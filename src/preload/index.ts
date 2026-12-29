import type { DropVoice } from '../shared/islandDrop.ts'
import type { DesktopStartResult, DesktopState } from '../shared/desktop'
import type { ConflictAction, ConflictAgent, ConflictApplyResult, ConflictChooseResult, ConflictProposeResult, ConflictSplit, ConflictState } from '../shared/skillConflictTypes.ts'
import type {WorkflowPointer,WorkflowLibrary,WorkflowForm,WorkflowNode} from '../shared/botWorkflow'
import type {VectorCloseMessage} from '../shared/vectorLifecycle.ts'
import type {BotDirectTarget,BotScopeDraft,BotScopeView} from '../shared/botTextScope.ts'
import type {ClaudeFileView,ClaudeFileAction} from '../shared/botClaudeFile.ts'
import type {BotRehearsalAction,BotRehearsalView} from '../shared/botRehearsal.ts'
import type { BotHistoryPage, BotHistoryScope } from '../shared/botHistory.ts'
import type {BotMemoryReference} from '../shared/botMemory.ts'
import type { BotRelayProposal, NativeBatchAction, NativeBatchView, BotRelayDraftDetails, BotRelayExecutionView, BotRelayClaudePreflight, BotRelayBindingView, BotRelayBindingResult } from '../shared/botRelayProposal.ts'
import type { BotDraft, BotIdentity, BotIdentityEdit, BotKey, BotOrder, BotOrderView, BotProjectBriefEdit, BotReply, BotRunKey, ProjectBotView } from '../shared/projectBot.ts'
import type { BotConversation, BotConversationKey, BotConversationSummary, BotConversationReady, BotModelCatalog, BotConversationParams } from '../shared/botConversation.ts'
import type { AssetFilter } from '../shared/conversationShelf'
import type { CrewArchive, CrewFileRef } from '../shared/shelfCrew.ts'
import type { CanvasDiskState } from '../shared/firstRunFlow.ts'
import type { BuiltinAgentId } from '../shared/agentIds.ts'
import type { CodeDiff, CodeLog, AssetUsage, AssetScope, AssetResult, AssetPage, AssetBoxes, AssetRef, BoxId, PlacedFile } from '../shared/assetTransfer.ts'
import type { HostTaskSelection, RoomSendPreview, RoomSendState } from '../shared/roomSend.ts'
import type { PaneRef } from '../shared/roomAgent.ts'
import type { LocalNotice } from '../shared/localPageUrl.ts'
import type { ReviewDraftSnapshot, ReviewDraftActionResult, ReviewEvidenceResult } from '../shared/roomReviewDraft.ts'
import type { RoomRefusal } from '../shared/roomAgent.ts'
import type { ScopeSelection, ScopeResult, PaneScopeQuery, PaneScopeReply, ScopeChange } from '../shared/roomAgent.ts'
type AccountsResult = { ok: true; state: import('../shared/accounts').AccountsState; accountId?: string } | { ok: false; error: string; message: string }
import type { RoomFocusSpaceEvent, RoomIpcResult, RoomJoinedEvent, RoomJoinRequestEvent, RoomJoinResult, RoomStatus, RoomProfileSetResult } from '../shared/roomStatus.ts'
import type { Card, CardInput, CardIpcResult, CardPatch } from '../shared/roomCards.ts'
import type { TaskIpcResult, TaskMsg, TaskNoticeEvent, TasksPageResult, TasksSnapshotResult } from '../shared/roomTasks.ts'
import type { LedgerMarks } from '../shared/statusLedger.ts'
import type { GanttPlan, PlanList, PlanWriteResult } from '../shared/ganttPlan.ts'
import type { AccountDevices, AccountResult, AccountStatus } from '../shared/account'
import type { UsageActivitySnapshot, ActivityKey } from '../shared/activity.ts'
import type { PluginAuthorizationAction, PluginAuthorizationResult } from '../shared/pluginAuthorization'
import type { PluginChange } from '../shared/pluginChange.ts'
import type { RuntimeMonitorSnapshot } from '../shared/runtimeResources.ts'
import type { PerfTierSetting, PerfTierSnapshot } from '../shared/perfTier.ts'
import type { HistorySummary } from '../shared/historyCatalog'
import type { UsageQuery, UsageSnapshot } from '../shared/usage.ts'
import type {Favorites,FavoriteChange} from '../shared/browserFavorites'
import { createSharedChannel } from '../shared/sharedChannel'
import { watchShellReady } from '../shared/shellReady'
import type { CapabilityBundleStatus, CapabilityModule } from '../shared/builtinCapabilities.ts'
import type { CodeGraphResult } from '../shared/codeGraph.ts'
import type { BoardRow, Overlap } from '../shared/board'; import type { ChatStatusMap, ChatStatusPatch } from '../shared/chatStatus'
import type { Space } from '../shared/spaces'
import type { EditAction } from '../shared/editMenu'
import type { AdoptRequest, StageRequest, StageResponse } from '../shared/attachmentsIpc'
import type { PreflightResult } from '../shared/mergePreflight'
import type { ImpactResult } from '../shared/repoImpact'
import { contextBridge, ipcRenderer, IpcRendererEvent, webUtils } from 'electron'
import type { CloudErrorCode } from '../shared/cloudExecution.ts'
import type { AiSettingsPatch, CloudMachineInput, CloudMachineResult, CloudMachineView } from '../shared/cloudMachines.ts'
import type {
  RemoteTask, RemoteTaskCancelResult, RemoteTaskFetchResult, RemoteTaskListResult, RemoteTaskLogResult, RemoteTaskPlainResult, RemoteTaskPullIpcResult,
} from '../shared/cloudTasks.ts'
import type { OmpStatus } from '../shared/ompSetup.ts'
import { reclaim } from './reclaim.ts'
import type { SymbolGraphResult } from '../shared/symbolGraph.ts'
import type { Neighborhood, ProviderInfo, SymbolRef } from '../shared/symbolProvider.ts'
import type {
  Project, DirEntry, RecentFile, UserTerm,
  PtyCreateOptions,
  TextFileResult,
  ImageFileResult,
  BizoneCheck,
  BizoneProject,
  BizoneMedia,
  InsertResult,
  OpResult,
  PathProbe,
  GitStatus,
  GitDiffResult,
  GitCommit,
  GitCommitFile,
  AiResult,
  SessionIndex,
  SessionExchange,
  SessionLast,
  IslandState,
  IslandAction,
  AgentProbe,
  SkillStatus,
  HookStatus,
  AgentRole,
  SecretMeta,
  SecretReveal,
  SecretSaveInput,
  SecretsStatus,
  SecretBackupCommit,
  SecretBackupDecrypt,
  SecretBackupExportResult,
  SecretBackupPick,
  SecretBackupPreview,
  WikiStatus,
  WikiQueryResult,
  WikiInboxItem,
  Backlink,
  WikiHit,
  ArchiveItem,
  WikiCommit,
  WikiGraph,
  LintFinding,
  WikiStats,
  WikiBaseView, WikiBaseKind, WikiBasePerm, WikiAddBaseResult, WikiUpdateBaseResult, WikiRemoveBaseResult,
  WikiOpenObsidianResult, WikiBaseOverview, WikiRebuildIndexResult, WikiIndexEstimate, WikiIndexStart, JobStatus,
  RulesStatus,
  Footprint,
  InstallPlan,
  UpdateInfo, RevokedState, ProjectStatus, BoardColumn, GanttTask, GanttClearRange, TodoItem,
  RenameFolderResult, RelocateResult, StarterResult, SnapshotRect, SnapshotResult,
  SkillDirEntry, SkillDirAddResult, SkillListResult,
  SkillCopyResult, SkillDisableResult, SkillExposureState, SkillLibrarySnapshot, SkillCategorizeResult, AgentKind,
  PluginInfo, PluginRegistryEntry, PluginUnavailableEntry
} from '../shared/types'
import type { CliAuthState, GpuInfo, InstallState, LoginState, PhoneStatus, SkillWhoData, UsageData } from '../shared/types'
import type { ViewerBundleId, ViewerDownloadResult, ViewerProgress } from '../shared/viewerDeps.ts'
import type { ViewerProbe, ViewerTicket } from '../shared/filePreview.ts'

import { AGENT_CHAT_EVENT_CHANNEL, AGENT_CHAT_BRIEFS_CHANNEL } from '../shared/agentChat.ts'
import type {
  ChatEvent,
  AgentChatStartParams,
  AgentChatStartResult,
  AgentChatSendResult,
  AgentApprovalHookStatus,
  AgentChatEventEnvelope,
  ApprovalScope,
  CliInfo,
  PluginListReply,
  SessionBrief,
  EnqueueResult,
  QueueViewWire
} from '../shared/agentChat.ts'
import type { RosterOp, WaitingPick } from '../shared/teamRoster.ts'
import type { TeamEnvelope } from '../shared/teamProtocol.ts'; import type { CrewTrace, CrewTraceRef } from '../shared/crewTimeline.ts'
import type { TeamTemplate } from '../shared/teamTemplates.ts'
import type { CardAnswer } from '../shared/chatCard.ts'
import type { ScenarioPack } from '../shared/scenarioTaxonomy.ts'

// PTY 创建后到 xterm 挂载订阅前，shell 的首批输出（提示符等）会经 IPC 到达，
// 这里先缓冲，等 onData 注册时一次性回放，避免丢失。
//
// **必须有上限。** 这个缓冲只在「创建完到 TerminalView 挂载」这几十毫秒里有用，
// 正常情况下几 KB 就到头了。但它的清空只发生在 onData / kill 两处 ——
// 一旦某个 pty 的视图始终没挂上（创建后 leaf 立刻被关、组件抛错被 ErrorBoundary 兜住、
// MCP 建的终端节点还没渲染就被删），这个数组就再没人来取，
// 而主进程那边还在源源不断往这个 channel 推。跑一晚上的 agent 输出全堆在这儿，
// 表现就是「用着用着内存涨到崩」——且没有任何报错线索。
// 超过上限就丢最老的：这几十毫秒的提示符丢了无所谓，内存爆了是事故。
const PENDING_MAX_BYTES = 256 * 1024

const pendingBuffers = new Map<
  string,
  { chunks: string[]; bytes: number; listener: (e: IpcRendererEvent, d: string) => void }
>()

function startBuffering(id: string): void {
  const buf = {
    chunks: [] as string[],
    bytes: 0,
    listener: (_e: IpcRendererEvent, data: string): void => {
      buf.chunks.push(data)
      buf.bytes += data.length
      while (buf.bytes > PENDING_MAX_BYTES && buf.chunks.length > 1) {
        buf.bytes -= buf.chunks.shift()!.length
      }
    }
  }
  ipcRenderer.on(`pty:data:${id}`, buf.listener)
  pendingBuffers.set(id, buf)
}

/** pty 自己退出时也要收摊：以前只在 onData / kill 里清，自然退出的那条路会漏下监听器 */
function stopBuffering(id: string): void {
  const pending = pendingBuffers.get(id)
  if (!pending) return
  ipcRenderer.removeListener(`pty:data:${id}`, pending.listener)
  pendingBuffers.delete(id)
}

/** 每个新终端就绪没有（shared/shellReady.ts）。自己另挂监听、只看不取：
 *  走 pty.onData 会把上面缓冲的开头输出取走，终端画面就缺一截 */
const shellReady = new Map<string, ReturnType<typeof watchShellReady>>()

function watchReady(id: string, marks: boolean): void {
  const forget = (): void => { shellReady.delete(id) }
  shellReady.set(id, watchShellReady(marks, (onData, onExit) => {
    const data = (_e: IpcRendererEvent, d: string): void => onData(d)
    const exit = (): void => onExit()
    ipcRenderer.on(`pty:data:${id}`, data)
    ipcRenderer.once(`pty:exit:${id}`, exit)
    return () => {
      ipcRenderer.removeListener(`pty:data:${id}`, data)
      ipcRenderer.removeListener(`pty:exit:${id}`, exit)
    }
  }))
  ipcRenderer.once(`pty:exit:${id}`, forget)
}

// ── agentChat 的事件通道：单一常驻频道 + 模块加载期就挂好的永久监听器 ──────────────
//
// 上面 pty 那套「invoke 一 resolve 就开始缓冲」的范式**不能照搬到这里**，2026-08-17
// 全分支最终评审 C1 实测（隔离 Electron 探针，30 次采样）证实了这一点：
//   - `pty:create` 的主进程 handler 里**没有**同步 `wc.send`，第一批数据要等 pty 真的
//     吐字节，那时 await 早就回来了——范式成立的前提是这个，不是「await 之后就安全」。
//   - `agentChat:start` 的 handler 在 `return` **之前**就同步走完 deliverMessage →
//     restartAndDeliver → handleEvent → wc.send。事件先于 invoke 的 reply 到达渲染进程，
//     此刻按 sessionId 命名的动态频道上一个监听器都没有 → Electron 直接丢弃。
//     探针数字：同步推的一组 30 条只捕获到 1 条；把 send 推迟到 handler 返回之后的
//     对照组 30/30。丢掉的正好是「你选了这次不装，本次会话没有审批保护」那条硬验收
//     notice——用户以为自己受保护，其实没有。
//
// 所以这里不再有「什么时候开始缓冲」这个问题：频道是固定的 AGENT_CHAT_EVENT_CHANNEL，
// 监听器在**模块加载期**（preload 执行的第一时间，远早于任何 invoke）就挂上，按 payload
// 里的 sessionId 路由——有订阅者直接投递，没有就先缓冲，等 onEvent 来取。
// 「订阅之前的事件」结构上不可能丢，不依赖任何时序假设。
//
// 按事件条数而不是字节数设上限：ChatEvent 是结构化对象不是原始字节流。正常情况下
// 缓冲窗口只有毫秒级（start() 返回后的同一个 tick 里就会调 onEvent），远碰不到这个
// 上限；留着只是防"调用方一直不订阅"这种极端情况把内存吃穿，跟 pty 的字节上限同一用途。
const AGENT_CHAT_PENDING_MAX_EVENTS = 1000

/** sessionId → 已注册的订阅回调。用 Set 而不是单个回调：动态频道时代 `ipcRenderer.on`
 *  允许同一个会话挂多个监听器，换成 Map<string, cb> 会让"第二个订阅者静默顶掉第一个"
 *  变成一个没有任何信号的新行为差异。 */
const agentChatListeners = new Map<string, Set<(e: ChatEvent) => void>>()
/** sessionId → 还没人订阅时先攒下的事件。第一个订阅者取走后即删除。 */
const agentChatPendingEvents = new Map<string, ChatEvent[]>()

/** 已经调用过 stop() 的会话 id——只增不删。2026-08-17 全分支最终评审 Minor-1 实测：
 *  `agentChat:stop` 在主进程只是 `sessions.delete(id)` + `proc.kill()`，管道里已经在飞
 *  的 stdout 仍会被 `wireProc` 的 `data` 回调继续翻译、`emitEvent` 只判 `wc.isDestroyed()`
 *  不判会话还在不在表里——于是 stop() 之后仍可能有尾随事件送到这个常驻监听器。这些
 *  sessionId 在下面的监听器里如果按老规矩"没有订阅者就缓冲"，会在 agentChatPendingEvents
 *  里建一条**永远没人来取**的条目（实测：`stop` 后 pending 从 1 涨到 2 且不再清，
 *  其中 `exec.done.output` 是未截断的全量工具输出）——这个 app 是长跑工具，用户全天
 *  开着，关一个 agent 节点漏一点、渲染进程活多久就攒多久。
 *
 *  这个集合本身只增不删，是刻意的取舍：每项只有一个 sessionId 字符串（sessionId 由
 *  session.ts 用 `ac-${nextId++}` 递增生成，进程内不会重复，见 src/main/agentChat/
 *  session.ts），代价是几十字节；换来的是防住一整条 ChatEvent（可能带着未截断的工具
 *  输出）永久滞留在 agentChatPendingEvents 里。用一个有界的小代价换一个无界的大代价——
 *  跟本仓库「长跑资源」那份立档同一个判断依据："不是泄漏是固定成本×规模"，这里的规模是
 *  "这个渲染进程活着的这段时间里，用户关过多少个 agent 会话"，比 PTY scrollback 那个
 *  量级小得多，不值得为了摊平这几十字节再引入一个定时器去清它、平添一个新的时序假设。
 *
 *  **绝不能反过来做成白名单**（只有 start() resolve 之后才允许缓冲）——那样会把 C1
 *  刚修好的窗口重新打开：最早那批事件正是在 start() 的 promise resolve 之前就同步
 *  到达的，此时还不知道 sessionId 是"活的"，白名单里不会有它。 */

// 浏览器节点的两个广播频道：一个频道只挂一个 ipc 监听，订阅者在 sharedChannel 里分发（理由与测试见那边）
const onSkillUsageChanged = createSharedChannel<UsageData>(ipcRenderer, 'skillUsage:changed')
const onBrowserRoute = createSharedChannel<{guestId:number;url:string}>(ipcRenderer, 'browser:route')
const onBrowserFavorites = createSharedChannel<Favorites>(ipcRenderer, 'browser:favoritesChanged')
// 调度器队列变化的推送（标题栏「等待 N」），同样一个频道一个监听
const onRuntimeWaitingShared = createSharedChannel<{queued:number}>(ipcRenderer, 'runtime:waiting')
// 插件变更（P2 终审）：每个对话的徽标条 / 侧面板 / 对话视图各订一份，十来个对话就超过 EventEmitter 默认 10 个、报 MaxListenersExceededWarning。
// 同样一个频道一个监听，不调高 ipcRenderer 的上限——它是所有频道共用的一个 emitter，调高会把别处真的泄漏也一起藏起来
const onBotProfileChanged = createSharedChannel<BotKey>(ipcRenderer, 'botProfile:changed')
const onPluginsChangedShared = createSharedChannel<PluginChange>(ipcRenderer, 'plugins:changed')

const stoppedAgentChatSessionIds = new Set<string>()

ipcRenderer.on(AGENT_CHAT_EVENT_CHANNEL, (_e: IpcRendererEvent, envelope: AgentChatEventEnvelope) => {
  if (!envelope || typeof envelope.sessionId !== 'string') return
  const subs = agentChatListeners.get(envelope.sessionId)
  if (subs && subs.size > 0) {
    for (const cb of subs) cb(envelope.event)
    return
  }
  // 会话已经 stop() 过：不会再有人订阅，尾随事件直接丢弃，不再建缓冲条目
  // （见上面 stoppedAgentChatSessionIds 的注释）。
  if (stoppedAgentChatSessionIds.has(envelope.sessionId)) return
  let buf = agentChatPendingEvents.get(envelope.sessionId)
  if (!buf) {
    buf = []
    agentChatPendingEvents.set(envelope.sessionId, buf)
  }
  buf.push(envelope.event)
  if (buf.length > AGENT_CHAT_PENDING_MAX_EVENTS) buf.shift()
})

/** 看板与「协作」页的会话快照（主进程 briefPush.ts 推整份）。同上在**模块加载期**挂监听；
 *  每次推的都是全量，所以只留最新一份 —— 没人订阅时也不会越攒越多 */
let latestBriefs: SessionBrief[] | null = null
const briefListeners = new Set<(list: SessionBrief[]) => void>()
ipcRenderer.on(AGENT_CHAT_BRIEFS_CHANNEL, (_e: IpcRendererEvent, list: SessionBrief[]) => {
  if (!Array.isArray(list)) return
  latestBriefs = list
  for (const cb of briefListeners) cb(list)
})

/** 会话被主动关闭时收摊——订阅表与缓冲区都留着也没人取了，跟 pty 的 stopBuffering 同一处理。
 *  额外记一笔"这个会话已经死了"（见 stoppedAgentChatSessionIds），挡住关闭之后的尾随事件
 *  重新建一条没人取的缓冲。 */
function stopAgentChatBuffering(sessionId: string): void {
  agentChatListeners.delete(sessionId)
  agentChatPendingEvents.delete(sessionId)
  stoppedAgentChatSessionIds.add(sessionId)
}

/** 从 additionalArguments 里取主进程塞进来的构建信息（同步，界面首帧就能用） */
function argOf(name: string): string {
  const p = `--${name}=`
  return process.argv.find((a) => a.startsWith(p))?.slice(p.length) ?? ''
}

/** 首帧的界面语言：先同步问主进程现在是哪种（i18n:lang），问不到才退回启动参数。
 *  启动参数在窗口创建时就定死了：运行中切过语言再重新加载（首启兜底的「重新加载」、⌘R），只看它会回到启动时那种语言（2026-11-28） */
function initialLang(): 'zh' | 'en' {
  try {
    const v: unknown = ipcRenderer.sendSync('i18n:lang')
    if (v === 'en' || v === 'zh') return v
  } catch { /* 主进程没登记（不该发生）：退回启动参数 */ }
  return argOf('eas-lang') === 'en' ? 'en' : 'zh'
}

/** 跟 main/prefs.ts 的 Prefs 手动保持同步——那边字段变了这里也要跟着改。
 *  没有直接 import type { Prefs }：preload 和 main 各自的类型入口，历史上这里
 *  就是手抄一份最小形状，这次新增字段沿用同一约定，不引入新的跨进程类型耦合。 */
/** 档位页的三项（shared/permissionTiers.ts 的 PermissionValues 手抄 —— preload 不跨进程 import 类型，同 PrefsSnapshot） */
interface PermissionValuesSnapshot {
  sandbox: 'read-only' | 'workspace-write' | 'danger-full-access'
  ompApproval: 'always-ask' | 'write' | 'yolo'
  quota: boolean
}

interface PrefsSnapshot {
  /** 新征询卡总开关（默认开）；已有卡和权限审批不受影响 */
  chatCards: boolean
  /** 对话底部「继续」条总开关（默认开） */
  continueHint: boolean
  /** 规范文件同级互通：项目 / 总纲领（默认开） */
  rulesSyncProject: boolean
  rulesSyncGlobal: boolean
  /** 同一段对话中途换 agent（试用，默认关）。没开时整项不出现 */
  experimentalAgentSwitch?: true
  experimentalDesktopControl?: false
  /** 自动继续的上限（设置页可调） */
  autoContinueLimits: { rounds: number; minutes: number; tokensWan: number; requests: number; noProgress: number }
  /** 要不要有灵动岛（屏幕顶部那个状态胶囊）。关掉后那扇窗口根本不建 */
  island: boolean
  /** 专注模式（状态面板底栏开关）：收起待处理 + 不弹提醒；见 main/prefs.ts */
  focusMode: boolean
  /** 防抢焦点（macOS）：被后台进程抢走前台时自动抢回 */
  focusGuard: boolean
  startupIntro: boolean; autoUpdateCheck: boolean
  telemetry: boolean; improvementPlan?: boolean; improvementAsked?: boolean
  /** 快照后怎么处理标记。未设置 = 每次都问 */
  clearShapesAfterSnapshot?: 'keep' | 'clear'
  recentDocsOnly: boolean
  /** 用户改过的快捷键 `{ id: 组合串 }`，只存改过的。见 src/shared/shortcuts.ts。
   *  **这份是 main/prefs.ts 的 Prefs 手抄过来的**（刻意不跨进程 import 类型），
   *  加字段两边都要加 —— 见 13 号图纸的跨文件同步清单。 */
  shortcutOverrides?: Record<string, string>
  /** 界面语言偏好（跟随系统 / 中文 / English），见 main/prefs.ts */
  lang: 'system' | 'zh' | 'en'
  /** 首启选择（2026-10-11，见 shared/firstRunChoice.ts 与 main/prefs.ts）：AI 对话默认权限档 */
  chatPermission: 'guarded' | 'full'
  /** 档位页存的新对话默认沙箱细档（2026-11-18，见 shared/permissionTiers.ts）。缺省 = 按 chatPermission 派生 */
  defaultSandbox?: 'read-only' | 'workspace-write' | 'danger-full-access'
  /** 是否同意读取 Claude Code 额度（读钥匙串令牌 + 调 /api/oauth/usage）。未同意时主进程最底层不读不发 */
  quotaApiConsent: boolean
  /** 同意之后放没放行（F8，见 shared/firstRunChoice.ts 的 quotaMayRead）：缺省 = 放行（老用户）；false = 扣住，等点「额度」/「读取」 */
  quotaReleased?: boolean
  /** 做过哪一版首启选择；缺省 = 没选过 */
  firstRunChoiceVersion?: number
  /** `damaged` = prefs.json 坏了、按收紧重建（没有版本号 → 会弹，预选收紧） */
  firstRunChoiceSource?: 'user' | 'migrated' | 'damaged'
  /** 首启进度（C 期任务 6，见 main/prefs.ts）：缺省 = 老用户 / 验收实例；`started` 新装确认时主进程写；`done` 只经 `prefs.firstRunDone()` 写（不能 prefs.set） */
  firstRunFlow?: 'started' | 'done'
  /** 只在主进程内存里、永不落盘：这次运行写不了 prefs.json（读不到 / 坏了没能留底），或首启确认没写成 */
  prefsUnsaved?: true
  /** 只在内存里、永不落盘，和 prefsUnsaved 同时在加载时定：`unreadable` 读不到 · `noCopy` 坏了且没能留底 */
  prefsUnsavedWhy?: 'unreadable' | 'noCopy'
  /** 本机档位（2026-10-19，见 shared/perfTier.ts）。写只走 `perf.setTier`（prefs.set 也会转调同一个主进程写入口） */
  perfTier: PerfTierSetting
  /** 每个 CLI 上一次明确选择的模型与档位，新对话继承。 */
  lastModelChoice?: Record<string, { model: string; effort: string }>
}

import type { VectorOpen, VectorResult, VectorSessionView, VectorStatus, VectorTool, VectorFormat, VectorRevision, VectorTheme, VectorWorkspaceSave } from '../shared/vectorEditor.ts'
import type { VectorPackStatus, VectorPullResult } from '../shared/vectorDownload.ts'

const api = {
  reclaim,
  vector: {
    onClose: (callback:(message:VectorCloseMessage)=>void):(()=>void)=>{
      const listener=(_e:unknown,message:VectorCloseMessage)=>callback(message)
      ipcRenderer.on('vector:closeRequest',listener)
      return()=>{ipcRenderer.removeListener('vector:closeRequest',listener)}
    },
    resolveClose: (requestId:string,accepted:boolean):Promise<boolean>=>ipcRenderer.invoke('vector:resolveClose',requestId,accepted),
    packStatus: (projectId: string): Promise<VectorPackStatus> => ipcRenderer.invoke('vector:packStatus', projectId),
    download: (projectId: string, nodeId: string): Promise<VectorPullResult> => ipcRenderer.invoke('vector:download', projectId, nodeId),
    cancelDownload: (nodeId: string): Promise<boolean> => ipcRenderer.invoke('vector:cancelDownload', nodeId),
    open: (input: VectorOpen): Promise<VectorResult<VectorSessionView>> => ipcRenderer.invoke('vector:open', input),
    status: (id: string, theme?: VectorTheme): Promise<VectorResult<VectorStatus>> => ipcRenderer.invoke('vector:status', id, theme),
    retryRestore: (id: string): Promise<VectorResult<boolean>> => ipcRenderer.invoke('vector:retryRestore', id),
    tool: (id: string, tool: VectorTool): Promise<VectorResult<boolean>> => ipcRenderer.invoke('vector:tool', id, tool),
    saveWorkspace: (id: string, allowPartial?: boolean): Promise<VectorResult<VectorWorkspaceSave>> => ipcRenderer.invoke('vector:saveWorkspace', id, allowPartial),
    capture: (id: string, format: VectorFormat): Promise<VectorResult<VectorRevision>> => ipcRenderer.invoke('vector:capture', id, format),
    close: (id: string, discard: boolean): Promise<VectorResult<boolean>> => ipcRenderer.invoke('vector:close', id, discard),
  },
  assetShelf: {
    crew:(scope:AssetScope):Promise<AssetResult<CrewArchive>>=>ipcRenderer.invoke('assetShelf:crew',scope),
    crewFile:(scope:AssetScope,ref:CrewFileRef):Promise<AssetResult<{path:string}>>=>ipcRenderer.invoke('assetShelf:crewFile',scope,ref),
    code: (scope:AssetScope):Promise<AssetResult<CodeLog>> => ipcRenderer.invoke('assetShelf:code',scope),
    /** Task 6B: the real path of a relative path listed in this chat's code log (anything else → 'scope' / 'missing') */
    codeFile: (scope:AssetScope,rel:string):Promise<AssetResult<{path:string}>> => ipcRenderer.invoke('assetShelf:codeFile',scope,rel),
    codeDiff: (scope:AssetScope,rel:string):Promise<AssetResult<CodeDiff>> => ipcRenderer.invoke('assetShelf:codeDiff',scope,rel),
    usage: (scope:AssetScope):Promise<AssetResult<AssetUsage>> => ipcRenderer.invoke('assetShelf:usage',scope),
    catalog: (scope: AssetScope, offset=0,filter:AssetFilter='all'): Promise<AssetResult<AssetPage>> => ipcRenderer.invoke('assetShelf:catalog', scope, offset, filter),
    boxes: (projectId: string): Promise<AssetResult<AssetBoxes>> => ipcRenderer.invoke('assetShelf:boxes', projectId),
    add: (projectId: string, box: BoxId, ref: AssetRef): Promise<AssetResult<{duplicate:boolean;id:string}>> => ipcRenderer.invoke('assetShelf:add', projectId, box, ref),
    /** The guarded real path of a receipt — for placing and for the shelf's full-screen open alike (no file kind is refused) */
    resolve: (projectId: string, ref: AssetRef): Promise<AssetResult<PlacedFile>> => ipcRenderer.invoke('assetShelf:resolve', projectId, ref),
    thumbnail: (projectId: string, ref: AssetRef): Promise<string|null> => ipcRenderer.invoke('assetShelf:thumbnail', projectId, ref)
  },
  cloudExecution: {
    setManualEnabled:(v:{id:string;nodeId:string;revision:number;on:boolean}):Promise<boolean>=>ipcRenderer.invoke('cloudExecution:setManualEnabled',v),
    testProject:(projectId:string):Promise<import('../shared/manualCloudTests').TestProjectInfo|null>=>ipcRenderer.invoke('cloudExecution:testProject',projectId),
    onReceiptClick:(cb:(r:import('../shared/manualCloudTests').CloudReceiptLink)=>void)=>{const fn=(_e:unknown,r:import('../shared/manualCloudTests').CloudReceiptLink)=>cb(r);ipcRenderer.on('cloudExecution:receiptClick',fn);return ()=>{ipcRenderer.removeListener('cloudExecution:receiptClick',fn)}},
    onChange: (fn: () => void): (() => void) => {
      const h = (): void => fn()
      ipcRenderer.on('cloudExecution:changed', h)
      return () => ipcRenderer.removeListener('cloudExecution:changed', h)
    },
    /** 不给 = 只读；null = 本机；机器 id = 选那台（要存在、没停用、已授权） */
    preference: (sessionId: string, machine?: string | null): Promise<{ ok: boolean; machine?: string | null; preferred?: boolean; supported?: boolean; error?: string }> =>
      ipcRenderer.invoke('agentChat:cloudPreference', sessionId, machine)
  },
  cloudMachines: {
    list: (): Promise<CloudMachineView[]> => ipcRenderer.invoke('cloudMachines:list'),
    save: (input: CloudMachineInput, id?: string): Promise<CloudMachineResult> => ipcRenderer.invoke('cloudMachines:save', input, id),
    probe: (id: string): Promise<CloudMachineResult> => ipcRenderer.invoke('cloudMachines:probe', id),
    setDisabled: (id: string, on: boolean): Promise<CloudMachineResult> => ipcRenderer.invoke('cloudMachines:setDisabled', id, on),
    /** 只改远程 AI 开关 / 权限档 / 时长（不加 revision，不作废进行中的隔离命令轮） */
    setAi: (id: string, patch: AiSettingsPatch): Promise<CloudMachineResult> => ipcRenderer.invoke('cloudMachines:setAi', id, patch),
    remove: (id: string, opts?: import('../shared/cloudMachines').CloudMachineRemoveOptions): Promise<import('../shared/cloudMachines').CloudMachineRemoveResult> => ipcRenderer.invoke('cloudMachines:remove', id, opts),
    /** path=null 去掉对应；path 字符串 = 改指现成文件夹（先 hello 校验，过了才存）。 */
    setProject: (id: string, root: string, path: string | null): Promise<CloudMachineResult> => ipcRenderer.invoke('cloudMachines:setProject', id, root, path),
    /** 只生成安装脚本的文本给用户自己去跑；本应用从不执行它。编辑时带 machineId：主进程把这台机器工作根以外的旧文件夹也写进授权。 */
    provisionScript: (input: { account: string; runnerPath: string; workRoot: string; machineId?: string }): Promise<{ ok: true; script: string } | { ok: false; error: CloudErrorCode }> =>
      ipcRenderer.invoke('cloudMachines:provisionScript', input),
    /** 「填 IP 就能用」：状态全在主进程，界面收 SetupView 照着画；回来的视图里永远没有密码 */
    setupGet: (): Promise<import('../shared/cloudMachineSetup').SetupView> => ipcRenderer.invoke('cloudMachines:setupGet'),
    setupAct: (action: import('../shared/cloudMachineSetup').SetupAction): Promise<import('../shared/cloudMachineSetup').SetupView> => ipcRenderer.invoke('cloudMachines:setupAct', action),
    onSetupChange: (cb: (view: import('../shared/cloudMachineSetup').SetupView) => void): (() => void) => {
      const h = (_e: unknown, view: import('../shared/cloudMachineSetup').SetupView): void => cb(view)
      ipcRenderer.on('cloudMachines:setupChanged', h)
      return () => ipcRenderer.removeListener('cloudMachines:setupChanged', h)
    },
    onChange: (fn: () => void): (() => void) => {
      const h = (): void => fn()
      ipcRenderer.on('cloudMachines:changed', h)
      return () => ipcRenderer.removeListener('cloudMachines:changed', h)
    },
  },
  /** 远程 AI 子任务（第二期）：入参只有 taskId，本机项目路径、机器、远端仓库一律由主进程从账本与机器档案取 */
  cloudTasks: {
    /** corrupt = 账本读坏了（此时不接新派活） */
    list: (): Promise<RemoteTaskListResult> => ipcRenderer.invoke('cloudTasks:list'),
    /** 从 offset 起读远端日志一段；next 是下次的 offset，done = 已结束且读完 */
    log: (taskId: string, offset: number): Promise<RemoteTaskLogResult> => ipcRenderer.invoke('cloudTasks:log', taskId, offset),
    cancel: (taskId: string): Promise<RemoteTaskCancelResult> => ipcRenderer.invoke('cloudTasks:cancel', taskId),
    /** 取回到 refs/tavo/…（不动用户分支）；tip / base 给 diff 视图（git:commitDiff），project 是本机项目根 */
    fetch: (taskId: string): Promise<RemoteTaskFetchResult> => ipcRenderer.invoke('cloudTasks:fetch', taskId),
    /** 把改动作为未提交改动落进本机工作区；dirty / conflict 时一个字节不动并列出文件 */
    pull: (taskId: string): Promise<RemoteTaskPullIpcResult> => ipcRenderer.invoke('cloudTasks:pull', taskId),
    /** 远端删工作树与分支、本机删取回的引用并标记已丢弃 */
    discard: (taskId: string): Promise<RemoteTaskPlainResult> => ipcRenderer.invoke('cloudTasks:discard', taskId),
    /** 账本任何改动推一次全部任务视图（不带日志全文） */
    onChange: (fn: (tasks: RemoteTask[]) => void): (() => void) => {
      const h = (_e: IpcRendererEvent, tasks: RemoteTask[]): void => fn(tasks)
      ipcRenderer.on('cloudTasks:changed', h)
      return () => ipcRenderer.removeListener('cloudTasks:changed', h)
    },
  },
  /** 系统菜单（main/appMenu.ts）：报首启层开合（开着时「设置…」置灰）、收菜单命令 */
  appMenu: {
    setFirstRunOpen: (open: boolean): void => ipcRenderer.send('app:firstRunOpen', open),
    onCommand: (cb: (c: 'settings') => void): (() => void) => {
      const h = (_e: IpcRendererEvent, c: 'settings'): void => cb(c)
      ipcRenderer.on('app:menuCommand', h)
      return () => ipcRenderer.removeListener('app:menuCommand', h)
    }
  },
  /** 应用级的只读状态（首启 C 期任务 6） */
  app: {
    /** 登录 shell 的 $PATH 合并进探测环境没有（main/probeEnv.ts 的 applyLoginShellPath）：首启引导等它回来再查一次三家 */
    loginPathSettled: (): Promise<boolean> => ipcRenderer.invoke('app:loginPathSettled')
  },
  /** 界面语言：首帧同步问主进程（i18n:lang，重新加载后也是切过之后的语言），问不到退回启动参数（main/i18n.ts langArg）；之后听主进程广播的切换 */
  i18n: {
    lang: initialLang(),
    onChange: (fn: (lang: 'zh' | 'en') => void): (() => void) => {
      const h = (_e: Electron.IpcRendererEvent, lang: 'zh' | 'en'): void => fn(lang)
      ipcRenderer.on('i18n:changed', h)
      return () => ipcRenderer.removeListener('i18n:changed', h)
    }
  },
  usage: {
    activity: (): Promise<UsageActivitySnapshot> => ipcRenderer.invoke('usage:activity'),
    activityEvent: (key: Exclude<ActivityKey,'chat'>): void => ipcRenderer.send('usage:activityEvent',key),
    receipt: (mode: 'copy'|'save', data: string): Promise<{ok:boolean;cancelled?:boolean;path?:string;error?:string}> => ipcRenderer.invoke('usage:receipt',mode,data),
    query: (q: UsageQuery): Promise<UsageSnapshot> => ipcRenderer.invoke('usage:query', q),
    stage: (id: string, stage: string): Promise<void> => ipcRenderer.invoke('usage:stage', id, stage),
    export: (q: UsageQuery): Promise<{ok: boolean; cancelled?: boolean; path?: string; error?: string}> => ipcRenderer.invoke('usage:export', q)
  },
  platform: process.platform,
  /** GPU 加速有没有生效。**排障用** —— Windows 上退回软件合成时，
   *  毛玻璃/圆角/阴影全由 CPU 画，界面会卡到「未响应」 */
  gpuInfo: (): Promise<GpuInfo> => ipcRenderer.invoke('app:gpuInfo'),
  /** 这个包是哪一版、是不是打包过的。界面底部的水印用它 —— 装了三个版本还开着旧包
   *  这种事真发生过，排查时先怀疑代码、最后才发现开的不是新包，白花很多时间。 */
  build: { version: argOf('eas-version'), packaged: argOf('eas-packaged') === '1' },
  // 从访达拖进来的 File 取真实路径。
  // Electron 32 起 File.path 被移除了，直接读会拿到 undefined 且**不报错**——
  // 结果是一堆空路径还以为代码写对了。必须走 webUtils。
  pathForFile: (f: File): string => {
    try {
      return webUtils.getPathForFile(f)
    } catch {
      return ''
    }
  },
  codeGraph: {
    /** 扫一个项目，返回模块依赖图 + 领地聚合 + 循环分级。
     *  **返回真类型不是 unknown** —— 跨层的线上类型只许有一份定义
     *  （omp 那次「删字段静默失效」咬过三回，见 `omp/setup.ts` 的注释）。 */
    analyze: (root: string, force?: boolean): Promise<
      { ok: true; graph: CodeGraphResult; fp: string | null } | { ok: false; error: string }
    > => ipcRenderer.invoke('codeGraph:analyze', { root, force: force === true }),
    /** 符号级（文件内结构 ＋ 死代码清单）。第一期只认有 tsconfig 的 TS/JS 项目 */
    symbols: (
      root: string,
      force?: boolean
    ): Promise<{ ok: true; graph: SymbolGraphResult; fp: string | null } | { ok: false; error: string }> =>
      ipcRenderer.invoke('codeGraph:symbols', { root, force: force === true }),
    /** 一个符号的邻域：谁调用了它 / 它调用了谁。
     *  **行列是 0-based（LSP 约定）** —— 转换只许在 `refOf` 那一处做。 */
    neighborhood: (
      root: string,
      ref: SymbolRef
    ): Promise<{ ok: true; neighborhood: Neighborhood } | { ok: false; error: string }> =>
      ipcRenderer.invoke('codeGraph:neighborhood', { root, ref }),
    /** 各语言服务器装没装。**界面上要如实列** —— 没装就说清楚，别静默降级 */
    providers: (
      root: string
    ): Promise<{ ok: true; providers: ProviderInfo[] } | { ok: false; error: string }> =>
      ipcRenderer.invoke('codeGraph:providers', root)
  },
  // Bot metadata and explicitly submitted text conversations. No native resume handle, dispatch authority or caller path.
  projectBots: {
    mountToolConversation:(key:BotConversationKey,pane:import('../shared/botToolConversation').BotToolPane):Promise<BotReply<string>>=>ipcRenderer.invoke('botTools:mount',key,pane),
    onToolPaneQuery:(cb:(q:import('../shared/botToolConversation').BotToolPaneQuery)=>void)=>{
      const h=(_e:unknown,q:import('../shared/botToolConversation').BotToolPaneQuery)=>cb(q)
      ipcRenderer.on('botTools:paneQuery',h);return ()=>ipcRenderer.off('botTools:paneQuery',h)
    },
    replyToolPaneQuery:(id:string)=>ipcRenderer.send('botTools:paneReply',id,true),
    readToolConversation:(key:BotConversationKey,mountId?:string):Promise<BotReply<import('../shared/botToolConversation').BotToolSnapshot|null>>=>ipcRenderer.invoke('botTools:read',key,mountId),
    sendToolConversation:(key:BotConversationKey,id:string,text:string,params:BotConversationParams,mountId:string,mustExist:boolean,retryOf?:string,extra?:import('../shared/botSendExtra').BotSendExtra):Promise<BotReply<BotConversation>>=>ipcRenderer.invoke('botTools:send',key,id,text,params,mountId,mustExist,retryOf,extra),
    detachToolConversation:(key:BotConversationKey,mountId:string):Promise<BotReply<boolean>>=>ipcRenderer.invoke('botTools:detach',key,mountId),
    mergeStatusToolConversation:(key:BotConversationKey):Promise<BotReply<import('../shared/botToolConversation').BotMergeStatus|null>>=>ipcRenderer.invoke('botTools:mergeStatus',key),
    workspaceToolConversation:(key:BotConversationKey):Promise<BotReply<import('../shared/botToolConversation').BotWorkspaceView|null>>=>ipcRenderer.invoke('botTools:workspace',key),
    mergeToolConversation:(key:BotConversationKey,mountId:string):Promise<BotReply<import('../shared/botToolConversation').BotMergeResult>>=>ipcRenderer.invoke('botTools:merge',key,mountId),
    stopToolConversation:(key:BotConversationKey,id:string,mountId:string):Promise<BotReply<boolean>>=>ipcRenderer.invoke('botTools:stop',key,id,mountId),
    approveToolConversation:(key:BotConversationKey,mountId:string,id:string,decision:'allow'|'deny',scope?:'once'|'session-edits'):Promise<BotReply<{ok:boolean}>>=>ipcRenderer.invoke('botTools:approve',key,mountId,id,decision,scope),
    answerToolConversation:(key:BotConversationKey,mountId:string,id:string,status:'answered'|'cancelled',answer?:import('../shared/chatCard').CardAnswer,passcode?:string):Promise<BotReply<{ok:boolean}>>=>ipcRenderer.invoke('botTools:answer',key,mountId,id,status,answer,passcode),
    /** 这段对话派出去的真成员（只读归档）；打开文件只认账本里他交的那一条，打不开时带回是哪种原因 */
    crew:(key:BotConversationKey):Promise<BotReply<CrewArchive>>=>ipcRenderer.invoke('botTools:crew',key),
    crewFile:(key:BotConversationKey,ref:CrewFileRef):Promise<BotReply<AssetResult<{path:string}>>>=>ipcRenderer.invoke('botTools:crewFile',key,ref),
    onToolConversation:(key:BotConversationKey,cb:(snapshot:import('../shared/botToolConversation').BotToolSnapshot)=>void)=>{
      const listener=(_:unknown,s:import('../shared/botToolConversation').BotToolSnapshot)=>{if(s.projectId===key.projectId&&s.botId===key.botId&&s.conversationId===key.conversationId)cb(s)}
      ipcRenderer.on('botTools:progress',listener);return ()=>ipcRenderer.removeListener('botTools:progress',listener)
    },

    create: (d: BotDraft): Promise<BotReply<ProjectBotView>> => ipcRenderer.invoke('projectBot:create', d),
    list: (projectId: string): Promise<BotReply<BotIdentity[]>> => ipcRenderer.invoke('projectBot:list', projectId),
    open: (key: BotKey): Promise<BotReply<ProjectBotView>> => ipcRenderer.invoke('projectBot:open', key),
    updateProjectBrief: (d: BotProjectBriefEdit): Promise<BotReply<string>> => ipcRenderer.invoke('projectBot:updateProjectBrief', d),
    onProfileChanged: onBotProfileChanged,
    updateIdentity: (d: BotIdentityEdit): Promise<BotReply<BotIdentity>> => ipcRenderer.invoke('projectBot:updateIdentity', d),
    createRun: (d: BotKey & { title: string }): Promise<BotReply<BotOrder>> => ipcRenderer.invoke('projectBot:createRun', d),
    readRun: (key: BotRunKey): Promise<BotReply<BotOrderView>> => ipcRenderer.invoke('projectBot:readRun', key),
    avatar: (key: BotKey): Promise<BotReply<Uint8Array | null>> => ipcRenderer.invoke('projectBot:avatar', key),
    readWorkflows:(key:BotKey):Promise<BotReply<WorkflowLibrary>>=>ipcRenderer.invoke('botWorkflow:read',key),
    saveWorkflow:(key:BotKey,revision:string|null,form:WorkflowForm):Promise<BotReply<WorkflowLibrary>>=>ipcRenderer.invoke('botWorkflow:save',key,revision,form),
    reviseWorkflow:(key:BotConversationKey,id:string,rev:string,nodes:WorkflowNode[],choices?:Record<string,import('../shared/botWorkerChoice').WorkerChoice>):Promise<BotReply<BotConversation>>=>ipcRenderer.invoke('botWorkflow:revise',key,id,rev,nodes,choices),
    readRehearsal: (key:BotConversationKey):Promise<BotReply<BotRehearsalView>> => ipcRenderer.invoke('botRehearsal:read',key),
    actRehearsal: (key:BotConversationKey,seen:string|null,action:BotRehearsalAction):Promise<BotReply<BotRehearsalView>> =>
      ipcRenderer.invoke('botRehearsal:act',key,seen,action),
    readHistory: (key:BotConversationKey, scope:BotHistoryScope, cursor:string|null):Promise<BotReply<BotHistoryPage>> => ipcRenderer.invoke('botHistory:read',key,scope,cursor),
    referenceMemory: (key:BotConversationKey,id:string,expected?:string):Promise<BotReply<BotMemoryReference|null>> =>
      ipcRenderer.invoke('botMemory:reference',key,id,expected),
    readConversationTimeline: (key:BotConversationKey,cursor:string|null=null):Promise<BotReply<import('../shared/botTimeline').BotTimelinePage>>=>ipcRenderer.invoke('botTimeline:read',key,cursor),
    readRelayDraft: (key: BotConversationKey): Promise<BotReply<BotRelayProposal | null>> => ipcRenderer.invoke('botRelay:read', key),
    saveRelayDraft: (key: BotConversationKey, expected: string | null, details: BotRelayDraftDetails,originRequestId?: string): Promise<BotReply<BotRelayProposal>> =>
      ipcRenderer.invoke('botRelay:save', key, expected, details,originRequestId),
    confirmRelayDraft: (key: BotConversationKey, seen: BotRelayProposal): Promise<BotReply<BotRelayProposal>> =>
      ipcRenderer.invoke('botRelay:confirm', key, seen),
    relayPatch:(key:BotConversationKey,revision:string,runId:string,version:string):Promise<BotReply<import('../shared/botTaskWork').BotPatchPreview>>=>ipcRenderer.invoke('botRelayRun:patch',key,revision,runId,version),
    relayStatus: (key: BotConversationKey): Promise<BotReply<BotRelayExecutionView>> => ipcRenderer.invoke('botRelayRun:status', key),
    textScope:(key:BotConversationKey,params?:BotConversationParams):Promise<BotReply<BotScopeView>>=>ipcRenderer.invoke('botTalk:textScope',key,params),
    saveTextScope:(key:BotConversationKey,params:BotConversationParams|undefined,revision:string|null,pin:string|null,draft:BotScopeDraft|null):Promise<BotReply<BotScopeView>>=>ipcRenderer.invoke('botTalk:saveTextScope',key,params,revision,pin,draft),
    readMember:(key:BotConversationKey,source:string,rev:string,id:string):Promise<BotReply<import('../shared/botMemberConversation').BotMemberConversation|null>>=>ipcRenderer.invoke('botTalk:readMember',key,source,rev,id),
    reviewPlan:(key:BotConversationKey,id:string,rev:string,budget?:number):Promise<BotReply<string>>=>ipcRenderer.invoke('botTalk:reviewPlan',key,id,rev,budget),
    dismissPlan:(key:BotConversationKey,id:string,rev:string):Promise<BotReply<BotConversation>>=>ipcRenderer.invoke('botTalk:dismissPlan',key,id,rev),
    confirmPlan:(key:BotConversationKey,id:string,rev:string,token:string):Promise<BotReply<BotConversation>>=>ipcRenderer.invoke('botTalk:confirmPlan',key,id,rev,token),
    prepareFileConversation: (key:BotConversationKey):Promise<BotReply<BotConversation>>=>ipcRenderer.invoke('botTalk:prepareClaudeFile',key),
    claudeFile: (key:BotConversationKey,revision:string,action:ClaudeFileAction,digest?:string):Promise<BotReply<ClaudeFileView>>=>ipcRenderer.invoke('botClaudeFile:action',key,revision,action,digest),
    nativeBatch: (key:BotConversationKey, revision:string, action:NativeBatchAction, digest?:string, contract?:string):Promise<BotReply<NativeBatchView>> => ipcRenderer.invoke('botSubscription:action',key,revision,action,digest,contract),
    relayBindingView: (key:BotConversationKey, revision:string):Promise<BotReply<BotRelayBindingView>> => ipcRenderer.invoke('botRelaySetup:view', key, revision),
    relayBindingAction: (key:BotConversationKey, revision:string, mode:'save'|'verify', accountId:string, expectedId:string|null):Promise<BotReply<BotRelayBindingResult>> => ipcRenderer.invoke('botRelaySetup:action', key, revision, mode, accountId, expectedId),
    relayClaudePreflight: (key: BotConversationKey, revision:string): Promise<BotReply<BotRelayClaudePreflight>> => ipcRenderer.invoke('botRelayRun:claudePreflight', key, revision),
    relayStart: (key: BotConversationKey, seen: BotRelayProposal): Promise<BotReply<BotRelayExecutionView>> => ipcRenderer.invoke('botRelayRun:start', key, seen),
    relayCancel: (key: BotConversationKey, runId: string): Promise<BotReply<BotRelayExecutionView>> => ipcRenderer.invoke('botRelayRun:cancel', key, runId),
    conversations: (key: BotKey): Promise<BotReply<BotConversationSummary[]>> => ipcRenderer.invoke('botTalk:list',key),
    onConversationProgress:(key:BotConversationKey,cb:(event:import('../shared/botConversation').BotChatProgress)=>void)=>{
      const listen=(_:unknown,e:import('../shared/botConversation').BotChatProgress)=>{if(e.projectId===key.projectId&&e.botId===key.botId&&e.conversationId===key.conversationId)cb(e)}
      ipcRenderer.on('botTalk:progress',listen);return ()=>{ipcRenderer.removeListener('botTalk:progress',listen)}
    },
    readConversation: (key: BotConversationKey): Promise<BotReply<BotConversation|null>> => ipcRenderer.invoke('botTalk:read',key),
    conversationReady:(key: BotKey):Promise<BotReply<BotConversationReady>>=>ipcRenderer.invoke('botTalk:ready',key),
    conversationModels:(key:BotKey):Promise<BotReply<BotModelCatalog>>=>ipcRenderer.invoke('botTalk:models',key),
    sendConversation:(key:BotConversationKey, requestId:string, text:string,mustExist:boolean,params?:BotConversationParams,retryOf?:string,direct?:BotDirectTarget,workflow?:WorkflowPointer):Promise<BotReply<BotConversation>>=>ipcRenderer.invoke('botTalk:send',key,requestId,text,mustExist,params,retryOf,direct,workflow),
    stopConversation:(key:BotConversationKey, requestId:string):Promise<BotReply<boolean>>=>ipcRenderer.invoke('botTalk:stop',key,requestId)
  },
  projects: {
    list: (): Promise<Project[]> => ipcRenderer.invoke('projects:list'),
    addViaDialog: (spaceId?: string): Promise<Project[]> => ipcRenderer.invoke('projects:addViaDialog', spaceId),
    pickForFrame: (spaceId?: string): Promise<{ id: string; created: boolean } | null> =>
      ipcRenderer.invoke('projects:pickForFrame', spaceId),
    /** 首启落地：主进程建并登记起步项目（路径只在主进程定，只认 firstRunFlow === 'started'）。spaceId 传当前空间 */
    ensureStarter: (spaceId?: string): Promise<StarterResult> => ipcRenderer.invoke('projects:ensureStarter', spaceId),
    remove: (id: string): Promise<Project[]> => ipcRenderer.invoke('projects:remove', id),
    /** 只改侧栏显示名，不动磁盘目录名 */
    rename: (id: string, name: string): Promise<Project[]> =>
      ipcRenderer.invoke('projects:rename', id, name),
    /** 真改盘上的目录名。和上面的 rename（只改显示名）是两件事 */
    renameFolder: (id: string, newName: string): Promise<RenameFolderResult> =>
      ipcRenderer.invoke('projects:renameFolder', id, newName),
    /** 打/清状态标签（null = 回到未分类）。看板、画布、分屏三处共用 */
    setStatus: (id: string, status: ProjectStatus | null): Promise<Project[]> =>
      ipcRenderer.invoke('projects:setStatus', id, status),
    /** 把一批项目移到某个空间 */
    setSpace: (ids: string[], spaceId: string): Promise<Project[]> =>
      ipcRenderer.invoke('projects:setSpace', ids, spaceId),
    /** 设/清回归测试命令（合并预检时报给用户，回归由用户自己跑并登记）。空 = 回落到 package.json 推断 */
    setTestCmd: (id: string, cmd: string): Promise<Project[]> =>
      ipcRenderer.invoke('projects:setTestCmd', id, cmd),
    /** 文件夹找不到的项目 id（路径不存在或是个文件） */
    checkPaths: (): Promise<string[]> => ipcRenderer.invoke('projects:checkPaths'),
    /** 只读：项目列表文件坏了且原文已留底（.bad-*）→ damaged:true，侧栏空状态多说一句 */
    state: (): Promise<{ damaged: boolean }> => ipcRenderer.invoke('projects:state'),
    /** 重新选这个项目的文件夹。null = 用户取消；`{ ok:false, reason:'taken', name }` = 选中的已是项目 name；
     *  `{ ok:false, reason:'gone' }` = 项目已不在列表里；`{ ok:true, projects }` = 成功 */
    relocate: (id: string): Promise<RelocateResult | null> => ipcRenderer.invoke('projects:relocate', id)
  },
  // ── 集成工程师的两个只读工具。主进程在 `main/git/mergeTools.ts`：**不改工作区**，
  // 冲突用 `git merge-tree --write-tree` 算，依赖波及用代码地图的 analyzeProject 反查。
  merge: {
    /** 预检：合并基点、改动文件、冲突清单（git < 2.38 时为 null）、与协同板上其他活分支的撞车、测试命令 */
    preflight: (projectPath: string, branch: string): Promise<PreflightResult | { ok: false; error: string }> =>
      ipcRenderer.invoke('merge:preflight', projectPath, branch),
    /** 这些文件动了会波及谁（反向依赖两层 + 涉及的环 + 建议回归测试）。
     *  `cachedAt` 是图算出来的时刻：按项目缓存 5 分钟，每次 preflight 会清掉重算 */
    impact: (projectPath: string, files: string[]): Promise<({ ok: true; cachedAt: number } & ImpactResult) | { ok: false; error: string }> =>
      ipcRenderer.invoke('merge:impact', projectPath, files)
  },
  spaces: {
    /** 空间列表（顺序即 ⌥⌘1–9）。全局，和项目分开存 */
    list: (): Promise<Space[]> => ipcRenderer.invoke('spaces:list'),
    save: (list: Space[]): Promise<Space[]> => ipcRenderer.invoke('spaces:save', list),
    newId: (): Promise<string> => ipcRenderer.invoke('spaces:newId')
  },
  board: {
    /** 看板列定义（叫什么、什么颜色、排第几）。全局，和项目分开存 */
    list: (): Promise<BoardColumn[]> => ipcRenderer.invoke('board:list'),
    /** 整表落盘：增删改序都走它，「顺序」这种跨条目的改动没法拆成单条 */
    save: (list: BoardColumn[]): Promise<BoardColumn[]> => ipcRenderer.invoke('board:save', list),
    newId: (): Promise<string> => ipcRenderer.invoke('board:newId'), chats: (): Promise<ChatStatusMap> => ipcRenderer.invoke('board:chats'), patchChats: (p: ChatStatusPatch): Promise<void> => ipcRenderer.invoke('board:patchChats', p),

    // ── 下面两条是**另一块板**：角色会话的协同板（哪条分支上有谁在改哪些文件）。
    // 跟上面的看板列毫不相干，只是中文都叫「板」。主进程实现在 `main/git/collabBoard.ts`
    // （`main/tracking/board.ts` 归看板列），从会话表 + git 现算，落在项目的 `.eas/board.md`。
    /** 现算一遍并写盘。会话起 / 每轮结束时主进程自己会刷（防抖 500ms），
     *  这里是给「读之前要最新的」那种场景用的（如 MCP 的 board_read）。 */
    refresh: (projectPath: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('board:refresh', projectPath),
    /** `text` 是磁盘上那份（可能略旧），`rows` / `overlaps` 是现算的；
     *  `ledgers` 是各分支台账（`.eas/board/<branch>.md`）的尾部，按分支名索引，没台账的分支不出现。 */
    read: (
      projectPath: string
    ): Promise<{ text: string; rows: BoardRow[]; overlaps: Overlap[]; ledgers: Record<string, string> }> =>
      ipcRenderer.invoke('board:read', projectPath),
    /** 往某条分支的台账「记录」段追加一条。cwd 在 worktree 里时默认写自己那条；主工作区必须带 branch */
    note: (cwd: string, note: string, branch?: string): Promise<{ ok: true; rel: string } | { ok: false; error: string }> =>
      ipcRenderer.invoke('board:note', cwd, note, branch)
  },
  todos: {
    // 终端输入框右键插入的待办清单。key 由渲染层决定（画布节点 id 优先，
    // 见 features/terminal/useTerminalTodos.ts），这里只管按 key 存取。
    /** null = 这个 key 从没插过清单；[] = 插了但一条没加。两者要分清楚 */
    get: (key: string): Promise<TodoItem[] | null> => ipcRenderer.invoke('todos:get', key),
    /** 整份清单落盘：增删改都走它 */
    save: (key: string, items: TodoItem[]): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('todos:save', key, items),
    /** 删掉整份清单（不是清空条目） */
    remove: (key: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('todos:remove', key)
  },
  /** 手机端（feat/phone-remote）。**默认关**——不打开开关时主进程连端口都不开。
   *  这里只暴露「开关 / 配对 / 设备表」和「主进程问数据」两组，
   *  不暴露任何能直接读文件的方法：读文件走 HTTP 那条路，要过两道校验。 */
  /** CLI 的安装与登录状态。**分发侧「不知道怎么装、怎么登」那条链路的入口。**
   *  预检必须在渲染层做 —— agentChat:start 的同步性是承重的，不能在那里 await。 */
  /** omp（随包底座）的引导链路。**与 cliAuth 是两条独立的路** ——
   *  那套只认 claude / codex（`STATUS_ARGS` / `LOGIN_ARGS` 是 Record<'claude'|'codex'>），
   *  把 omp 送进去会在主进程直接抛。 */
  omp: {
    /** **返回真类型，不是 `unknown`。**
     *  声明成 unknown 的代价：每个调用方各写各的 `as {...}` 断言，
     *  而断言**永远不会失败** —— 2026-09-02 拆密钥柜时删掉一个字段，
     *  两个调用方（对话闸门、首启引导）同时静默失效，编译器一声不吭，
     *  只在真机上表现为「闸门不出现」和「引导页永远不消失」。
     *  给了真类型，再删字段就是编译错误。 */
    status: (): Promise<OmpStatus | null> => ipcRenderer.invoke('omp:status'),
    /** 状态变了（2026-11-14）：`omp:status` 现在**不等探测**，拿缓存立刻回答、背景里刷。
     *  刷出来跟上次不一样时主进程推这一下 —— 只是「重新拉 status」的信号，不带值（同 secrets.onUnlocked 的做法）。
     *  不订阅它的界面不会错到哪儿去（值是乐观回退的），只是慢一步跟上。 */
    onStatusChanged: (cb: () => void): (() => void) => {
      const h = (): void => cb()
      ipcRenderer.on('omp:statusChanged', h)
      return () => ipcRenderer.removeListener('omp:statusChanged', h)
    },
    listModels: (): Promise<{ id: string; label: string }[]> => ipcRenderer.invoke('omp:listModels'),
    saveProvider: (input: {
      provider: string
      model?: string
      thinking?: string
    }): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('omp:saveProvider', input),
    /** 工具审批档位。**默认 `yolo`（不打断）**，这是用户把它调严的唯一入口。
     *
     *  档位不只是偏好：审批卡片由 omp 的 `session/request_permission` 驱动，
     *  `yolo` 下它不发请求 —— 也就没有卡片。所以这个开关关掉的是「功能」，
     *  不是「打扰频率」。当前档位在 `status().approvalMode` 里。 */
    setApprovalMode: (mode: 'always-ask' | 'write' | 'yolo'): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('omp:setApprovalMode', { mode }),
    /** omp 支持登录的服务商全名单（70 家，由 omp 自己报）。
     *  **不是我们那份四家的推荐位** —— 那份只带「去哪儿取 key」的链接。 */
    listAuthProviders: (): Promise<{ id: string; name: string }[]> =>
      ipcRenderer.invoke('omp:listAuthProviders'),
    /** 起一次订阅登录。进度经 `onLogin` 推回来 */
    startLogin: (provider: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('omp:startLogin', provider),
    /** 把用户贴回来的东西交给它（授权码 / key / 它问的任何东西） */
    submitLogin: (text: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('omp:submitLogin', text),
    cancelLogin: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('omp:cancelLogin'),
    /** 面板重新挂载时用它接回正在跑的那次登录 */
    loginInFlight: (): Promise<unknown> => ipcRenderer.invoke('omp:loginInFlight'),
    /** 登录过程的实时状态（要打开的网址 / 要贴的东西 / 成败） */
    onLogin: (cb: (s: unknown) => void): (() => void) => {
      const h = (_e: unknown, s: unknown): void => cb(s)
      ipcRenderer.on('omp:login', h)
      return () => ipcRenderer.off('omp:login', h)
    },
    /** 这家服务商的 key 存在密钥柜的哪个变量名下。**明文 key 不经这条路** ——
     *  渲染层拿到变量名后直接走 `secrets.save`，与用户手填密钥同一条通道。 */
    // **`keyVar` 删了** —— 密钥柜那条路整个不存在了，凭证由 omp 的 auth-broker 管
    /** 冒烟用的空工作目录（主进程建、每次清空）；建不出来是空串 */
    usage: (): Promise<unknown> => ipcRenderer.invoke('omp:usage')
  },
  /** 多账号（Claude / Codex，2026-11-02）。只有登记表，没有任何凭证；添加必须带 ack（界面上那次「只由本人使用」的确认） */
  accounts: {
    get: (): Promise<import('../shared/accounts').AccountsState> => ipcRenderer.invoke('accounts:get'),
    /** 各账号的配置目录路径（只路径，不含任何凭证内容） */
    configDirs: (): Promise<{ default: Record<'claude' | 'codex', string>; accounts: Record<string, string> }> => ipcRenderer.invoke('accounts:configDirs'),
    add: (cli: 'claude' | 'codex', owner: string, ack: boolean): Promise<AccountsResult> => ipcRenderer.invoke('accounts:add', cli, owner, ack),
    remove: (id: string): Promise<AccountsResult> => ipcRenderer.invoke('accounts:remove', id),
    renameOwner: (oldOwner: string, name: string): Promise<AccountsResult> => ipcRenderer.invoke('accounts:renameOwner', oldOwner, name),
    setDefaultOwner: (name: string): Promise<AccountsResult> => ipcRenderer.invoke('accounts:setDefaultOwner', name),
    setCurrentOwner: (key: string): Promise<AccountsResult> => ipcRenderer.invoke('accounts:setCurrentOwner', key),
    onChanged: (cb: (s: import('../shared/accounts').AccountsState) => void): (() => void) => {
      const h = (_e: unknown, s: import('../shared/accounts').AccountsState): void => cb(s)
      ipcRenderer.on('accounts:changed', h)
      return () => ipcRenderer.off('accounts:changed', h)
    }
  },
  /** CLI 契约：上游改了接口时我们会自动改用用户装过的旧版本，这里只报「现在用的是哪个」。
   *  缺了哪几条探针之类的技术细节不往渲染层送（那些进日志与 CI）。 */
  cliContract: {
    /** `{ claude: '2.1.261' }` = 这家正在用回退版本；没回退的不出现 */
    status: (): Promise<Record<string, string>> => ipcRenderer.invoke('cliContract:status')
  },
  cliAuth: {
    /** fresh = 用户明确要求重查（「重新检测」）：绕开主进程 10 秒状态缓存 */
    check: (cli: 'claude' | 'codex', fresh = false, accountId?: string): Promise<CliAuthState> =>
      ipcRenderer.invoke('cliAuth:check', cli, fresh, accountId),
    startLogin: (cli: 'claude' | 'codex', accountId?: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('cliAuth:startLogin', cli, accountId),
    /** 把授权码回写给 CLI（claude 那条路要；codex 不需要） */
    submitCode: (code: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('cliAuth:submitCode', code),
    cancelLogin: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('cliAuth:cancelLogin'),
    /** 登录流程的实时状态（URL / 设备码 / 要不要粘码 / 结束） */
    onLogin: (cb: (s: LoginState) => void): (() => void) => {
      const h = (_e: unknown, s: LoginState): void => cb(s)
      ipcRenderer.on('cliAuth:login', h)
      return () => ipcRenderer.off('cliAuth:login', h)
    },
    /** 排障用：日志路径 + 最近 200 行 */
    log: (): Promise<{ path: string; lines: string[] }> => ipcRenderer.invoke('cliAuth:log'),
    /** 后台装 CLI（**不开终端**）。cmd 从 CliInfo.installCmd 来，这一层不拼命令 */
    startInstall: (cli: 'claude' | 'codex', cmd: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('cliAuth:startInstall', cli, cmd),
    installSnapshot: (cli: 'claude' | 'codex'): Promise<InstallState | null> => ipcRenderer.invoke('cliAuth:installSnapshot', cli),
    cancelInstall: (cli: 'claude' | 'codex', taskId?: number): Promise<{ ok: boolean }> => ipcRenderer.invoke('cliAuth:cancelInstall', cli, taskId),
    /** 安装进度（当前步骤 / 成败 / **失败时的输出尾部**） */
    onInstall: (cb: (s: InstallState) => void): (() => void) => {
      const h = (_e: unknown, s: InstallState): void => cb(s)
      ipcRenderer.on('cliAuth:install', h)
      return () => ipcRenderer.off('cliAuth:install', h)
    }
  },
  phone: {
    status: (): Promise<PhoneStatus> => ipcRenderer.invoke('phone:status'),
    enable: (on: boolean): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('phone:enable', on),
    newCode: (): Promise<{ ok: boolean; code?: string; error?: string }> =>
      ipcRenderer.invoke('phone:newCode'),
    approve: (claimId: string | null): Promise<{ ok: boolean; name?: string; error?: string }> =>
      ipcRenderer.invoke('phone:approve', claimId),
    rejectPair: (claimId: string | null): Promise<{ ok: boolean }> => ipcRenderer.invoke('phone:rejectPair', claimId),
    revoke: (deviceId: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('phone:revoke', deviceId),
    restart: (): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('phone:restart'),
    /** 「手机连接」这一页打开了 / 点了「在当前网络上打开」：局域网口关着的话，在当前网络上打开（按需跟随，main/phone/lanFollow.ts）。
     *  总开关关着时不做任何事；去开了、没开成时带一句 error */
    wantLan: (): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('phone:wantLan'),
    clearAudit: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('phone:clearAudit'),
    /** 换一把新的 TLS 密钥。**已配对的手机会全部失效** —— 它们钉的是旧指纹。
     *  界面上要先说清这个后果再调 */
    resetIdentity: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('phone:resetIdentity'),
    /** 隧道开关 / 换隧道服务器。改了会立刻重连 */
    setTunnel: (t: { enabled?: boolean; host?: string; port?: number }): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('phone:setTunnel', t),
    setRemotePair: (on: boolean): Promise<{ ok: boolean }> => ipcRenderer.invoke('phone:setRemotePair', on),
    /** 「向手机推送提醒」开关（2026-10-21，App 关着也收提醒；默认开） */
    setPush: (on: boolean): Promise<{ ok: boolean }> => ipcRenderer.invoke('phone:setPush', on),
    /** 手机连接码（SPAKE2+）：状态 / 设置或修改（可同时让所有手机退出）/ 关闭。只在电脑前用户自己操作 */
    pinStatus: (): Promise<{ configured: boolean; lockedMs: number }> => ipcRenderer.invoke('phone:pinStatus'),
    pinSet: (pin: string, alsoSignOut?: boolean): Promise<{ ok: true } | { ok: false; reason: 'invalid' | 'write' }> =>
      ipcRenderer.invoke('phone:pinSet', pin, alsoSignOut),
    pinClear: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('phone:pinClear'),
    /** 手机碰了某段会话（在上面发了消息）→ 渲染层把画布上那个节点标出来。
     *  新建/启动会话不走这条 —— 那两个本来就经过渲染层，就地标了 */
    onTouched: (cb: (sessionId: string) => void): (() => void) => {
      const h = (_e: unknown, sid: string): void => cb(sid)
      ipcRenderer.on('phone:touched', h)
      return () => ipcRenderer.off('phone:touched', h)
    },
    /** 状态变了主进程会推一次（开关、配对、设备增删都会触发） */
    onStatus: (cb: (s: PhoneStatus) => void): (() => void) => {
      const h = (_e: unknown, s: PhoneStatus): void => cb(s)
      ipcRenderer.on('phone:status', h)
      return () => ipcRenderer.off('phone:status', h)
    },
    /** 主进程问数据（手机来请求时）。渲染层用 collect.ts 算好，reply 回去 */
    onQuery: (
      cb: (q: { id: number; action: string; args: Record<string, unknown> }) => void
    ): (() => void) => {
      const h = (_e: unknown, q: { id: number; action: string; args: Record<string, unknown> }): void =>
        cb(q)
      ipcRenderer.on('phone:query', h)
      return () => ipcRenderer.off('phone:query', h)
    },
    reply: (id: number, data: unknown): void => ipcRenderer.send('phone:query:reply', id, data)
  },
  /** 团队房间（主进程 src/main/room/）。返回里不含任何 token / 邀请 secret */
  room: {
    prepareSend: (pane: PaneRef, selection: HostTaskSelection): Promise<RoomSendPreview | RoomRefusal> => ipcRenderer.invoke('room:prepareSend', pane, selection),
    decideSend: (intentId: string, decision: 'send' | 'cancel'): Promise<RoomSendState | RoomRefusal> => ipcRenderer.invoke('room:decideSend', intentId, decision),
    readSend: (intentId: string): Promise<RoomSendState | RoomRefusal> => ipcRenderer.invoke('room:readSend', intentId),
    prepareSendStart: (pane: PaneRef, params: Omit<AgentChatStartParams, 'message'>): Promise<{ ok: true } | RoomRefusal> => ipcRenderer.invoke('room:prepareSendStart', pane, params),
    onSendGlobalsInvalidated: (cb: () => void): (() => void) => {
      const handler = (): void => cb()
      ipcRenderer.on('room:sendGlobalsInvalidated', handler)
      return () => { ipcRenderer.removeListener('room:sendGlobalsInvalidated', handler) }
    },
    beginSendGlobalsEdit: (): Promise<{ ok: true; token: string } | { ok: false }> => ipcRenderer.invoke('room:beginSendGlobalsEdit'),
    finishSendGlobalsEdit: (token: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('room:finishSendGlobalsEdit', token),
    invalidateSendGlobals: (): Promise<{ ok: true }> => ipcRenderer.invoke('room:invalidateSendGlobals'),
    invalidateSendConfig: (pane: PaneRef): Promise<{ ok: true } | RoomRefusal> => ipcRenderer.invoke('room:invalidateSendConfig', pane),

    scopeSelect: (request: ScopeSelection, requestId: string): Promise<ScopeResult> => ipcRenderer.invoke('room:scopeSelect', request, requestId),
    scopeRevoke: (leafId: string): void => ipcRenderer.send('room:scopeRevoke', { agentLeafId: leafId }),
    scopeReply: (reply: PaneScopeReply): void => ipcRenderer.send('room:scopeReply', reply),
    onScopeQuery: (cb: (query: PaneScopeQuery) => void): (() => void) => {
      const h = (_e: unknown, q: PaneScopeQuery): void => cb(q)
      ipcRenderer.on('room:scopeQuery', h); return () => ipcRenderer.off('room:scopeQuery', h)
    },
    onScopeChanged: (cb: (change: ScopeChange) => void): (() => void) => {
      const h = (_e: unknown, change: ScopeChange): void => cb(change)
      ipcRenderer.on('room:scopeChanged', h); return () => ipcRenderer.off('room:scopeChanged', h)
    },
    profileGet: (): Promise<{ nick: string }> => ipcRenderer.invoke('room:profileGet'),
    profileSet: (nick: string): Promise<RoomProfileSetResult> => ipcRenderer.invoke('room:profileSet', nick),
    status: (): Promise<RoomStatus> => ipcRenderer.invoke('room:status'),
    // 房主侧：第一个参数是团队空间 id（default / sp-xxxxxxxx），房间按空间存放
    create: (spaceId: string, name: string): Promise<RoomIpcResult> => ipcRenderer.invoke('room:create', spaceId, name),
    invite: (spaceId: string): Promise<RoomIpcResult & { url?: string }> => ipcRenderer.invoke('room:invite', spaceId),
    approve: (spaceId: string, reqId: string, role: 'viewer' | 'collab'): Promise<RoomIpcResult> =>
      ipcRenderer.invoke('room:approve', spaceId, reqId, role),
    reject: (spaceId: string, reqId: string): Promise<RoomIpcResult> => ipcRenderer.invoke('room:reject', spaceId, reqId),
    revoke: (spaceId: string, peerId: string): Promise<RoomIpcResult> => ipcRenderer.invoke('room:revoke', spaceId, peerId),
    /** 事后改参与者权限（可编辑 collab / 仅查看 viewer） */
    setRole: (spaceId: string, peerId: string, role: 'viewer' | 'collab'): Promise<RoomIpcResult> =>
      ipcRenderer.invoke('room:setRole', spaceId, peerId, role),
    close: (spaceId: string): Promise<RoomIpcResult> => ipcRenderer.invoke('room:close', spaceId),
    // 参与者侧
    join: (inviteUrl: string, myName: string): Promise<RoomJoinResult> =>
      ipcRenderer.invoke('room:join', inviteUrl, myName),
    /** 把已加入的房间（按房主 tunnelId）绑到本机的团队空间 */
    bindSpace: (tunnelId: string, spaceId: string): Promise<RoomIpcResult> =>
      ipcRenderer.invoke('room:bindSpace', tunnelId, spaceId),
    leave: (roomKey: string): Promise<RoomIpcResult> => ipcRenderer.invoke('room:leave', roomKey),
    // 内容共享：卡片（房主读写本机、参与者读本机副本 / 写经房主）与本机位置侧文件
    cards: (spaceId: string): Promise<{ ok: true; rev: number; cards: Card[]; stale: boolean; truncated: boolean } | { ok: false; error: string }> => ipcRenderer.invoke('room:cards', spaceId),
    cardPublish: (spaceId: string, input: CardInput): Promise<CardIpcResult> => ipcRenderer.invoke('room:cardPublish', spaceId, input),
    cardUpdate: (spaceId: string, id: string, patch: CardPatch): Promise<CardIpcResult> => ipcRenderer.invoke('room:cardUpdate', spaceId, id, patch),
    cardRemove: (spaceId: string, id: string): Promise<CardIpcResult> => ipcRenderer.invoke('room:cardRemove', spaceId, id),
    onCardsChanged: (cb: (e: { spaceId: string }) => void): (() => void) => {
      const h = (_e: unknown, p: { spaceId: string }): void => cb(p)
      ipcRenderer.on('room:cardsChanged', h)
      return () => ipcRenderer.off('room:cardsChanged', h)
    },
    // 团队任务（第一批）：房主读写本机账本、参与者读本机镜像 / 写经房主；返回里不含任何令牌
    listReviewDrafts: (sessionId: string): Promise<ReviewDraftSnapshot | RoomRefusal> => ipcRenderer.invoke('room:listReviewDrafts', sessionId),
    reviewDraftAction: (draftId: string, action: 'open' | 'discard'): Promise<ReviewDraftActionResult> => ipcRenderer.invoke('room:reviewDraftAction', draftId, action),
    reviewDraftEvidence: (draftId: string, index: number): Promise<ReviewEvidenceResult> => ipcRenderer.invoke('room:reviewDraftEvidence', draftId, index),
    tasks: (spaceId: string): Promise<TasksSnapshotResult> => ipcRenderer.invoke('room:tasks', spaceId),
    /** msg.id 由调用方生成并在「重试」时复用——房主按它去重，断线重试不会产生第二条 */
    // TaskIpcResult retains batch failure index; main alone authenticates provenance.
    taskOp: (spaceId: string, msg: TaskMsg, adoption?: { draftId: string }): Promise<TaskIpcResult> => ipcRenderer.invoke('room:taskOp', spaceId, msg, adoption),
    tasksPage: (spaceId: string, before: { at: number; id: string } | null): Promise<TasksPageResult> => ipcRenderer.invoke('room:tasksPage', spaceId, before),
    onTasksChanged: (cb: (e: { spaceId: string }) => void): (() => void) => {
      const h = (_e: unknown, p: { spaceId: string }): void => cb(p)
      ipcRenderer.on('room:tasksChanged', h)
      return () => ipcRenderer.off('room:tasksChanged', h)
    },
    /** 静默入账用：只带动作 / 标题 / 对方名字，不带说明或评论原文。**不许据此弹窗** */
    onTaskNotice: (cb: (e: TaskNoticeEvent) => void): (() => void) => {
      const h = (_e: unknown, p: TaskNoticeEvent): void => cb(p)
      ipcRenderer.on('room:taskNotice', h)
      return () => ipcRenderer.off('room:taskNotice', h)
    },
    /** 「去验收」打开交付 / 说明里的第 index 个链接：主进程从任务数据里取 URL 并再校验，渲染层给不了地址 */
    taskOpenLink: (spaceId: string, taskId: string, where: { from: 'delivery' | 'brief'; index: number }): Promise<{ ok: true } | { ok: false; error: 'bad-args' | 'no-room' | 'not-found' | 'bad-link' | 'open-failed' }> =>
      ipcRenderer.invoke('room:taskOpenLink', spaceId, taskId, where),
    /** 关闭房间前导出工作记录（房主）：弹保存对话框写 Markdown */
    tasksExport: (spaceId: string): Promise<{ ok: true; path: string; count: number } | { ok: false; error: 'bad-args' | 'no-room' | 'not-host' | 'store-error' | 'canceled' | 'write-failed'; reason?: 'no-space' | 'read-only' | 'no-permission' | 'other' }> =>
      ipcRenderer.invoke('room:tasksExport', spaceId),
    projectRef: (path: string): Promise<{ remote?: string; branch?: string; commit?: string }> => ipcRenderer.invoke('room:projectRef', path),
    projectRefFetch: (remote: string, branch: string): Promise<{ ok: true } | { ok: false; error: 'bad-input' | 'no-match' | 'fetch-failed' }> =>
      ipcRenderer.invoke('room:projectRefFetch', remote, branch),
    layoutGet: (): Promise<Record<string, Record<string, { x: number; y: number }>>> => ipcRenderer.invoke('room:layoutGet'),
    layoutPut: (spaceId: string, pos: Record<string, { x: number; y: number }>): Promise<{ ok: boolean }> => ipcRenderer.invoke('room:layoutPut', spaceId, pos),
    layoutPrune: (spaceId: string, alive: string[]): Promise<{ ok: boolean }> => ipcRenderer.invoke('room:layoutPrune', spaceId, alive),
    /** 房间状态变了（房主侧名单 / 待批、参与者侧加入结果 / 在线状态）→ 重新拉 status */
    onChanged: (cb: () => void): (() => void) => {
      const h = (): void => cb()
      ipcRenderer.on('room:changed', h)
      return () => ipcRenderer.off('room:changed', h)
    },
    /** 有人申请加入：只用来刷新圆点 / 胶囊 / 面板行，**不许据此弹窗**。只含空间 / reqId / 名字 / 安全码 / 时间 */
    onJoinRequest: (cb: (r: RoomJoinRequestEvent) => void): (() => void) => {
      const h = (_e: unknown, r: RoomJoinRequestEvent): void => cb(r)
      ipcRenderer.on('room:joinRequest', h)
      return () => ipcRenderer.off('room:joinRequest', h)
    },
    /** 用户自己发起的加入被批准（只发一次）→ 渲染层建 peer 空间并 bindSpace */
    onJoined: (cb: (r: RoomJoinedEvent) => void): (() => void) => {
      const h = (_e: unknown, r: RoomJoinedEvent): void => cb(r)
      ipcRenderer.on('room:joined', h)
      return () => ipcRenderer.off('room:joined', h)
    },
    /** 用户点了团队系统通知 → 切到那个团队空间并打开团队面板 */
    onFocusSpace: (cb: (r: RoomFocusSpaceEvent) => void): (() => void) => {
      const h = (_e: unknown, r: RoomFocusSpaceEvent): void => cb(r)
      ipcRenderer.on('room:focusSpace', h)
      return () => ipcRenderer.off('room:focusSpace', h)
    }
  },
  gantt: {
    list: (): Promise<GanttTask[]> => ipcRenderer.invoke('gantt:list'),
    push: (t: GanttTask): Promise<void> => ipcRenderer.invoke('gantt:push', t),
    finish: (id: string, endAt: number): Promise<void> =>
      ipcRenderer.invoke('gantt:finish', id, endAt),
    follow: (id: string, text: string): Promise<void> =>
      ipcRenderer.invoke('gantt:follow', id, text),
    /** 删单条记录。返回值是删完之后的最新列表（已经打好 aborted 标记），
     *  渲染层直接拿它 setState，不用等下一轮 20 秒轮询才反映到图上 */
    remove: (id: string): Promise<GanttTask[]> => ipcRenderer.invoke('gantt:remove', id),
    /** 批量清理：不传 range = 不限时间；不传 projectIds = 不限项目（两者都不传 = 清空全部）。同样直接回最新列表 */
    clear: (range?: GanttClearRange, projectIds?: string[]): Promise<GanttTask[]> =>
      ipcRenderer.invoke('gantt:clear', range, projectIds),
    /** 人工日程（userData/ganttPlans.json，和记录分两份）。读失败会 reject，不回空表 */
    planList: (): Promise<PlanList> => ipcRenderer.invoke('gantt:planList'),
    /** 新建或覆盖同 id；restore = 撤销删除（保留原来的创建时间）。成功回全表 */
    planSave: (plan: GanttPlan, restore?: boolean): Promise<PlanWriteResult> =>
      ipcRenderer.invoke('gantt:planSave', plan, restore),
    planRemove: (id: string): Promise<PlanWriteResult> => ipcRenderer.invoke('gantt:planRemove', id),
    /** 只给退出前（beforeunload）用：同步存，返回真的存成了没有 */
    planSaveSync: (plan: GanttPlan): boolean => ipcRenderer.sendSync('gantt:plan-save-sync', plan) === true
  },
  canvas: {
    // 画布场景持久化：整场景存 / 读（结构由渲染层定义，此处按 unknown 透传）
    load: (): Promise<unknown> => ipcRenderer.invoke('canvas:load'),
    /** 盘上那份存档：missing / ok / corrupt（只读；首启落地据此判读坏了就不落、不存盘，main/canvas/canvasDiskState.ts） */
    state: (): Promise<{ state: CanvasDiskState }> => ipcRenderer.invoke('canvas:state'),
    save: (scene: unknown): Promise<boolean> => ipcRenderer.invoke('canvas:save', scene),
    // 同步落盘：退出/刷新前(beforeunload)调,阻塞到写完再放行,防「改完就退」丢失
    saveSync: (scene: unknown): boolean => {
      // 返回「真的写成了没有」—— 退出前那条路径靠它判断要不要留痕告警
      return ipcRenderer.sendSync('canvas:save-sync', scene) === true
    },
    /** 截画板区域存进项目。rect 是相对窗口左上角的 CSS 像素 */
    snapshot: (projectPath: string, rect: SnapshotRect): Promise<SnapshotResult> =>
      ipcRenderer.invoke('canvas:snapshot', projectPath, rect)
  },
  agent: {
    // 开终端时探测：从 `claude --help` 真实解析 模型别名 / effort 档位（不硬编码）
    probe: (): Promise<AgentProbe> => ipcRenderer.invoke('agent:probe'),
    // Codex 起完之后按 cwd 捞它的 session id（Codex 没有指定会话 id 的启动参数）
    captureCodexSession: (cwd: string, sinceMs: number): Promise<{ id: string | null }> =>
      ipcRenderer.invoke('codex:captureSession', cwd, sinceMs),
    // 用户配了哪些 Codex MCP server（禁用清单要按它过滤：名字不存在 codex 会拒绝启动）
    codexServers: (): Promise<string[]> => ipcRenderer.invoke('agent:codexServers'),
    // Codex 的配置目录（`CODEX_HOME` 或 `~/.codex`）——渲染层算角色的 imageGen 档位
    // （NewChatRoleCards 的权限详情、CanvasRoleEditor 的能力矩阵）要靠它判断摘不摘得掉
    // imagegen 系统 skill，同 main/externalCli/agent.ts 的 codexHome()
    codexHome: (): Promise<string> => ipcRenderer.invoke('agent:codexHome')
  },
  browser: {
    onRoute: (cb: (data: {guestId:number;url:string}) => void): (() => void) => onBrowserRoute(cb),
    favorites: (): Promise<Favorites> => ipcRenderer.invoke('browser:favorites'),
    change: (op: FavoriteChange): Promise<{data:Favorites;warning?:string}> => ipcRenderer.invoke('browser:favoriteChange',op),
    routes: (): Promise<{catalog:typeof import('../shared/browserRoutes.json');entryUrl:string;htmlPath:string}> => ipcRenderer.invoke('browser:routes'),
    onFavorites: (cb:(data:Favorites)=>void): (()=>void) => onBrowserFavorites(cb)
  },
  /** 本机网页提示条（任务 7）：被拦的联网 / 跳转 / 开窗由用户点头。只认本窗口、本机网页会话的 guest；openWindow 只开主进程自己记下的网址 */
  localPage: {
    state: (guestId: number): Promise<{ local: boolean; online: boolean; notice: LocalNotice | null }> => ipcRenderer.invoke('localPage:state', guestId),
    allowNet: (guestId: number, on: boolean): Promise<{ ok: boolean; url: string | null }> => ipcRenderer.invoke('localPage:allowNet', guestId, on),
    /** shown = 条上显示的那条网址，主进程只拿它和自己记下的比对，开的是自己记下的那条 */
    openWindow: (guestId: number, shown: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('localPage:openWindow', guestId, shown),
    /** 网页节点的 Google 登录提示：同样只比对 shown，用系统浏览器开主进程记下的完整网址 */
    openGoogle: (guestId: number, shown: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('localPage:openGoogle', guestId, shown),
    onNotice: (cb: (d: { guestId: number; notice: LocalNotice }) => void): (() => void) => {
      const h = (_e: unknown, d: { guestId: number; notice: LocalNotice }): void => cb(d)
      ipcRenderer.on('localPage:notice', h)
      return () => ipcRenderer.removeListener('localPage:notice', h)
    }
  },
  /** 网页节点密码填充（阶段 D，主进程 passwordFill.ts）：渲染层只拿到标题和一次性令牌，密码从不过来 */
  passwordFill: {
    probe: (guestId: number): Promise<{ fillable: boolean }> => ipcRenderer.invoke('pwfill:probe', guestId),
    list: (guestId: number): Promise<{ status: 'ready' | 'not-installed' | 'not-enabled' | 'need-account' | 'unsupported' | 'error'; accounts: { ref: string; label: string; source: '1Password' }[] }> => ipcRenderer.invoke('pwfill:list', guestId),
    fill: (guestId: number, ref: string): Promise<{ ok: true } | { ok: false; reason: 'stale' | 'no-field' | 'denied' }> => ipcRenderer.invoke('pwfill:fill', guestId, ref),
    setAccount: (name: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('pwfill:setAccount', name),
    openDownload: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('pwfill:openDownload'),
    open1Password: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('pwfill:open1Password')
  },
  /** 付费确认卡的口令授权：口令只送主进程校验，不进对话 */
  spendAuth: {
    status: (): Promise<{ configured: boolean; grantUntil: number | null; lockedMs: number }> => ipcRenderer.invoke('spendAuth:status'),
    setup: (code: string): Promise<{ ok: true } | { ok: false; reason: 'exists' | 'invalid' | 'write' }> => ipcRenderer.invoke('spendAuth:setup', code),
    authorize: (code: string, minutes: number): Promise<{ ok: true; minutes: number; until: number } | { ok: false; reason: 'unset' | 'bad' | 'locked' | 'invalid'; retryMs?: number }> => ipcRenderer.invoke('spendAuth:authorize', code, minutes),
    change: (oldCode: string, newCode: string): Promise<{ ok: true } | { ok: false; reason: 'unset' | 'bad' | 'locked' | 'invalid'; retryMs?: number }> => ipcRenderer.invoke('spendAuth:change', oldCode, newCode),
    reset: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('spendAuth:reset'),
    revoke: (): Promise<void> => ipcRenderer.invoke('spendAuth:revoke')
  },
  assistant: {
    root: (): Promise<string> => ipcRenderer.invoke('assistant:root'),
    /** 对话真要开始时调（非无痕助理打开 / Bot 对话打第一句）：主进程后台预开这个范围已存在的召回库；不给 scope = 个人助理 */
    warmMemory: (scope?: import('../shared/assistantMemory').MemoryScope): Promise<boolean> => ipcRenderer.invoke('assistant:warmMemory', scope),
    /** 待审数量（只读、不会创建助理目录） */
    badge: (): Promise<number> => ipcRenderer.invoke('assistant:badge'),
    /** scope：不给 = 个人助理；{kind:'bot',projectId,botId} = 那个 Bot 自己的记忆（主进程核对 Bot 存在，统一记忆第一期） */
    overview: (scope?: import('../shared/assistantMemory').MemoryScope): Promise<import('../shared/assistantMemory').AssistantOverview | null> => ipcRenderer.invoke('assistant:overview', scope),
    /** 最近经历（只读，按时间倒序，limit 1–50） */
    episodes: (scope: import('../shared/assistantMemory').MemoryScope | undefined, limit: number): Promise<import('../shared/assistantMemory').MemoryEpisodeView[]> => ipcRenderer.invoke('memory:episodes', scope, limit),
    /** patch：记忆页「改一下再保留」时带上改过的标题 / 正文 */
    approve: (id: string, patch?: { title: string; body: string }, scope?: import('../shared/assistantMemory').MemoryScope): Promise<{ ok: boolean; code?: string; message?: string }> => ipcRenderer.invoke('assistant:approve', id, patch, scope),
    discard: (id: string, scope?: import('../shared/assistantMemory').MemoryScope): Promise<{ ok: boolean; code?: string; message?: string }> => ipcRenderer.invoke('assistant:discard', id, scope),
    forget: (slug: string, mode: 'archive' | 'purge', scope?: import('../shared/assistantMemory').MemoryScope): Promise<{ ok: boolean; code?: string; message?: string }> => ipcRenderer.invoke('assistant:forget', slug, mode, scope),
    restore: (slug: string, scope?: import('../shared/assistantMemory').MemoryScope): Promise<{ ok: boolean; code?: string; message?: string }> => ipcRenderer.invoke('assistant:restore', slug, scope),
    pin: (slug: string, pinned: boolean, scope?: import('../shared/assistantMemory').MemoryScope): Promise<{ ok: boolean; code?: string; message?: string }> => ipcRenderer.invoke('assistant:pin', slug, pinned, scope),
    update: (slug: string, patch: { title: string; body: string }, scope?: import('../shared/assistantMemory').MemoryScope): Promise<{ ok: boolean; code?: string; message?: string }> => ipcRenderer.invoke('assistant:update', slug, patch, scope),
    add: (input: { type: import('../shared/assistantMemory').MemoryType; title: string; body: string }, scope?: import('../shared/assistantMemory').MemoryScope): Promise<{ ok: boolean; code?: string; message?: string }> => ipcRenderer.invoke('assistant:add', input, scope),
    reveal: (): Promise<boolean> => ipcRenderer.invoke('assistant:reveal'),
    /** 助理产出的文件（v2 文件卡）：只认助理目录 files/ 里、扩展名在白名单里的文件，别的路径一律拒 */
    /** url：file:// 地址，HTML 预览给 assistant-file 分区的 webview 用（那个分区不联网） */
    fileRead: (path: string): Promise<{ ok: true; text: string; name: string; bytes: number; url: string } | { ok: false; code: 'not-found' | 'too-large' }> => ipcRenderer.invoke('assistant:fileRead', path),
    fileReveal: (path: string): Promise<boolean> => ipcRenderer.invoke('assistant:fileReveal', path),
    fileOpen: (path: string): Promise<boolean> => ipcRenderer.invoke('assistant:fileOpen', path),
    /** 代发确认卡（第 3 份）：整份拉、点按钮、打开目标对话、订阅变化 */
    sendCards: (): Promise<import('../shared/assistantSend').SendCardView[]> => ipcRenderer.invoke('assistant:sendCards'),
    decideSendCard: (id: string, action: 'send' | 'dismiss', text?: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('assistant:sendCardDecide', id, action, text),
    openSendTarget: (id: string): Promise<boolean> => ipcRenderer.invoke('assistant:sendCardOpen', id),
    onSendCards: (cb: () => void): (() => void) => {
      const handler = (): void => cb()
      ipcRenderer.on('assistant:sendCards:changed', handler)
      return () => ipcRenderer.removeListener('assistant:sendCards:changed', handler)
    },
    /** 点了系统通知：让渲染层定位到那张卡（卡 id） */
    onOpenSendCard: (cb: (id: string) => void): (() => void) => {
      const handler = (_e: unknown, id: string): void => cb(id)
      ipcRenderer.on('assistant:openSendCard', handler)
      return () => ipcRenderer.removeListener('assistant:openSendCard', handler)
    },
    /** 记忆有变（模型写了候选 / 用户在别处改了）：记忆页据此刷新 */
    onChanged: (cb: () => void): (() => void) => {
      const handler = (): void => cb()
      ipcRenderer.on('assistant:changed', handler)
      return () => ipcRenderer.removeListener('assistant:changed', handler)
    },
    /** 定时任务汇报（第一期）：整份列表（只读、不创建目录，角标也从这里算）/ 标已读（'all' 或一组 id）/ 订阅变化 */
    reports: (): Promise<import('../shared/scheduleReports').ScheduleReportsView> => ipcRenderer.invoke('assistant:reports'),
    reportsSeen: (ids: string[] | 'all'): Promise<number> => ipcRenderer.invoke('assistant:reportsSeen', ids),
    /** 重试一条没写成的助手简报（用户点的） */
    retryBrief: (id: string): Promise<boolean> => ipcRenderer.invoke('assistant:reportBriefRetry', id),
    onReportsChanged: (cb: () => void): (() => void) => {
      const handler = (): void => cb()
      ipcRenderer.on('assistant:reports:changed', handler)
      return () => ipcRenderer.removeListener('assistant:reports:changed', handler)
    },
    /** 旧版召回库进了项目 git 的提醒：待提醒个数（挂载时补拉）/ 出过提示了（前 n 个记账）/ 订阅新来的（n = 待提醒个数） */
    legacyTrackedPending: (): Promise<number> => ipcRenderer.invoke('assistant:legacyTrackedPending'),
    legacyTrackedShown: (n: number): Promise<boolean> => ipcRenderer.invoke('assistant:legacyTrackedShown', n),
    onLegacyTracked: (cb: (n: number) => void): (() => void) => {
      const handler = (_e: unknown, n: number): void => cb(n)
      ipcRenderer.on('assistant:legacyTracked', handler)
      return () => ipcRenderer.removeListener('assistant:legacyTracked', handler)
    }
  },
  /** 把一件事交给另一段对话去做（main/agentChat/dispatchPane.ts）。起会话由渲染层开后台窗格，这里只管记录、独立分支与背景 */
  dispatch: {
    create: (input: import('../shared/dispatchTask').DispatchInput): Promise<import('../shared/dispatchTask').DispatchResult> => ipcRenderer.invoke('dispatch:create', input),
    list: (from: string): Promise<import('../shared/dispatchTask').DispatchTask[]> => ipcRenderer.invoke('dispatch:list', from),
    startFailed: (child: string, error: string): Promise<void> => ipcRenderer.invoke('dispatch:startFailed', child, error),
    undo: (id: string): Promise<void> => ipcRenderer.invoke('dispatch:undo', id),
    reopen: (id: string): Promise<{ cli: string; accountId: string | null; resumeId: string | null; roleId?: string; /** 没送到的原话：放回输入框 */ draft?: string } | null> => ipcRenderer.invoke('dispatch:reopen', id),
    onChanged: (cb: (from: string) => void): (() => void) => {
      const h = (_e: unknown, from: string): void => cb(from)
      ipcRenderer.on('dispatch:changed', h)
      return () => { ipcRenderer.removeListener('dispatch:changed', h) }
    }
  },
  schedule: {
    /** 渲染层的 `schedule:fire` 监听挂好后报到一次：主进程在此之前不会发 fire */
    ready: (): Promise<void> => ipcRenderer.invoke('schedule:rendererReady'),
    onFire: (cb: (req: import('../shared/schedule').FireRequest) => void): (() => void) => {
      const handler = (_e: unknown, req: import('../shared/schedule').FireRequest): void => cb(req)
      ipcRenderer.on('schedule:fire', handler)
      return () => ipcRenderer.removeListener('schedule:fire', handler)
    },
    onFinished: (cb: (info: { runId: string; taskId: string; outcome: string }) => void): (() => void) => {
      const handler = (_e: unknown, info: { runId: string; taskId: string; outcome: string }): void => cb(info)
      ipcRenderer.on('schedule:finished', handler)
      return () => ipcRenderer.removeListener('schedule:finished', handler)
    },
    list: (): Promise<import('../shared/schedule').ScheduleView> => ipcRenderer.invoke('schedule:list'),
    onState: (cb: (view: import('../shared/schedule').ScheduleView) => void): (() => void) => {
      const handler = (_e: unknown, view: import('../shared/schedule').ScheduleView): void => cb(view)
      ipcRenderer.on('schedule:state', handler)
      return () => ipcRenderer.removeListener('schedule:state', handler)
    },
    prepareRoot: (): Promise<string> => ipcRenderer.invoke('schedule:prepareRoot'),
    runs: (id: string): Promise<import('../shared/schedule').RunSummary[]> => ipcRenderer.invoke('schedule:runs', id),
    result: (id: string, dir: string): Promise<string | null> => ipcRenderer.invoke('schedule:result', id, dir),
    delete: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('schedule:delete', id),
    openFolder: (id: string): Promise<boolean> => ipcRenderer.invoke('schedule:openFolder', id),
    enable: (id: string): Promise<{ ok: boolean; error?: string; state?: string }> => ipcRenderer.invoke('schedule:enable', id),
    pause: (id: string): Promise<{ ok: boolean; error?: string; state?: string }> => ipcRenderer.invoke('schedule:pause', id),
    /** 助手简报开关（只有用户点才会改；AI 的工具改不了） */
    /** 改「提醒」档：failure / always / daily / never */
    setNotify: (id: string, mode: string): Promise<{ ok: boolean; code?: string }> => ipcRenderer.invoke('schedule:setNotify', id, mode),
    setBrief: (id: string, on: boolean): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('schedule:setBrief', id, on),
    runNow: (id: string): Promise<{ ok: boolean; error?: string; runId?: string }> => ipcRenderer.invoke('schedule:runNow', id),
    /** 人在助理提醒卡上改时间：只改 when，改了退回草稿（要再点启用）。失败只回错误码 */
    setWhen: (id: string, when: import('../shared/schedule').When): Promise<{ ok: true; state: string } | { ok: false; code: 'not-found' | 'invalid' }> => ipcRenderer.invoke('schedule:setWhen', id, when)
  },
  /** 操作电脑（2026-12-21）：状态主进程一份；授权、点头都只从这里的按钮来 */
  desktop: {
    get: (): Promise<DesktopState> => ipcRenderer.invoke('desktop:get'),
    start: (sessionId: string): Promise<DesktopStartResult> => ipcRenderer.invoke('desktop:start', sessionId),
    end: (sessionId?: string): Promise<void> => ipcRenderer.invoke('desktop:end', sessionId),
    voice: (sessionId: string, phase: 'idle' | 'listening' | 'thinking', heard: string, said: string, reply: string, mic: boolean, title: string): Promise<void> => ipcRenderer.invoke('desktop:voice', sessionId, phase, heard, said, reply, mic, title),
    level: (sessionId: string, level: number, bands: number[]): void => ipcRenderer.send('desktop:level', sessionId, level, bands),
    /** 主窗口让开（最小化）/ 回来 */
    away: (): Promise<void> => ipcRenderer.invoke('desktop:away'),
    back: (): Promise<void> => ipcRenderer.invoke('desktop:back'),
    download: (): Promise<DesktopState> => ipcRenderer.invoke('desktop:download'),
    downloadCancel: (): Promise<DesktopState> => ipcRenderer.invoke('desktop:downloadCancel'),
    openPermission: (which: 'accessibility' | 'screen'): Promise<void> => ipcRenderer.invoke('desktop:openPermission', which),
    onState: (cb: (s: DesktopState) => void): (() => void) => {
      const h = (_e: unknown, s: DesktopState): void => cb(s)
      ipcRenderer.on('desktop:state', h)
      return () => ipcRenderer.removeListener('desktop:state', h)
    }
  },
  stt: {
    // 离线语音转文字(sherpa-onnx 流式)。渲染进程采麦送 16kHz Int16 PCM,主进程回传 partial/final。
    start: (mode: 'standard' | 'strong' | 'basic' = 'standard'): Promise<{ ok: boolean; error?: string; needDownload?: boolean }> =>
      ipcRenderer.invoke('stt:start', mode),
    sendAudio: (buf: ArrayBuffer, targetId = ''): void => ipcRenderer.send('stt:audio', buf, targetId),
    stop: (): Promise<{ text: string; segments?: {text: string; targetId: string; segmentId: string}[] }> => ipcRenderer.invoke('stt:stop'),
    /** 识别一段 16kHz 单声道 Float32 音频（文件转录用） */
    transcribeChunk: (buf: ArrayBuffer): Promise<string> =>
      ipcRenderer.invoke('stt:transcribeChunk', buf),
    onError: (cb: (message: string) => void): (() => void) => {
      const h = (_e: unknown, message: string): void => cb(message)
      ipcRenderer.on('stt:error', h)
      return () => ipcRenderer.removeListener('stt:error', h)
    },
    /** target：这句是说给谁的（同 onFinal） */
    onPartial: (cb: (text: string, target?: string) => void): (() => void) => {
      const h = (_e: unknown, t: string, target?: string): void => cb(t, target)
      ipcRenderer.on('stt:partial', h)
      return () => ipcRenderer.removeListener('stt:partial', h)
    },
    /** 在说话（一开口就报，说着每半秒一次）/ 这一句断了（随后必有一条 final，没识别出字就是空的） */
    onSpeech: (cb: (state: 'on' | 'end') => void): (() => void) => {
      const h = (_e: unknown, state: 'on' | 'end'): void => cb(state)
      ipcRenderer.on('stt:speech', h)
      return () => ipcRenderer.removeListener('stt:speech', h)
    },
    onFinal: (cb: (text: string, targetId?: string, segmentId?: string) => void): (() => void) => {
      const h = (_e: unknown, t: string, targetId?: string, segmentId?: string): void => cb(t, targetId, segmentId)
      ipcRenderer.on('stt:final', h)
      return () => ipcRenderer.removeListener('stt:final', h)
    },
    // 模型「首次使用下载」：查状态 / 用户点了才下 / 取消 / 订阅（所有窗口都收得到）
    modelStatus: (): Promise<import('../shared/voiceModel').VoiceModelState> => ipcRenderer.invoke('stt:modelStatus'),
    modelDownload: (): Promise<import('../shared/voiceModel').VoiceModelState> => ipcRenderer.invoke('stt:modelDownload'),
    modelCancel: (): Promise<import('../shared/voiceModel').VoiceModelState> => ipcRenderer.invoke('stt:modelCancel'),
    onModelState: (cb: (state: import('../shared/voiceModel').VoiceModelState) => void): (() => void) => {
      const h = (_e: unknown, state: import('../shared/voiceModel').VoiceModelState): void => cb(state)
      ipcRenderer.on('stt:modelState', h)
      return () => ipcRenderer.removeListener('stt:modelState', h)
    }
  },
  viewer: {
    // 文件预览适配器的查看器包（3D / PDF）按需下载：查装没装 / 下载 / 取消 / 订阅进度（主进程 viewerDeps.ts）。
    // 失败只回错误码，句子在词典 viewer.preview.dl.<code>；进度只推给发起下载的窗口。渲染层经 features/preview/viewerDepStore.ts 用。
    status: (id: ViewerBundleId): Promise<{ installed: boolean }> => ipcRenderer.invoke('viewer:status', id),
    download: (id: ViewerBundleId): Promise<ViewerDownloadResult> => ipcRenderer.invoke('viewer:download', id),
    cancel: (id: ViewerBundleId): Promise<void> => ipcRenderer.invoke('viewer:cancel', id),
    // 打开重查看器之前问一次文件过不过闸（主进程 viewerPaths.checkMainFile：绝对路径 + 存在 + 普通文件 + 重查看器扩展名 + 大小上限；只 stat）
    probe: (path: string): Promise<ViewerProbe> => ipcRenderer.invoke('viewer:probe', path),
    // 领一张一次性票据（同一道闸；60 秒内不用就作废），查看器 webview 加载 viewerPageUrl(ticket)。重载 / 重试要重新领（用过的 404）
    openTicket: (path: string, viewer: 'model' | 'pdf'): Promise<ViewerTicket> => ipcRenderer.invoke('viewer:openTicket', path, viewer),
    // 拆查看器（离屏回收 / 卸载 / 换票重开）时放掉这张票：没开页就作废票，开过页就删它开出的会话。主进程只认领票的那个窗口（终审 B1）
    release: (ticket: string): Promise<boolean> => ipcRenderer.invoke('viewer:release', ticket),
    onProgress: (cb: (p: ViewerProgress) => void): (() => void) => {
      const h = (_e: unknown, p: ViewerProgress): void => cb(p)
      ipcRenderer.on('viewer:downloadProgress', h)
      return () => ipcRenderer.removeListener('viewer:downloadProgress', h)
    }
  },
  mcp: {
    // MCP 桥：主进程把 AI 的工具调用转过来，渲染层执行 store action 后回传结果
    onInvoke: (
      cb: (p: { id: number; tool: string; args: unknown; ctx: { ptyId?: string; project?: string } }) => void
    ): (() => void) => {
      const h = (_e: unknown, p: { id: number; tool: string; args: unknown; ctx: { ptyId?: string; project?: string } }): void => cb(p)
      ipcRenderer.on('mcp:invoke', h)
      return () => ipcRenderer.removeListener('mcp:invoke', h)
    },
    reply: (r: { id: number; ok: boolean; data?: unknown; error?: string }): void =>
      ipcRenderer.send('mcp:result', r),
    /** 移除写进用户全局配置的 MCP 条目（画板工具随之不可用，属于用户的选择） */
    removeConfig: (): Promise<void> => ipcRenderer.invoke('mcp:removeConfig'),
    /** 收回「我不要 MCP」这个决定并立刻写回配置。移除是持久的，所以要有回头路 */
    installConfig: (): Promise<void> => ipcRenderer.invoke('mcp:installConfig'),
    /** 把「MCP 接入」开关同步给主进程 —— /secret-env 走主进程直通，查不到渲染层那份状态 */
    setEnabled: (v: boolean): void => ipcRenderer.send('mcp:setEnabled', v)
  },
  skill: {
    // 配套技能包（告诉 AI 什么时候该用画板工具）：查状态 / 关掉启动提醒。
    // 安装走 rules.sync —— 这里原来还有个 install，写法和 rules.sync 不一致，已删
    status: (): Promise<SkillStatus> => ipcRenderer.invoke('skill:status'),
    mute: (muted: boolean): Promise<SkillStatus> => ipcRenderer.invoke('skill:mute', muted),
    // 一个 CLI 都没装时，按这台机器的实际情况给出该跑哪条安装命令（只给命令，不代执行）
    installPlan: (): Promise<InstallPlan> => ipcRenderer.invoke('agent:installPlan')
  },
  hook: {
    // 「提交即复盘」钩子：查状态 / 装 / 卸。这是侵入性最高的一项，必须能一键卸干净
    status: (): Promise<HookStatus> => ipcRenderer.invoke('hook:status'),
    install: (
      targets: (AgentKind)[]
    ): Promise<{ ok: boolean; error?: string; done?: string[]; status?: HookStatus }> =>
      ipcRenderer.invoke('hook:install', targets),
    uninstall: (
      targets: (AgentKind)[]
    ): Promise<{ ok: boolean; error?: string; status?: HookStatus }> =>
      ipcRenderer.invoke('hook:uninstall', targets)
  },
  dict: {
    designSource: (slug: string, project: string): Promise<{path: string; url: string; bytes: number}> => ipcRenderer.invoke('dict:designSource', slug, project),
    add: (
      terms: unknown[]
    ): Promise<{ ok: boolean; added: string[]; rejected: { name: string; why: string }[] }> =>
      ipcRenderer.invoke('dict:add', terms),
    remove: (id: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('dict:remove', id)
  },
  wiki: {
    // 个人知识库（用户自选位置的 markdown 文件夹）
    status: (): Promise<WikiStatus> => ipcRenderer.invoke('wiki:status'),
    // 给 wiki_query 这个 MCP 工具用：知识库内容离开本机进程边界的唯一通道
    query: (base?: string): Promise<WikiQueryResult> => ipcRenderer.invoke('wiki:query', base),
    suggestPath: (): Promise<string | null> => ipcRenderer.invoke('wiki:suggestPath'),
    pickPath: (): Promise<string | null> => ipcRenderer.invoke('wiki:pickPath'),
    pickFiles: (): Promise<string[]> => ipcRenderer.invoke('wiki:pickFiles'),
    init: (
      root: string
    ): Promise<{ ok: boolean; error?: string; created?: string[]; skipped?: string[]; status?: WikiStatus }> =>
      ipcRenderer.invoke('wiki:init', root),
    forget: (): Promise<WikiStatus> => ipcRenderer.invoke('wiki:forget'),
    /** 在访达/资源管理器里打开（sub 可给子目录名，如收件箱） */
    reveal: (sub?: string): Promise<void> => ipcRenderer.invoke('wiki:reveal', sub),
    inbox: (): Promise<WikiInboxItem[]> => ipcRenderer.invoke('wiki:inbox'),
    /** 往收件箱放文件。默认复制不移动——移动会让用户原来的位置文件消失 */
    addToInbox: (
      files: string[],
      move?: boolean,
      /** 库名；缺省 = 默认本地库。只读库 / Obsidian 库会被拒 */
      base?: string
    ): Promise<{
      ok: boolean
      error?: string
      done?: string[]
      failed?: { file: string; error: string }[]
      /** 收件箱在盘上的实际目录名（新库 00-inbox / 老库 00-收件箱）。拼完整路径用它，别写死 */
      inboxDir?: string
      status?: WikiStatus
    }> => ipcRenderer.invoke('wiki:addToInbox', files, move, base),
    backlinks: (target: string): Promise<Backlink[]> => ipcRenderer.invoke('wiki:backlinks', target),
    search: (q: string, limit?: number): Promise<WikiHit[]> =>
      ipcRenderer.invoke('wiki:search', q, limit),
    /** 换位置：只改指向，不搬文件 */
    setPath: (root: string): Promise<{ ok: boolean; error?: string; status?: WikiStatus }> =>
      ipcRenderer.invoke('wiki:setPath', root),
    // ── 归档的安全底座：git 快照 / 提交 / 回滚 ──
    gitInit: (base?: string): Promise<{ ok: boolean; error?: string; sha?: string | null; status?: WikiStatus }> =>
      ipcRenderer.invoke('wiki:gitInit', base),
    snapshot: (label: string, base?: string): Promise<{ ok: boolean; error?: string; sha?: string }> =>
      ipcRenderer.invoke('wiki:snapshot', label, base),
    commit: (message: string, base?: string): Promise<{ ok: boolean; error?: string; sha?: string }> =>
      ipcRenderer.invoke('wiki:commit', message, base),
    history: (limit?: number): Promise<WikiCommit[]> => ipcRenderer.invoke('wiki:history', limit),
    rollback: (sha: string, base?: string): Promise<{ ok: boolean; error?: string; status?: WikiStatus }> =>
      ipcRenderer.invoke('wiki:rollback', sha, base),
    /** 只搬文件到 素材/<年月>/，笔记由 agent 写 */
    archive: (
      items: ArchiveItem[],
      base?: string
    ): Promise<{
      ok: boolean
      error?: string
      moved?: { from: string; to: string }[]
      failed?: { name: string; error: string }[]
      status?: WikiStatus
    }> => ipcRenderer.invoke('wiki:archive', items, base),
    /** 归档落点的预检，不搬文件。`wiki_archive_plan` 用它在阻塞用户确认之前
     *  就知道有没有地方能接归档的文件——没有的话直接报错，别让用户白点一遍确认。 */
    archiveDirCheck: (base?: string): Promise<{ ok: boolean; name?: string; error?: string; base?: string }> =>
      ipcRenderer.invoke('wiki:archiveDirCheck', base),
    /** 逐字稿存 素材/<年月>/逐字稿/ —— 不进 wiki 正文，那是中间产物不是知识 */
    saveTranscript: (
      mediaName: string,
      text: string,
      base?: string
    ): Promise<{ ok: boolean; error?: string; path?: string; rel?: string }> =>
      ipcRenderer.invoke('wiki:saveTranscript', mediaName, text, base),
    transcript: (mediaName: string): Promise<string | null> =>
      ipcRenderer.invoke('wiki:transcript', mediaName),
    graph: (): Promise<WikiGraph> => ipcRenderer.invoke('wiki:graph'),
    /** 结构体检（免费瞬时）；语义那半边是 agent 的活 */
    lint: (): Promise<LintFinding[]> => ipcRenderer.invoke('wiki:lint'),
    /** 往 log.md 追加一条：`## [日期] 动作 | 标题` */
    log: (action: 'ingest' | 'query' | 'lint', title: string, base?: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('wiki:log', action, title, base),
    stats: (): Promise<WikiStats> => ipcRenderer.invoke('wiki:stats'),
    // ---- 知识库连接表（多库 / Obsidian）。bases() 的视图带绝对 path，仅供界面显示，不得转发给模型 ----
    bases: (): Promise<WikiBaseView[]> => ipcRenderer.invoke('wiki:bases'),
    /** Obsidian 库只认这里返回过的路径（原生文件夹对话框，取消 = null） */
    pickObsidian: (): Promise<string | null> => ipcRenderer.invoke('wiki:pickObsidian'),
    addBase: (a: {
      kind: WikiBaseKind
      name?: string
      description?: string
      perm?: WikiBasePerm
      path: string
    }): Promise<WikiAddBaseResult> => ipcRenderer.invoke('wiki:addBase', a),
    updateBase: (
      id: string,
      patch: { name?: string; description?: string; perm?: WikiBasePerm; strict?: boolean }
    ): Promise<WikiUpdateBaseResult> => ipcRenderer.invoke('wiki:updateBase', id, patch),
    /** 只删连接记录，不删盘上文件；该库的补全还在跑会先被取消 */
    removeBase: (id: string): Promise<WikiRemoveBaseResult> => ipcRenderer.invoke('wiki:removeBase', id),
    openInObsidian: (id: string): Promise<WikiOpenObsidianResult> => ipcRenderer.invoke('wiki:openInObsidian', id),
    /** 标签页下面的「索引概览」：文件夹 + 篇数 + 一句话简介（只读库内 manifest，无路径） */
    overview: (id: string): Promise<WikiBaseOverview> => ipcRenderer.invoke('wiki:overview', id),
    /** 「更新索引」：重建机械骨架（不调模型、不花钱）；补全在跑时返回 fillRunning */
    rebuildIndex: (id: string): Promise<WikiRebuildIndexResult> => ipcRenderer.invoke('wiki:rebuildIndex', id),
    // ---- AI 补全：estimate（报价）→ 用户确认 → start → 轮询 indexStatus；不确认不开始 ----
    indexEstimate: (id: string): Promise<WikiIndexEstimate> => ipcRenderer.invoke('wiki:indexEstimate', id),
    indexStart: (id: string): Promise<WikiIndexStart> => ipcRenderer.invoke('wiki:indexStart', id),
    indexPause: (id: string): Promise<boolean> => ipcRenderer.invoke('wiki:indexPause', id),
    indexCancel: (id: string): Promise<boolean> => ipcRenderer.invoke('wiki:indexCancel', id),
    indexStatus: (id: string): Promise<JobStatus> => ipcRenderer.invoke('wiki:indexStatus', id)
  },
  // Skill 管理面板。命名故意跟上面 `skill`（Eas-Term 自己那个「配套技能包」的安装状态）
  // 分开——两个是完全不同的概念，撞名字会把人绕晕。
  //
  // 大部分是只读；三个写口子各有各的边界，见 main/skillLibrary/index.ts 文件头：
  //   copySkill / writeFile —— 真的写用户的 skill 目录，边界是「已登记的 skill 目录
  //     + 项目的 .claude/skills」，比 fsGuard 更窄，不走也不改 fsGuard
  //   addDir / removeDir / setDisabled / 分类 / setDomain —— 只写 app 自己的
  //     <userData>/skills.json，一个字节都不碰用户的 skill 文件
  skillLibrary: {
    listDirs: (): Promise<SkillDirEntry[]> => ipcRenderer.invoke('skillLibrary:listDirs'),
    pickDir: (): Promise<string | null> => ipcRenderer.invoke('skillLibrary:pickDir'),
    addDir: (path: string, label?: string): Promise<SkillDirAddResult> =>
      ipcRenderer.invoke('skillLibrary:addDir', path, label),
    removeDir: (id: string): Promise<SkillDirEntry[]> => ipcRenderer.invoke('skillLibrary:removeDir', id),
    list: (dirPath: string): Promise<SkillListResult> => ipcRenderer.invoke('skillLibrary:list', dirPath),
    /** 把一个 skill 整个目录复制进另一个 skill 目录。重名一律拒绝（不覆盖、不改名） */
    copySkill: (srcPath: string, destDirPath: string): Promise<SkillCopyResult> =>
      ipcRenderer.invoke('skillLibrary:copySkill', srcPath, destDirPath),
    /** 临时禁用 / 恢复。只写清单，不动硬盘上的文件；CLI 那边不受影响 */
    setDisabled: (skillPath: string, disabled: boolean): Promise<SkillDisableResult> =>
      ipcRenderer.invoke('skillLibrary:setDisabled', skillPath, disabled),
    /** 保存一个 skill 里已存在的文件（画布上编辑那条路）。fs.writeTextFile 过 fsGuard，
     *  够不到全局 skill 目录，所以这条口子单独存在 */
    writeFile: (filePath: string, content: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('skillLibrary:writeFile', filePath, content),
    /** 只改 frontmatter 的 name/description（技能正文查看 + 简介编辑）。正文原样保留，
     *  name/description 两个都必须传——渲染层表单两栏都显示当前值，提交的就是当前显示值 */
    updateMeta: (
      filePath: string,
      edits: { name: string; description: string }
    ): Promise<{ ok: boolean; name?: string; description?: string; error?: string }> =>
      ipcRenderer.invoke('skillLibrary:updateMeta', filePath, edits),
    trash: (skillPath: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('skillLibrary:trash', skillPath),
    getExposure: (): Promise<SkillExposureState> => ipcRenderer.invoke('skillLibrary:getExposure'),
    setExposeByDefault: (on: boolean): Promise<SkillExposureState> =>
      ipcRenderer.invoke('skillLibrary:setExposeByDefault', on),
    /** null = 复位成跟随全局 */
    setExposure: (skillPath: string, want: 'on' | 'off' | null): Promise<SkillExposureState> =>
      ipcRenderer.invoke('skillLibrary:setExposure', skillPath, want),
    /** 一次看全部目录（含项目 skill） */
    listAll: (): Promise<SkillLibrarySnapshot> => ipcRenderer.invoke('skillLibrary:listAll'),
    // 手动分类：只是本软件视图里的标记，不动硬盘上的 skill 文件，也不影响 AI 用哪个 skill。
    addCategoryName: (name: string): Promise<SkillCategorizeResult> =>
      ipcRenderer.invoke('skillLibrary:addCategoryName', name),
    removeCategoryName: (name: string): Promise<SkillCategorizeResult> =>
      ipcRenderer.invoke('skillLibrary:removeCategoryName', name),
    renameCategory: (from: string, to: string): Promise<SkillCategorizeResult> =>
      ipcRenderer.invoke('skillLibrary:renameCategory', from, to),
    /** category 传 null = 从分类里拿出来 */
    assignCategory: (skillPaths: string | string[], category: string | null): Promise<SkillCategorizeResult> =>
      ipcRenderer.invoke('skillLibrary:assignCategory', skillPaths, category),
    /** 地图上用户自己改过位置的 skill（路径 → 子域 id）；setDomain 传 null = 回到自动归类 */
    getDomains: (): Promise<Record<string, string>> => ipcRenderer.invoke('skillLibrary:getDomains'),
    setDomain: (skillPath: string, subdomainId: string | null): Promise<Record<string, string>> =>
      ipcRenderer.invoke('skillLibrary:setDomain', skillPath, subdomainId)
  },
  // 「冲突」页：读状态 / 让 AI 写分工 / 应用 / 撤销 / 让 AI 真选一次。AI 只在用户点按钮时调用。
  skillConflicts: {
    get: (): Promise<ConflictState> => ipcRenderer.invoke('skillConflicts:get'),
    propose: (p: { a: string; b: string; cli: ConflictAgent; note?: string; previous?: ConflictSplit }): Promise<ConflictProposeResult> =>
      ipcRenderer.invoke('skillConflicts:propose', p),
    choose: (p: { text: string; cli: ConflictAgent; paths: string[] }): Promise<ConflictChooseResult> =>
      ipcRenderer.invoke('skillConflicts:choose', p),
    cancel: (): Promise<void> => ipcRenderer.invoke('skillConflicts:cancel'),
    apply: (action: ConflictAction): Promise<ConflictApplyResult> => ipcRenderer.invoke('skillConflicts:apply', action),
    /** 传 null = 全部撤销 */
    undo: (id: string | null): Promise<ConflictApplyResult> => ipcRenderer.invoke('skillConflicts:undo', id)
  },
  // 场景发现层：按场景浏览 skill（而不是按分类/目录）。独立顶层命名空间，
  // 不挂在 skillLibrary 下面——它面对的是「这台机器装了哪些 skill」的一个衍生视图，
  // 自定义场景包落盘到独立文件，跟 skillLibrary 的 skills.json 无关。
  scenarioPacks: {
    listDefault: (): Promise<ScenarioPack[]> => ipcRenderer.invoke('scenarioPacks:listDefault'),
    listCustom: (): Promise<ScenarioPack[]> => ipcRenderer.invoke('scenarioPacks:listCustom'),
    create: (raw: unknown): Promise<{ ok: true; pack: ScenarioPack } | { ok: false; error: string }> =>
      ipcRenderer.invoke('scenarioPacks:create', raw),
    /** 删一个自定义包，回删完之后的自定义包列表（默认包删不掉，id 对不上） */
    delete: (id: string): Promise<ScenarioPack[]> => ipcRenderer.invoke('scenarioPacks:delete', id),
    listReferencedRemote: (): Promise<string[]> => ipcRenderer.invoke('scenarioPacks:listReferencedRemote'),
    toggleReferencedRemote: (repo: string): Promise<string[]> => ipcRenderer.invoke('scenarioPacks:toggleReferencedRemote', repo)
  },
  skillUsage: {
    get: (): Promise<UsageData> => ipcRenderer.invoke('skillUsage:get'),
    clear: (): Promise<UsageData> => ipcRenderer.invoke('skillUsage:clear'),
    /** 最近几次是谁用的：读上次统计好的 */
    who: (): Promise<SkillWhoData> => ipcRenderer.invoke('skillUsage:who'),
    /** 一键统计：扫本机对话记录（只扫新增） */
    scanWho: (): Promise<SkillWhoData> => ipcRenderer.invoke('skillUsage:scanWho'),
    onChanged: (cb: (d: UsageData) => void): (() => void) => onSkillUsageChanged(cb)
  },
  rules: {
    // 规则托管：查状态 / 重新同步（知识库初始化、改位置、升级后都该同步一次）
    status: (): Promise<RulesStatus> => ipcRenderer.invoke('rules:status'),
    sync: (): Promise<{ ok: boolean; codexChars: number; status: RulesStatus }> =>
      ipcRenderer.invoke('rules:sync'),
    remove: (): Promise<RulesStatus> => ipcRenderer.invoke('rules:remove')
  },
  capabilities: {
    status: (): Promise<CapabilityBundleStatus> => ipcRenderer.invoke('capabilities:status'),
    cloudGatewayEnabled: (): Promise<boolean> => ipcRenderer.invoke('capabilities:cloudGatewayEnabled'),
    onChange: (fn: () => void): (() => void) => {
      const listener = (): void => fn()
      ipcRenderer.on('capabilities:changed', listener)
      return () => ipcRenderer.removeListener('capabilities:changed', listener)
    },
    setModule: (module: CapabilityModule, enabled: boolean): Promise<CapabilityBundleStatus> => ipcRenderer.invoke('capabilities:setModule', module, enabled)
  },
  footprint: {
    // 一处总账：这个软件在用户机器上写过的全部位置（隐私策略以此为准）
    list: (): Promise<Footprint[]> => ipcRenderer.invoke('footprint:list')
  },
  roles: {
    // Agent 角色（~/.eas/roles.json）：列 / 存 / 恢复内置
    list: (): Promise<AgentRole[]> => ipcRenderer.invoke('roles:list'),
    save: (roles: AgentRole[]): Promise<{ ok: boolean; error?: string; roles?: AgentRole[] }> =>
      ipcRenderer.invoke('roles:save', roles),
    patchParameters: (patch: import('../shared/roleParameterPatch').RoleParameterPatch): Promise<import('../shared/roleParameterPatch').RolePatchResult> =>
      ipcRenderer.invoke('roles:patchParameters', patch),
    reset: (): Promise<{ ok: boolean; error?: string; roles?: AgentRole[] }> =>
      ipcRenderer.invoke('roles:reset'),
    // 角色契约落成文件，供 claude --append-system-prompt-file 引用
    contractFile: (roleId: string): Promise<string | null> =>
      ipcRenderer.invoke('roles:contractFile', roleId),
    /** 给角色会话建 worktree（isolation='worktree' 的角色第一次发消息前调）。 */
    worktreeAdd: (
      projectPath: string,
      roleId: string,
      /** Bot 队伍里的成员：带上 Bot 对话的键（成员往下派时再带 via = 派活的成员），树从派活那位的分支拉 */
      bot?: { projectId: string; botId: string; conversationId: string; via?: string }
    ): Promise<
      | { ok: true; absPath: string; relPath: string; branch: string }
      | { ok: false; reason: 'not-git' | 'other'; error: string }
    > => ipcRenderer.invoke('role:worktreeAdd', projectPath, roleId, bot)
  },
  statusline: {
    status: (): Promise<{ installed: boolean; wrapped: string | null }> =>
      ipcRenderer.invoke('statusline:status'),
    // error：配置文件读不懂（不是合法 JSON / 读不了）时主进程不写、给的一句原因（已按界面语言）
    install: (): Promise<{ ok: boolean; changed: boolean; reason: string; error?: string }> =>
      ipcRenderer.invoke('statusline:install'),
    uninstall: (): Promise<{ ok: boolean; changed: boolean; reason: string; error?: string }> =>
      ipcRenderer.invoke('statusline:uninstall'),
    /** 真实额度与上下文占用（由 statusline 转发脚本回传，见 resources/agent-hooks/eas-statusline.mjs）*/
    onData: (h: (d: unknown) => void): (() => void) => {
      const fn = (_e: unknown, d: unknown): void => h(d)
      ipcRenderer.on('statusline:data', fn)
      return () => ipcRenderer.removeListener('statusline:data', fn)
    }
  },
  /** 额度用量（Claude 走 statusline，Codex 读它自己的会话日志）。
   *  主进程采集 + 落盘，这里只订阅与读取快照。数据模型见 shared/quota.ts。 */
  quota: {
    get: (): Promise<unknown> => ipcRenderer.invoke('quota:get'),
    onData: (h: (d: unknown) => void): (() => void) => {
      const fn = (_e: unknown, d: unknown): void => h(d)
      ipcRenderer.on('quota:data', fn)
      return () => ipcRenderer.removeListener('quota:data', fn)
    },
    /** 点了「额度」/「读取」：放行额度读取（首启确认后扣着的那种）。返回整份偏好，交给 publishPrefs */
    release: (): Promise<PrefsSnapshot> => ipcRenderer.invoke('quota:release')
  },
  /** SPB 认证。令牌永远不过来 —— 这里只有「是否登录 + 邮箱」与几个动作 */
  account: {
    status: (): Promise<AccountStatus> => ipcRenderer.invoke('account:status'),
    requestCode: (email: string): Promise<AccountResult> => ipcRenderer.invoke('account:requestCode', email),
    verify: (email: string, code: string, consent: boolean): Promise<AccountResult> => ipcRenderer.invoke('account:verify', email, code, consent),
    signOut: (): Promise<AccountResult> => ipcRenderer.invoke('account:signOut'),
    deleteEasData: (): Promise<AccountResult> => ipcRenderer.invoke('account:deleteEasData'),
    deleteAccount: (code: string): Promise<AccountResult> => ipcRenderer.invoke('account:deleteAccount', code),
    devices: (): Promise<AccountDevices> => ipcRenderer.invoke('account:devices'),
    avatar: (): Promise<string | null> => ipcRenderer.invoke('account:avatar'),
    refreshProfile: (force = false): Promise<AccountResult> => ipcRenderer.invoke('account:refreshProfile', force),
    updateName: (name: string): Promise<AccountResult> => ipcRenderer.invoke('account:updateName', name),
    setAvatar: (bytes: Uint8Array, mime: string): Promise<AccountResult> => ipcRenderer.invoke('account:setAvatar', bytes, mime),
    removeDevice: (deviceId: string): Promise<AccountResult> => ipcRenderer.invoke('account:removeDevice', deviceId),
    onChanged: (cb: (s: AccountStatus) => void): (() => void) => {
      const h = (_e: unknown, s: AccountStatus): void => cb(s)
      ipcRenderer.on('account:changed', h)
      return () => ipcRenderer.removeListener('account:changed', h)
    }
  },
  secrets: {
    // 密钥柜（<userData>/secrets.json，safeStorage 加密）。
    // **注意 list 永远不含值** —— 值只能经 reveal 单独取一次，
    // 或者由主进程在 pty:create 时直接注入 env（那条路根本不经过这里）。
    status: (): Promise<SecretsStatus> => ipcRenderer.invoke('secrets:status'),
    /** 真用前的状态：主进程先跑一次真门禁（信任设备会现查钥匙串）再回 status。**别放进挂载/轮询** */
    checkStatus: (): Promise<SecretsStatus> => ipcRenderer.invoke('secrets:checkStatus'),
    setup: (code: string, remember = false): Promise<{ ok: boolean; error?: string; status: SecretsStatus }> =>
      ipcRenderer.invoke('secrets:setup', code, remember),
    unlock: (code: string, remember = false): Promise<{ ok: boolean; error?: string; status: SecretsStatus }> =>
      ipcRenderer.invoke('secrets:unlock', code, remember),
    setTrustedDevice: (enabled: boolean): Promise<{ ok: boolean; error?: string; status: SecretsStatus }> =>
      ipcRenderer.invoke('secrets:setTrustedDevice', enabled),
    /** 忘了码：换一个新的，密钥一条不动（六位码本来就不是加密边界，详见主进程注释） */
    resetCode: (code: string): Promise<{ ok: boolean; error?: string; status: SecretsStatus }> =>
      ipcRenderer.invoke('secrets:resetCode', code),
    lock: (): Promise<SecretsStatus> => ipcRenderer.invoke('secrets:lock'),
    list: (): Promise<SecretMeta[]> => ipcRenderer.invoke('secrets:list'),
    /** 查这些变量在不在（柜里 / 这个终端里）。**只回布尔，不回值**，也不要求解锁 */
    has: (
      names: string[],
      ptyId?: string
    ): Promise<{
      vars: { varName: string; inVault: boolean; readable: boolean; inThisTerminal: boolean }[]
      groups: string[]
      hasCredential: boolean
      credentialEpoch?: string
      locked: boolean
    }> => ipcRenderer.invoke('secrets:has', names, ptyId),
    /** 一条 = 一组变量（AK/SK 这类成对凭证）。某行 value 留空 = 不动那个变量已存的值 */
    save: (input: SecretSaveInput): Promise<{ ok: boolean; error?: string; status: SecretsStatus }> =>
      ipcRenderer.invoke('secrets:save', input),
    remove: (id: string): Promise<{ ok: boolean; error?: string; status: SecretsStatus }> =>
      ipcRenderer.invoke('secrets:remove', id),
    // ── 加密备份（换电脑带走密钥）。明文只在主进程里；这里拿到的只有计数 / 组名 / 备注 / 状态，
    //    以及导出时一次性展示的「密钥码」。**这些不暴露成 MCP / eas-secret 工具**，只有设置界面里用户的点击能走到。
    backupPreview: (): Promise<SecretBackupPreview> => ipcRenderer.invoke('secrets:backupPreview'),
    backupSuggest: (): Promise<{ passphrase: string }> => ipcRenderer.invoke('secrets:backupSuggest'),
    exportBackup: (input: { passphrase: string; useSecretKey?: boolean; /** 端测专用，主进程要求 EAS_E2E=1，否则忽略 */ testFile?: string }): Promise<SecretBackupExportResult> =>
      ipcRenderer.invoke('secrets:exportBackup', input),
    importBackupPick: (testFile?: string): Promise<SecretBackupPick> => ipcRenderer.invoke('secrets:importBackupPick', testFile),
    importBackupDecrypt: (input: { passphrase: string; secretKey?: string }): Promise<SecretBackupDecrypt> =>
      ipcRenderer.invoke('secrets:importBackupDecrypt', input),
    importBackupCommit: (input: { overwrite?: number[] }): Promise<SecretBackupCommit> =>
      ipcRenderer.invoke('secrets:importBackupCommit', input),
    importBackupCancel: (): Promise<{ ok: true }> => ipcRenderer.invoke('secrets:importBackupCancel'),
    /** 闲置到期自动上锁时主进程会推一下 —— 不订阅的话标题栏那把钥匙会一直显示「已解锁」 */
    onLocked: (cb: () => void): (() => void) => {
      const h = (): void => cb()
      ipcRenderer.on('secrets:locked', h)
      return () => ipcRenderer.removeListener('secrets:locked', h)
    },
    /** 信任设备验证失败后钥匙串又恢复（信任腿重新放行）时主进程推一下 —— 只是「重新拉 status」的信号 */
    onUnlocked: (cb: () => void): (() => void) => {
      const h = (): void => cb()
      ipcRenderer.on('secrets:unlocked', h)
      return () => ipcRenderer.removeListener('secrets:unlocked', h)
    },
    /** 用户当场把这一组授权给某个终端（request_secret 存完调）—— 没这步它取不到刚填的密钥 */
    grantToPty: (ptyId: string | undefined, group: string, expectedEpoch?: string): Promise<void> =>
      ipcRenderer.invoke('secrets:grantToPty', ptyId, group, expectedEpoch),
    /** 选一个 .env 文件并解析。**只回变量名不回值** —— 值扣在主进程等确认 */
    pickEnvFile: (
      testFile?: string
    ): Promise<{ ok: boolean; file?: string; varNames?: string[]; error?: string }> =>
      ipcRenderer.invoke('secrets:pickEnvFile', testFile),
    /** 把上一步选中的变量存成一条。值从主进程暂存取，一步都不进渲染层 */
    commitImport: (input: {
      name: string
      varNames: string[]
      autoInject?: boolean
    }): Promise<{ ok: boolean; error?: string; status: SecretsStatus }> =>
      ipcRenderer.invoke('secrets:commitImport', input),
    /** 上传一个密钥文件（SSH 私钥 / .p8 / .pem）。整个文件就是密钥，用时解成临时文件给路径 */
    pickKeyFile: (
      testFile?: string
    ): Promise<{ ok: boolean; file?: string; name?: string; bytes?: number; error?: string }> =>
      ipcRenderer.invoke('secrets:pickKeyFile', testFile),
    commitKeyFile: (input: {
      groupName: string
      varName: string
    }): Promise<{ ok: boolean; error?: string; status: SecretsStatus }> =>
      ipcRenderer.invoke('secrets:commitKeyFile', input),
    /** 查 shell 配置里有没有同名变量在覆盖注入值（rc 在 PTY 启动后执行，会盖掉我们的） */
    rcConflicts: (names: string[]): Promise<{ varName: string; file: string }[]> =>
      ipcRenderer.invoke('secrets:rcConflicts', names),
    /** 这个终端启动时带了哪些变量（终端角标用）。**只有名字** */
    injectedIn: (ptyId: string): Promise<string[]> =>
      ipcRenderer.invoke('secrets:injectedIn', ptyId),
    /** 密钥使用流水。**只有名字和时间，没有值** */
    audit: (): Promise<{ at: number; sessionKey?: string; source: string; names: string[] }[]> =>
      ipcRenderer.invoke('secrets:audit'),
    /** 唯一能把值交到渲染层的通道，给「查看 / 复制」用。不传 varName = 整组 */
    reveal: (id: string, varName?: string): Promise<SecretReveal> =>
      ipcRenderer.invoke('secrets:reveal', id, varName)
  },
  design: {
    // 设计模块导出产物落盘到 <项目>/demo/（渲染层传导出 Blob 的 ArrayBuffer）
    exportToDemo: (
      projectPath: string,
      filename: string,
      data: ArrayBuffer
    ): Promise<{ ok: boolean; error?: string; path?: string }> =>
      ipcRenderer.invoke('design:exportToDemo', projectPath, filename, data),
    revealDemo: (filePath: string): Promise<void> => ipcRenderer.invoke('design:revealDemo', filePath)
  },
  fs: {
    readDir: (dirPath: string): Promise<DirEntry[]> => ipcRenderer.invoke('fs:readDir', dirPath),
    recentFiles: (rootPath: string, limit?: number, docsOnly?: boolean): Promise<RecentFile[]> =>
      ipcRenderer.invoke('fs:recentFiles', rootPath, limit, docsOnly),
    findByKind: (rootPath: string, kind: 'docs' | 'media'): Promise<RecentFile[]> =>
      ipcRenderer.invoke('fs:findByKind', rootPath, kind),
    // 用户自建词条（~/.eas/dict-user.json）。词典自己的读写在下面的 dict 里，
    // 这个别名保留是因为词典组件一直这么调，改名没有收益
    userTerms: (): Promise<UserTerm[]> => ipcRenderer.invoke('dict:userTerms'),
    readTextFile: (filePath: string): Promise<TextFileResult> =>
      ipcRenderer.invoke('fs:readTextFile', filePath),
    writeTextFile: (filePath: string, content: string): Promise<OpResult> =>
      ipcRenderer.invoke('fs:writeTextFile', filePath, content),
    /** 原始字节（给 WebAudio 解码音频用） */
    readBinary: (filePath: string): Promise<{ ok: boolean; data: ArrayBuffer; error?: string }> =>
      ipcRenderer.invoke('fs:readBinary', filePath),
    validateRasterImage: (filePath: string, roots: string[]): Promise<{ path: string }> => ipcRenderer.invoke('fs:validateRasterImage', filePath, roots),
    readImageFile: (filePath: string): Promise<ImageFileResult> =>
      ipcRenderer.invoke('fs:readImageFile', filePath),
    openPath: (target: string): Promise<string> => ipcRenderer.invoke('fs:openPath', target),
    showInFolder: (target: string): Promise<void> => ipcRenderer.invoke('fs:showInFolder', target),
    rename: (oldPath: string, newName: string): Promise<OpResult> =>
      ipcRenderer.invoke('fs:rename', oldPath, newName),
    trash: (target: string): Promise<OpResult> => ipcRenderer.invoke('fs:trash', target),
    // 以下四个都只在「项目根 / 知识库根之内」生效，见 main/fileAccess/fsGuard.ts
    mkdir: (parentDir: string, name: string): Promise<OpResult> =>
      ipcRenderer.invoke('fs:mkdir', parentDir, name),
    createFile: (parentDir: string, name: string): Promise<OpResult> =>
      ipcRenderer.invoke('fs:createFile', parentDir, name),
    move: (src: string, destDir: string): Promise<OpResult> =>
      ipcRenderer.invoke('fs:move', src, destDir),
    copy: (src: string, destDir: string): Promise<OpResult> =>
      ipcRenderer.invoke('fs:copy', src, destDir),
    probePaths: (inputs: string[], baseCwd: string): Promise<(PathProbe | null)[]> =>
      ipcRenderer.invoke('fs:probePaths', inputs, baseCwd)
  },
  git: {
    historyFiles: (cwd: string, target: string, base?: string): Promise<{ ok: boolean; files: GitCommitFile[]; error?: string }> =>
      ipcRenderer.invoke('git:historyFiles', cwd, target, base),
    historyAction: (cwd: string, action: 'checkout' | 'switch' | 'branch' | 'tag', target: string, name?: string): Promise<OpResult> =>
      ipcRenderer.invoke('git:historyAction', cwd, action, target, name),
    status: (cwd: string): Promise<GitStatus> => ipcRenderer.invoke('git:status', cwd),
    diff: (cwd: string, relPath: string, mode: 'worktree' | 'staged'): Promise<GitDiffResult> =>
      ipcRenderer.invoke('git:diff', cwd, relPath, mode),
    stage: (cwd: string, paths: string[]): Promise<OpResult> =>
      ipcRenderer.invoke('git:stage', cwd, paths),
    unstage: (cwd: string, paths: string[]): Promise<OpResult> =>
      ipcRenderer.invoke('git:unstage', cwd, paths),
    discard: (cwd: string, paths: string[], untracked: boolean): Promise<OpResult> =>
      ipcRenderer.invoke('git:discard', cwd, paths, untracked),
    commit: (cwd: string, message: string): Promise<OpResult> =>
      ipcRenderer.invoke('git:commit', cwd, message),
    log: (cwd: string, limit: number, skip = 0): Promise<GitCommit[]> =>
      ipcRenderer.invoke('git:log', cwd, limit, skip),
    commitFiles: (cwd: string, hash: string): Promise<GitCommitFile[]> =>
      ipcRenderer.invoke('git:commitFiles', cwd, hash),
    commitDiff: (cwd: string, hash: string, relPath: string, base?: string, origPath?: string): Promise<GitDiffResult> =>
      ipcRenderer.invoke('git:commitDiff', cwd, hash, relPath, base, origPath),
    describe: (cwd: string, hash: string): Promise<AiResult> =>
      ipcRenderer.invoke('git:describe', cwd, hash),
    resetHard: (cwd: string, hash: string): Promise<OpResult> =>
      ipcRenderer.invoke('git:resetHard', cwd, hash)
  },
  session: {
    index: (cwd: string): Promise<SessionIndex> => ipcRenderer.invoke('session:index', cwd),
    exchange: (cwd: string, uuid: string, sessionId?: string): Promise<SessionExchange> =>
      ipcRenderer.invoke('session:exchange', cwd, uuid, sessionId),
    /** 最后一轮问答（灵动岛通知卡）。传 sessionId 才能锁定终端自己的那份会话 */
    last: (cwd: string, sessionId?: string): Promise<SessionLast> =>
      ipcRenderer.invoke('session:last', cwd, sessionId)
  },
  /** 灵动岛：主窗口侧只需要「推状态」和「收动作」两件事 */
  island: {
    /** 请主进程把灵动岛收回去。**主窗口里任何一次点击都会调它。**
     *
     *  为什么需要它：岛是 `focusable:false` 的窗口，展开时主窗口**本来就是焦点** ——
     *  你在主窗口里点，没有焦点变化，主进程那条 `browser-window-focus`
     *  根本不触发，岛就一直摊着。
     *
     *  主进程侧只在「岛确实展开着」时才真的发指令（见 island.ts 的 held），
     *  所以收着的时候这就是一次空调用。 */
    collapse: (): void => {
      ipcRenderer.send('island:collapse-request')
    },
    sync: (state: IslandState): void => {
      ipcRenderer.send('island:sync', state)
    },
    /** 审批框没认全时上报当时的屏幕（dev 下打到主进程日志，供改解析规则） */
    reportParse: (reason: string, sample: string[]): void => {
      ipcRenderer.send('island:parselog', reason, sample)
    },
    onAction: (cb: (a: IslandAction) => void): (() => void) => {
      const listener = (_e: IpcRendererEvent, a: IslandAction): void => cb(a)
      ipcRenderer.on('island:action', listener)
      return () => ipcRenderer.removeListener('island:action', listener)
    },
    /** 灵动岛的语音气泡要听写了 / 别听了：麦克风在主窗口这边开（features/voice/islandVoice.ts）。at：说的话落在哪，在录时再来一次 = 换落点 */
    onVoice: (cb: (on: boolean, at: number) => void): (() => void) => {
      const listener = (_e: IpcRendererEvent, on: boolean, at: number): void => cb(on, at)
      ipcRenderer.on('island:voice', listener)
      return () => ipcRenderer.removeListener('island:voice', listener)
    },
    voiceState: (v: DropVoice): void => {
      ipcRenderer.send('island:voice-state', v)
    }
  },
  clipboard: {
    writeText: (text: string): Promise<void> => ipcRenderer.invoke('clipboard:writeText', text),
    readText: (): Promise<string> => ipcRenderer.invoke('clipboard:readText'),
    hasImage: (): Promise<boolean> => ipcRenderer.invoke('clipboard:hasImage'),
    // 剪贴板图片 → <项目>/assets/img/pasted-<时间戳>.png
    saveImage: (projectPath: string): Promise<{ ok: boolean; error?: string; path?: string }> =>
      ipcRenderer.invoke('clipboard:saveImage', projectPath)
  },
  /** 输入框右键菜单的标准编辑动作：对调用它的这个页面执行（动作名白名单见 shared/editMenu.ts） */
  edit: {
    exec: (action: EditAction): Promise<boolean> => ipcRenderer.invoke('edit:exec', action)
  },
  /** 匿名使用统计：只能报白名单里的计数器名字，且只能加一，没有传值的余地。improve = 改进计划（带设备编号，main/diagnostics/telemetry.ts） */
  telemetry: {
    improve: (act: 'state' | 'set' | 'reset' | 'shown', on?: boolean): Promise<{ on: boolean; id: string | null; asked: boolean; due: boolean }> => ipcRenderer.invoke('telemetry:improve', act, on),
    bump: (key: string): void => ipcRenderer.send('telemetry:event', key),
    refresh: (): void => ipcRenderer.send('telemetry:refresh')
  },
  /** 主进程侧的偏好（检查更新、匿名统计、画板行为）。这些开关有的在窗口出现之前
   *  就要生效，有的要主进程独立维护状态，所以不放渲染层的 localStorage —— 见 main/prefs.ts */
  cliUpdates: {
    get: (): Promise<import('../shared/cliUpdates').CliUpdateSnapshot> => ipcRenderer.invoke('cliUpdates:get'),
    setEnabled: (id: import('../shared/cliUpdates').UpdatableCli, enabled: boolean): Promise<import('../shared/cliUpdates').CliUpdateSnapshot> => ipcRenderer.invoke('cliUpdates:setEnabled', id, enabled),
    retry: (id: import('../shared/cliUpdates').UpdatableCli): Promise<import('../shared/cliUpdates').CliUpdateSnapshot> => ipcRenderer.invoke('cliUpdates:retry', id),
    rollback: (id: import('../shared/cliUpdates').UpdatableCli): Promise<import('../shared/cliUpdates').CliUpdateSnapshot> => ipcRenderer.invoke('cliUpdates:rollback', id),
    // 看得见的更新（2026-12-21）：检查 / 立即更新 / 取消 / 稍后 都当场回快照，进展靠 onChange 推；restart 在验收实例里回 false 不重启
    check: (id: import('../shared/cliUpdates').UpdatableCli): Promise<import('../shared/cliUpdates').CliUpdateSnapshot> => ipcRenderer.invoke('cliUpdates:check', id),
    update: (id: import('../shared/cliUpdates').UpdatableCli): Promise<import('../shared/cliUpdates').CliUpdateSnapshot> => ipcRenderer.invoke('cliUpdates:update', id),
    cancel: (id: import('../shared/cliUpdates').UpdatableCli): Promise<import('../shared/cliUpdates').CliUpdateSnapshot> => ipcRenderer.invoke('cliUpdates:cancel', id),
    dismiss: (id: import('../shared/cliUpdates').UpdatableCli, forGood = false): Promise<import('../shared/cliUpdates').CliUpdateSnapshot> => ipcRenderer.invoke('cliUpdates:dismiss', id, forGood),
    restart: (): Promise<boolean> => ipcRenderer.invoke('cliUpdates:restart'),
    onChange: (fn: (state: import('../shared/cliUpdates').CliUpdateSnapshot) => void): (() => void) => {
      const h = (_e: Electron.IpcRendererEvent, state: import('../shared/cliUpdates').CliUpdateSnapshot): void => fn(state)
      ipcRenderer.on('cliUpdates:changed', h)
      return () => ipcRenderer.removeListener('cliUpdates:changed', h)
    }
  },
  prefs: {
    get: (): Promise<PrefsSnapshot> => ipcRenderer.invoke('prefs:get'),
    set: <K extends keyof PrefsSnapshot>(key: K, value: PrefsSnapshot[K]): Promise<PrefsSnapshot> =>
      ipcRenderer.invoke('prefs:set', key, value),
    /** 首启选择页的「确认」：三项 + 版本号一次写盘（主进程逐项校验，认不出的按收紧项） */
    firstRunChoose: (choices: { chatPermission: 'guarded' | 'full'; telemetry: boolean; quotaApiConsent: boolean }): Promise<PrefsSnapshot> =>
      ipcRenderer.invoke('prefs:firstRunChoose', choices),
    /** 首启走完（落地完成 / 先进去看看）：主进程只在当前是 started 时写 done 并推给所有窗口，否则原样返回 */
    firstRunDone: (): Promise<PrefsSnapshot> => ipcRenderer.invoke('prefs:firstRunDone'),
    /** 档位页：当前三项（沙箱 / omp 审批 / 额度）。omp 没写过按它自己的默认 yolo 报 */
    getPermissions: (): Promise<PermissionValuesSnapshot> => ipcRenderer.invoke('prefs:getPermissions'),
    /** 档位页的「应用」：三项一次写盘（主进程逐项校验，认不出的按标准档，绝不落到放开）。
     *  返回整份偏好（调用方交给 publishPrefs，启动页默认沙箱才会跟着变）与生效后的三项 */
    applyPermissions: (v: PermissionValuesSnapshot): Promise<{ prefs: PrefsSnapshot; values: PermissionValuesSnapshot }> =>
      ipcRenderer.invoke('prefs:applyPermissions', v),
    /** 主进程自己改了偏好（额度被拒扣住）时推来的整份偏好。返回取消订阅 */
    onChanged: (cb: (p: PrefsSnapshot) => void): (() => void) => {
      const fn = (_e: unknown, p: PrefsSnapshot): void => cb(p)
      ipcRenderer.on('prefs:changed', fn)
      return () => ipcRenderer.removeListener('prefs:changed', fn)
    }
  },
  /** 状态账（2026-10-28，main/tracking/statusLedgerIpc.ts）：重启后保留没消掉的状态 */
  statusLedger: {
    read: (): Promise<LedgerMarks> => ipcRenderer.invoke('statusLedger:read'),
    put: (marks: LedgerMarks): Promise<void> => ipcRenderer.invoke('statusLedger:put', marks)
  },
  /** 本机档位与性能自检（2026-10-19，main/runtime/perfTierService.ts） */
  perf: {
    tier: (): Promise<PerfTierSnapshot> => ipcRenderer.invoke('perf:tier'),
    /** 唯一写入口在主进程（prefs.setPerfTierPref），这里只是转达；改成后主进程广播 perf:tierChanged */
    setTier: (value: PerfTierSetting): Promise<PerfTierSnapshot> => ipcRenderer.invoke('perf:setTier', value),
    /** 「能操作」打点。每个进程只收第一条，闲置换窗的候选窗口会被拒（调用方吞掉异常即可） */
    startupMark: (): Promise<{ recorded: boolean; why?: string; ms?: number }> => ipcRenderer.invoke('perf:startupMark'), boardShown: (pointer: boolean): void => ipcRenderer.send('intro:boardShown', pointer),
    /** 只传画布规模（主进程逐项强转整数），保存位置由主进程弹框决定 */
    exportSelfCheck: (counts: { frames: number; agent: number; terminal: number; web: number; image: number; code: number; other: number; liveWebviews: number }): Promise<{ ok: boolean; canceled?: boolean }> =>
      ipcRenderer.invoke('perf:exportSelfCheck', counts),
    revealSelfCheck: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('perf:revealSelfCheck'),
    /** 网页节点离屏截图（只认本窗口的 webview），失败 / 空图返回 null */
    webSnapshot: (guestId: number): Promise<string | null> => ipcRenderer.invoke('web:snapshot', guestId),
    /** 画布低倍缩放 LOD 快照：截本窗口，按 CSS 像素矩形裁切（≤16 个），每个位置给 JPEG data URL 或 null；整体失败 null */
    lodCapture: (rects: { x: number; y: number; w: number; h: number }[]): Promise<(string | null)[] | null> => ipcRenderer.invoke('canvas:lodCapture', rects),
    onTierChanged: (cb: (s: PerfTierSnapshot) => void): (() => void) => {
      const h = (_e: Electron.IpcRendererEvent, s: PerfTierSnapshot): void => cb(s)
      ipcRenderer.on('perf:tierChanged', h)
      return () => ipcRenderer.removeListener('perf:tierChanged', h)
    }
  },
  update: {
    /** 主进程已经查到的新版本（窗口重载后用它恢复状态），没有则 null */
    known: (): Promise<UpdateInfo | null> => ipcRenderer.invoke('update:known'),
    /** 用户手动点「检查更新」。和自动检查不同，失败会把原因报回来 */
    /** lab=true：独立实验版（Island Lab），不接正式更新渠道，界面据此说明而不是报「已是最新」 */
    check: (): Promise<{ ok: boolean; info?: UpdateInfo | null; error?: string; lab?: boolean }> =>
      ipcRenderer.invoke('update:check'),
    /** 下载安装包并打开。装还是用户自己点 */
    download: (): Promise<{ ok: boolean; path?: string; error?: string }> =>
      ipcRenderer.invoke('update:download'),
    /** 开关改了之后让主进程重新安排轮询，不用等重启 */
    reschedule: (): Promise<boolean> => ipcRenderer.invoke('update:reschedule'),
    /** info 为 null = 没有（或不再有）新版本，界面上的提示要收回去 */
    onAvailable: (cb: (info: UpdateInfo | null) => void): (() => void) => {
      const h = (_e: unknown, info: UpdateInfo | null): void => cb(info)
      ipcRenderer.on('update:available', h)
      return () => ipcRenderer.removeListener('update:available', h)
    },
    onProgress: (cb: (p: { got: number; total: number }) => void): (() => void) => {
      const h = (_e: unknown, p: { got: number; total: number }): void => cb(p)
      ipcRenderer.on('update:progress', h)
      return () => ipcRenderer.removeListener('update:progress', h)
    },
    /** 当前版本的作废状态（窗口重载后拦截层用它恢复），没有则 null */
    revokedState: (): Promise<RevokedState | null> => ipcRenderer.invoke('update:revokedState'),
    /** s 为 null = 作废已解除（你撤销了作废），拦截层 / 提示要收回 */
    onRevoked: (cb: (s: RevokedState | null) => void): (() => void) => {
      const h = (_e: unknown, s: RevokedState | null): void => cb(s)
      ipcRenderer.on('update:revoked', h)
      return () => ipcRenderer.removeListener('update:revoked', h)
    },
    /** 拦截层的「退出」：主进程只在确实被挡住（block）时才退出 */
    quit: (): Promise<void> => ipcRenderer.invoke('update:quit')
  },
  /** 输入框里粘贴 / 拖入的图片。落在系统临时目录，24 小时后由主进程清掉 */
  pasteImage: {
    save: (
      bytes: Uint8Array,
      ext: string
    ): Promise<{ ok: boolean; error?: string; path?: string }> =>
      ipcRenderer.invoke('pasteImage:save', bytes, ext),
    /** 只删得掉我们自己临时目录里的东西；拖进来的外部文件原地不动 */
    remove: (path: string): Promise<boolean> => ipcRenderer.invoke('pasteImage:remove', path),
    /** 拖进来的 File → 它在磁盘上的真实路径。
     *  Electron 32 起 File.path 被移除了，只能走 webUtils，而它只在 preload 里够得着。 */
    pathFor: (file: File): string => {
      try {
        return webUtils.getPathForFile(file)
      } catch {
        return ''
      }
    }
  },
  /** 对话附件：任何文件。cwd 内原地引用，cwd 外拷进主进程的暂存区（只读副本）。凭证 / 私钥一律拒收。
   *  （沙箱 preload 只许 import electron 与相对路径模块，这里不能用 fs / path） */
  attachments: {
    stage: (req: StageRequest): Promise<StageResponse> => ipcRenderer.invoke('attachments:stage', req),
    /** 粘贴带源数据：把别的对话里的附件带进这个对话（只搬登记过的暂存副本，其余照走 stage 的检查） */
    adopt: (req: AdoptRequest): Promise<StageResponse> => ipcRenderer.invoke('attachments:adopt', req),
    /** 芯片被叉掉 / 发送失败放弃：删这些暂存副本（key 是条目自己带的；原地引用的不动） */
    release: (key: string, ids: string[]): Promise<void> => ipcRenderer.invoke('attachments:release', key, ids),
    /** 发送消息时标记「刚用过」，保留期重新算 */
    touch: (key: string, ids: string[]): Promise<void> => ipcRenderer.invoke('attachments:touch', key, ids),
    /** 拖进来 / 选中 / 粘贴的 File → 磁盘上的真实路径；拿不到（网页里拖出的内容）返回空串 */
    pathFor: (file: File): string => {
      try {
        return webUtils.getPathForFile(file)
      } catch {
        return ''
      }
    }
  },
  win: {
    /** 全屏状态。全屏时 macOS 藏掉红绿灯，标题栏左边给它们留的位置得收掉，
     *  否则顶栏「不通天」、左边一条死白。主进程在 enter/leave 和 did-finish-load 都会推。 */
    onFullscreen: (cb: (on: boolean) => void): (() => void) => {
      const h = (_e: unknown, on: boolean): void => cb(on)
      ipcRenderer.on('win:fullscreen', h)
      return () => ipcRenderer.removeListener('win:fullscreen', h)
    },
    /** 窗口是否被缩放到铺满屏幕（不是全屏）。铺满时顶栏要从拖动区改成 no-drag，双击才不会把窗口收回去。
     *  主进程在 maximize / unmaximize 和 did-finish-load 都会推。 */
    onZoomed: (cb: (on: boolean) => void): (() => void) => {
      const h = (_e: unknown, on: boolean): void => cb(on)
      ipcRenderer.on('win:zoomed', h)
      return () => ipcRenderer.removeListener('win:zoomed', h)
    }
  },
  shell: {
    openExternal: (url: string): Promise<void> => ipcRenderer.invoke('shell:openExternal', url),
    // 终端里 CLI 调 `open <url>` 被 shim 劫持后，主进程经此通知渲染层在画板浏览器打开
    onOpenInCanvas: (cb: (url: string) => void): (() => void) => {
      const h = (_e: unknown, url: string): void => cb(url)
      ipcRenderer.on('shell:openInCanvas', h)
      return () => ipcRenderer.removeListener('shell:openInCanvas', h)
    }
  },
  bizone: {
    check: (): Promise<BizoneCheck> => ipcRenderer.invoke('bizone:check'),
    listProjects: (): Promise<BizoneProject[]> => ipcRenderer.invoke('bizone:listProjects'),
    listMedia: (projectId: string): Promise<BizoneMedia[]> =>
      ipcRenderer.invoke('bizone:listMedia', projectId),
    insertToVAssets: (mediaId: string, projectPath: string): Promise<InsertResult> =>
      ipcRenderer.invoke('bizone:insertToVAssets', mediaId, projectPath),
    revealMedia: (mediaId: string): Promise<void> =>
      ipcRenderer.invoke('bizone:revealMedia', mediaId)
  },
  pty: {
    create: async (opts: PtyCreateOptions): Promise<{ id: string }> => {
      const { id, marksPrompt }: { id: string; marksPrompt: boolean } = await ipcRenderer.invoke('pty:create', opts)
      startBuffering(id)
      watchReady(id, marksPrompt)
      return { id }
    },
    /** 新开的终端能写命令了没有：true = 可以写；false = 已经没了，别写。往新终端填字之前必须等它，不许按固定时间猜 */
    whenReady: async (id: string): Promise<boolean> => (await shellReady.get(id)?.ready) ?? false,
    write: (id: string, data: string): void => {
      ipcRenderer.send('pty:write', id, data)
    },
    /** 这个终端里跑的是哪个 AI CLI（认不出返回 null）。判据是 controlling terminal 上的进程名 */
    agentOf: (id: string): Promise<AgentKind | null> => ipcRenderer.invoke('pty:agentOf', id),
    resize: (id: string, cols: number, rows: number): void => {
      ipcRenderer.send('pty:resize', id, cols, rows)
    },
    kill: (id: string): void => {
      stopBuffering(id)
      shellReady.get(id)?.stop()
      shellReady.delete(id)
      ipcRenderer.send('pty:kill', id)
    },
    busyByIds: (ids: string[]): Promise<string[]> => ipcRenderer.invoke('pty:busyByIds', ids),
    cwd: (id: string): Promise<string | null> => ipcRenderer.invoke('pty:cwd', id),
    onData: (id: string, cb: (data: string) => void): (() => void) => {
      const channel = `pty:data:${id}`
      const pending = pendingBuffers.get(id)
      if (pending) {
        ipcRenderer.removeListener(channel, pending.listener)
        pendingBuffers.delete(id)
        for (const chunk of pending.chunks) cb(chunk)
      }
      const listener = (_e: IpcRendererEvent, data: string): void => cb(data)
      ipcRenderer.on(channel, listener)
      return () => ipcRenderer.removeListener(channel, listener)
    },
    onExit: (id: string, cb: (exitCode: number) => void): (() => void) => {
      const channel = `pty:exit:${id}`
      const listener = (_e: IpcRendererEvent, exitCode: number): void => {
        stopBuffering(id) // 进程自己退了，缓冲区留着也没人取了
        cb(exitCode)
      }
      ipcRenderer.on(channel, listener)
      return () => ipcRenderer.removeListener(channel, listener)
    }
  },
  // 通用 AI CLI 对话前端的会话内核（src/main/agentChat/session.ts）。
  // 命名上跟既有的 window.api.skill 区分开——那是"CLI 认不认识某个 skill"的探测，
  // 这里是"驱动一个 CLI 会话跑对话"，完全不是一回事。
  /** 闪烁黑匣子（main/diagnostics/diagLog.ts）。event 是单向通知，不等回。 */
  idleRecovery: {
    candidate: process.argv.includes('--eas-recovery=1'),
    seal: (attempt:string):boolean => ipcRenderer.sendSync('idleRecovery:seal',attempt),
    bootstrap: ():Promise<unknown> => ipcRenderer.invoke('idleRecovery:bootstrap'),
    reply: (id:string,value:unknown):Promise<boolean> => ipcRenderer.invoke('idleRecovery:reply',id,value),
    ready: (ok:boolean):Promise<boolean> => ipcRenderer.invoke('idleRecovery:ready',ok),
    activity: ():Promise<boolean> => ipcRenderer.invoke('idleRecovery:activity'),
    status: ():Promise<unknown> => ipcRenderer.invoke('idleRecovery:status'),
    test: ():Promise<boolean> => ipcRenderer.invoke('idleRecovery:test'),
    onRequest: (cb:(request:{id:string;attempt:string;action:string})=>void):(()=>void) => {
      const handler=(_event:Electron.IpcRendererEvent,request:{id:string;attempt:string;action:string})=>cb(request)
      ipcRenderer.on('idleRecovery:request',handler)
      return()=>ipcRenderer.removeListener('idleRecovery:request',handler)
    },
    onActivate: (cb:()=>void):(()=>void) => {
      const handler=()=>cb();ipcRenderer.on('idleRecovery:activate',handler)
      return()=>ipcRenderer.removeListener('idleRecovery:activate',handler)
    }
  },
  runtimeCancelTask: (id: string): Promise<{ok:boolean}> => ipcRenderer.invoke('runtime:cancelTask', id),
  runtimeStopPlugin: (id: string): Promise<{ok:boolean;reason?:string}> => ipcRenderer.invoke('runtime:stopPlugin', id),
  runtimeSetIdleRecovery: (enabled:boolean):Promise<{idleRecoveryEnabled:boolean}> => ipcRenderer.invoke('runtime:setIdleRecovery',enabled),
  runtimeSetCliConcurrency: (value:number):Promise<{cliConcurrency:number}> => ipcRenderer.invoke('runtime:setCliConcurrency',value),
  runtimeSetMode: (mode:'normal'|'eco'): Promise<{mode:'normal'|'eco';threshold:number}> => ipcRenderer.invoke('runtime:setMode',mode),
  runtimeMonitor: (includeProcesses = false): Promise<RuntimeMonitorSnapshot> => ipcRenderer.invoke('runtime:monitor',includeProcesses),
  runtimeWaiting: (): Promise<{queued:number}> => ipcRenderer.invoke('runtime:waiting'),
  onRuntimeWaiting: (cb: (d: {queued:number}) => void): (() => void) => onRuntimeWaitingShared(cb),
  crash: {
    pending: (): Promise<{ id: string; at: string; kind: string; summary: string }[]> => ipcRenderer.invoke('crash:pending'),
    count: (): Promise<number> => ipcRenderer.invoke('crash:count'),
    text: (id: string): Promise<string | null> => ipcRenderer.invoke('crash:text', id),
    copy: (id: string): Promise<boolean> => ipcRenderer.invoke('crash:copy', id),
    email: (id: string): Promise<boolean> => ipcRenderer.invoke('crash:email', id),
    reveal: (): Promise<boolean> => ipcRenderer.invoke('crash:reveal'),
    dismiss: (ids: string[]): Promise<boolean> => ipcRenderer.invoke('crash:dismiss', ids),
    clear: (): Promise<unknown> => ipcRenderer.invoke('crash:clear')
  },
  diag: {
    event: (e: { kind: string; what: string; at?: number }): void => ipcRenderer.send('diag:event', e),
    recent: (): Promise<string[]> => ipcRenderer.invoke('diag:recent'),
    showLog: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('diag:showLog')
  },
  plugins: {
    configuration: (action: 'status'|'save'|'directory'|'test'|'clear', id: string, values?: Record<string,string|null>|string): Promise<{ok:true;configured:string[];tools?:number}|{ok:false;error:string}> => ipcRenderer.invoke('plugins:configuration', {action,id,values}),
    authorization: (action: PluginAuthorizationAction, id: string): Promise<PluginAuthorizationResult> => ipcRenderer.invoke('plugins:authorization', {action,id}),
    /** 已装的 CLI 插件全表。**每次都当场扫盘**（见 main/plugins/plugins.ts），
     *  用户刚在终端里装完一个，回画布就能看到，不用重开软件。 */
    list: (): Promise<PluginInfo[]> => ipcRenderer.invoke('plugins:list'),
    /** 总闸：开/关一个插件（关 ≠ 卸载）。只有开启的才出现在双击插入面板与输入框 @ 里。 */
    setEnabled: (id: string, enabled: boolean): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('plugins:setEnabled', { id, enabled }),
    // ── 插件市场（设计稿 2026-09-15）。主进程半边在 pluginMarket.ts。两段式安装：
    //    install 只下载/校验/解压到临时目录并返回待确认权限；用户确认后 installCommit 才落盘 ──
    /** 拉官方目录（联网失败退回本地缓存，stale 标记提示是旧的）。 */
    sources: (args: {action: 'list'|'add'|'remove'; name?:string;url?:string;id?:string}): Promise<{ok:true;sources:{id:string;name:string;url:string}[]}|{ok:false;error:string}> => ipcRenderer.invoke('plugins:sources',args),
    registry: (sourceId?:string): Promise<
      | { ok: true; entries: PluginRegistryEntry[]; unavailable: PluginUnavailableEntry[]; warnings: string[]; stale: boolean }
      | { ok: false; error: string }
    > => ipcRenderer.invoke('plugins:registry',sourceId),
    /** 第一段：下载→校验 sha256→解压临时→清单校验，返回待确认（含要展示的权限与一次性 token）。 */
    install: (
      name: string, sourceId?: string
    ): Promise<
      | { ok: true; token: string; name: string; displayName: string; version: string; size: number; permissions: string[]; installed: boolean; permissionChanges?: {added:string[];removed:string[]}|null }
      | { ok: false; error: string }
    > => ipcRenderer.invoke('plugins:install', sourceId?{name,sourceId}:name),
    /** 第二段：用户确认后凭 token 把临时目录移入 ~/.eas/plugins/<name>/。 */
    installCommit: (token: string): Promise<{ ok: true; name: string } | { ok: false; error: string }> =>
      ipcRenderer.invoke('plugins:installCommit', token),
    /** 卸载：只删 ~/.eas/plugins/<name>/（内置样板与两家 CLI 插件删不到）。 */
    uninstall: (name: string): Promise<{ ok: true } | { ok: false; error: string }> =>
      ipcRenderer.invoke('plugins:uninstall', name),
    // ── 自家插件的面板（设计稿 2026-09-05 §P）。主进程半边在 pluginHost.ts ──
    panelOpen: (args: {
      resumeStopped?: boolean
      pluginId: string
      panelId: string
      /** 这条 IPC 只给电脑上的两种表面；手机面板不走 IPC（surface `'phone'` 由 main/phone/server.ts 直接进 pluginHost） */
      ctx: { nodeId: string; frameId: string; projectId: string | null; cwd: string; surface?: 'canvas' | 'popup' | 'phone' }
      /** 停靠在哪条 AI 对话的侧面板里（那条对话的 leafId；P2）。主进程「工具调用后自动开」按它判「已开」，不进 ctx（ctx 会交给插件） */
      dockLeafId?: string
    }): Promise<
      | { ok: true; panelSession: string; url: string; tools: { name: string; description?: string; _meta?: Record<string, unknown> }[]; canvasAllow: string[]; title: string; version: string; media: boolean; drop?: { ext: string[]; maxBytes: number }[] | null }
      | { ok: false; error: string }
    > => ipcRenderer.invoke('plugin:panelOpen', args),
    panelClose: (panelSession: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('plugin:panelClose', panelSession),
    panelRpc: (
      panelSession: string,
      method: string,
      params: unknown
    ): Promise<{ ok: true; result: unknown } | { ok: false; code: number; error: string }> =>
      ipcRenderer.invoke('plugin:panelRpc', { panelSession, method, params }),
    /** 外部文件拖入（清单 drop，2026-10-12）：把投放区拿到的真实路径交给主进程复制进项目；面板只会收到项目内相对路径 */
    panelDrop: (
      panelSession: string,
      paths: string[]
    ): Promise<
      | { ok: true; cancelled: boolean; results: ({ name: string; ok: true; path: string; bytes: number } | { name: string; ok: false; code: string })[] }
      | { ok: false; code: 'no-panel' | 'no-drop' | 'no-project' | 'busy' | 'not-registered' }
    > => ipcRenderer.invoke('plugin:panelDrop', { panelSession, paths }),
    panelDropCancel: (panelSession: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('plugin:panelDropCancel', panelSession),
    onPanelNotify: (cb: (p: { panelSession: string; method: string; params: unknown }) => void): (() => void) => {
      const h = (_e: unknown, p: { panelSession: string; method: string; params: unknown }): void => cb(p)
      ipcRenderer.on('plugin:panelNotify', h)
      return () => ipcRenderer.removeListener('plugin:panelNotify', h)
    },
    /** 绑定了插件的 AI 对话调工具时，主进程请渲染层把该插件的 autoOpen 面板开在对话所在 Frame（2026-10-06） */
    onAutoOpenPanel: (cb: (req: { pluginId: string; panelId: string; project: string; agentNodeId?: string; agentLeafId?: string; flash?: boolean;botConversation?:BotConversationKey;agentSessionId?:string }) => void): (() => void) => {
      const h = (_e: unknown, req: { pluginId: string; panelId: string; project: string; agentNodeId?: string; agentLeafId?: string; flash?: boolean }): void => cb(req)
      ipcRenderer.on('plugin:autoOpenPanel', h)
      return () => ipcRenderer.removeListener('plugin:autoOpenPanel', h)
    },
    /** 插件启用 / 停用 / 安装 / 卸载 / 更新（P2，spec 7.8）：主进程 pluginChangeHub 广播过来。徽标条 / 侧面板页签 / 市场据此重拉 plugins.list()；id 是完整插件 id（如 eas:video-studio） */
    // 一个 ipc 监听 + 分发（onPluginsChangedShared）：包一层箭头函数，同一个回调订两次也是两条订阅，与以前直接 ipcRenderer.on 一致
    onChanged: (cb: (c: PluginChange) => void): (() => void) => onPluginsChangedShared((c) => cb(c))
  },
  // Jev 就地判断（2026-10-07）。主进程半边在 pluginHost.ts 的 jev:judge / jev:available（编排在 jevInplaceJudge.ts）。
  // judge 永远 resolve 成 {ok:true,data} 或 {ok:false,code,message?}，渲染层按 code 显示文案；结果只展示。
  jev: {
    judge: (req: import('../shared/jevInplace').JevJudgeRequest): Promise<import('../shared/jevInplace').JevJudgeResult> =>
      ipcRenderer.invoke('jev:judge', req),
    /** 只读插件清单，不拉起进程；右键菜单据此决定显示 / 置灰 */
    available: (): Promise<import('../shared/jevInplace').JevAvailability> => ipcRenderer.invoke('jev:available')
  },
  chatImages: {
    read: (image: import('../shared/chatImages').ChatImage, original=false): Promise<{ok:boolean;url?:string;error?:string}> => ipcRenderer.invoke('chatImages:read',image,original),
    restore: (image: import('../shared/chatImages').ChatImage): Promise<{ok:boolean;cancelled?:boolean;error?:string}> => ipcRenderer.invoke('chatImages:restore',image),
    folder: (): Promise<{ok:boolean;error?:string}> => ipcRenderer.invoke('chatImages:folder'),
    /** CLI 看过、但没读进对话的本机图片：把执行行上那个 file: 链接原样传回去，主进程检查后交给系统的看图程序（main/chatImages/viewedImage.ts） */
    openViewed: (uri: string): Promise<{ok:boolean;reason?:string}> => ipcRenderer.invoke('chatImages:openViewed',uri)
  },
  agentChat: {
    roleActionView: (sessionId:string):Promise<import('../shared/roleAccessSummary').RoleActionView|null> => ipcRenderer.invoke('agentChat:roleActionView',sessionId),
    saveRoleReport: (sessionId:string,seq:number,name:string):Promise<import('../shared/roleAccessSummary').ReportSaveResult> => ipcRenderer.invoke('agentChat:saveRoleReport',sessionId,seq,name),
    approveRoleFastForward: (sessionId:string,branch:string,evidence:string):Promise<import('../shared/roleAccessSummary').RoleMergeResult> => ipcRenderer.invoke('agentChat:approveRoleFastForward',sessionId,branch,evidence),
    recordRoleRegression: (sessionId:string,candidate:string,outcome:'passed'|'failed',note:string):Promise<boolean> => ipcRenderer.invoke('agentChat:recordRoleRegression',sessionId,candidate,outcome,note),
    registerPersonalRoleLeaf: (leafId:string):Promise<boolean> => ipcRenderer.invoke('agentChat:registerPersonalRoleLeaf',leafId),
    planCardHistory:(ref:import('../shared/agentChat').PlanCardRef,offset=0):Promise<import('../shared/agentChat').PlanHistoryPage|null>=>ipcRenderer.invoke('agentChat:planCardHistory',ref,offset),
    temporaryCommandEvidence:(ref:{historyKey:string;resumeId?:string;sessionId?:string}):Promise<import('../shared/manualCloudTests').CloudCommandEvidence[]>=>ipcRenderer.invoke('agentChat:temporaryCommandEvidence',ref),
    cloudEvidence:(ref:import('../shared/agentChat').PlanCardRef):Promise<import('../shared/manualCloudTests').ConversationEvidence|null>=>ipcRenderer.invoke('agentChat:cloudEvidence',ref),
    onCloudEvidenceChanged:(cb:()=>void):(()=>void)=>{const fn=()=>cb();ipcRenderer.on('agentChat:cloudEvidenceChanged',fn);return ()=>{ipcRenderer.removeListener('agentChat:cloudEvidenceChanged',fn)}},
    planCloudTest: (input: import('../shared/manualCloudTests').ManualTestInput): Promise<import('../shared/manualCloudTests').ManualTestReply> =>
      ipcRenderer.invoke('agentChat:planCloudTest', input),
    planCardRead: (ref: import('../shared/agentChat').PlanCardRef): Promise<import('../shared/agentChat').PlanCardResult> =>
      ipcRenderer.invoke('agentChat:planCardRead', ref),
    planCardAccept: (input: import('../shared/agentChat').PlanCardAcceptInput): Promise<import('../shared/agentChat').PlanCardResult> =>
      ipcRenderer.invoke('agentChat:planCardAccept', input),
    planCardStop: (input: import('../shared/agentChat').PlanCardStopInput): Promise<import('../shared/agentChat').PlanCardStopResult> =>
      ipcRenderer.invoke('agentChat:planCardStop', input),
    planCardRetryTermination: (input: import('../shared/agentChat').PlanCardRef & { planId: string }): Promise<import('../shared/agentChat').PlanCardStopResult> =>
      ipcRenderer.invoke('agentChat:planCardRetryTermination', input),
    /** 有哪些 CLI 可用、各自会什么——渲染层的 CLI 选择器（空态）和工具栏（模型/effort/
     *  沙箱选项）唯一的数据源，靠每项的 capabilities 决定渲染哪些控件。这是加第三个
     *  CLI 时「UI 一行不改」这条机制的输入（Task 0：A 的 8 个 IPC 里没有能力查询接口，
     *  listAdapters()/getAdapter() 此前只活在主进程，渲染层够不着）。 */
    refreshModels: (sessionId: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('agentChat:refreshModels', sessionId),
    /** 通用 ACP 会话待登录（`auth.required`，ACP 通用化 P2a 任务 11）：让对方自己登录（agent 型方法） */
    acpAuthenticate: (sessionId: string, methodId: string): Promise<import('../shared/agentChat').AcpAuthenticateResult> => ipcRenderer.invoke('agentChat:acpAuthenticate', sessionId, methodId),
    /** 撤掉在等的 acpAuthenticate（它随即回 `cancelled`），排着的消息不动（P2c-2 任务 2） */
    acpCancelLogin: (sessionId: string): Promise<void> => ipcRenderer.invoke('agentChat:acpCancelLogin', sessionId),
    /** 终端型方法：主进程起登录终端（命令由启动声明给），回 ptyId 给界面挂终端节点；跑完自动重连 / authenticate。
     *  这家正在别处登录 → `in-progress`，没有终端号 */
    acpOpenLogin: (sessionId: string, methodId: string): Promise<import('../shared/agentChat').AcpOpenLoginResult> => ipcRenderer.invoke('agentChat:acpOpenLogin', sessionId, methodId),
    /** 把会话接回来（说明型方法在别处登好之后、登录面板的「再试一次」）：真的重新握手，回 ok 只说明主进程收下了，连没连上看事件 */
    acpReconnect: (sessionId: string): Promise<import('../shared/agentChat').AcpAuthenticateResult> => ipcRenderer.invoke('agentChat:acpReconnect', sessionId),
    /** 会话这一刻连没连着：只读一眼，不起进程；之后的变化听事件流（`session.connected`） */
    acpLink: (sessionId: string): Promise<import('../shared/agentChat').AcpLinkState> => ipcRenderer.invoke('agentChat:acpLink', sessionId),
    /** 没开对话也能登录新 agent（P2c-2 任务 2），终端型：`methodId` 取自最近一次检测结论的 `methods`，不在里面回 `no-method`（先 acpPrecheck 再来）。
     *  终端不论怎么退出主进程都会重新检测，变了经 onAcpAuthChanged 通知。首启确认前调它会抛错 */
    acpCliOpenLogin: (cliId: string, methodId: string): Promise<import('../shared/agentChat').AcpOpenLoginResult> => ipcRenderer.invoke('agentChat:acpCliOpenLogin', cliId, methodId),
    /** 同上，它自己开浏览器的那种（`kind: 'agent'`）：登录本身有结果就回，之后主进程再检测一次、以那次为准 */
    acpCliAuthenticate: (cliId: string, methodId: string): Promise<import('../shared/agentChat').AcpAuthenticateResult> => ipcRenderer.invoke('agentChat:acpCliAuthenticate', cliId, methodId),
    /** 撤掉这个窗口发起的 acpCliAuthenticate（它随即回 `cancelled`）；终端型的关掉终端就是 */
    acpCliCancelLogin: (cliId: string): Promise<void> => ipcRenderer.invoke('agentChat:acpCliCancelLogin', cliId),
    /** fast：只等一会儿，没等到给缓存 / 兜底 + loading（手机起会话带 params 用，终审 I3） */
    modelCatalog: (cli: string, force = false, fast = false, accountId?: string): Promise<import('../shared/agentChat').AgentChatModelCatalog> => ipcRenderer.invoke('agentChat:modelCatalog', cli, force, fast, accountId),
    /** 不带参数：60 秒内给缓存。`{ fresh: true }`：用户点了「重新检测」，当场重新探测装没装（P2c-2 任务 1） */
    listClis: (opts?: { fresh?: boolean }): Promise<CliInfo[]> =>
      opts?.fresh === true ? ipcRenderer.invoke('agentChat:listClis', { fresh: true }) : ipcRenderer.invoke('agentChat:listClis'),
    /** 设置页「更多 agent」的只读目录（ACP 通用化 P2b 任务 3a，给 P2c-2 用）：隐藏开关关 → 空表；开 → 声明表里全部（含未验证的）。
     *  首启确认前回 `{ entries: [], unchecked: true }`（不起 which）——别当最终结论缓存 */
    acpCatalog: (): Promise<{ entries: import('../shared/agentChat').AcpCatalogEntry[]; unchecked?: true }> => ipcRenderer.invoke('agentChat:acpCatalog'),
    /** 只握手的预检（ACP 通用化 P2b 任务 5，给 P2c-2 的「检测 / 重新检测」）：起一次进程握个手就结束，不发任何消息、不带令牌与 MCP；
     *  同一家这次启动缓存 ok 的结论，`force: true` = 从现在起重新跑一次。开关关 → disabled、没放出 → unverified。首启确认前调它会抛错（不是替身） */
    acpPrecheck: (cliId: string, opts?: { force?: boolean }): Promise<import('../shared/agentChat').AcpPrecheckResult> => ipcRenderer.invoke('agentChat:acpPrecheck', cliId, opts),
    /** 只读状态，**绝不起进程**（P2c-2 任务 1）：这次启动的检测结论 → 会话报过的 → 上次启动记下的 → unknown；正在检测 / 登录带 `busy`。首启确认前回 unknown */
    acpPeek: (cliId: string): Promise<import('../shared/agentChat').AcpPeekResult> => ipcRenderer.invoke('agentChat:acpPeek', cliId),
    /** acpPeek 读到的变了（检测开始 / 有结论、会话报了登录态）就推一次，只说是哪一家：收到再 acpPeek 一次。返回取消订阅 */
    onAcpAuthChanged: (cb: (p: { cli: string }) => void): (() => void) => {
      const h = (_e: Electron.IpcRendererEvent, p: { cli: string }): void => cb(p)
      ipcRenderer.on('agentChat:acpAuthChanged', h)
      return () => ipcRenderer.off('agentChat:acpAuthChanged', h)
    },
    /** 当前这个页面名下所有会话的只读快照（看板与「协作」页用）。多窗口时不会串台。 */
    listSessions: (): Promise<SessionBrief[]> => ipcRenderer.invoke('agentChat:listSessions'),
    /** 订阅会话快照推送；已经收到过就立刻回调一次最新的。返回取消订阅 */
    onBriefs: (cb: (list: SessionBrief[]) => void): (() => void) => {
      briefListeners.add(cb)
      if (latestBriefs) cb(latestBriefs)
      return () => { briefListeners.delete(cb) }
    },
    /** 报「在用」的会话 id（看得见或输入框有草稿），会话预算不收它们（档位 P3，chatInUse.ts 每 30 秒一次） */
    inUse: (ids: string[]): Promise<void> => ipcRenderer.invoke('agentChat:inUse', ids),
    // start 只是一次普通 invoke——**这里不需要、也不该再有"开始缓冲"这一步**。
    // 缓冲由模块加载期就挂好的常驻监听器负责（见上面 AGENT_CHAT_EVENT_CHANNEL 那段）：
    // 主进程在 handler 返回前同步推的那些事件，到达时监听器早就在了，会按 sessionId
    // 攒进待取缓冲区，等 onEvent 来领。修复前这里是 `await invoke` 之后才挂监听，
    // 那批事件必然落在窗口外被丢弃（评审探针：30 条只到 1 条）。
    start: (params: AgentChatStartParams): Promise<AgentChatStartResult> =>
      ipcRenderer.invoke('agentChat:start', params),
    /** 同一段对话换给另一家 agent：旧会话留到新会话真收到这条消息才停；没换成时 ok:false，旧会话原样还在。旧对话还没起会话时 oldId 传 null */
    switchAgent: (oldId: string | null, params: AgentChatStartParams & { historyKey: string; /** 从失败卡片换的：重发的就是刚失败的那条 */ resend?: boolean }): Promise<import('../shared/agentSwitch').SwitchResult> =>
      ipcRenderer.invoke('agentChat:switchAgent', oldId, params),
    /** 分隔线点开的「对话记录」：主进程现写一份，返回路径；写不了回 null */
    handoffRecord: (historyKey: string, attachKey: string, cwd: string): Promise<string | null> =>
      ipcRenderer.invoke('agentChat:handoffRecord', historyKey, attachKey, cwd),
    /** display：这条消息在界面上显示的样子（手机对话同源，主进程送进去了才记，见 main/agentChat/chatView.ts）；不进 CLI */
    send: (sessionId: string, message: string, display?: { text: string; seq?: number; images?: string[]; files?: { name: string; kind: string; size: number }[] }): Promise<AgentChatSendResult> =>
      ipcRenderer.invoke('agentChat:send', sessionId, message, display),
    // 电脑和手机共用的发送队列（P1b，主进程 userQueue）：队列状态经 onEvent 的 queue.* 事件推回来。
    // enqueue：origin 只认显式 desk，缺省和别的值都当 host（缺省 = 拒，输入框那一族要自己带 desk；主进程再校验一次）；空闲且队列空就当场投递（released），否则排着；ref 是渲染层自己的草稿号（取消排队 / 放行时按它找回芯片和附件）
    enqueue: (sessionId: string, payload: string, display: { text: string; images: string[]; files: { name: string; kind: string; size: number }[] }, opts: { ref: string; kind?: 'message' | 'cardAnswer' | 'retry'; mentions?: import('../shared/assistantMention.ts').MentionRef[]; origin?: 'desk' | 'host' }): Promise<EnqueueResult> =>
      ipcRenderer.invoke('agentChat:enqueue', sessionId, payload, display, { ...opts, origin: opts.origin === 'desk' ? 'desk' : 'host' }),
    queueRemove: (sessionId: string, id: number): Promise<{ ok: boolean }> => ipcRenderer.invoke('agentChat:queueRemove', sessionId, id),
    queueSteer: (sessionId: string, id: number): Promise<{ ok: boolean }> => ipcRenderer.invoke('agentChat:queueSteer', sessionId, id),
    queueResume: (sessionId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('agentChat:queueResume', sessionId),
    /** 停止键：暂停队列 + 打断这一轮（会话留着；结束整段会话是 stop） */
    queueStop: (sessionId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('agentChat:queueStop', sessionId),
    /** 「仍然发送」：放行一条被待答卡挡着的 */
    queueForce: (sessionId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('agentChat:queueForce', sessionId),
    /** 读一次整份（接上已有会话时用；之后靠 queue.status 推）。会话不在 / 没有队列回 null */
    queueRead: (sessionId: string): Promise<QueueViewWire | null> => ipcRenderer.invoke('agentChat:queueRead', sessionId),
    /** 插件放进画布的产出（turn.output）交一份给主进程那份归约器（手机看得到）；单向、主进程不回推 */
    noteDispatch: (sessionId: string, origin: unknown, dispatch: unknown): void =>
      ipcRenderer.send('agentChat:noteDispatch', sessionId, origin, dispatch),
    /** 规范互通那一行上的动作（撤销 / 用哪边 / 要不要新建）；只递 id 与动作，回更新后的那条 */
    rulesAct: (id: string, action: import('../shared/rulesSync').RulesAction): Promise<import('../shared/rulesSync').RulesActResult> => ipcRenderer.invoke('rulesSync:act', id, action),
    noteOutput: (sessionId: string, output: unknown): void => ipcRenderer.send('agentChat:noteOutput', sessionId, output),
    /** 聊天记录按画布节点存取。**leafId 不是 sessionId** —— 后者每次 start 都变，
     *  前者随 canvas.json 落盘、跨重启稳定，对应用户心里的「这个对话框」。 */
    loadHistory: (leafId: string, resumeHint?: string): Promise<import('../shared/roleSessionSnapshot').PublicPersonalRoleHistory & { turns: unknown[]; /** 换过 agent 的对话才有：先后由谁接手 */ agentRuns?: import('../shared/agentRuns').AgentRuns; resumeId: string | null; resumeCli: string | null; accountId?: string | null; /** 这段对话上轮用的模型（下拉认的 id） */ model?: string | null; total?: number; startedAt?: number | null; summaryNodes?: { id: string; text: string; at: number; seq?: number }[]; /** 这段对话派过人（看的是全量存档，派活那一轮可能不在 turns 这一窗里） */ crew?: true }> =>
      ipcRenderer.invoke('agentHistory:load', leafId, resumeHint),
    /** 对话摘要节点整份写回存档（气泡上点「提炼」之后）。false = 存档还不存在 / 写不了，节点先留在内存里稍后重试 */
    setSummaryNodes: (leafId: string, nodes: { id: string; text: string; at: number; seq?: number }[]): Promise<boolean> =>
      ipcRenderer.invoke('agentHistory:setSummaryNodes', leafId, nodes),
    /** 把一句话交给 AI 提炼成短概述（旁路的一次性调用：不进当前对话、不占它的上下文）。用哪家 = 本对话的 CLI，花的是那家的额度。
     *  失败不抛，回分类：notInstalled / notLoggedIn / modelUnavailable / resourceBusy / badReply / timeout / empty / unsupported / busy / other */
    distillSummary: (args: { cli: string; accountId?: string; text: string }): Promise<{ ok: true; text: string } | { ok: false; code: string }> =>
      ipcRenderer.invoke('agentChat:distillSummary', args),
    saveHistory: (leafId: string, turns: unknown[], resumeId: string | null, cwd: string, resumeCli?: string | null, moduleId?: string, accountId?: string | null, model?: string | null): Promise<boolean> =>
      ipcRenderer.invoke('agentHistory:save', leafId, JSON.stringify(turns), resumeId, cwd, resumeCli ?? null, moduleId, accountId ?? null, model ?? null),
    /** 这个 resumeId 是哪个 harness 签发的（查磁盘）。老对话没记签发者时靠它补；
     *  null = 三处都没找到（会话被清了 / 换了机器）。 */
    // 只认得三家的会话目录：P2b 放宽 AgentId 时这里不跟着放宽。
    resumeOwner: (resumeId: string, cwd: string): Promise<BuiltinAgentId | null> =>
      ipcRenderer.invoke('agentChat:resumeOwner', resumeId, cwd),
    /** 这个项目下的历史记录清单（只有元信息）。用来在空态给出「接上上次的对话」入口 */
    listHistory: (
      cwd: string, query?: string
    ): Promise<HistorySummary[]> =>
      ipcRenderer.invoke('agentHistory:list', cwd, query),
    pinHistory: (key: string, cwd: string, pinned: boolean): Promise<boolean> =>
      ipcRenderer.invoke('agentHistory:pin', key, cwd, pinned),
    forgetHistory: (leafId: string): Promise<void> =>
      ipcRenderer.invoke('agentHistory:forget', leafId),
    /** 一批 agent 的产出状态：role → findings.md 的字节数（null = 文件不存在）。
     *  给 team_status / team_dissolve 判「说完成了但没写」用（错误矩阵 E-13） */
    teamFindings: (projectPath: string, roles: string[]): Promise<Record<string, number | null>> =>
      ipcRenderer.invoke('team:findings', projectPath, roles),
    /** 团队花名册（`<项目>/.plans/team.json` 的原文，没有就是 null）。
     *  解析与裁剪在 shared/teamRoster.ts —— 这里只管读写字节 */
    teamRoster: (projectPath: string): Promise<string | null> =>
      ipcRenderer.invoke('team:roster', projectPath),
    /** 改花名册：只送一个改动（RosterOp），主进程按项目串行读改写（main/teamRosterStore.ts） */
    teamRosterApply: (projectPath: string, op: RosterOp): Promise<void> =>
      ipcRenderer.invoke('team:rosterApply', projectPath, op),
    /** 花名册落过一次盘（派活、到点开工、作废、换手……）：界面重读。返回取消订阅 */
    onTeamRoster: (cb: () => void): (() => void) => {
      const heard = (): void => cb()
      ipcRenderer.on('team:rosterChanged', heard)
      return () => { ipcRenderer.removeListener('team:rosterChanged', heard) }
    },
    /** 某个上级名下还在等着开工的作废（点过的头一起清），返回名字。byUser = 用户在面板上叫停的，主进程会捎给派他们的 Bot */
    teamDropWaiting: (projectPath: string, parentId: string, pick: WaitingPick, byUser?: boolean): Promise<string[]> =>
      ipcRenderer.invoke('team:dropWaiting', projectPath, parentId, pick, byUser === true),
    /** 在「协作」页 / 看板上直接回应成员的征询卡（P2）：human 是给人看的那半句（渲染层按词典拼好） */
    teamAnswerCard: (sessionId: string, cardId: string, status: 'answered' | 'cancelled', answer: CardAnswer | undefined, human: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('team:answerCard', sessionId, cardId, status, answer, human),
    /** 用户本人裁决一个成员的活：accept 验收 / reject 再退一次 / retry 失败后重试 / cancel 停掉（连同它派的人）。
     *  dissolve 不是用户点的：上级用 team_dissolve 不要了，账上记上级。dropped = 在等它、跟着不会再开工的人 */
    teamDecision: (sessionId: string, action: 'accept' | 'reject' | 'retry' | 'cancel' | 'dissolve', text?: string): Promise<{ ok: boolean; error?: string; dropped?: string[] }> =>
      ipcRenderer.invoke('team:userDecision', sessionId, action, text),
    /** 只给隔离验收实例：以某个会话的身份调 team_report / team_send（主进程只在 EAS_VERIFY=1 且没打包时注册这个频道） */
    verifyTeamTool: (tool: string, args: unknown, sessionId: string): Promise<{ ok: boolean; data?: unknown; error?: string }> =>
      ipcRenderer.invoke('verify:teamTool', tool, args, sessionId),
    /** 宿主给某个会话捎一句话（P3：用户给成员加了下级时告诉它）。text 给 AI 看（中文原文），shown 给用户看（按界面语言） */
    teamHostNote: (sessionId: string, text: string, shown: string): Promise<boolean> => ipcRenderer.invoke('team:hostNote', sessionId, text, shown),
    /** 项目协作预算（P3）：这个项目团队成员的累计花费（美元） */
    teamSpendTotal: (projectPath: string): Promise<number> => ipcRenderer.invoke('team:spendTotal', projectPath),
    /** 协作时间线：几位成员每一步的记录，按给的顺序回 */ teamTrace: (refs: CrewTraceRef[]): Promise<CrewTrace[]> => ipcRenderer.invoke('team:trace', refs),
    /** 编排日志与泳道（P3）：账本最近 200 条 */ teamLedgerTail: (projectPath: string): Promise<TeamEnvelope[]> => ipcRenderer.invoke('team:ledgerTail', projectPath),
    /** 自建编排模板（P3）：读 / 整份写（主进程清洗，回清洗后的那份） */
    teamTemplates: (): Promise<TeamTemplate[]> => ipcRenderer.invoke('team:templatesList'),
    teamTemplatesSave: (list: TeamTemplate[]): Promise<{ ok: boolean; templates: TeamTemplate[]; error?: string }> => ipcRenderer.invoke('team:templatesSave', list),
    /** 这个成员在消息账本里最近 10 条（详情里的「最近消息」） */
    teamRecentMessages: (sessionId: string): Promise<TeamEnvelope[]> =>
      ipcRenderer.invoke('team:recentMessages', sessionId),
    /** 写码 agent 的隔离工作树。判定与命名在 shared/teamWorktree.ts */
    worktreeAdd: (
      projectPath: string, relPath: string, branch: string,
      /** Bot 队伍里的成员：带上 Bot 对话的键（成员往下派时再带 via = 派活的成员），树从派活那位的分支拉 */
      bot?: { projectId: string; botId: string; conversationId: string; via?: string }
    ): Promise<{ ok: boolean; absPath?: string; branch?: string; error?: string }> =>
      ipcRenderer.invoke('team:worktreeAdd', projectPath, relPath, branch, bot),
    /** 删一棵工作树。**有未提交改动会被拒绝** —— agent 干完多半没 commit，
     *  硬删就是把它这一趟的成果扔了。确定不要才传 force。 */
    worktreeRemove: (
      projectPath: string, relPath: string, branch: string, force?: boolean
    ): Promise<{ ok: boolean; error?: string; changed?: number }> =>
      ipcRenderer.invoke('team:worktreeRemove', projectPath, relPath, branch, force === true),
    worktreeStat: (projectPath: string, relPath: string): Promise<{ exists: boolean; changed: number }> =>
      ipcRenderer.invoke('team:worktreeStat', projectPath, relPath),
    /** 持续执行 P2：本对话「自动继续」开 / 关（默认关，只在内存；无人值守类会话拒绝） */
    setAutoContinue: (sessionId: string, on: boolean): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('agentChat:setAutoContinue', sessionId, on),
    /** 中途改模型/effort：不打断当前任务，下一条消息才生效（决定 3） */
    setParams: (
      sessionId: string,
      patch: { model?: string; effort?: string },
      remember = false
    ): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('agentChat:setParams', sessionId, patch, remember),
    /** 「AI 会话审批」PreToolUse hook 在某个项目里的安装状态——对齐 window.api.hook.status
     *  的形状（2026-08-14 全分支评审 C1 ③）。按 cwd 查，不是全局一份。 */
    hookStatus: (cwd: string): Promise<AgentApprovalHookStatus> =>
      ipcRenderer.invoke('agentChat:hookStatus', cwd),
    /** 一键卸掉某个项目里装的这条 hook——对齐 window.api.hook.uninstall 的形状。
     *  这条 hook 比"提交即复盘"那条更侵入（PreToolUse 会阻塞，PostToolUse 不会），
     *  至少要能对齐"一键卸干净"这条底线。 */
    hookUninstall: (cwd: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('agentChat:hookUninstall', cwd),
    /** scope 缺省 = 'once'；'session-edits' = 「这段对话里改文件都不用再问」，主进程只在卡片 canPersist 时认（首启 B 期任务 5） */
    resolveApproval: (
      sessionId: string,
      approvalId: string,
      decision: 'allow' | 'deny',
      scope: ApprovalScope = 'once'
    ): Promise<{ ok: boolean }> => ipcRenderer.invoke('agentChat:resolveApproval', sessionId, approvalId, decision, scope),
    /** 打断这一轮，**会话留着**。跟 stop 不是一回事：那个是终止整个会话。
     *  这里**不清缓冲区** —— 会话还活着，下一条消息会带着 resumeId 接回去。 */
    interrupt: (sessionId: string): void => {
      ipcRenderer.send('agentChat:interrupt', sessionId)
    },
    /** 插件专线（2a）：对话恢复完整工具。只在空闲时生效；忙时返回 busy，不打断那一轮 */
    /** 就地接上插件（2a / D-10；P2 起收列表、忙也能接）：对话挂上一批插件，带工具的变了就标脏——空闲立刻停进程、忙则本轮结束再停，
     *  下一条消息带 resumeId 重起，上下文不丢。回整份列表 + rev（PluginListReply） */
    attachPlugin: (sessionId: string, ids: string[]): Promise<PluginListReply> =>
      ipcRenderer.invoke('agentChat:attachPlugin', sessionId, ids),
    /** 从对话移除一个插件（P2，spec 7.4 / D3）：坏插件（已卸载 / 停用）的逃生口；回整份列表 + rev */
    detachPlugin: (sessionId: string, id: string): Promise<PluginListReply> =>
      ipcRenderer.invoke('agentChat:detachPlugin', sessionId, id),
    restoreFullTools: (sessionId: string): Promise<{ ok: boolean; reason?: 'busy' | 'none' }> =>
      ipcRenderer.invoke('agentChat:restoreFullTools', sessionId),
    stop: (sessionId: string): void => {
      stopAgentChatBuffering(sessionId) // 会话主动关闭，缓冲区留着也没人取了
      ipcRenderer.send('agentChat:stop', sessionId)
    },
    /** 团队消息「先别投递」（P2）：held=true 收件箱只排不投，false 恢复并立刻试投 */
    inboxHold: (sessionId: string, held: boolean): void => {
      ipcRenderer.send('agentChat:inboxHold', sessionId, held)
    },
    onEvent: (sessionId: string, cb: (e: ChatEvent) => void): (() => void) => {
      // 先登记订阅、再回放缓冲——两步之间不可能插进新事件（IPC 事件是宏任务，
      // 这里是同步代码），顺序颠倒反而会让回放期间到达的事件被当成"没人订阅"再攒一遍。
      let subs = agentChatListeners.get(sessionId)
      if (!subs) {
        subs = new Set()
        agentChatListeners.set(sessionId, subs)
      }
      subs.add(cb)
      const pending = agentChatPendingEvents.get(sessionId)
      if (pending) {
        agentChatPendingEvents.delete(sessionId)
        for (const ev of pending) cb(ev)
      }
      return () => {
        const cur = agentChatListeners.get(sessionId)
        if (!cur) return
        cur.delete(cb)
        if (cur.size === 0) agentChatListeners.delete(sessionId)
      }
    }
  }
}

export type Api = typeof api

contextBridge.exposeInMainWorld('api', api)

// 外部文件拖入的一次性登记（2026-10-12，03b「外部文件拖入」）：preload 跑在隔离世界里，页面脚本碰不到这个监听，
// 也伪造不了 isTrusted。每次真实的文件 drop（不管落在哪）都把那次的真实路径报给主进程；plugin:panelDrop 只收这个集合的子集、
// 用一次作废、30 秒过期。捕获阶段 + 不 preventDefault：只观察，不改变任何拖放行为。
// 同一渲染进程里 send 先于之后的 invoke 到达主进程（同一条 IPC 管道，按序）。
window.addEventListener('drop', (e: DragEvent) => {
  if (!e.isTrusted || !e.dataTransfer?.files?.length) return
  const paths: string[] = []
  for (const f of Array.from(e.dataTransfer.files)) {
    try { const p = webUtils.getPathForFile(f); if (p) paths.push(p) } catch { /* 不是本机文件 */ }
  }
  if (paths.length) ipcRenderer.send('plugin:dropRegister', paths)
}, true)
// 只在 scripts/verify-app.mjs 起的隔离实例里为真（它显式传 EAS_VERIFY=1）**且没打包**：preload 拿不到 app.isPackaged，
// 用主进程经 additionalArguments 塞进来的 `--eas-packaged=0|1`（同 build.packaged）；必须明确是 0 才算没打包（缺了按正式包算）。
// 正式包里带了 EAS_VERIFY 也恒为假（03b「验收开关必须判 !app.isPackaged」）。渲染层拿它决定要不要挂 window.__store —— 见 renderer/src/main.tsx。
const isPackaged = argOf('eas-packaged') !== '0'
const verifyInstance = !isPackaged && process.env.EAS_VERIFY === '1'
contextBridge.exposeInMainWorld('__easVerify', verifyInstance)
// Main clears inherited readiness and sets this only after complete dev-owned bootstrap validation.
contextBridge.exposeInMainWorld('__easOwnedVerification', verifyInstance && process.env.EAS_VERIFY_OWNED_READY === '1')
// 验收专用（scripts/verify-publish-desk-split.mjs 第 9 步）：模拟旧宿主，插件面板握手时不声明 experimental.eas.split。
// 两个环境变量都要有且没打包；插件 iframe / 网页节点是别的源，碰不到主窗口的这个全局。
contextBridge.exposeInMainWorld('__easVerifyNoSplit', verifyInstance && process.env.EAS_SPLIT_DISABLED === '1')
