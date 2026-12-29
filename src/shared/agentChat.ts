import type { ReviewDraftEvent } from './roomReviewDraft.ts'
import { currentLangValue } from './i18n/current.ts'
import type { MentionRef } from './assistantMention.ts'
import type { Meter } from './usage.ts'
// 通用 AI CLI 对话前端的中间事件模型。
// **这里不允许出现任何 CLI 特有的概念** —— 不能有 hookEventName / thread_id /
// tool_use_id 这类只有一边存在的字段。它们只属于 adapter 内部。
//
// 判据（2026-09-02 按第三个 CLI 的实际接入修订过一次）：加第三个 CLI 时，这个文件
// **只允许新增可选的能力位与事件变体，不允许出现某个 CLI 独有的概念**。
// 原来那句写的是「不该需要改」，太绝对：`transport` / `auth` / `bundled` / `quotaSource`
// 这类是「这个 CLI 会什么」的声明，正是本文件该有的东西；真正要挡的是把
// `session/set_config_option`、`PI_CONFIG_DIR` 这种协议或产品细节漏进来。
// 新增字段一律可选，且**缺省即老行为** —— 判据写成 `!== '新值'` 走老路，
// 而不是 `=== '老值'`（后者对不声明该字段的旧 adapter 恒假，会把它们的老路整个跳过）。

import type { SessionMcpServer } from './builtinCapabilities'
import type { CloudErrorCode } from './cloudExecution'
import type { BotConversationKey } from './botConversation'
import type { RoleBounds } from './roleBinding'
import type { RoleCaps, RoleRaw } from './types'

export type { ChatImage } from './chatImages'
import type { ChatImage } from './chatImages'

export interface ChatToolInfo { server?: string; name: string }
export interface ChatResource { uri: string; name: string; mimeType?: string }
/** 执行的语义类型。可选以兼容旧历史；未知来源使用 generic。 */
export type ExecKind = 'terminal' | 'search' | 'read' | 'edit' | 'integration' | 'generic'
/** 一条还在后台跑的任务。label 是 CLI 给的描述（后台 shell 就是那条命令），kind 原样透传（如 local_bash）。 */
export interface BackgroundTask { id: string; label: string; kind: string }

export function countsAsOngoing(t: BackgroundTask): boolean {
  return !/^cd(\s|$)/.test(t.label.trim())
}

/** 后台清空后等续轮 turn.start 的宽限。Claude 跑完后台会自己再起一轮（background.wake），
 *  实测清空与续轮开始之间有间隔；这段时间里仍按「后台运行中」算。渲染层的提醒（notify/backgroundNotice.ts）
 *  与主进程记的手机那一轮（agentChat/externalRounds.ts）用同一个数。 */
export const BACKGROUND_WAKE_GRACE_MS = 5000

/** 说最后一段话时后台跑完了，说完 CLI 马上自己另起一轮：等它开头最多等这么久（session.ts 的 wakeBy / awaitWake）。
 *  比上面那个宽：它要先把用户配的 UserPromptSubmit 钩子跑完才报开头（2026-12-11 实测：钩子睡 6 秒，开头就晚 6 秒）。 */
export const OWED_WAKE_GRACE_MS = 20_000

/** 团队成员说完了一轮、自己放在后台的命令还在跑：最多当它「还在做」这么久（session.ts 的 awaitWake）。
 *  测试、构建大多几分钟，跑完它会自己接着说、自己交付；再久的多半是开发服务器这类不会自己结束的，照常当它停下来了 ——
 *  短了会把还没测完的替它交出去，长了派它的那一位白等。 */
export const BACKGROUND_PATIENCE_MS = 15 * 60_000

export interface ChatModelOption {
  id: string
  label: string
  /** 对方把模型分了组时组的显示名（ACP 配置项的分组选项，`acp/translator.ts` 的 `readConfigOptions` 展平时带上；
   *  P2a 任务 4 只带不用，下拉按组分节交给以后的 modelGrouping）。没分组就没有这个键 */
  group?: string
  effortLevels?: { id: string; label: string }[]
  defaultEffort?: string
}

export interface ModelCatalogState {
  status: 'loading' | 'ready' | 'error'
  source: 'probe' | 'cache' | 'fallback' | 'none'
  updatedAt?: number
  note?: string
}

/** 会话启动前也可以读取；不创建会话或发送消息。 */
export interface AgentChatModelCatalog {
  models: ChatModelOption[]
  modelCatalog: ModelCatalogState
}

export interface Usage {
  /** True when inputTokens already includes cached input; omitted retains legacy exclusive semantics. */
  inputIncludesCached?: boolean
  inputTokens: number
  outputTokens: number
  cachedInputTokens?: number
  /** 上下文占用比例 0~1。
   *  spec §九 第 4 条原来写着「result 事件里没有窗口上限、算法未定，一律不填」——
   *  **那个前提 2026-08-17 被实测推翻**：分母就在同一个 result 事件里
   *  （`modelUsage[<model>].contextWindow`）。分子取 input + cache_read + cache_creation。
   *  **但原则一个字没改**：拿不到分母时仍然不填，绝不显示一个看起来精确、实则猜的比例。 */
  contextRatio?: number
}

/** 审批回答的范围（IPC agentChat:resolveApproval 第四个参数，缺省 = 'once'）：
 *  'once' 只这一次；'session-edits' = 「这段对话里改文件都不用再问」（只在卡片 canPersist 时给，主进程按任务 5 的规矩再核一遍） */
export type ApprovalScope = 'once' | 'session-edits'

/** 一种登录方式给界面看的样子（ACP 通用化 P2a 任务 11，`auth.required` 事件带）。`kind`：'agent' = 让对方自己登录（authenticate，
 *  常见是开浏览器）；'terminal' = 在终端里跑一条登录命令（主进程起，命令与环境不经渲染层）；'instructions' = 只给说明与 `docsUrl`。
 *  **没有 env 型、不带任何变量名与值**：TAVO 不收 key */
export interface AcpAuthMethodView {
  id: string
  name: string
  kind: 'agent' | 'terminal' | 'instructions'
  description?: string
  docsUrl?: string
}

export type ChatEvent =
  /** 已接插件的整份状态（P2，spec 7.1 / 7.4）：按接入顺序，每个已接插件一条；rev 随「插件列表真的变了」递增，渲染层只认不小于已有的 rev。**主进程只发这种** */
  | { k: 'plugin.status'; plugins: import('./chatPlugin').ChatPluginState[]; rev: number }
  /** 旧形状（单个插件，P2 之前）：只为历史回放 / 旧夹具兼容，主进程不再发；归约器当成「只接了它一个」 */
  | { k: 'plugin.status'; plugin: import('./chatPlugin').ChatPluginState }
  /** 这条对话正在调某个插件的工具（2026-10-19）：宿主网关在转发前发 active:true、拿到结果（含出错）后发 active:false，同一次调用同一个 callId。
   *  徽标「正在调用」的状态点认它——omp 的 exec 事件不带工具名（标题是模型填的意图），只靠工具名认不出是哪个插件。只推界面、不落盘 */
  | { k: 'plugin.call'; id: string; callId: string; active: boolean }
  /** 对话征询卡（2026-10-14，见 shared/chatCard.ts）：AI 调 card_* 工具、主进程校验后推来；渲染层写进当前 assistant 轮的 cards[] */
  | { k: 'card.show'; card: import('./chatCard').ChatCard }
  /** 渲染层本地事件（主进程不发）：AI 本轮把一个文件放进了画板，挂到当前 assistant 轮的产出物（2026-10-14）。
   *  2026-10-22 起渲染层经 `agentChat:noteOutput` 另交一份给主进程那份归约器（手机对话同源，`chatViewParity.test.ts` 钉着白名单） */
  | { k: 'turn.output'; output: import('./turnOutput').TurnOutput }
  /** 这次回复改过的已有报告 / 图片 / 视频（2026-11-24，main/agentChat/turnModified.ts）。主进程在 turn.done 之后异步补发；
   *  execId = 这次回复最后一个工具，归约器按它找到该挂的那一轮（晚到时下一条用户消息可能已经来了，不能挂「最后一轮」） */
  | { k: 'turn.modified'; execId: string; files: import('./turnOutput').TurnOutput[]; /** 这次回复里命令 / 脚本新生成的文件，只给「资产」 */ created?: import('./turnOutput').TurnOutput[] }
  /** 规范文件同级互通（2026-12-22，main/rulesSync）：turn.done 之后补发。`execId` 同上；用户在行上撤销 / 选择后，渲染层拿 IPC 回的那份再推一次给归约器，按 note.id 更新 */
  | { k: 'rules.sync'; execId: string; notes: import('./rulesSync').RulesSyncNote[] }
  /** 卡片状态变化：用户回应了（渲染层自己推给 reducer；主进程那份由 `deliverMessage` 解析到回应标记时补）/ 被更新的征询卡顶替而过期（主进程推） */
  | { k: 'card.status'; cardId: string; status: import('./chatCard').CardStatus; answer?: import('./chatCard').CardAnswer }
  /** omp 会话的笔纵工具状态：standby = 已连上但工具按需载入、还没用到；attached = 已载入。
   *  只有 omp 会话会发（Claude / Codex 本来就延迟加载工具，新 agent 一开始就拿全量，都不需要这个开关）。 */
  | { k: 'bizone.status'; state: 'standby' | 'attached' }
  /** 通用 ACP 会话的系统提示（角色契约、插件指引……）送到没有（ACP 通用化 P2a 任务 6，transport 的 `systemPromptState()` 一变就推；
   *  只有声明了 `liveUpdates` 的推，omp 不推）。idle = 进程不在（还没开 / 已关 / 没了），还不知道下一次送什么，界面按会话层自己的角色契约判「待送」；
   *  channel = 走启动参数 / ACP 通道送到了；pending = 要拼在下一条非显式消息前面、还没写出；sent = 已随一条消息写出；
   *  none = 会话开着、这次没有系统提示正文。界面绝不能把 idle / pending 当成已生效 */
  | { k: 'systemPrompt.state'; state: 'idle' | 'channel' | 'sent' | 'pending' | 'none' }
  /** 通用 ACP 会话要先登录 / 先配置（ACP 通用化 P2a 任务 11，transport 进待登录 `phase: 'auth'` 时推；omp 永不推）。
   *  `need: 'login'`：对方回了要登录（-32000）；'setup'：对方报的错按数据声明的 setupErrors 认出是还没配置好（不另发 kind:'setup' 的 error）。
   *  `methods`：能给用户看的登录方式（没有 env 型、不带变量与值）；`message`：对方报错原文，截 300 字。
   *  归约成 `view.authNeed`（最近一次为准），界面不转圈、显示登录面板；手机的回包不带（`phone/chatAction.ts` 只取用得到的字段） */
  | { k: 'auth.required'; agent: string; methods: AcpAuthMethodView[]; need: 'login' | 'setup'; message?: string }
  /** 不用再等登录了（ACP 通用化 P2c-2 任务 3）：归约器去掉 `view.authNeed`。只有推过 `auth.required` 的会话会推，omp 永不推。时机：登好了
   *  （原会话还在，或接着握手成功）、等登录时进程没了而之后一条新消息重新握手成功、用户按了「我已经登录好了」开始重新接上。
   *  **等登录时进程没了、撤掉登录本身不推**：用户仍然没登录，提醒要留着。登录前收过尾的消息要重发时，这条总在那次 `turn.start` 之前；
   *  重新接上之后对方还要登录会再来一条 `auth.required` */
  | { k: 'auth.cleared' }
  /** 这个会话的握手真正做完了（P2c-2 任务 5）：开 / 接上会话、设模型、设强度、切「先问」全过了，下一条消息直接就能发。
   *  `session.ready` 在那几步**之前**就推，之后照样可能失败，所以不能拿它说「连上了」。只有没有内置身份的会话推
   *  （Claude / Codex / TAVO harness 一条都不多）；只给登录面板听：不进归约器、不写对话记录、不发手机、不进团队与 Bot */
  | { k: 'session.connected' }
  /** permissionMode：Claude init 报的权限模式，原样（2.1.332 的 -p 下仍是 "default"；旧版本不带 = 没有这个键，不猜）。
   *  permissionModeSetHere：模式是 acceptEdits 且是本对话审批卡「改文件都不用再问」设的——只由主进程（permissionModeMark.ts）加，翻译器不产出（首启 B 期任务 7） */
  | { k: 'session.ready'; sessionId: string; model: string; cwd: string; nativeSandbox?:'read-only'|'workspace-write'|'danger-full-access'; permissionMode?: string; permissionModeSetHere?: true }
  /** Claude 的权限模式变了（`system/status` 带 permissionMode；或主进程在审批卡以「改文件都不用再问」敲定后补一条 acceptEdits + setHere）。
   *  审批卡据此说一行真值（ApprovalCard / approvalModeLine.ts），setHere 规则同上 */
  | { k: 'permission.mode'; mode: string; setHere?: true }
  /** 一轮开始了：消息已经投递给 CLI，接下来会有回答。
   *
   *  **这个事件不是翻译器产出的，是会话层（session.ts 的 deliverMessage）推的** ——
   *  CLI 自己不报「我收到消息了」，它只在说话时才出声。而「已经发出去、还没回音」
   *  这段（实测有 4 秒多）恰恰是界面最需要表态的时候。
   *
   *  没有它的时候，渲染层只能自己记一个 awaiting 标志，于是「正在忙」这件事同时
   *  记在两个地方，必然有一处覆盖不到的缝：起初是 session.ready 到首字之间界面静止，
   *  补上 turnActive 之后又漏了第二条消息（普通 send 不产生 session.ready，
   *  turnActive 永远不为真）。turn.start 让这件事回到唯一真相 —— 事件流。 */
  | { k: 'dispatch.status'; generation:number; queued:boolean; position:number|null; network?:{offline:boolean;intervalMs:number} }
  | { k: 'turn.start' }
  /** CLI 当前还在后台跑的任务（整份列表，空数组 = 都跑完了）。Claude 的
   *  `system/background_tasks_changed` 翻译而来（2026-09-28 实测）：`run_in_background`
   *  的 shell 在本轮 turn.done 之后仍在跑，跑完 CLI 会自己再起一轮。它不是 busy ——
   *  用户这时照样能发消息，只是界面不能说「完成」。 */
  | { k: 'background.tasks'; tasks: BackgroundTask[] }
  /** 后台任务跑完、CLI 即将自己起一轮（Claude 的 `system/task_notification`）。
   *  会话层据此补一个 turn.start，渲染层不消费它。
   *  `continues`（通用 ACP agent，P2d）：它在两轮之间自己接着干，是上一轮那件事的后半截 —— 来源照上一轮的算（要动手照样弹卡问）。Claude 不带，照旧不许问 */
  | { k: 'background.wake'; continues?: true }
  | { k: 'retry.status'; attempt: 1 | 2 | 3 | 4 | 5; max: 5 }
  /** 持续执行 P2：本对话「自动继续」的状态（主进程整份覆盖，只在内存，重启后不保留）。on=true 时 rounds/max 是已续跑轮数 / 上限；
   *  on=false 且带 reason = 因该原因被暂停（界面显示一句原因 + 「重新开启」）；on=false 无 reason = 用户关的 */
  | { k: 'autoContinue.status'; on: boolean; rounds: number; max: number; reason?: 'rounds' | 'time' | 'tokens' | 'requests' | 'noProgress' | 'stopped' | 'failed' | 'quota' | 'owner' | 'payment' }
  /** 进程被回收过（空闲回收 / 会话预算回收，2026-10-20 档位 P3）的会话这次发消息要冷启动接上：
   *  紧跟 turn.start 推一次，忙碌提示换成「正在接上之前的对话…」，出字 / 开始执行 / 这一轮结束就撤（同 retry.status） */
  | { k: 'session.resuming' }
  /** 对方正跑着它自己起的那一段（或后台的活还没完）、拒收了这条消息（2026-12-16，`acp/transport.ts` 的 busyHold / busyRetry）：
   *  这一轮不收尾，宿主等它空下来原样再发。每轮头一次被拒推一次，忙碌提示换成「在忙后台的活，忙完就发送…」，
   *  开始思考 / 出字 / 开始执行 / 这一轮结束就撤（同 session.resuming） */
  | { k: 'agent.busy' }
  | { k: 'images'; images: ChatImage[]; imageNotice?: string }
  | ReviewDraftEvent
  /** 下面几种事件的 `at` = 主进程出口盖的时刻（shared/execTrace.ts 的 stampEvent），翻译器不填 */
  | { k: 'text.delta'; text: string; at?: number }
  | { k: 'text.done'; text: string; at?: number }
  | { k: 'thinking'; tokens: number }
  | { k: 'exec.start'; at?: number; /** ACP 自己报的类别（kind 里只有 generic）：只给 execAction 认动作用 */ hint?: import('./execAction').ExecHint; /** 子代理里面跑的（同 exec.done 的 inner） */ inner?: true; roomTaskPrivate?: true; execId: string; label: string; detail: string; kind?: ExecKind; tool?: ChatToolInfo
      /** 这一步会去网上取东西，而事件里没有工具名可认（omp 的 ACP `kind:'fetch'`，即它的 web_search）。
       *  **只给 `assistant/external.ts` 判「读过外部内容」用**：界面、卡片、执行清单都不读它（kind / tool 照旧，2026-10-26 终审 M-1） */
      web?: true }
  /** `label` 可选：有些执行到**完成时**才知道自己在干什么（Codex 的 web_search 在
   *  `item.started` 时 query 是空的，完成才带上）。给了就覆盖 exec.start 那个标签。 */
  /** 终端命令（Bash / command_execution）事后对比出来的改动：`detail` 是 `{fileChanges:[...]}` JSON（见 shared/fileDiff.ts、main/agentChat/shellDiff.ts）。晚于 exec.done 到达。 */
  | { k: 'turn.dispatch'; dispatch: import('./shelfCrew').DispatchRecord }
  /** 这一轮宿主拼进消息的记忆（统一记忆第一期 Task 5，session.ts prepareTurnMemory）：真写出去后推一次，归约器记到当前助手轮的 memoryUsed */
  | { k: 'turn.memory'; used: import('./memoryUsed').MemoryUsed[] }
  | { k: 'exec.changes'; execId: string; detail: string }
  | { k: 'exec.done'; at?: number; roomTaskPrivate?: true; execId: string; ok: boolean; output: string; label?: string; kind?: ExecKind; tool?: ChatToolInfo; resources?: ChatResource[]; images?: ChatImage[]; imageNotice?: string;
      /** CLI 自己看了一张本机图片、只报了路径没给像素（Codex 的 image_view）。这个字段是「请宿主去读这个文件」的指令，**只在主进程里存在**：
       *  会话出口（session.ts emitEvent → chatImages.persistChatEventImages → main/chatImages/viewedImage.ts）照规矩处理——三处之内读到了换成 `images`，
       *  三处之外的换成 `resources` 里的一个本地链接，其余什么都不给——然后把这个字段去掉。界面、历史、手机都见不到它，别在那几处读它。
       *  （路径本身不是秘密：这一步的 detail 里本来就写着，链接里也有。别把这条理解成「路径保密」。） */
      viewedImage?: string;
      /** 子代理自己里面跑的工具（Claude 的 parent_tool_use_id 有值）。放在后台的子代理也从主对话这条流里报，主对话却没有因此停下来收排着的话（session.ts 的 wakeOwed / merged） */
      inner?: true;
      /** 完成时才拿得到更好的 detail（omp 的 edit：开始时入参是它自己的哈希行 DSL，认不出 diff；完成更新才带真正的前后对比）。给了就覆盖 exec.start 的 detail */ detail?: string }
  | {
      k: 'approval.request'
      at?: number
      approvalId: string
      kind: 'exec' | 'patch' | 'tool'
      title: string
      /** 含义不变：工具入参（JSON 文本），卡片「查看详情」在没有 fullText 时显示它 */
      detail: string
      cwd: string
      /** 这张卡能不能给「这段对话里改文件都不用再问」（首启 B 期：只有电脑那一轮的改文件类请求会是 true）。不给 = 不出第三颗按钮 */
      canPersist?: boolean
      /** 「查看详情」里给的原文（命令全文，标题只截 60 字）。不给就退回 detail */
      fullText?: string
    }
  | { k: 'approval.resolved'; at?: number; approvalId: string; decision: 'allow' | 'deny'
      /** 审批工具那一路敲定的范围（session-edits 只在 canPersist 且来自电脑 IPC 时出现）；hook / ACP 那两路不带 */
      scope?: ApprovalScope }
  /** selfInitiated：这一轮不是用户发起的，是 CLI 为后台任务通知自己跑的（Claude result.origin.kind=task-notification）。
   *  恢复带着未完成后台任务的会话时，它会先于用户消息的回答到达 —— 不能拿它结束用户那一轮（2026-09-28 实测）。
   *  hollow：其中空的一轮（num_turns 0）。后台通知排着不止一条时，CLI 给前几条各报一轮空的，真说话的那一轮紧跟着（2026-12-11 实测 2.1.337）。 */
  | { k: 'turn.done'; at?: number; usage: Usage; usageKnown?: false; costUsd?: number; meter?: Meter; interrupted?: boolean; /** 征询卡摆出后由宿主结束的这一轮（2026-10-17）：不是中断——界面、执行清单、灵动岛、定时熔断都按正常结束处理 */ pausedForCard?: true; selfInitiated?: true; hollow?: true }
  | { k: 'plan.progress'; plan: { planId: string; done: number; total: number; currentTitle: string; version: number } }
  /** 订阅额度窗口的状态。**这是 CLI 主动报的，不是我们算的。**
   *
   *  实测的 payload（2026-08-17，Claude 的 rate_limit_event）：
   *    { status:'allowed', resetsAt:1786996800, rateLimitType:'five_hour',
   *      overageStatus:'rejected', overageDisabledReason:'out_of_credits',
   *      isUsingOverage:false }
   *
   *  **字段是按需出现的，不能假设都在**。实测两种形态：
   *    five_hour: { status:'allowed', resetsAt, rateLimitType }            ← 没有用量
   *    seven_day: { status:'allowed_warning', resetsAt, rateLimitType,
   *                 utilization:0.79, surpassedThreshold:0.75 }            ← 有用量
   *  所以 utilization 是可选的：有就显示进度，没有就只显示窗口和重置时间，
   *  **绝不拿别的字段倒推一个百分比**。 */
  | {
      k: 'quota'
      /** 哪个窗口。CLI 报什么就是什么（five_hour / weekly / …），不做枚举——
       *  枚举漏了一种新窗口就会被静默丢掉，而这是要显示给用户看的信息。 */
      window: string
      /** 还能用 / 已经超了 / 正在用超额度。同样原样透传 */
      status: string
      /** 这个窗口什么时候重置（Unix 秒）。拿不到就是 undefined */
      resetsAt?: number
      /** 已用比例 0~1。**不是每条都有** —— 实测五小时那条没带，
       *  七天那条带了（`utilization: 0.79`，同时 status 是 allowed_warning）。
       *  拿不到就是 undefined，界面据此决定显不显示进度，绝不拿别的字段推算。 */
      utilization?: number
    }
  /**
   * **CLI 把上下文压缩了。** Claude Code 的 `system/compact_boundary`。
   *
   * 为什么必须接住它（2026-08-28）：压缩之后模型只剩一份摘要，可界面上的 turns
   * 一条不少地摆着——**人看着满屏历史会以为它记得**，而那正是本仓库在
   * `contextLostOf` 注释里已经判过「比空白更糟」的那种状态。压缩只是同一个问题的
   * 另一个入口，之前没覆盖到。
   *
   * **绝大多数是自动触发的**：实测本机 transcript 68 次压缩里 62 次 trigger='auto'
   * ——也就是说这件事在用户完全不知情时反复发生，界面和模型的记忆一路越走越远。
   *
   * 顺带也是内存问题：那 68 次累计丢掉 6588 万 token，app 这边一个字节都没释放。
   *
   * **Codex 没有对应信号**（记录格式与落点跟 Claude 完全不同，见 agentHistory.ts），
   * 所以这条只会来自 Claude；Codex 那边靠 reduce.ts 的内存上限兜底。
   */
  | {
      k: 'compacted'
      /** 'auto' = 上下文满了 CLI 自己压的；'manual' = 用户点了压缩；
       *  **null = 不知道** —— 2026-08-29 实测：stream-json 里的 compact_boundary
       *  **不带 compactMetadata**（transcript 里那份带），所以多数时候就是不知道。
       *  不知道时界面必须说中性的话，不能默认说成「自动」——我发的明明是 /compact。 */
      trigger: 'auto' | 'manual' | null
      /** 压缩前后的 token 数。**同样经常拿不到**（metadata 缺席时为 0），
       *  为 0 就不显示，不编 */
      preTokens: number
      postTokens: number
    }
  /**
   * **从别处（目前只有手机端）发进这个会话的一条用户消息。**
   *
   * ── 为什么需要一个专门的事件 ────────────────────────────────────
   * 桌面端自己发的消息**不走这条**：AgentChatView 在调 send 之前就乐观插进对话流了
   *（失败会撤回）。那份记录是组件本地的 state。
   *
   * 手机发的没有这个入口 —— 消息直接进主进程、送给 CLI，桌面那侧一无所知。
   * 不补这条事件的话，你回到电脑前会看到 AI 在回答一个界面上不存在的问题。
   *
   * ── 为什么它能在面板没开着的时候也不丢 ──────────────────────────
   * 走事件流就自动被 preload 的按会话缓冲接住（每会话 1000 条，订阅时回放）——
   * 那套本来是为「切走再切回来」做的，这里正好复用：
   * 面板没挂载时消息先攒着，你把节点打开它就补进对话流里。
   *
   * ── 归约器的例外 ────────────────────────────────────────────────
   * reduce.ts 原本**从不产出用户消息**（见 MessageList 头部）。这是唯一的例外，
   * 而且是显式的：只有带这个 k 的事件才会造出 role:'user' 的轮次，
   * 不是从别的事件里推断出来的。
   */
  /** files（2026-10-27 手机上传附件）：这条带的附件，名字 / 种类 / 大小；图片另带暂存路径（对话里要看得见那张图），别的文件**不带路径**（只在发给 AI 的原文里） */
  | { k: 'user.message'; text: string; files?: { name: string; kind: string; size: number; path?: string }[] }
  /** 宿主投进这个会话的团队消息（上下游协议，P2 T22）：成员的交付 / 求助 / 失败送到上级，上级的退回 / 追加送到成员。
   *  **不是用户说的话**：界面画成团队消息卡（按 view 本地化），不进手机端对话摘要；发给 AI 的是 teamMessageText 的中文原文 */
  | { k: 'team.message'; view: TeamMessageView }
  /** Host-confirmed not dispatched; history recovery only, never automatic resend. */
  /** `unanswered`（消息兜底，2026-12-17）：写出去了、被对方拒掉且这一轮它一个字没回。界面在输入框空着时自动填回（只认本窗口发的） */
  | { k: 'message.unsent'; text: string; reason: string; unanswered?: true }
  /** 电脑和手机共用的用户消息队列（P1b，主进程 userQueue.ts）：队列有变化就推整份（只给界面画队列条，不进历史、归约器忽略） */
  | { k: 'queue.status'; q: QueueViewWire }
  /** 电脑排的那条此刻放出去了：渲染层据此建 SentMessage、记甘特。**早于** deliverMessage 推的 turn.start（同步推的）。
   *  display 是界面上的样子（图片为本机路径、文件只有名字 / 类型 / 大小），不是发给 CLI 的那串 */
  | { k: 'queue.released'; id: number; ref?: string; kind: 'message' | 'cardAnswer' | 'retry'; display: { text: string; images: string[]; files: { name: string; kind: string; size: number }[] } }
  /** 放出去的那条被同步拒收：它留在队首、队列暂停（渲染层撤回乐观气泡）。reason 是给用户看的原因 */
  | { k: 'queue.unreleased'; id: number; ref?: string; reason: string }
  /** 电脑排的那条被取消排队：渲染层按 ref 放回输入框（芯片、附件都在渲染层的草稿表里） */
  | { k: 'queue.returned'; id: number; ref?: string; text: string }
  | {
      k: 'error'
      message: string
      fatal: boolean
      /** 这条错误属于哪一类。**给界面用来分支，而不是让它去匹配 message 里的中文** ——
       *  文案随时会改，匹配文案的代码坏掉时不会有任何报错。不带这个字段就是普通错误。
       *
       *  · `'auth'`  —— 没登录 / 登录失效。界面据此摆出**登录**入口。
       *  · `'setup'` —— 还没配好（没选 provider、没填 key、密钥柜锁着）。界面摆的是
       *    **设置**入口，不是登录入口 —— 这两件事对用户是完全不同的动作，而
       *    `ChatToolbar` 对 `'auth'` 渲染的「去登录」按钮会把人引到 `CliLoginPanel`，
       *    那条路对「靠 provider key 起会话」的 CLI 根本走不通（`cliAuth` 那套只认
       *    claude / codex）。所以它必须是独立的一类，不能复用 'auth'。 */
      kind?: 'auth' | 'setup'
      /** 这一轮**失败收尾**的分类（2026-10-07，Codex 发三次都没反馈那次）。带了它，界面不再只飘一条
       *  红条，而是在对话流里留一张失败卡片（进历史，重开还在）：一句原因 + 换模型 / 重试按钮，
       *  其他错误再给可展开的脱敏原文。分类与脱敏在 shared/turnFailure.ts，**不要去匹配 message**。 */
      failure?: import('./turnFailure.ts').TurnFailure
      /** 同文同级的旧提示换成这一条（新 id、计数从 1，排到最后），**不合并计数**（P1b 尾巴 T4，2026-10-25）。
       *  只给「已停下这一轮」「这一轮已经结束了」这类停止提示用：每一轮停下都是一条干净的提示，不叠成「×3 / ×5」（主进程那边同一轮只推一次，session.ts noteStopped） */
      replace?: true
      /** 下一轮一开始就收掉（2026-12-10）。给「刚才那条消息没发出去」这类只对上一条成立的话用：下一条走了还挂着，读起来像在说新的那条 */
      untilNextTurn?: true
    }
  /**
   * **这个 CLI 能用哪些模型 / 强度档，是它自己在会话建立时报的。**
   *
   * `CliCapabilities.models` 那份是**静态清单**，写死在 adapter 里 —— 对 Claude 与 Codex
   * 够用（模型名基本不变），但装不下「provider × model 动态组合」那种：同一个 CLI 换个
   * provider，能选的模型整份都不一样，而这件事只有会话真的建立起来之后才知道。
   *
   * 所以多一条事件：**拿得到就报，界面用它覆盖静态清单**。判据是「这条事件来过没有」，
   * 不是 CLI 的名字 —— 不报的 CLI（Claude / Codex）行为一个字不变。
   */
  | {
      k: 'capabilities'
      models?: ChatModelOption[]
      modelCatalog?: ModelCatalogState
      effortLevels?: { id: string; label: string }[]
      /** 对方自己报的斜杠命令（ACP `available_commands_update`，只有声明了 liveUpdates 的通用 ACP agent 才带；P2a 任务 9）。
       *  不带 = 没报过，别当成「没有命令」去清。归约器标上 `from: 'agent'` 放进会话视图，斜杠菜单从那里取（P2c-2 任务 7） */
      nativeSlash?: { name: string; description?: string }[]
    }
  /**
   * 宿主收到的模型 / 强度配置（首发、桌面和手机修改），供工具栏展示发送参数。
   * 缺席字段是未改，空串是不覆盖 CLI；它不是 CLI 确认实际运行模型的 session.ready。
   */
  | { k: 'params.changed'; model?: string; effort?: string }

/** 宿主进程的几个路径事实。**由 session.ts 注入，adapter 不自己去算** ——
 *  理由与 `StartOpts.mcpConfigPath` 那条逐字相同：adapter 有独立单测、跑在纯 node 环境里，
 *  import `electron` 会把整个主进程那套拉进来。
 *
 *  这是「随包资源在哪、用户数据在哪」的通用事实，**不含任何 CLI 名字**。
 *  走 PATH 探测的 CLI（Claude / Codex）用不到它，`detect()` 的实现签名可以不收这个参数
 *  —— TS 允许实现比接口少一个形参，所以那两个 adapter 一个字都不用改。 */
export interface HostPaths {
  /** `app.isPackaged` */
  isPackaged: boolean
  /** `process.resourcesPath`。**dev 下是 undefined**，所以这里允许空串，取路径的一方要能接住 */
  resourcesPath: string
  /** `app.getAppPath()`（dev 时 = 仓库根） */
  appPath: string
  /** `app.getPath('userData')` */
  userData: string
  /** `app.getPath('home')`。**随包 CLI 的配置目录若按「相对 HOME」解析，这个值必须与
   *  spawn 时传给子进程的 `HOME` 同源** —— `agentRules.ts` 记着一次实测事故：
   *  `os.homedir()` 跟随 `$HOME`、`app.getPath('home')` 不跟随，两者分叉过。 */
  home: string
}

/** 一个会话累计到此刻的统计。**给数据层留的口子**，不是给工具栏用的
 *  （工具栏的 `formatUsage` 只显示 token 与花费，从不读上下文比例）。
 *
 *  **这里刻意没有 `costUsd`**：花费已经有唯一出口 —— `turn.done.costUsd` 经
 *  `handleEvent` 进 `SessionRecord.tally`。两处都放同一个数，跨会话求和的代码
 *  （`mcpHandler` 今天就在对 `tally.costUsd` 求和）迟早会把它加两遍。 */
export interface SessionStats {
  /** 上下文窗口大小（分母）。拿不到就不填，绝不猜 */
  contextWindow?: number
  /** 当前占用（分子） */
  contextUsed?: number
  /** 币种。CLI 报什么就是什么；留这个字段是为了不让数据层自己假定美元 */
  currency?: string
  /** 累计花费，按 `currency` 计、**不是美元**：只认美元的 ACP 声明下，别的币种不进 `turn.done.costUsd`（那会按美元记进账本、
   *  喂给会话预算），只按原币种放在这里给界面显示（ACP 通用化 P2a 任务 3，S7）。美元的花费仍只走 `turn.done.costUsd` */
  costAmount?: number
}

export interface CliCapabilities {
  /** Native shell can be constrained and MCP results return through the original tool loop. */
  cloudExecution?: 'gateway-v1'
  /** Headless commands verified by this adapter. Absent means none, never infer from CLI name.
   *  `from: 'agent'`：不是我们核过的，是这个会话里对方自己报的（只出现在会话视图里，adapter 的静态清单永远不带）——
   *  说明用对方自己的、不查我们的词典，和宿主眼下给的命令同名就不列 */
  nativeSlash?: { name: string; description: string; from?: 'agent' }[]
  models?: ChatModelOption[]
  modelCatalog?: ModelCatalogState
  effortLevels?: { id: string; label: string }[]
  compact?: 'slash' | 'native' | false
  contextUsage: boolean
  /** 空数组 = 这个 CLI 做不了逐次审批，UI 退回显示沙箱级别选择 */
  approval: ('exec' | 'patch' | 'tool')[]
  /** approval 为空时 UI 退回显示的沙箱级别选项。approval 为空却不给这个字段，UI 会显示一片空白。 */
  sandboxLevels?: { id: string; label: string }[]
}

export interface StartOpts {
  /** Conversation-local cloud preference. Supported adapters freeze it at actual turn dispatch. */
  cloudPreferred?: boolean
  /** **内部字段，只由 session.ts 的 spawn 点现算后注入**（同 addDirs）：这个对话的工具会停下来等用户点头（Bot 主对话派真成员的
   *  批次确认卡最多等 9 分钟）。只有 Codex 用：它自己的 MCP 工具超时默认一分钟上下，先被掐断的话用户随后点了头、人起来了，
   *  Bot 却以为没派成，会再派一遍。 */
  waitsForUser?: boolean
  /** **内部字段，同上由 spawn 点现算**：这个对话列着「操作电脑」的工具。只有 Codex 用：批准策略是 never，会自己拒掉 `desktop_act`；
   *  而这组工具的授权和逐步点头都在主进程（desktop/tools.ts），所以只对它们写明已由宿主把关，并放长等待。 */
  desktopTools?: boolean
  /** Existing agent pane identity, for exact Frame binding before the first reply. */
  agentLeafId?: string
  /** Existing canvas agent node; independent of split-pane leaf identity. */
  agentNodeId?: string
  cwd: string
  model?: string
  effort?: string
  resumeId?: string
  /** 对应 capabilities.sandboxLevels 里某一项的 id（如 Codex 的 workspace-write） */
  sandbox?: string
  /** TAVO harness（omp）这一段对话的工具审批档位：always-ask 全问 / write 改文件不打断、执行前问 / yolo 全放行。
   *  不给 = 跟全局设置（omp-setup.json）走。只对 omp 生效，别的 CLI 忽略；走 omp 自己的 `--approval-mode`，每个对话独立。 */
  approvalMode?: 'always-ask' | 'write' | 'yolo'
  /** 跳过安装审批 hook。用户在 B 的询问卡片上明确选了"这次不装"时用——那样的会话
   *  没有审批保护，session.ts 的 restartAndDeliver 会推一条 { k:'error', fatal:false }
   *  notice 让他知道（Ruling 14"告知而非阻断"同一条路径，不新造机制）。
   *  未给这个字段（undefined）时按 false 处理——没声明就是"照常装"，不能让老代码
   *  路径因为多了这个字段而意外改变行为。 */
  skipApprovalHook?: boolean
  mcpConfigPath?: string
  /** Current managed-session server snapshot, explicitly compiled for Codex. */
  sessionMcp?: SessionMcpServer[]
  /** Short, conditional instructions from the bundled capability source. */
  capabilityGuidance?: string
  /** Internal dispatch-only cloud instruction; never accepted from a renderer or persisted as a preference. */
  cloudGuidance?: string
  /** Internal dispatch-only: machine ids @-mentioned in this user message, computed in the main process from the
   *  message text (cloudTurn.ts `mentionedMachines`). Never accepted from a renderer (Omit below) nor persisted. */
  cloudMentioned?: string[]
  /** 这条对话的默认机器 id（云执行机器库，输入框「在哪跑」选的）。起会话时主进程核：只有声明了云执行的 CLI、机器在库里、没停用、
   *  已同意才收，并据此置 cloudPreferred；不合格直接拒起（cloudRefused），不悄悄改在本机跑。 */
  cloudMachine?: string
  /** **内部字段，只由 session.ts 的 spawn 点现算后注入**（和 mcpConfigPath / claudeSettings / sessionMcp /
   *  capabilityGuidance 同一个先例）：Claude 的 `--add-dir`，只放行本对话自己的暂存子目录。
   *  不进 SessionRecord / effectiveOpts；渲染层传不进来——AgentChatStartParams 用 Omit 挡住了类型，
   *  运行时 `agentChat:start` 逐字段构造 rec，多传的值本来就丢。 */
  addDirs?: string[]
  /** **内部字段，只由 session.ts 的 spawn 点现算后注入**（同 addDirs）：Claude 的 `--permission-prompt-tool` 值。
   *  五个条件（permissionPrompt.ts 的 permissionPromptArgFor）全满足才给；不给 = 不拼这个参数。渲染层传不进来（同上） */
  permissionPromptTool?: string
  /** 这个会话选中的**自家插件**（`cli === 'eas'`）的 MCP server —— 只给 Codex 用。
   *
   *  Claude 与 omp 都从 `mcpConfigPath` 那份 JSON 里拿到它，**Codex 两条都不走**
   *  （它只读 `~/.codex/config.toml`，那里没有插件），所以要单独把这一个递进来，
   *  由 adapter 拼成 `-c mcp_servers.<名>.command=…`。见 `codexAddServerArgs`。
   *
   *  未给 = 这个会话没选自家插件（或选的是连接器型 —— 那种 Codex 读全局 toml
   *  本来就拿得到）。**同 mcpConfigPath 的做法：由 session.ts 注入，不让 adapter
   *  自己去算** —— adapter 有独立单测，跑在纯 node 里，不能拉进 electron。 */
  pluginMcp?: { name: string; command: string; args?: readonly string[]; env?: Readonly<Record<string, string>> }
  /** 「先问再做」模式（伪无头审批）。开了就把 ASK_FIRST_PROMPT 附进系统提示，
   *  让模型在动手前先说明并等回复 —— 不装 hook、不阻塞进程。
   *  与 skipApprovalHook 是两条独立的路：那条管硬拦截，这条管软约定。 */
  askFirst?: boolean
  roleContract?: string
  /** 角色的能力意图 + 原始逃生口。由 `shared/roleBinding.ts` 的 `bindRole` 翻成各家参数。
   *
   *  ⚠️ **和 roleContract 有一条关键区别：它回溯时也要拼。**
   *  契约走系统提示，而 `--resume` 不重放系统提示，加了也是白加；
   *  能力边界是 **CLI 层的强制规则**，每次启动都重新生效 ——
   *  恢复会话时不拼，等于把护栏卸了。（这条结论来自终端那条路，
   *  原 `CanvasAgentBar.buildClaudeCmd`，文件 2026-12-15 已删，结论抄在03a「已删除的终端命令条」。）
   *
   *  三个 CLI 能力不对等，各自的落法见 `bindRole`：
   *    · Claude —— `--disallowedTools`，支持工具名与通配
   *    · Codex  —— `--disable` 关内置能力、`-s read-only` 挡写、按 server 名整个关掉
   *    · omp    —— `--tools` 是**白名单**，与这里的黑名单语义相反，要做减法 */
  roleBounds?: RoleBounds
  /** 本机实际配置的 MCP server 名（Codex 用：名字不存在会拒绝启动，下发前按它过滤；
   *  通配 → server 名的降级匹配也靠它）。由 session.ts 起会话时算好。 */
  knownMcpServers?: string[]
  /** Codex 的配置目录（`CODEX_HOME` 或 `~/.codex`）。角色 `imageGen:false` 摘系统 skill
   *  要拼它的绝对路径（见 `roleBinding.ts` 的 `BindingContext.codexHome`）——同
   *  `knownMcpServers` 一个理由：adapter 是纯函数不读环境，得由 session.ts 起会话时算好传入；
   *  拿不到就摘不掉 skill，档位退回 degraded。 */
  codexHome?: string
  /** 阶段三第三项：Claude 上 `caps.write=false` 的第二道闸——一份 `--settings` 文件的
   *  绝对路径，里面附了一条 PreToolUse hook（matcher `Bash`），跑
   *  `resources/agent-hooks/eas-write-guard.mjs` 按命令模式识别 Bash 里的写操作并 deny。
   *
   *  补的是哪个逃生口：`--disallowedTools Write Edit NotebookEdit` 挡住了模型的内置写
   *  工具，但挡不住 Bash——只要 `caps.shell` 没有一起禁掉，模型仍能开终端跑
   *  `echo x > file` / `sed -i` / `rm` 之类的命令改文件。这份 `--settings` 就是补那个洞。
   *
   *  由 `session.ts` 的 `ensureWriteGuardSettings()` 在起会话时算好（同 `knownMcpServers` /
   *  `codexHome` 一个理由：adapter 是纯函数，不该自己决定写不写文件；且它要落进
   *  `SessionRecord` 并被 `effectiveOpts` 带过 restart——Claude 每次 restart 都要重新拼
   *  `--settings`，丢了这个字段等于第二道闸从第二条消息起悄悄消失）。
   *  undefined = 不附这条 `--settings`（角色没勾 `write:false`，或 `shell:false` 已经把
   *  Bash 整个挡掉、这道闸没有意义）。 */
  writeGuardSettings?: string
  /** skill「自动发现」开关（main/skillLibrary/exposure.ts）：这次会话要对模型隐藏的 skill。
   *  **起会话时算一次、落进 SessionRecord**，由 `effectiveOpts` 带过 restart —— 与 writeGuardSettings
   *  同一个理由：Claude/Codex 每次 restart 都重拼参数，丢了等于从第二条消息起开关失效。
   *  Claude 用名字（`skillOverrides`），Codex 用 SKILL.md 路径（`skills.config`）。空/缺省 = 不拼任何参数。 */
  hiddenSkillNames?: string[]
  hiddenSkillPaths?: string[]
  /** 新建这次会话时选的场景包 id（Phase 1 的 scenarioDefaultPacks/readCustomPacks 用的同一个 id 空间）。
   *  每次真正起会话（`agentChat:start`）都读一次、据它解析出隐藏名单，结果落进
   *  `SessionRecord.hiddenSkillNames`/`hiddenSkillPaths`，由 `effectiveOpts` 带过**进程内** restart——
   *  所以这个字段本身不需要再额外进 `SessionRecord`/`effectiveOpts`（那样反而多一份要同步的状态）。
   *  **但它要在 pane 这一层落盘**（`canvas.json`，见 `layout.ts` 的 `pane.scenarioPackId` 注释，
   *  2026-11-13 终审 Important#1）：App 真退出重启是另一条路——画布从 `canvas.json` 重建 pane，
   *  不落盘的话重建出来的 pane 没有这个字段，下一条消息起会话时又会被解析成「没选包」，
   *  范围限定悄悄消失、AI 悄悄拿回全部技能，界面无提示。这里说的「不需要持久化」只指
   *  `SessionRecord` 这一层，不是指 pane/canvas.json 这一层——两层各自的持久化理由不一样，
   *  别混着读。 */
  scenarioPackId?: string
  /** 持续执行 P0：无人值守类会话（定时任务 / 团队成员 / 助理）关掉 Codex 原生 goal（`-c features.goals=false`）。见 main/agentChat/goalPolicy.ts */
  codexGoalsOff?: boolean
  /** Claude 这次 spawn 实际要附的那一份 `--settings` 路径（写守卫 ∪ skillOverrides 合并后的文件）。
   *  **spawn 时现算，不进 SessionRecord**；缺省时 adapter 退回 `writeGuardSettings`。
   *  两份必须合成一份：实测传两次 `--settings` 是后者整份替换前者（2026-09-30 探针）。 */
  claudeSettings?: string
  /** 角色卡 id（协同板按它显示角色名；契约与边界另有字段） */
  roleId?: string
  /** 起会话那一刻的协同板文本（已按 clipForPrompt 截断）。**只在 spawn 时附进系统提示**，
   *  会话中途变化不推送 —— 三家 CLI 都没有中途注入系统提示的通道，契约要求改文件前先 board_read。 */
  boardText?: string
  /** 起会话时附进系统提示的「角色文档」指针段（章程 + 台账路径，**只有指针不含全文** ——
   *  全文注入违反托管区纪律，见 shared/roleDocs.ts 的 roleDocsPrompt）。
   *  与 boardText 一样只在 spawn 时附；restart 由 effectiveOpts 带上。 */
  roleDocs?: string
}

/** `roleBounds` 的 IPC 清洗。**它直接决定安全边界，所以不猜、不修补、不部分接受。**
 *  params 来自 `unknown`（渲染进程可以传任何东西）。三条规矩：不是对象当没给；
 *  清单混进非字符串整条丢（不做「过滤掉坏元素、留下好的」那种部分接受——
 *  调用方会以为限制生效了，实际上少了几条，而没有任何报错）；空的当没有。caps 只认 `false`。
 *
 *  放在 shared 而不是 session.ts：这里零依赖、进得了 `node --test`，而 session.ts 拖着 electron。 */
export function safeRoleBounds(raw: unknown): RoleBounds | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const r = raw as { caps?: unknown; raw?: unknown }
  const list = (v: unknown): string[] | undefined => {
    if (!Array.isArray(v) || !v.length) return undefined
    return v.every((x) => typeof x === 'string' && x) ? (v as string[]) : undefined
  }
  // `raw` 逃生口的条目被 bindRole 原样拼进 CLI 参数（见 roleBinding.ts 的 raw.* 分支）——
  // 一个 `-` 开头的条目不是「一个要 deny 的名字」，是一个新的 flag：`raw.claude.deny`
  // 里混进一条 `--foo` 会变成 `--disallowedTools Bash --foo`，被 CLI 解析成我们没打算
  // 传的选项。这里丢弃这类条目；过滤完空了就当没给这条（不做「静默变成半份限制」的部分接受）。
  const rawList = (v: unknown): string[] | undefined => {
    const l = list(v)
    if (!l) return undefined
    const filtered = l.filter((x) => !x.startsWith('-'))
    return filtered.length ? filtered : undefined
  }
  const out: RoleBounds = {}
  if (r.caps && typeof r.caps === 'object' && !Array.isArray(r.caps)) {
    const c = r.caps as Record<string, unknown>
    const caps: RoleCaps = {}
    if (c.requireLocalReadOnly === true) { caps.requireLocalReadOnly = true; caps.write = false }
    if (c.write === false) caps.write = false
    if (c.shell === false) caps.shell = false
    if (c.imageGen === false) caps.imageGen = false
    const m = (c.mcp ?? {}) as Record<string, unknown>
    const denyServers = list(m.denyServers)
    const denyTools = list(m.denyTools)
    if (denyServers || denyTools) caps.mcp = { ...(denyServers ? { denyServers } : {}), ...(denyTools ? { denyTools } : {}) }
    if (Object.keys(caps).length) out.caps = caps
  }
  if (r.raw && typeof r.raw === 'object' && !Array.isArray(r.raw)) {
    const x = r.raw as Record<string, Record<string, unknown> | undefined>
    const rawOut: RoleRaw = {}
    const cd = rawList(x.claude?.deny)
    const xd = rawList(x.codex?.disable)
    const od = rawList(x.omp?.removeTools)
    if (cd) rawOut.claude = { deny: cd }
    if (xd) rawOut.codex = { disable: xd }
    if (od) rawOut.omp = { removeTools: od }
    if (Object.keys(rawOut).length) out.raw = rawOut
  }
  return out.caps || out.raw ? out : undefined
}

/** 把一个 CLI 的原生输出行翻译成 ChatEvent 的最小契约。claudeEvents.ts / codexEvents.ts
 *  各自的 ClaudeTranslator / CodexTranslator 接口与这个结构完全一致（结构类型，不需要
 *  显式声明实现关系），这里单独声明一份只是为了给 CliAdapter.createTranslator 一个
 *  与 CLI 无关的返回类型名字。 */
export interface ChatEventTranslator {
  /** 喂一行原始 stdout。返回 0~N 个中间事件；任何解析失败都返回空数组，绝不抛。 */
  push(line: string): ChatEvent[]
  /** 本轮已出现、还没 tool_result 的 tool_use：id → {工具原名, 流里的 input}（目前只有 Claude 的翻译器实现；首启 B 期任务 5 的审批工具拿它核对请求真不真） */
  openToolUses?(): ReadonlyMap<string, { name: string; input: unknown }>
  /** 清空上面那张未结表（起新进程 / 一轮结束 / 会话结束时调） */
  resetOpenToolUses?(): void
}

export interface CliAdapter {
  id: string
  displayName: string
  capabilities: CliCapabilities
  /** 这台机器上能不能用。
   *  `host` 是**可选参数**：随包分发的 CLI 用它算绝对路径，走 PATH 探测的忽略。
   *  TS 允许实现签名少一个形参，所以 claude.ts / codex.ts 的 `detect()` 不用改。
   *  **实现里 `host` 为空时必须返回 false 而不是抛** —— `adapters.test.ts` 会无参调用它。 */
  detect(host?: HostPaths): Promise<boolean>
  /** 这个 CLI 走哪种传输。不声明 = 现状：stdout 逐行喂 `createTranslator()` 的翻译器、
   *  stdin 写 CLI 自己的 wire format。`'acp'` = 双向 JSON-RPC，进程与收发由独立的
   *  transport 负责，**不经过 `feed()` 与 `writeStdin()`**。
   *
   *  **这是能力位，不是 CLI 名字** —— 调用点判的是这个字段，不是 `id === 'omp'`。 */
  transport?: 'acp'
  /** 怎么算「配好了、能开始对话」。不声明按 `'cli-login'` 处理（= 现状：`cliAuth` 那套
   *  探测 CLI 自己的登录态）。`'provider-key'` = 要先选模型服务商、填一把 key，
   *  界面走独立的设置面板，**不能进 `CliLoginPanel`**（那条路只认 claude / codex）。
   *
   *  判据一律写成 `!== 'provider-key'` 走老路 —— 缺省即老行为，新字段不改任何现状。
   *
   *  `'acp'` = 通用 ACP agent（ACP 通用化 P2b 任务 3a，`adapters/acp.ts`）：登录走 ACP 自己的 `authenticate` / 登录终端，
   *  状态在 `CliInfo.acp.authState`，**也不进 `CliLoginPanel`**。只有开关 `experimentalAcpAgents` 开着且已放出的才会出现。 */
  auth?: 'cli-login' | 'provider-key' | 'acp'
  /** 随软件一起分发、不用用户自己装。真值时 `installCmd` 没有意义，
   *  而且**默认选择要避开它**：随包的 CLI `available` 恒真，让它排在前面会把
   *  「只装了 Claude 的老用户」的每个新会话都换掉。 */
  bundled?: true
  /** 额度从哪来。不声明 = 现状（Claude 走直连接口、Codex 读它自己的日志）。 */
  quotaSource?: 'omp-usage'
  /** 原始输出行里每轮用量回执的格式。不声明 = 宿主不从原始行记 Bot 每轮用量（现状：Codex / omp）。
   *  `'claude-result'` = Claude stream-json 的 result 行（`total_cost_usd` 是进程累计值）+ assistant 行的模型 + api_retry，
   *  由 `projectBot/conversationUsage.ts` 的 `createNativeClaudeReceipts` 解析；session.ts 的 `feed` 判这个字段，不判 CLI 名字。 */
  usageReceipts?: 'claude-result'
  probeModels?: (host?: HostPaths, options?: { force?: boolean; /** 非默认账号要带的 env（CODEX_HOME / CLAUDE_CONFIG_DIR）：Codex 的可用模型按账号不同，必须用这个对话的账号去问 */ accountEnv?: Record<string, string> }) => Promise<ChatModelOption[] | undefined>
  /** 探到「空清单」算不算确切答案。默认不算（空下拉和没下拉对用户是一回事，退到缓存 / 兜底）；
   *  omp 算：`omp models ls --json` 回 `{"models":[]}` = 一个厂商都没连（探到了、一个都没有），
   *  声明它界面才分得清「没连任何厂商」（ready + 空）和「读取失败」（error）。 */
  emptyProbeIsAnswer?: boolean
  /** 拼装启动这个 CLI 的命令行。进程由 session.ts 统一 spawn。
   *  stdin 必填（不给可选，是怕下一个 CLI 接入时又忘记声明）——每个 CLI 怎么用 stdin
   *  是它自己的怪癖，adapter 知道，下游不该替它记：
   *  'pipe'   = stdin 是活跃通道，spawn 后要保持打开、持续往里写（Claude 用它送
   *             --input-format stream-json 的逐行消息）；
   *  'ignore' = 必须让 stdin 直接关闭/接 /dev/null，不能留给下游"不管"。
   *             实测 Codex `exec` 不给会卡死在 `Reading additional input from stdin...`。 */
  buildArgs(opts: StartOpts): { bin: string; args: string[]; stdin: 'pipe' | 'ignore' }
  /** 这个 CLI 的原生输出行怎么翻译成 ChatEvent——只有 adapter 自己知道自己的 wire
   *  format，下游（session.ts）不该按 CLI id 分支去挑用哪个翻译器（2026-08-14 全分支
   *  评审 I6 第 1 点：Ruling 10 给 stdin 立的原则逐字适用——adapter 知道自己怎么工作，
   *  不靠下游记住每个 CLI 的怪癖。每次调用返回一个新的、带独立内部状态的实例——节流/
   *  去重这类状态是每个会话各自的，不能跨会话共享一个翻译器）。 */
  createTranslator(): ChatEventTranslator
  /** 逐次审批要不要装 Claude Code 风格的 PreToolUse hook 文件（<cwd>/.claude/settings.json，
   *  见 session.ts 的 installApprovalHook）。**与 capabilities.approval 是两件不同的事**：
   *  capabilities.approval 非空只代表"这个 CLI 有细粒度审批能力"，不代表"实现方式是装
   *  这个 hook 文件"（2026-08-14 全分支评审 I6 第 2 点：把这两者混成一个布尔，是 C1 那个
   *  Critical 的根——以后 Codex app-server 落地会声明 approval:['exec']，但它的审批握手
   *  走自己的协议，不该被这个字段之外的任何判断误当成"要装 Claude 的 hook"）。
   *  没有这个字段 = 不装任何 hook。 */
  approvalHook?: 'claude-pretooluse'
  /** 会话跑起来之后怎么改模型 / effort。
   *
   *  `'slash'` = 这个 CLI 认 `/model x`、`/effort x` 这类会话内命令，往 stdin 一写
   *  就换，**不用重启进程、不丢上下文**。2026-08-17 实测确认 Claude 在 headless
   *  （`-p --input-format stream-json`）下同样吃这套：发 `/model haiku` 之后 CLI 会
   *  重推一个 init 事件、里面的 model 就是新值，下一条消息真的用新模型跑。
   *
   *  不声明 = 只能重启带启动参数（Codex 的 `exec` 是一次性的，压根没有会话内命令）。
   *
   *  `'acp-config'` = 走 ACP 的 `session/set_config_option`（请求/响应，不用静默期、
   *  不用猜回执）。**改完要就地回写 `SessionRecord.model / effort`** —— 与 slash 那条
   *  路同一个坑：不回写的话，空闲回收后 restart 会悄悄退回旧模型，而界面还显示着新的。
   *
   *  **这是能力声明，不是 CLI 名字**——调用点判的是这个字段，不是 `id === 'claude'`。 */
  paramChange?: 'slash' | 'acp-config'
}

// ── session.ts 的 IPC 面用到的形状（Task 8）。放共享文件是因为 preload 和主进程
//    两边都要用同一份，和 StartOpts/ChatEvent 一样的理由。 ──────────────────────

/** agentChat:start 的入参：StartOpts 的字段（cwd/model/effort/resumeId/sandbox）
 *  再加上要跑哪个 CLI 和第一条消息。message 必填——Codex 的 exec 需要它作为启动时的
 *  位置参数，没法留到"启动后再补"（不像 Claude 能后写 stdin）。 */
/** 起会话不收 cloudPreferred：只认 cloudMachine（机器 id，主进程核过存在 / 没停用 / 已同意才记，cloudPreferred 由它推出）。 */
export interface AgentChatStartParams extends Omit<StartOpts, 'addDirs' | 'cloudGuidance' | 'cloudMentioned' | 'cloudPreferred'> {
  /** Personal draft only: missing inherits the template; empty suppresses only its optional instruction segment. */
  sessionRoleContract?: string
  /** 对话存档名（画布节点的 chatId ?? 节点 id）。主进程据它认「这段对话现在归哪家 agent」（shared/agentRuns.ts） */
  historyKey?: string
  /** Stable personal chat identity, verified by main (not capability authority). */
  personalRoleHistoryKey?: string
  /** Restore only the host's signed/evidenced start snapshot for this resume identity; never accept a renderer contract here. */
  personalRoleRestore?: true
  cli: string
  /** 首条消息从哪发的（首启 B 期）：只认 desk（电脑前用户亲手发）/ phone / assistant，缺省与其余一律按 host；有 owner 时主进程按 owner。漏标 = 安全问题，拿不准别传 */
  origin?: 'desk' | 'phone' | 'assistant'
  /** 多账号：用哪个账号起（不带 / 'default' = 默认账号）。主进程按登记表算 CLAUDE_CONFIG_DIR / CODEX_HOME，不信渲染层传别的东西；个人助理会话忽略它（一律默认账号） */
  accountId?: string
  message: string
  /** 首条消息在界面上显示的样子（主进程按会话记一份给手机看，见 main/agentChat/chatView.ts）。不进 CLI */
  display?: { text: string; seq?: number; images?: string[]; files?: { name: string; kind: string; size: number }[] }
  /** 对话输入框暂存附件用的 key = **画布节点 id**（`nodeRef.split('|')[1] || leafId`）。不是 chatId（点「新对话」会变）、
   *  不是 leafId（每次重启都重新生成）。渲染层自报，主进程用 isSafeAttachKey 校验后只当目录名用，落进 SessionRecord.attachKey */
  attachKey?: string
  /** 团队派生的会话在这里自报身份。**不放进 StartOpts** —— StartOpts 是「这个进程
   *  怎么起」（cwd/model/sandbox…，effectiveOpts 会拿它重算 buildArgs），而身份不影响
   *  进程怎么跑，它只是记在会话上的元数据。混进去会让 restart 路径去关心一件与它无关
   *  的事。
   *
   *  ⚠️ **`roleId` 看着像身份，却放进了 StartOpts**（见上面那个字段），这里说清为什么，
   *  免得下次有人照这段注释把它挪走。
   *
   *  **不是因为 buildArgs 要读它** —— 查过了，到今天为止没有任何 adapter 的 buildArgs
   *  碰 `roleId`，角色对启动参数的影响全走 `roleContract`（系统提示）和 `roleBounds`
   *  （能力边界）那两个字段。它在 StartOpts 里是为了搭 `effectiveOpts` 那趟车：
   *  协同板按 `roleId` 查角色名，而 Codex 每条消息都会 restart，不带过去的话板上这条
   *  会话就从第二条消息起退回 CLI 名（同 knownMcpServers / codexHome 那几条的理由）。
   *
   *  `owner`/`role` 不需要这趟车：它们只是协作看板上的标签，restart 路径一个都不读。 */
  owner?: 'team' | 'schedule' | 'assistant' | 'bot'
  /** 定时任务的一次运行 id（`<任务id>-<时刻>`）。**只有 owner:'schedule' 才有**；主进程凭它把会话事件交给调度引擎，
   *  引擎里没有这个 runId 的一律忽略（渲染层自报，不当凭据）。同 owner/role，不进 StartOpts。 */
  scheduleRunId?: string
  /** 个人助理会话的「无痕」：这段对话没有记忆工具也不带记忆索引。只在 owner:'assistant' 时收，严格布尔。同 owner，不进 StartOpts。 */
  assistantIncognito?: boolean
  /** 个人助理这段对话的存档名（pane.assistantChatKey，形如 asst-xxxx）。只在 owner:'assistant' 时收，主进程按 safeHistoryKey 白名单重新校验。
   *  它是「这段对话」跨进程 / 跨重启不变的身份（会话 id 每轮 / 每次重启都会换）：外部内容标记等按它落盘。不进 StartOpts。 */
  assistantChatKey?: string
  /** 个人助理：发送那一刻正文里 `@标签` 解析出的点名项（渲染层自报，主进程重新清洗，见 shared/assistantMention.ts sanitizeMentionRefs）。
   *  只在 owner:'assistant' 时收：主进程据此登记短码 / 授权，并在发给 CLI 的原文末尾拼点名块 */
  mentions?: MentionRef[]
  role?: string
  /** 团队成员的上下级身份（只有 owner:'team' 才收）。同 owner/role，不进 StartOpts。
   *  渲染层自报，**主进程一律重新清洗**（main/agentChat/teamIdentity.ts）：
   *  batchId 只收 `b-<数字>`；parentId 必须是同一窗口里还在的、本身不是成员的会话；
   *  depth 不收，由主进程按 parentId 现算。终端里调 team_spawn（没有发起会话）时 parentId 留空。 */
  batchId?: string
  parentId?: string
  /** 派给这个成员的活（只有 owner:'team' 且有 parentId 才收）：主进程据此在消息账本里记 assign（P2）。来自渲染层，主进程按字段校验 */
  teamAssign?: { goal: string; task: string; accept?: string }
  pluginIds?: string[]
  /** 旧版单个插件字段，主进程用 pluginIdsOf() 归一；新代码只传 pluginIds */
  pluginId?: string
}

/** 事件推送用的**单一常驻频道**（不是 `agentChat:event:<sessionId>` 那种按会话动态命名的）。
 *  2026-08-17 全分支最终评审 C1：动态频道要求「先拿到 sessionId、再挂监听」，而主进程的
 *  `agentChat:start` handler 在 `return` 之前就已经同步推完了首批事件（deliverMessage →
 *  restartAndDeliver → handleEvent）——事件先到、频道上一个监听器都没有，Electron 的
 *  send/on 不缓冲，直接丢弃。评审用隔离 Electron 探针实测过这个窗口：同步推的组
 *  30 条只捕获到 1 条。丢掉的正好是「本次会话没有审批保护」那条硬验收 notice。
 *
 *  改成常驻单频道之后，preload 在**模块加载期**（远早于任何 invoke）就把唯一的监听器挂上，
 *  按 payload 里的 sessionId 路由：有订阅者就直接投递，没有就先缓冲、等 onEvent 来取。
 *  「订阅之前的事件」结构上不可能丢，不再依赖任何时序假设。
 *
 *  **别把它改回按 sessionId 命名的动态频道**——那等于把正确性重新建立在
 *  「用户手速不够快」「spawn 一定比 IPC reply 慢」这类没有保证的假设上。 */
export const AGENT_CHAT_EVENT_CHANNEL = 'agentChat:event'
/** 协作看板与「协作」页的会话快照推送（main/agentChat/briefPush.ts）。同上是**固定频道**，推的是这个窗口的整份 SessionBrief[]；
 *  preload 在模块加载期挂监听、只留最新一份（替代原来渲染层每 2 秒 listSessions 轮询） */
export const AGENT_CHAT_BRIEFS_CHANNEL = 'agentChat:briefs'

/** 常驻频道上的信封：事件本体 + 它属于哪个会话（动态频道时代这个信息由频道名承载）。 */
export interface AgentChatEventEnvelope {
  sessionId: string
  event: ChatEvent
}

/** ok 分支的 `charterCreated`：这次 start **首次**生成了角色章程时带上它的项目内相对路径
 *  （`docs/roles/<roleId>.md`），渲染层据此提示用户去填边界段；章程已存在时没有这个字段。 */
export type AgentChatStartResult =
  | { ok: true; sessionId: string; charterCreated?: string }
  | { ok: false; error: string; personalRoleRestoreBlocked?: true; cloudRefused?: CloudErrorCode }

/** `cloudRefused`：这一轮是云执行拒掉的（固定错误码）。error 是给人看的整句、别的来源还可能带内部信息——要分清来源就认这个标记，别比对文案。 */
export type AgentChatSendResult = { ok: true } | { ok: false; error: string; cloudRefused?: CloudErrorCode }

/** 队列行文字只给前这么多（主进程 userQueue.ts 截；主进程截之前已先剥掉引用展开段，见 refBlock.ts） */
export const QUEUE_ROW_TEXT = 120
/** 共用队列的一份快照（queue.status 事件 / readUserQueue）。text 只给前 QUEUE_ROW_TEXT 字、附件只给个数（主进程 userQueue.ts 的 QueueView 是它的别名） */
export interface QueueViewWire {
  items: { id: number; ref?: string; text: string; images: number; files: number; origin: 'desk' | 'phone' | 'assistant' | 'island'; kind: 'message' | 'cardAnswer' | 'retry' }[]
  paused: boolean
  interrupting: boolean
  /** 队首被待答卡挡着（非回应、没点仍然发送） */
  holdForCard: boolean
  /** 暂停着、但队首是回应且它照样会发（R9）：界面据此说「回应照常发出」，别让人为了发回应去点继续、把后面的一起放了。
   *  这条回应自己被拒收 / fatal 放回引起的暂停不带（它要等继续） */
  headAnswerSends?: true
}
/** `agentChat:enqueue` 的回包：released = 空闲时当场直接投递了；position = 排进去之后的位置（从 1 起，直接投递为 0）。
 *  ok:false = 会话不在 / 消息为空 / 直接投递被同步拒收（不留在队列里，输入框放回草稿） */
/** 失败时 error = 给用户看的那句（主进程按界面语言写好）；reason = 机读码，目前只有排满了（queue-full，P1b 尾巴 T2：两端一起 30 条）——
 *  界面据它把那一条画成会自己消失的黄条（字已放回输入框，等前面的发完再排就行），其余失败照旧是红条 */
export type EnqueueResult = { ok: true; id: number; released: boolean; position: number } | { ok: false; error: string; reason?: 'queue-full' }

/** `agentChat:attachPlugin` / `agentChat:detachPlugin` 的回包（P2 插件操作队列，spec 7.4）：永远是操作之后的整份列表 + rev，
 *  渲染层只认不小于已有的 rev（乱序到达的旧回包被丢弃）。results 逐个 id 说明结果；reason 取值与 main/agentChat/pluginAttach.ts 的 AttachVerdict 同步
 *  （'already' 算成功，调用方照样 ok:true）；reason 'none' = 会话不在了 / 没传有效 id。 */
export interface PluginListReply {
  ok: boolean
  pluginIds: string[]
  rev: number
  results: { id: string; ok: boolean; reason?: 'ok' | 'already' | 'team' | 'unavailable' | 'cli' | 'mid-session' | 'role' }[]
  reason?: 'none'
}

/** 「AI 会话审批」PreToolUse hook 在某个项目（cwd）下的安装状态。
 *  与 shared/types.ts 的 HookStatus（"提交即复盘"钩子，全局装在 ~/.claude 或 ~/.codex 一份）
 *  是两回事——这条 hook 是按项目装进 <cwd>/.claude/settings.json 的，所以状态也按 cwd 查，
 *  不是全局唯一一份（2026-08-14 全分支评审 C1 ③：对齐既有 hook:status 的形状）。 */
export interface AgentApprovalHookStatus {
  installed: boolean
  /** 装了，但命令路径对不上（换过安装位置）或落在了错误的 matcher 分组——需要重装 */
  outdated: boolean
  /** 写到哪个文件了——界面要如实告诉用户我们动了他哪份配置 */
  configPath: string
}

// ── B 的 Task 0：渲染层查询「有哪些 CLI 可用、各自会什么」的形状（agentChat:listClis）。
//    CliAdapter 本身只活在主进程（listAdapters()/getAdapter() 在 adapters/index.ts），
//    渲染层够不着——detect/buildArgs/createTranslator 这些函数字段也没法结构化克隆过 IPC。
//    这里补一份能安全跨 IPC 传的精简形状，只留 UI 真正要用的四个字段。 ─────────────────

/** agentChat:listClis 的返回元素：一个 CLI 的身份 + 可用性 + 能力声明。
 *  capabilities 原样来自对应 CliAdapter.capabilities——UI 靠它决定渲染哪些控件
 *  （有没有模型选择、有没有 effort、要不要显示沙箱级别），是"加第三个 CLI 时 UI 一行
 *  不改"这条机制的输入。 */
export interface CliInfo {
  id: string
  displayName: string
  /** 这台机器上装了没有。**false 不等于「不显示」** —— 用户第一次打开软件时
   *  本来就一个都没装，那时候更需要看见「有哪些可选」。渲染层按它决定
   *  「正常可点」还是「置灰 + 一键安装」，不是拿它做过滤。 */
  available: boolean
  /**
   * 能不能被 Eas-Term 直接驱动跑会话（面 6）。
   *
   * **和 available 是两件事**：available=false 是「装上就能用」，
   * chatSupported=false 是「装了也不能用在这儿」：headless 只打印最终消息、
   * 没有流式和工具事件的 CLI 写不出 adapter，但在终端里仍能用上全部 MCP 能力。
   * 两者混成一个布尔的话，用户会照着提示去装一个装了也选不了的东西。
   */
  chatSupported: boolean
  /** 没装时给的一句安装命令（预填进终端，**不代跑**）。已装的为 undefined。 */
  installCmd?: string
  /** chatSupported=false 时，一句话说明它能用在哪 */
  scopeNote?: string
  capabilities: CliCapabilities
  /** 原样透传 CliAdapter.approvalHook——**UI 判断"审批那一块该不该出现"唯一正确的依据**
   *  （2026-08-17 全分支最终评审 I2/I3）。
   *
   *  在这个字段存在之前，渲染层只能拿 `capabilities.approval.length > 0` 当替身，
   *  而主进程真正的判据是 `adapter.approvalHook === 'claude-pretooluse'`。今天两个
   *  adapter 恰好在这两个判据上重合，所以看不出来；第三个 CLI 一接进来就分叉：
   *  - I3：UI 弹「要不要装审批钩子」的卡片 → 用户点「不装」→ 主进程那个分支从不进入
   *    → 既不装、也不推 notice，用户以为自己拒绝了什么，实际什么都没发生；
   *  - I2：工具栏那个「审批保护 已开启/未开启」chip 与「卸载」按钮本来无条件渲染，
   *    在 Codex 节点上显示的是 **Claude** 的 hook 状态（Codex 走 exec --json、approval
   *    是空数组、根本没有逐次审批，权限由沙箱决定——工具栏另一侧同时还在显示沙箱级别，
   *    两条信息互相矛盾），点那个「卸载」删掉的也是 Claude 的 hook。
   *
   *  **这是能力声明，不是 CLI 名字**——UI 判 `approvalHook === 'claude-pretooluse'`
   *  不违反"UI 不许按 CLI 名字分支"这条硬约束，判 `id === 'claude'` 才违反。 */
  approvalHook?: CliAdapter['approvalHook']
  /** 原样透传 `CliAdapter.auth`。**渲染层判断「这个 CLI 该走哪条配置链路」唯一正确的依据。**
   *
   *  理由与上面 approvalHook 那条逐字相同：主进程那边的判据是 adapter 上的能力位，
   *  而渲染层手上只有 CliInfo —— 不透传的话它只能退回按 id 猜，那正是这份约束禁止的事。
   *
   *  **下游一律写成排除式**：`=== 'provider-key'` 走新路、其余一切走老路。
   *  反过来写 `=== 'cli-login'` 对**不声明这个字段的老 adapter 恒假**
   *  （Claude / Codex 都没声明），会把它们的登录预检整个跳过。
   *
   *  **`buildCliList` 一定会把它填成 `'cli-login'`**（有断言钉着），所以运行时
   *  拿到 undefined 是不可能的。类型上仍留可选，是为了不逼既有测试里那些
   *  手写的 CliInfo 字面量跟着改 —— 那批 fixture 与这个字段毫无关系。 */
  auth?: CliAdapter['auth']
  /** 原样透传 `CliAdapter.bundled`。渲染层拿它做**默认选择的排序**：
   *  随包的 CLI `available` 恒真（它就在安装包里，探测必过），让它参与
   *  「取第一个可用的」会把只登了 Claude 的老用户在升级当天全部换掉。
   *  判据是这个能力位，不是 id —— 将来再随包带第二个也照样成立。 */
  bundled?: CliAdapter['bundled']
  /** 原样透传 `CliAdapter.transport`。渲染层今天不用它，
   *  留着是为了让「这个 CLI 是不是走独立传输」在 UI 侧也能按能力位判，而不是按 id。 */
  transport?: CliAdapter['transport']
  /** 通用 ACP agent 才有（`auth: 'acp'` 的那几项，ACP 通用化 P2b 任务 3a）；内置三家**连这个键都没有**（开关关 = 今天，逐项比对钉着） */
  acp?: AcpCliInfo
  /** 只由渲染层填（`pickCli.ts` 的 `switchedOffAgent`）：这个对话原来那家新 agent 现在没打开（试验开关关着 / 还没放出），`listClis()` 里没有它。
   *  它是占位：`available: false`、不带 `acp`，所以不劝装、不起它的进程；列表里又有它时换回列表那一条 */
  off?: true
}

/** `listClis()` 里通用 ACP agent 那一项的附加信息（主进程 `adapters/acp.ts` 的 `acpCliInfoOf` 按声明摆）。
 *  · 没有 `release`：列表里只有已放出的（未验证的走只读目录 `agentChat:acpCatalog`）；
 *  · 不带查用量的命令行（`usage.terminalArgs`）：渲染层不拼命令，只看 `hasUsageCommand`（评审 S12；「在终端里看用量」跟额度段一起做，见 P2c-2 计划「这一期不做」）；
 *  · `askingModes` 只是声明里的模式 id（显示名没有事件来源，评审 S4）；
 *  · `authState`：上次会话里它要不要登录 / 配置（P2b 任务 4，主进程 `acp/acpState.ts` 落在 `acp-state.json`）；没有记录是 `'unknown'`。
 *    它是 `listClis()` 那一刻的快照：下拉、提醒、登录面板现读 `agentChat:acpPeek`（渲染层 `acpAuthProbe.ts`），
 *    只有设置 › AI 助手那一页在还没单独读过它时先拿这份顶着（`assistantRows.ts` 的 `listedProbe`）；
 *  · `isolatedConfig`：它用的是 Eas-Term 单独给的配置目录（声明的 `isolation` 不是 `'none'`）→ 在自己终端里登录的不算数；
 *    `false` = 和终端共用一份（P2c-2 的登录说明按它换文案）；
 *  · `signInOptional`：不登录也能用、登录是为了多出自己账号里的模型 → 选模型的弹层里给一行登录入口（`AddAccountRow.tsx`）。没声明就没有这个键。 */
export interface AcpCliInfo {
  registryId: string
  docsUrl: string
  installed: boolean
  authState: 'unknown' | 'ready' | 'login' | 'setup'
  isolatedConfig: boolean
  credentialStore: 'file' | 'keychain' | 'unknown'
  hasUsageCommand: boolean
  usageUrl?: string
  askingModes: readonly string[]
  signInOptional?: true
}

/** 只读目录 `agentChat:acpCatalog` 的一项（给 P2c-2 设置页「更多 agent」）：开关关 → 空表；开 → 声明表里全部，含未验证的。
 *  首启确认前回替身 `{ entries: [], unchecked: true }`（`FIRST_RUN_QUIET`，不起 which）。 */
export interface AcpCatalogEntry {
  id: string
  displayName: string
  docsUrl: string
  release: 'released' | 'unverified'
  installed: boolean
}

/** 只握手的预检 `agentChat:acpPrecheck(cliId, { force? })` 的结论（ACP 通用化 P2b 任务 5，主进程 `acp/precheck.ts`；给 P2c-2 的「检测 / 重新检测」）。
 *  · ok：握手做完 → 'ready'；会话那一步要登录 → 'login'、要配置（goose 缺 provider 这类）→ 'setup'（D17 的「待登录 / 待配置」分得出）。
 *    `methods` = 对方 initialize 报的登录方式（界面样子，同 `auth.required` 的，不带任何变量与值）；
 *  · 不 ok：'disabled'（开关 experimentalAcpAgents 关着）、'unverified'（不在已放出名单，含内置三家与不认识的 id）、
 *    'not-installed'（沿 PATH 没找到它的程序）、'failed'（握手出错、进程半路退出、20 秒没握完；`message` 是给人看的一行）、
 *    'cancelled'（半路撤掉：要退出了，或要让位给登录；不算结论，别当失败显示）。
 *  ok 的同一次启动缓存、failed 不当缓存用；`force: true` = 从现在起重新跑一次（已经在跑的那次先等它完）；首启确认前调它会抛错（`FIRST_RUN_GATED`）。 */
export type AcpPrecheckResult =
  | { ok: true; authState: 'ready' | 'login' | 'setup'; methods: AcpAuthMethodView[] }
  | { ok: false; reason: 'not-installed' | 'unverified' | 'disabled' | 'failed' | 'cancelled'; message?: string }

/** 只读状态 `agentChat:acpPeek(cliId)`（P2c-2 任务 1）：**绝不起进程**，界面挂出来时随便调。三级取值：
 *  ① 这次启动检测过、没作废 → 那次的结论（带登录方式，failed 带 `message`）；② 检测过但之后会话报了别的 → 会话报的，`methods: []`；
 *  ③ 没检测过 → 上次启动记下的（acp-state.json），`methods: []`；都没有 → 'unknown'（还没检测过，别当失败）。
 *  `busy`：'checking' = 正在检测 / 排着队，'login' = 正在登录；前面的状态照给，界面别把它当结论换掉。
 *  变了会推 `agentChat:acpAuthChanged { cli }`（preload `onAcpAuthChanged`），收到再来读一次。首启确认前回 'unknown'（`FIRST_RUN_QUIET`）。 */
export type AcpPeekResult = (AcpPrecheckResult | { ok: false; reason: 'unknown' }) & { busy?: 'checking' | 'login' }

/** 登录那几条 IPC（P2c-2 任务 2）没办成时的回包。`error` 是给人看的一句；`reason` 给界面分情况用，没有 = 普通失败，显示 `error` 就行：
 *  · 'no-session'：对话不在了，或不归这个窗口；'not-waiting'：这个对话现在不用登录；
 *  · 'in-progress'：这家正在登录（一家同时只许一处，会话里的与没开对话的共用一把锁），没给终端号；
 *  · 'cancelled'：撤掉了（用户取消、关窗口、退出应用），**不算失败**；
 *  · 'no-method'：这种登录方式现在用不了。没开对话时多半是还没检测过、或上次的结论作废了：先 `acpPrecheck` 再来。 */
export type AcpLoginFailReason = 'no-session' | 'not-waiting' | 'in-progress' | 'cancelled' | 'no-method'
export type AcpLoginFail = { ok: false; error: string; reason?: AcpLoginFailReason }
/** 起登录终端：`ptyId` 拿去挂终端节点 */
export type AcpOpenLoginResult = { ok: true; ptyId: string } | AcpLoginFail
/** 让对方自己开浏览器登录：登录本身有结果就回。没开对话的那条（`acpCliAuthenticate`）回 ok 之后还要收尾几秒、再自己检测一次，**以那次为准**：
 *  等 `agentChat:acpAuthChanged` 再 `acpPeek`，别自己紧接着调 `acpPrecheck` —— 还在收尾，那时回的是登录前的结论。 */
export type AcpAuthenticateResult = { ok: true } | AcpLoginFail
/** 会话这一刻连没连着（`agentChat:acpLink`，P2c-2 任务 5）：connecting = 正在起进程 / 握手；connected = 握手做完了（空闲或在跑一轮）；
 *  off = 进程不在、在等登录、找不到这个会话。只读一眼；之后的变化听事件流（`session.connected`、`auth.required`、致命 `error`） */
export type AcpLinkState = 'connecting' | 'connected' | 'off'

/** 附加给 CLI 的输出格式约定。
 *
 *  **为什么需要**：终端里跑 Claude Code 是看不到 emoji 的（它默认系统提示里有
 *  「除非用户要求否则不用 emoji」），但走 headless 这条路时那条约束没起作用，
 *  回答里会冒出 ✅📁 这类符号。与其在渲染层事后替换（那是在改模型说的话，
 *  而且 ✅/❌ 有时是在表达成败，一刀切会丢信息），不如让它一开始就别输出 ——
 *  跟用户在终端里的体验对齐。
 *
 *  顺带把层级也规范了：对话气泡宽度有限，模型爱用的一级标题 + 分隔线那一套
 *  是写文档的排版，铺在聊天里就是「被切碎」的观感。
 *
 *  **现状（2026-10-07 核对）**：只有 Claude 的 `--append-system-prompt` 会带这段；Codex（`-c instructions=`）
 *  和 omp（`--append-system-prompt=`）今天都不带。旧注释写「Codex 没有等价开关，硬注入就得污染用户消息」，
 *  已被 `-c instructions=` 推翻（codex.ts 在用）。三家是否一致由总纲领方案决定，见
 *  docs/superpowers/plans/2026-10-07-charter-shadow.md。 */
/** 界面是英文时追加的回答语言约定（2026-09-29 英文适配：AI 提示词保持中文，只让 AI 按界面语言回答）。
 *  中文界面返回空串，不改变任何现有行为。起会话时读一次 —— 会话中途切语言要新开对话才生效。
 *  覆盖用户没说话的轮次（后台任务跑完、CLI 自己醒来那一轮）：那时没有用户提问可以参照语言。 */
export function replyLanguagePrompt(): string {
  return currentLangValue() === 'en'
    ? 'The user interface is in English. Always reply in English (including turns you start on your own, e.g. after a background task finishes), unless the user explicitly writes to you in another language.'
    : ''
}

export const OUTPUT_STYLE_PROMPT = [
  '你的回答会显示在一个图形界面的对话气泡里（不是终端），按下面的约定输出：',
  '- 不要使用 emoji。需要表示成败或状态时用文字。',
  '- 标题最多用到三级（###），几句话能说完的回答直接写，不要套标题。',
  '- 不要使用水平分隔线（---）。',
  '- 文件名、路径、命令、标识符用行内代码标记。'
].join('\n')

/** 「先问再做」的系统提示 —— 设置里打开审批保护时附加上去。
 *
 *  **这是伪无头模式**：不装任何 hook、不阻塞任何工具调用，靠的是让模型自己
 *  在动手前把打算说出来、等你回一句。从 CLI 的角度它仍然是完全无头的
 *  （没有交互式权限提示、没有卡住的进程），从你的角度就是一次正常对话。
 *
 *  **和 PreToolUse hook 的取舍，写清楚免得以后有人当成等价替换**：
 *    hook  = 硬拦截。进程真的停在那里等你点，模型绕不过去；代价是要往用户项目里
 *            写 .claude/settings.json，而且每次工具调用都打断一次。
 *    这条  = 软约定。零侵入、体验就是对话；但它是**模型自愿遵守的**，
 *            没有任何机制保证它一定先问。
 *  所以设置里那句话必须如实说明这一点，不能让人以为开了就万无一失。 */
export const ASK_FIRST_PROMPT = [
  '在执行下列操作之前，先用一两句话说明你打算做什么，然后停下等我回复，不要直接动手：',
  '- 运行会改动文件或系统状态的命令',
  '- 创建、修改、删除文件',
  '- 任何不可逆或影响范围超出当前项目的操作',
  '只读的操作（查看文件、搜索、列目录）不用问，直接做。',
  '说明打算时优先用 card_confirm 摆确认卡让我点（没有这个工具就用文字）；我在卡片上点确认，等同于我回复「可以」。',
  '我回复「可以」「继续」或给出具体指示后，再执行。'
].join('\n')

/** 一个会话在协作看板上的一张卡。**只读快照**，不含任何能改状态的东西。
 *
 *  为什么不复用 SessionRecord：那是主进程的内部记录，带着 pending / skipApprovalHook
 *  这些只有 session.ts 关心的字段；面板要的是「谁、在哪、活着吗、多久没动了」。
 *  两者一起演进会让主进程的内部结构泄漏到渲染层。 */
import type { CostTally } from './teamCost'
import type { TeamMessageView, TeamTaskBrief } from './teamProtocol'

export interface SessionBrief {
  id: string
  cli: string
  /** 这个会话累计到此刻的上下文占用等等。**给数据层的口子**，界面今天不读它。
   *  只有报得出这些的 CLI 才有（目前是 omp）；**刻意不含花费** —— 那个在 `tally` 里，
   *  见 shared 的 `SessionStats`。 */
  stats?: SessionStats
  cwd: string
  /** 进程还在不在。false = 被空闲回收或已退出，**但会话记录还在**（下次发消息能续上） */
  alive: boolean
  /** 最后一次有动静的时刻。面板拿它算「多久没动了」——**空闲/卡住**的信号来源。
   *  注意它不能用来算「跑了多久」：每块 stdout 都会续期，对活跃会话恒趋近 0。 */
  lastActiveAt: number
  /** 会话建立的时刻。「在跑」的行显示已运行时长用它，见 SessionRecord.startedAt */
  startedAt: number
  model?: string
  /** 会话的身份，由主进程持有 —— **不要改回从画布节点上取**。
   *  节点可以被关掉而进程还在跑（owner:'team' 的会话就是这么设计的），
   *  从节点取身份会让面板在那一刻失明。见 SessionRecord.owner 那段。 */
  owner?: 'team' | 'schedule' | 'assistant' | 'bot'
  /** 定时任务运行 id，见 AgentChatStartParams.scheduleRunId */
  scheduleRunId?: string
  /** 助理会话是否无痕，见 AgentChatStartParams.assistantIncognito */
  assistantIncognito?: boolean
  /** 助理会话的存档名，见 AgentChatStartParams.assistantChatKey */
  assistantChatKey?: string
  /** 这次会话带的插件（PluginInfo.id，按接入顺序）。**必须记在会话上、不能从节点取** ——
   *  restart 会重算 buildArgs 并重新生成 MCP 配置，那时若拿不到这个值，
   *  重启后的会话就悄悄丢掉了插件的工具（同 owner 那条的理由）。 */
  pluginIds: string[]
  /** = pluginIds[0]，只读输出，给旧脚本（verify-director-route 等） */
  pluginId?: string
  role?: string
  /** 套的角色卡 id（`AgentRole.id`），面板按它显示角色的工具芯片 */
  roleId?: string
  /** 团队任务树用：哪一批、谁派的、第几层（1 = 主对话直接派的）。只有 owner:'team' 才有，见 SessionRecord */
  batchId?: string
  parentId?: string
  depth?: number
  /** 项目 Bot 的主对话：是哪段对话（窗格不在但会话留着时也给）。只用来认人——打开它、把它派出去的人摆在它名下 */
  botKey?: BotConversationKey
  /** 这段对话派出去的队伍此刻怎样（隔一层的也算；成员自己不带）：asking = 有人停下来等用户；moving = 有人在干 / 在排队 / 马上开工；
   *  handling = 没人在干，但有交付正要送给它或它正在处理。不带 = 都没有：它说完了，该用户看了。
   *  项目 Bot 的状态、普通对话「说完了算不算做完」（team/crewWait.ts）都读它，界面别自己从成员状态推 */
  crew?: 'asking' | 'moving' | 'handling'
  /** 这位成员在项目 Bot 那支队伍里（隔一层也算；Bot 的会话已经关了也算）。往下派时一律弹确认卡、写文件的人一律独立工作树 */
  botCrew?: true
  /** 派出这位成员的项目 Bot 会话已经关了、还没有人接手：是哪段对话、那段对话还接不接得回（换了引擎就接不回）、这支队伍还有 n 位没收尾。
   *  面板据此告诉用户「发下一句话就接着管」还是「要另开一段」 */
  leftBy?: BotConversationKey & { cli: string; resumable: boolean; n: number }
  unwatched?: true
  /** 团队成员在排队等名额（本机档位满了，不为它停用户的对话）。有名额空出来按到达顺序自动开工 */
  queued?: boolean
  /** 它在等你：有待审批的操作或待回的征询卡。面板据此把卡片点黄、给「打开对话」（T6c） */
  attention?: boolean
  /** 团队成员的任务状态（上下游协议账本重建出来的，P2）。没走过协议的老成员没有，面板退回按进程状态显示 */
  teamTask?: TeamTaskBrief
  /** 团队成员摆出、还没回应的征询卡（P2 T23）：看板的成员详情与「协作」页里直接渲染、直接答。只给成员 */
  pendingCard?: import('./chatCard').ChatCard
  /** 「先别投递」开着（团队消息卡上那个按钮）：之后的交付先排着。卡片重新挂上来照着它画，别让卡片自己记 */
  inboxHeld?: true
  /** 这一轮还没跑完。区分「干完了」和「卡住了」的唯一信号，见 SessionRecord.busy */
  busy?: boolean
  /** 进程是**怎么**没的：`'ok'` 跑完退出 / `'interrupted'` 中途断了。
   *  `undefined` = 还活着。判据见 SessionRecord.ended —— 面板靠它把
   *  「这轮完了」和「中断了」分开，自动收起也只敢收前者。 */
  ended?: 'ok' | 'interrupted'
  /** **它自己正在往回爬**：被打断了，而且还没试到头，稍后会自动重启并接上上下文。
   *  规则（退避、上限、要不要管）全在主进程的 planRecovery 里算 ——
   *  渲染层只需要知道「还有没有下文」，不该复制一份判据。 */
  recovering?: boolean
  /** 已经自动恢复了几次。面板用它把「第几次」显示出来，让人知道这不是卡着不动。 */
  retries?: number
  /** 这一轮里派过后台任务（Workflow / Task / Agent），还没等到它回来。
   *  见 SessionRecord.bgTask —— 空闲回收靠它把「在等 workflow」和「人走开了」分开。 */
  bgTask?: boolean
  /** 团队成员说完了这一轮，在等自己放在后台的命令（还在跑，或者刚跑完、马上会接着说）：还在做，不是停下来了（teamProtocol.ts 的 memberMoving）。
   *  只给还没交付的，最多算 `BACKGROUND_PATIENCE_MS`。按 CLI 报的列表算（`countsAsOngoing`）；别拿 bgTask 代替：那个是给空闲回收用的宽口径，这一轮叫过子代理就一直立着 */
  waking?: true
  /** 烧了多少。**token 是累加值、costUsd 是会话累计** —— 两者语义相反，
   *  别自己再加一次（实测见 shared/teamCost.ts） */
  tally?: CostTally
  /** 通用 ACP 会话的系统提示送达状态（最近一条 `systemPrompt.state` 事件，ACP 通用化 P2b 任务 4）：主进程记在 `SessionRecord.systemPromptState`，
   *  渲染层重挂载后从这里读回。**只有通用会话、而且收到过才有这个键**；内置三家（Claude / Codex / omp）的 brief 逐字段不变。
   *  取值语义见 `ChatEvent` 的 `systemPrompt.state`（idle / pending 不能当成已生效）；显示在角色面板的送达那一行（`RoleSafetyPanel`） */
  systemPromptState?: Extract<ChatEvent, { k: 'systemPrompt.state' }>['state']
}
export interface PlanHistoryPage { items:{planId?:string;steps?:{stepId:string;title:string}[];title:string;status:'completed'|'terminated'|'archived';done:number;total:number}[]; next:number|null }
export interface PlanCardRef { nodeId?: string; sessionId?: string }
export interface PlanCardStep { stepId: string; title: string; status: 'pending' | 'in_progress' | 'blocked' | 'reported_done'; accepted: boolean }
export interface PlanCardSnapshot { planId: string; title: string; status: 'active'; version: number; steps: PlanCardStep[] }
export type PlanCardResult = { kind: 'empty' | 'unavailable'; error?: string } | { kind: 'active'; card: PlanCardSnapshot }
export interface PlanCardAcceptInput extends PlanCardRef { planId: string; stepId: string; accepted: boolean; expectedVersion: number }
export interface PlanCardStopInput extends PlanCardRef { planId: string; expectedVersion: number }
export type PlanCardStopResult =
  | { kind: 'terminated' }
  | { kind: 'stopped-unpersisted' | 'stop-unconfirmed' | 'unavailable'; error: string }
