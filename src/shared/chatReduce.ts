import { editPaths, shellPaths } from './editReceipts.ts'
import type { SentRef } from './sentRef.ts'
import { isReviewDraftEvent, reduceReviewDraftEvent, mergeReviewDraftSnapshot, type ReviewDraftSnapshot } from './roomReviewDraft.ts'
import { safeChatImages, chatImageName, MAX_HISTORY_IMAGE_CHARS, type ChatImage } from './chatImages.ts'
import { isReplyTurn } from './replyTurns.ts'
import { sanitizeMemoryUsed, type MemoryUsed } from './memoryUsed.ts'
import { RULES_NOTES_PER_TURN, sanitizeRulesNote, type RulesSyncNote } from './rulesSync.ts'
// 事件归约器：把内核送来的 ChatEvent 流，累积成界面直接能渲染的 ChatView。
// **纯逻辑，不引 React / DOM。** 有状态（一次会话内的轮次要累积），所以是工厂函数
// 返回 { push, view }，不是纯函数——但状态只活在闭包里，上层组件只管把事件喂进来、
// 把 view() 的结果渲染出来，不再摸原始事件。后面所有 UI 组件的正确性都靠这一层保证。
//
// 三条硬约束（背后是实测教训，不是设计偏好，改这个文件前先看 task-1-brief.md）：
// ① 失败项常驻可见——visibleExecs 折叠时也不能把失败项挤出三行窗口。实测过模型在
//    Write 被拒之后仍说「已创建完成」，失败被埋掉，用户看到的就是一句谎话加一片安静。
// ② error 事件一条都不能丢，全部进 notices（不分 fatal）——这是「hook 装不上时告知
//    而非阻断」这条裁定的全部说服力所在，归约器丢了它，界面就没得显示。
// ③ text.delta 现在**有**生产者了（claudeEvents 的 stream_event 分支，2026-08-17）。
//    它跟 text.done 讲的是同一段话：delta 一个字一个字来，done 最后给完整版。
//    所以 done 必须**覆盖** delta 攒出来的那个轮次，不能再 push 一个——否则同一段话
//    在界面上出现两次。这是这个文件里最容易改错的一条。

import { nextSeq } from './historyArchive.ts'
// 两处界面文案（chat.reduce.*）：主进程与渲染层都用当前界面语言的 tm（i18nStore 切语言时同步 setCurrentLang）
import { tm as tr } from './i18n/current.ts'
import type { AcpAuthMethodView, BackgroundTask, ChatEvent, Usage, CliCapabilities, ChatToolInfo, ChatResource, ExecKind } from './agentChat.ts'
import { countsAsOngoing } from './agentChat.ts'
import type { TurnFailure } from './turnFailure.ts'
import type { SentFile } from './attachments.ts'
import type { ChatCard } from './chatCard.ts'
import type { TurnOutput } from './turnOutput.ts'
import type { TeamMessageView } from './teamProtocol.ts'
import { addOutput, CREATED_CAP } from './turnOutputOps.ts'
import { headCut } from './textCut.ts'
import type { WaitSpan } from './execTrace.ts'
import { clearApprovals, enqueueApproval, headApproval, settleApproval, type ApprovalQueue } from './approvalQueue.ts'

export interface ExecItem {
  /** Compact paths from completed native edit / shell-diff events, never shell source or diff bodies. */
  writePaths?: string[]
  observedPaths?: string[]
  roomTaskPrivate?: true
  imageNotice?: string
  execId: string
  label: string
  detail: string
  kind?: ExecKind
  state: 'running' | 'ok' | 'failed'
  output?: string
  tool?: ChatToolInfo
  resources?: ChatResource[]
  images?: ChatImage[]
  /** 开始 / 结束的时刻（主进程出口盖的，execTrace.ts）。2026-12-22 之前的对话没有：界面不显示用时，不许拿别的时间顶 */
  at?: number
  end?: number
  /** ACP 自己报的类别，给 execAction 认动作 */
  hint?: import('./execAction').ExecHint
  /** 子代理里面跑的 */
  inner?: true
  /** 终端命令事后对比出的改动（exec.changes）；有它卡片就画红绿 diff */
  changes?: string
}

export interface Turn {
  /** Real dispatch records for this specific conversation/round. */
  dispatches?: import('./shelfCrew').DispatchRecord[]
  /** Verified host gateway IDs; never inferred from tool labels. */
  usedPluginIds?: string[]
  /** 这一轮宿主拼进消息的记忆（统一记忆第一期，turn.memory 事件）：只有真写出去了才有。随历史落盘 */
  memoryUsed?: MemoryUsed[]
  /** 这一轮改的规范带去了哪（rules.sync 事件）。随历史落盘 */
  rulesSync?: RulesSyncNote[]
  imageNotice?: string
  returnedImages?: ChatImage[]
  /** Exact unstarted payload, retained only for explicit draft recovery. */
  unsentText?: string
  /** **这一轮失败了**（2026-10-07）。不是一条普通助手消息：渲染成失败卡片（一句原因 + 换模型 /
   *  重试），随历史落盘，重开对话还看得到。来源是带 `failure` 的致命 error 事件。 */
  failure?: TurnFailure
  role: 'user' | 'assistant'
  text: string
  execs: ExecItem[]
  /** 这一段里等用户点审批的几段时间（execTrace.ts）。随历史落盘 */
  waits?: WaitSpan[]
  /** 这一段回答开始的时刻（第一个字或第一次调用）。协作块收工后停在哪一段后面按它认（crewPlacement.ts）；旧对话没有。随历史落盘 */
  at?: number
  /** 这一段工具收口的时刻：下一段文字开始，或这一轮结束 */
  closedAt?: number
  /** 这一轮里 AI 摆出的征询卡 / 展示卡（2026-10-14，shared/chatCard.ts）。随历史落盘，重开对话还在、已回应的显示结果。 */
  cards?: ChatCard[]
  /** 这一轮 AI 放进画板的文件（2026-10-14）：回复末尾汇成一个产出物图标，点开弹窗直达节点。随历史落盘 */
  outputs?: TurnOutput[]
  /** 这一轮改过的已有报告 / 图片 / 视频（2026-11-24，turn.modified）：回复末尾「本次修改」。随历史落盘 */
  modified?: TurnOutput[]
  /** 这一轮里命令 / 脚本新生成的文件（2026-12-10，随 turn.modified 来）：只给工作栏「资产」，回复末尾不列。只存路径。编辑工具新建的不在这里，读归档时从 execs 推 */
  created?: TurnOutput[]
  /** 用户这条消息里引用的文件 / 技能 / 插件…（2026-11-24）：气泡据此画芯片、复制带源数据。图片 / 长文本 / 辞典走正文的展开段。随历史落盘 */
  refs?: SentRef[]
  /** 稳定序号（2026-09-14 完整归档）：产生时分配，磁盘并集按它去重。旧档读回来时由主进程补。 */
  seq?: number
  /**
   * **这条不是对话，是一条分隔标记**：「上下文在这里被压缩了」。
   *
   * 没有做成第三种 role，是因为 role 那个联合类型被界面各处的
   * `role === 'user'` / `=== 'assistant'` 分支读着，加一个成员会让每处都多出
   * 一条「两边都不是」的死分支，而它们的默认行为是渲染成一个空气泡。
   * 用一个可选字段 + 渲染时提前返回，改动面小得多，语义也更直白：
   * **它不是谁说的话，它是时间轴上的一道线。**
   */
  compact?: {
    /** null = 不知道是自动还是手动（stream 里多数时候不带这个信息） */
    trigger: 'auto' | 'manual' | null
    preTokens: number
    postTokens: number
    /** 这一刀砍掉了界面上多少轮 */
    droppedTurns: number
  }
  /**
   * **这条不是谁说的话，是宿主投进来的团队消息**（协作面板 P2）：成员的交付 / 求助 / 失败送到上级，
   * 上级的退回 / 追加送到成员。做法同上面的 compact —— 可选字段 + 渲染时提前返回，role 固定 'assistant'、text 为空，
   * 不进「上一条用户消息」之类的推断。界面按 view 本地化画成团队消息卡；发给 AI 的中文原文不在这里。
   */
  team?: TeamMessageView
  /** 这条消息带的图。**只有用户轮次会有** —— 归约器从不产出它（它连 user 轮次都不产出，
   *  见文件头），是渲染层合并用户消息时带进来的。
   *  发给 CLI 的始终是磁盘路径（agent 认那个），这里存的是缩略图，只为界面预览。 */
  images?: { path: string; url: string }[]
  /** 这条用户消息带的非图片文件（元数据）。只有用户轮次会有，同 images 的来历 */
  files?: SentFile[]
}

export interface ApprovalPending {
  approvalId: string
  kind: 'exec' | 'patch' | 'tool'
  title: string
  detail: string
  cwd: string
  /** 能不能给「这段对话里改文件都不用再问」（任务 5 由 approvalRegistry 产出）。不给 = 不出第三颗按钮 */
  canPersist?: boolean
  /** 「查看详情」里给的原文（命令全文）。不给就退回 detail */
  fullText?: string
}

export interface Notice {
  id: string
  text: string
  fatal: boolean
  /** 这条 notice 一模一样地发生过几次。**去重不是丢弃**：Claude 每次 restart 都会重推
   *  同一条（拒绝装 hook / hook 装不上），Codex 每条消息一个新进程、退出码非零就再推一条
   *  同样的 fatal——修复前这些会一条条堆进工具栏，而工具栏是 flex-shrink:0、对话区是
   *  flex:1;min-height:0，notices 涨多少对话区就被挤掉多少（2026-08-17 全分支最终评审
   *  I5：在画布上一个 300px 高的节点里，七八条就基本看不见对话了）。
   *  合并成一条 + 计数，既守住"{k:'error',fatal:false} 必须显示"这条硬约束，
   *  又不让重复内容占版面。 */
  count: number
  /** 错误类别，原样来自事件（见 shared/agentChat.ts 的 ChatEvent）。
   *  'auth' 那条界面上要摆**登录**入口、'setup' 那条摆**设置**入口，都不是只显示一行字。
   *  **界面按这个分支，不要去匹配 text 里的中文。**
   *  取值与来源见 shared/agentChat.ts 的 ChatEvent.error.kind（这里是它的镜像，
   *  两边要一起改 —— 少放宽一边，`kind: e.kind` 那行当场 TS2322）。 */
  kind?: 'auth' | 'setup'
  /** 只对上一条消息成立的话（「刚才那条消息没发出去」）：下一个 turn.start 就收掉。原样来自事件 */
  untilNextTurn?: true
}

/** notices 数组的条数上限。**版面不被挤掉这件事已经由 CSS 负责**（.ac-notices 有
 *  max-height + overflow-y:auto），这个上限纯粹是内存与列表长度的兜底：去重之后
 *  真正"互不相同"的 notice 极难攒到这个数（两个高频重复源都会被折叠成一条）。
 *  满了丢最旧的一条。 */
export const MAX_NOTICES = 8

/**
 * 内存里最多留多少轮。**这道闸之前是敞开的** —— 落盘那侧早就有 MAX_TURNS=40
 * （history.ts），但内存里一条都不丢，一个跑了一天的对话节点会把整场对话
 * 连同每一条命令的完整输出全揣在内存里。
 *
 * 取 60 而不是 40：**显示的必须不少于存下来的**，否则「重开之后反而看到更多」
 * 会显得像个 bug。留 20 轮余量，重开前后看到的内容是连续的。
 */
export const MAX_LIVE_TURNS = 60

/**
 * 内存里单条命令输出留多少字符。落盘那侧是 1200（只为回看「跑过什么、成没成」），
 * 内存这侧宽松得多 —— 界面上那个展开框是真要给人读的。
 *
 * 但不能无上限：一次 `npm test` 或一次 build 的输出几十万字，**事件源头一处都没截**
 * （claudeEvents 那两个 slice 截的是命令的**标签**，不是输出）。
 * 20000 字约等于 300 行，超出这个量的日志没人会在气泡里读完，该去终端重跑。
 */
export const MAX_LIVE_OUTPUT = 20_000

/** 复制一份扁平串：V8 的 slice 出来的串拽着原串，原始几十万字的输出才放得掉（同 main/agentChat/chatView.ts 的 capEvent；内容逐字不变，含落单的代理项）。只对真截出来的串用 */
const cut = (s: string): string => JSON.parse(JSON.stringify(s)) as string

/** 订阅额度窗口的现状。**没有「用了百分之多少」** —— CLI 那条事件里就没有这个字段
 *  （实测样本见 shared/agentChat.ts 的 quota 事件说明）。所以界面只报窗口和重置时间，
 *  不编进度百分比。 */
export interface Quota {
  window: string
  status: string
  resetsAt?: number
  /** 已用比例 0~1。**不是每个窗口都有**（实测五小时没带、七天带了），
   *  拿不到就别显示进度——同 contextRatio 那条原则 */
  utilization?: number
}

export interface ChatView {
  roomReviewDrafts?: ReviewDraftSnapshot
  plan: { planId: string; done: number; total: number; currentTitle: string; version: number } | null
  retry: { attempt: 1 | 2 | 3 | 4 | 5; max: 5 } | null
  /** 持续执行 P2：自动继续状态（autoContinue.status；没收到过 = 缺省，视图逐字不变） */
  autoContinue?: { on: boolean; rounds: number; max: number; reason?: string }
  /** 进程被回收过、这次发消息正在冷启动接上（session.resuming，2026-10-20 档位 P3）：忙碌提示换成「正在接上之前的对话…」。
   *  只在为真时出现（没有这件事的视图逐字不变，isolationBaseline 的快照照旧） */
  resuming?: true
  /** 对方正忙它自己起的那一段、这条消息在等它空下来（agent.busy，2026-12-16）：忙碌提示换成「在忙后台的活，忙完就发送…」。
   *  只在为真时出现（同 resuming） */
  agentBusy?: true
  /** 已接插件的整份状态（P2，spec 7.1）：按接入顺序，主进程整份覆盖；没收到过事件 = []。缺失 / 停用 / 撞名 / 配置无效各自带 status */
  plugins: import('./chatPlugin').ChatPluginState[]
  /** 插件列表版本：新形状的 plugin.status 带 rev，只认不小于已有的（乱序到达的旧事件丢弃）；没收到过 = -1 */
  pluginRev: number
  /** 宿主网关报的「正在被调用」的插件 id（plugin.call，排序去重）；一轮结束 / 致命错误清空。
   *  没有调用在进行时**不出这个键**：既有事件归约出的视图逐字不变（isolationBaseline 快照钉着） */
  pluginCalls?: string[]
  /** omp 会话的笔纵工具状态（只有 omp 会发）：standby = 按需载入、还没用到；attached = 已载入 */
  bizone?: 'standby' | 'attached'
  /** CLI **自己报告**的当前模型（session.ready 带的那个）。
   *  发 /model 切换之后 CLI 会重推一次 init，这个值跟着变 —— 所以界面显示的是
   *  「它实际在用什么」，不是「我们以为选了什么」。拿不到就是 null（别猜）。 */
  model: string | null
  /** Claude **自己报**的权限模式（session.ready 的 permissionMode、permission.mode 更新），原样；setHere = acceptEdits 是本对话审批卡设的（主进程标，见 permissionModeMark.ts）。
   *  审批卡据此说一行真值（首启 B 期任务 7）。没报过 = 不出这个键（既有视图逐字不变） */
  permissionMode?: { mode: string; setHere?: true }
  /** 这段对话在等用户登录 / 先配置（ACP 通用化 P2c-2 任务 3）：`auth.required` 写、最近一次为准，`auth.cleared` 去掉。登录面板读它。
   *  **没有就整个键都不出**（内置三家永不出，既有视图逐字不变）。与 busy 无关：要登录时那一轮已经收尾，不转圈 */
  authNeed?: { need: 'login' | 'setup'; methods: AcpAuthMethodView[]; message?: string }
  /** 宿主首发或更新的模型 / 强度选择。与 CLI 报的实际 model 分开；可能只更新一项。 */
  paramsPick?: { n: number; model?: string; effort?: string }
  /** 各个额度窗口的最新状态，按 window 去重（五小时和周是两条，各自更新）。
   *  空数组 = 这个 CLI 没报过额度（Codex 就不报） */
  quotas: Quota[]
  turns: Turn[]
  /** 排队的审批卡里最前面那张（队列见 approvalQueue.ts）；没有 = null */
  pending: ApprovalPending | null
  /** pending 是这一批里的第几张 / 共几张。只在 pending 非空时出现 */
  pendingPos?: { index: number; total: number }
  notices: Notice[]
  usage: Usage | null
  costUsd?: number
  dispatch?: {queued:boolean;position:number|null;generation:number;network?:{offline:boolean;intervalMs:number}}
  busy: boolean
  /** CLI 报的还在后台跑的任务（如 run_in_background 的 shell）。**不并进 busy** ——
   *  busy 决定发送键是不是「停下这一轮」，后台跑着时用户仍可以继续聊；
   *  它只管界面别在这段时间说「完成」。 */
  background: BackgroundTask[]
  /** 累计「从 turns 头部删掉了多少轮」。**与 Turn.compact.droppedTurns 不是一回事** ——
   * 那个是「这一刀砍了多少」，这个是整场会话累计的头部偏移。
   *
   * 裁剪与压缩都用 `turns.splice(0, N)` 从**头部**删，于是所有「按绝对下标记的位置」
   * 都会偏移 —— 用户自己发的消息就是这么记的（见 userMessages.ts 的 beforeTurnCount）。
   * 把偏移量暴露出来，渲染层才能把它减回去。
   *
   * **压缩时 unshift 的那个分隔标记会抵掉 1**：它在头部新增一个元素，
   * 后面所有轮次因此往后挪一格，等价于「少删了一轮」。 */
  trimmedFromHead?: number
  /** CLI **在会话建立时报的**能选哪些模型 / 强度档。`undefined` = 它没报过。
   *
   *  为什么不是直接用 `CliInfo.capabilities`：那份是写死在 adapter 里的**静态**清单，
   *  对 Claude / Codex 够用，但装不下「换个 provider 整份模型都不一样」那种 ——
   *  而那件事只有会话真的建立起来之后才知道。工具栏拿到它就覆盖静态清单，
   *  判据是「报过没有」，不是 CLI 的名字。 */
  capabilities?: Pick<CliCapabilities, 'models' | 'effortLevels' | 'modelCatalog'> & {
    /** 对方在这个会话里自己报的斜杠命令。没报过就没有这个键（内置三家永远没有） */
    nativeSlash?: { name: string; description: string; from: 'agent' }[]
  }
}

/** 对方报的命令清单：同名（不分大小写，和菜单的搜索一个口径）只留第一条，没写说明的归一成空串 */
function agentCommands(list: { name: string; description?: string }[]): { name: string; description: string; from: 'agent' }[] {
  const seen = new Set<string>()
  return list.flatMap(({ name, description }) => {
    const key = name.toLowerCase()
    if (seen.has(key)) return []
    seen.add(key)
    return [{ name, description: description ?? '', from: 'agent' as const }]
  })
}

/** 这条后台任务算不算「对话还在继续」：判据挪到 shared/agentChat.ts（2026-10-21 主进程记手机那一轮也要用同一份），这里转出去给老调用方 */
export { countsAsOngoing }

export function createChatReducer(opts: { maxTurns?: number } = {}): { push(e: ChatEvent): void; view(): ChatView; mergeRoomReviewDrafts(snapshot: ReviewDraftSnapshot): void; clearRoomReviewDrafts(): void } {
  let roomReviewDrafts: ReviewDraftSnapshot | undefined
  const maxTurns = opts.maxTurns ?? MAX_LIVE_TURNS
  const turns: Turn[] = []
  const acceptImages = (value: unknown, owner: { imageNotice?: string }): ChatImage[] => {
    let chars = turns.reduce((n,t)=>n+(t.returnedImages??[]).reduce((a,im)=>a+im.url.length,0)
      +t.execs.reduce((a,e)=>a+(e.images??[]).reduce((b,im)=>b+im.url.length,0),0),0)
    return safeChatImages(value).filter(im=>{
      if (chatImageName(im)) return true
      if (chars+im.url.length>MAX_HISTORY_IMAGE_CHARS) {
        owner.imageNotice=tr('chat.reduce.imagesFull')
        return false
      }
      chars+=im.url.length
      return true
    })
  }
  const notices: Notice[] = []
  let dispatch:ChatView['dispatch']
  let background: BackgroundTask[] = []
  /** 审批卡排队（首启 B 期任务 4）：同一轮可能连着来几张，后一张不再顶掉前一张；一轮结束、致命错误清空 */
  let approvals: ApprovalQueue = { items: [] }
  let usage: Usage | null = null
  let retry: ChatView['retry'] = null
  let autoContinue: ChatView['autoContinue']
  let resuming = false
  let agentBusy = false
  let plan: ChatView['plan'] = null
  let costUsd: number | undefined
  let noticeSeq = 0
  /** CLI 在会话建立时报的能力（能选哪些模型 / 强度档）。
   *  `null` = 它没报过 —— 那就用 adapter 的静态清单，判据是「有没有报过」，不是 CLI 名字。
   *  按字段更新；列表字段整份替换，缺省字段保留，避免模型探测覆盖独立的强度能力。 */
  let plugins: ChatView['plugins'] = []
  let pluginRev = -1
  /** plugin.call 进行中的调用：callId → 插件 id（同一插件可以同时有几个调用在跑）。不认识的 callId 发来的结束直接忽略——
   *  用户点停后旧调用的结束可能晚到，按 callId 认就不会把下一轮同一插件的新调用一起熄掉 */
  const pluginCallsInFlight = new Map<string, string>()
  let bizone: ChatView['bizone']
  let capabilities: ChatView['capabilities'] = undefined
  // busy 的第二支：「收到过 exec.start 但还没 turn.done」。独立于「execs 里还有没有
  // running 项」，是因为一个 exec 全部跑完之后、turn.done 到达之前，agent 仍可能继续
  // 说话或再发起下一个 exec——这段真空期界面也该显示忙碌，不能因为暂时没有 running
  // 项就提前收起 spinner。
  let sawExecStartSinceTurnDone = false
  /** 「这一轮开始了、还没结束」。**turn.start 起，turn.done 止。**
   *
   *  它补的是 busy 原来漏掉的那一段。实测（2026-08-17 探针，真跑 Claude）：
   *    3ms 消息投递 → 2523ms session.ready → **6814ms 第一个 text.delta**
   *  中间 4 秒多既没有 running 的 exec、也没收到过 exec.start，busy 两支判据都不成立，
   *  界面上的「处理中…」消失后彻底静止 —— 用户报的断档就是这一段。
   *
   *  **起点一度是 session.ready，那是错的**：那个事件只在起会话/restart 时才有，
   *  普通 send 不产生它 —— 于是第二条消息之后 turnActive 永远为假，同一个洞换个
   *  地方复现。现在由会话层在投递消息时推的 turn.start 驱动，每一轮都精确。 */
  const pendingGatewayIds = new Set<string>()
  let turnActive = false
  let model: string | null = null
  let permissionMode: ChatView['permissionMode'] = undefined
  let authNeed: ChatView['authNeed'] = undefined
  let paramsPick: ChatView['paramsPick'] = undefined
  const quotas: Quota[] = []
  /** 正在流式接收的那个轮次。**同一段文字会来两遍** —— 先是若干 text.delta 增量，
   *  最后 assistant 事件再给一份完整的 text.done。留着这个引用，done 到达时才知道
   *  该「覆盖刚才攒的那个轮次」而不是「再 push 一个新轮次」（否则同一段话显示两次）。 */
  let streamingTurn: Turn | null = null
  /** 本轮刚放下的那张失败卡（不致命、后面跟 turn.done 的那种）。`message.unsent` 只挂它，不认上一轮遗留的 */
  let freshFailure: Turn | null = null

  /** exec.start 只复用本请求的 assistant 尾段；新请求工具先行或手机用户轮次后须另起段。
   *
   *  **「尾段」必须是普通的助手回答（isReplyTurn），不能只看 role**：压缩线 / 团队消息卡 / 失败卡的 role 也是 assistant，
   *  但界面走各自的组件，不画工具、文件链接、图片 —— 东西挂上去就看不见，征询卡挂在压缩线上更是直接丢。
   *  正常流程里它们后面紧跟 turn.start（上一行那条规矩挡着），碰不到；没有这道保护的两条路（2026-11-26 用测试复现）：
   *    · 失败之后不经 turn.start 又来了事件（团队成员被自动恢复：session.recoverInterrupted → restartAndDeliver 不发 turn.start）
   *    · 恢复的会话第一次请求就自动压缩：归约器里一轮都没有，压缩线成了唯一一轮，之后的工具全挂在它身上 */
  let previousRequestTail: Turn | undefined
  function ensureAssistantTurn(): Turn {
    const last = turns[turns.length - 1]
    if (last && isReplyTurn(last) && last !== previousRequestTail) return last
    const created: Turn = { role: 'assistant', text: '', execs: [], seq: nextSeq() }
    turns.push(created)
    return created
  }

  /** 审批比它的那条工具先到（还没有能挂的轮次）时先放着，工具开始时一起挂上 */
  let earlyWaits: WaitSpan[] = []
  /** 工具段收口：只记第一次。没带时刻（旧事件、测试）就不记 */
  function closeSegment(at: number | undefined): void {
    const last = turns[turns.length - 1]
    if (at !== undefined && last && isReplyTurn(last) && last !== previousRequestTail && last.execs.length && last.closedAt === undefined) last.closedAt = at
  }
  function settleWaits(at: number | undefined, id?: string): void {
    if (at === undefined) return
    for (const w of [...earlyWaits, ...turns.slice(-8).flatMap((t) => t.waits ?? [])]) if (w.end === undefined && (id === undefined || w.id === id)) w.end = Math.max(w.at, at)
  }

  /**
   * 内存裁剪。**只从头上砍，末尾一律不动。**
   *
   * 为什么这样就够：`streamingTurn` 和还在 running 的 exec **只可能落在最新那一轮**
   * —— 流式轮次每轮结束时清空，running 的 exec 也在 turn.done 那里被收成 failed
   * （见那个 case 里为「中断」写的那段）。而从头上砍、保留末尾 MAX_LIVE_TURNS 轮，
   * 最新那一轮永远在保留区里。
   *
   * 下面那两个判断因此是**冗余的防护**，不是当前会触发的分支：留着是因为
   * `exec.done` 按 execId 在全部 turns 里找，哪天有人把裁剪改激进了（比如按字节砍、
   * 或者从中间砍），被砍掉的轮次会让结果落不回去，界面上留一个永远转不完的圈 ——
   * 那种 bug 极难查。**代价是两次数组扫描，值。**
   */
  let trimmedFromHead = 0

  function trimTurns(): void {
    if (turns.length <= maxTurns) return
    let drop = turns.length - maxTurns
    let i = 0
    while (i < drop) {
      const t = turns[i]
      if (t === streamingTurn || t.execs.some((x) => x.state === 'running')) break
      i++
    }
    if (i > 0) {
      turns.splice(0, i)
      trimmedFromHead += i
    }
  }

  function push(e: ChatEvent): void {
    if (isReviewDraftEvent(e)) { roomReviewDrafts = reduceReviewDraftEvent(roomReviewDrafts, e); return }
    // **每轮结束时收一次内存。** 挂在 turn.done 而不是每次 push：
    // 那一刻既没有流式轮次、running exec 也多半收完了，砍得最干净；
    // 而且一轮里可能有几十个 text.delta，每个都跑一遍裁剪纯属浪费。
    if (e.k === 'turn.done') trimTurns()
    // 一轮开始。放在 switch 之前而不是加一个 case：它只是给 turnActive 打个标，
    // 不产生任何视图内容，走 default 忽略仍然是对的。
    if(e.k==='dispatch.status'&&e.generation>=(dispatch?.generation??0))dispatch={queued:e.queued,position:e.position,generation:e.generation,network:e.network}
    if (e.k === 'turn.start') {
      pendingGatewayIds.clear()
      turnActive = true
      retry = null
      for (let i = notices.length - 1; i >= 0; i--) if (notices[i].untilNextTurn) notices.splice(i, 1)
      // 新请求尚未产出文字时，工具不能借用上一请求的尾段。
      previousRequestTail = turns[turns.length - 1]
    }
    // CLI 报的当前模型。/model 切换后它会重推 init，这里跟着更新 —— 不自己记选择。
    if (e.k === 'session.ready') model = e.model || null
    // Claude 报的权限模式（首启 B 期任务 7）：原样记；setHere 只照主进程标的（不带 = 不是本卡设的）。没报模式的 ready（Codex / omp / 旧版本）不动它
    if (e.k === 'session.ready' && e.permissionMode) permissionMode = { mode: e.permissionMode, ...(e.permissionModeSetHere ? { setHere: true as const } : {}) }
    if (e.k === 'permission.mode') permissionMode = { mode: e.mode, ...(e.setHere ? { setHere: true as const } : {}) }
    // 同一轮重连不会再发 turn.start；真正恢复输出/执行时就撤下恢复提示。
    // session.ready 只说明线程握手，不能当成请求已恢复；busy 生命周期不变。
    if (((e.k === 'text.delta' || e.k === 'text.done') && e.text.length > 0) ||
        e.k === 'exec.start' || e.k === 'exec.done') { retry = null; resuming = false; agentBusy = false }
    // 冷启动接上（session.resuming 紧跟 turn.start 到）：出字 / 开始执行（上一句）、这一轮结束、致命错误时撤
    if (e.k === 'session.resuming') resuming = true
    if (e.k === 'turn.done' || (e.k === 'error' && e.fatal)) resuming = false
    // 对方在忙它自己那一段、这条在等（agent.busy）：它收下了（开始思考 / 出字 / 执行，上一句）、新的一轮、这条还给用户、这一轮结束、致命错误时撤
    if (e.k === 'agent.busy') agentBusy = true
    if (e.k === 'thinking' || e.k === 'turn.start' || e.k === 'message.unsent' || e.k === 'turn.done' || (e.k === 'error' && e.fatal)) agentBusy = false
    // 一轮结束（含打断）、致命错误：挂着的审批主进程那边都按拒绝敲定了（任务 5），卡片队列跟着清空，不等一张张 resolved 回来
    if (e.k === 'turn.done' || (e.k === 'error' && e.fatal)) approvals = clearApprovals(approvals)
    // 额度：同一个窗口只留最新一条（就地更新，不堆历史——界面只关心"现在怎么样"）
    if (e.k === 'quota') {
      const i = quotas.findIndex((q) => q.window === e.window)
      const next = {
        window: e.window,
        status: e.status,
        resetsAt: e.resetsAt,
        utilization: e.utilization
      }
      if (i >= 0) quotas[i] = next
      else quotas.push(next)
    }
    if (e.k === 'background.tasks') background = e.tasks.filter(countsAsOngoing).map((t) => ({ ...t }))
    switch (e.k) {
      case 'plan.progress': {
        plan = e.plan
        break
      }
      case 'autoContinue.status': {
        autoContinue = { on: e.on, rounds: e.rounds, max: e.max, ...(e.reason ? { reason: e.reason } : {}) }
        break
      }
      case 'retry.status': {
        retry = { attempt: e.attempt, max: e.max }
        break
      }
      case 'images': {
        const turn = ensureAssistantTurn()
        if(e.imageNotice)turn.imageNotice=e.imageNotice
        const combined = [...(turn.returnedImages ?? []), ...e.images]
        turn.returnedImages = []
        turn.returnedImages = acceptImages(combined, turn)
        break
      }
      case 'text.delta': {
        // 流式增量：攒进当前正在流的轮次，没有就开一个。
        // 空串在翻译器那层就被挡掉了，这里到达的一定有内容。
        if (!streamingTurn) {
          closeSegment(e.at)
          streamingTurn = { role: 'assistant', text: '', execs: [], seq: nextSeq(), ...(e.at !== undefined ? { at: e.at } : {}) }
          turns.push(streamingTurn)
        }
        streamingTurn.text += e.text
        break
      }
      case 'text.done': {
        // **同一段文字 delta 已经攒过一遍**（带 --include-partial-messages 时），
        // 这里要覆盖那个轮次，不能再 push —— 否则用户看到同一段话出现两次。
        // 覆盖而不是「保留 delta 攒的」：done 是权威版本，delta 可能因为丢包/截断不全。
        // execs 留着：工具调用可能在文字中间挂到了这个轮次上。
        if (streamingTurn) {
          streamingTurn.text = e.text
          streamingTurn = null
        } else {
          closeSegment(e.at)
          turns.push({ role: 'assistant', text: e.text, execs: [], seq: nextSeq(), ...(e.at !== undefined ? { at: e.at } : {}) })
        }
        break
      }
      case 'exec.start': {
        const turn = ensureAssistantTurn()
        delete turn.closedAt // 收口之后同一段又接着干
        if (earlyWaits.length) { turn.waits = [...(turn.waits ?? []), ...earlyWaits]; earlyWaits = [] }
        turn.execs.push({ execId: e.execId, label: e.label, detail: e.detail, state: 'running', ...(e.at !== undefined ? { at: e.at } : {}), ...(e.hint ? { hint: e.hint } : {}), ...(e.inner ? { inner: true as const } : {}), ...(e.roomTaskPrivate === true ? { roomTaskPrivate: true as const } : {}), ...(e.kind ? { kind: e.kind } : {}), ...(e.tool ? { tool: e.tool } : {}) })
        sawExecStartSinceTurnDone = true
        break
      }
      case 'exec.done': {
        // 按 execId 全局查找（不只查最后一个轮次）——找不到就忽略，不抛。
        let item: ExecItem | undefined
        for (const t of turns) {
          item = t.execs.find((x) => x.execId === e.execId)
          if (item) break
        }
        if (!item) break
        item.state = e.ok ? 'ok' : 'failed'
        if (e.at !== undefined && item.at !== undefined) item.end = Math.max(item.at, e.at)
        if (e.roomTaskPrivate === true) item.roomTaskPrivate = true
        if (e.tool) item.tool = e.tool
        if (e.kind) item.kind = e.kind
        if(e.imageNotice)item.imageNotice=e.imageNotice
        if (e.images) {
          item.images = []
          item.images = acceptImages(e.images, item)
        }
        if (e.resources) item.resources = e.resources.slice(0, 50)
        // 完成时才知道标签的（Codex web_search）在这儿补上
        if (e.label) item.label = e.label
        // 完成时才拿得到可解析 diff 的 detail（omp 的 edit）
        if (e.detail) item.detail = e.detail
        if (item.kind === 'edit' && e.ok && !item.roomTaskPrivate) {
          const paths = editPaths({ ...item, output:e.output }).filter(p=>p.length<=1024).slice(0,128)
          if (paths.length) item.writePaths = paths
        }
        // **进内存就截。** 源头一处都没截（见 MAX_LIVE_OUTPUT 的说明），
        // 不在这里挡的话一次 build 的日志会整份留在内存里直到关掉这个节点。
        // 用 headCut：切点落在一对表情中间就少取一个码元——这段输出会原样进手机的 execDetail 回包（终审 F4 / R39）。
        item.output =
          e.output.length > MAX_LIVE_OUTPUT
            ? cut(headCut(e.output, MAX_LIVE_OUTPUT)) +
              tr('chat.reduce.truncatedRerun', { n: e.output.length })
            : e.output
        break
      }
      case 'turn.dispatch': {
        const t = ensureAssistantTurn()
        if (!t.dispatches?.some(b=>b.id===e.dispatch.id)) (t.dispatches??=[]).push(e.dispatch)
        break
      }
      case 'turn.memory': {
        const used = sanitizeMemoryUsed(e.used)
        if (!used.length) break
        // 暖进程里插话（steer）同一请求会再来一次：并进本请求里已经记着的那一段，按 slug 去重（先到的在前），封顶照 sanitizeMemoryUsed。
        // 请求边界按 previousRequestTail（turn.start 时记的上一请求尾段）判——电脑端没有 user 轮（只有手机路径推 user.message），只认 user 会并进上一请求
        let had: Turn | undefined
        const stop = previousRequestTail ? turns.indexOf(previousRequestTail) : -1
        if (!previousRequestTail || stop >= 0) {
          for (let i = turns.length - 1; i > stop && turns[i].role !== 'user'; i--) if (turns[i].memoryUsed?.length) { had = turns[i]; break }
        }
        if (had) { const prev = had.memoryUsed!; had.memoryUsed = sanitizeMemoryUsed([...prev, ...used.filter((u) => !prev.some((x) => x.slug === u.slug))]) }
        else ensureAssistantTurn().memoryUsed = used
        break
      }
      case 'turn.output': {
        // 挂在当前 assistant 轮；同一文件再放进来只刷新节点（addOutput 去重）
        const t = ensureAssistantTurn()
        t.outputs = addOutput(t.outputs, e.output)
        break
      }
      case 'turn.modified': {
        const t = turns.find((x) => x.execs.some((i) => i.execId === e.execId))
        if (t) for (const f of e.files) t.modified = addOutput(t.modified, f)
        if (t) for (const f of e.created ?? []) t.created = addOutput(t.created, f, CREATED_CAP)
        break
      }
      case 'rules.sync': {
        for (const raw of e.notes) {
          const note = sanitizeRulesNote(raw)
          if (!note) continue
          const old = turns.find((x) => x.rulesSync?.some((n) => n.id === note.id))
          if (old) { old.rulesSync = old.rulesSync!.map((n) => (n.id === note.id ? note : n)); continue }
          const t = turns.find((x) => x.execs.some((i) => i.execId === e.execId))
          if (t) t.rulesSync = [...(t.rulesSync ?? []), note].slice(0, RULES_NOTES_PER_TURN)
        }
        break
      }
      case 'card.show': {
        // 卡挂在当前 assistant 轮上；按 id 去重（事件重放 / 重连不会摆两张）
        if (turns.some((t) => t.cards?.some((c) => c.id === e.card.id))) break
        const t = ensureAssistantTurn()
        ;(t.cards ??= []).push({ ...e.card })
        break
      }
      case 'card.status': {
        // 过期只落在还在等回应的卡上；回应（answered / cancelled）同理——已经有结果的卡不被后来的事件改写
        for (let i = turns.length - 1; i >= 0; i--) {
          const c = turns[i].cards?.find((x) => x.id === e.cardId)
          if (!c) continue
          if (c.status === 'pending') {
            c.status = e.status
            if (e.answer && (e.status === 'answered')) c.answer = e.answer
          }
          break
        }
        break
      }
      case 'exec.changes': {
        // 晚于 exec.done 到：终端命令事后对比出的改动，挂到同一张卡片上
        for (const t of turns) {
          const item = t.execs.find((x) => x.execId === e.execId)
          if (item) { item.changes = e.detail; if (item.kind === 'terminal' && !item.roomTaskPrivate) item.observedPaths = shellPaths(e.detail); break }
        }
        break
      }
      case 'compacted': {
        // **CLI 把上下文压缩了 —— 界面这边也得跟着丢。**
        // 不丢的话：模型只剩一份摘要，界面却摆着满屏历史，人看着会以为它记得。
        // 这正是 contextLostOf 注释里判过「比空白更糟」的那种状态。
        //
        // **只保留最后一轮，其余全丢。**
        //
        // 这里原本写了一个「往回走找第一个不忙的轮次」的循环，被变异测试打回：
        // 本归约器里**只有最后一轮可能是忙的**（streamingTurn 每轮清空，running 的
        // exec 在 turn.done 那里收掉），所以那个循环在最后一轮忙时会**多留一轮**
        // —— 而那一轮早已被 CLI 压缩掉、模型根本不记得，留在界面上正是这次要治的病。
        //
        // 为什么最后一轮必须留：压缩可能发生在一轮进行到一半时，
        // 砍掉它会让**正在流式输出的回答凭空消失**。
        const dropped = Math.max(0, turns.length - 1)
        if (dropped > 0) {
          turns.splice(0, dropped)
          trimmedFromHead += dropped
        }
        // 分隔标记插在最前面 —— 它标的是「这条线以上的内容 agent 已经不记得了」。
        // 它在头部**新增**一个元素，后面所有轮次往后挪一格，所以偏移量要抵掉 1，
        // 否则按 trimmedFromHead 修正过的用户消息会插到标记前面（应该在它后面）。
        trimmedFromHead -= 1
        turns.unshift({
          role: 'assistant',
          text: '',
          execs: [],
          seq: nextSeq(),
          compact: {
            trigger: e.trigger,
            preTokens: e.preTokens,
            postTokens: e.postTokens,
            droppedTurns: dropped
          }
        })
        break
      }
      case 'approval.request': {
        if (e.at !== undefined && ![...earlyWaits, ...turns.slice(-8).flatMap((t) => t.waits ?? [])].some((w) => w.id === e.approvalId)) {
          const last = turns[turns.length - 1], span: WaitSpan = { id: e.approvalId, at: e.at }
          if (last && isReplyTurn(last) && last !== previousRequestTail && last.execs.length) (last.waits ??= []).push(span)
          else earlyWaits.push(span)
        }
        approvals = enqueueApproval(approvals, {
          approvalId: e.approvalId, kind: e.kind, title: e.title, detail: e.detail, cwd: e.cwd,
          ...(e.canPersist === true ? { canPersist: true } : {}),
          ...(typeof e.fullText === 'string' && e.fullText ? { fullText: e.fullText } : {})
        })
        break
      }
      case 'approval.resolved': {
        // 不看 decision——allow/deny 都要移走，否则被拒绝的审批会卡死在界面上。只移这一张（乱序答复不误清别的）
        approvals = settleApproval(approvals, e.approvalId)
        settleWaits(e.at, e.approvalId)
        break
      }
      case 'turn.done': {
        freshFailure = null
        retry = null
        usage = e.usageKnown === false ? null : e.usage
        // 省略时沿用上一次的值，不覆写成 undefined。依据不是随手选的体验偏好，是这个
        // 字段的来源语义：claudeEvents.ts 里 costUsd 取自 Claude 的 total_cost_usd——
        // 名字就是 total，是累计花费，不是本轮花费，因此不会倒退。这一轮的事件里没带
        // 这个字段，只说明适配器这次没报出来，不代表花费清零；把它覆写成 undefined 会
        // 让界面上的花费从有变没有，看起来像统计坏了或者归零，那是在显示假信息——跟
        // 「宁可少显示，也不要显示一个错的数字」是同一条原则。
        costUsd = e.costUsd ?? costUsd
        sawExecStartSinceTurnDone = false
        turnActive = false
        // 插件调用同理：中断时网关的 active:false 可能晚到或不到，一轮结束就不该还亮「正在调用」（晚到的 callId 已不在表里，会被忽略）
        pluginCallsInFlight.clear()
        for (const t of turns) {
          for (const x of t.execs) if (x.state === 'running') { x.state = 'failed'; if (e.at !== undefined && x.at !== undefined) x.end = Math.max(x.at, e.at) }
        }
        settleWaits(e.at)
        earlyWaits = []
        closeSegment(e.at)
        // 一轮结束，流式那段已经落定。不清的话，下一轮第一个 text.done 会去覆盖
        // 上一轮的最后一个轮次（那时 delta 还没来得及开新的），表现成「新回答
        // 把旧回答改掉了」。
        streamingTurn = null
        break
      }
      case 'message.unsent': {
        turnActive = false
        sawExecStartSinceTurnDone = false
        retry = null
        streamingTurn = null
        // 消息兜底（unanswered）：失败卡刚放下的话就挂在那一轮上。另起一轮会把失败卡挤出「最后一轮」（「重试」没了），还会被当成一条回答
        const failed = e.unanswered && freshFailure === turns[turns.length - 1] ? freshFailure : null
        if (failed && failed.unsentText === undefined) { failed.text = e.reason; failed.unsentText = e.text; break }
        turns.push({role:'assistant',text:e.reason,execs:[],unsentText:e.text,seq:nextSeq()})
        trimTurns()
        break
      }
      case 'user.message': {
        // **归约器唯一一次产出用户消息**（文件头和 MessageList 头部那条
        // 「reduce 从不产出用户消息」的显式例外）。
        //
        // 只有手机端那条路会发这个事件 —— 桌面自己发的消息由 AgentChatView
        // 在调 send 之前就乐观插进对话流了，走这里会重复显示两条。
        //
        // 插在**当前末尾**：事件是按到达顺序来的，手机那条消息就是此刻发生的，
        // 它后面跟着的 assistant 轮次自然接在它下面。
        // 不需要 beforeTurnCount 那套（那是给「组件本地记录 + 事后合并」用的，
        // 这条一到就落位）。
        // 手机带的附件（2026-10-27）：记名字 / 种类 / 大小；图片带暂存路径，点开能看（attItems.ts），别的 path 留空，界面画文件芯片
        const files = Array.isArray(e.files) ? e.files.slice(0, 20).map((f) => ({ name: String(f.name), kind: f.kind as SentFile['kind'], size: Number(f.size) || 0, path: f.kind === 'image' && typeof f.path === 'string' ? f.path : '' })) : []
        turns.push({ role: 'user', text: e.text, execs: [], seq: nextSeq(), ...(files.length ? { files } : {}) })
        // **不动 streamingTurn**：上一轮如果还在流式输出，它的引用还挂在那儿，
        // 清掉的话那一轮剩下的 delta 会另起一个轮次，看起来像回答被劈成两半。
        break
      }
      case 'team.message': {
        // 宿主投进来的团队消息（P2）：插在当前末尾，紧跟着的回答就是 AI 对它的处理（验收 / 退回 / 改方案）。
        // 不动 streamingTurn，理由同 user.message
        turns.push({ role: 'assistant', text: '', execs: [], seq: nextSeq(), team: e.view })
        break
      }
      case 'error': {
        if (e.fatal) retry = null
        // **失败收尾的一轮进对话流，不进 notices**（2026-10-07）：飘在输入框上方的红条不进历史、
        // 一句「请检查 CLI 诊断日志」用户也没法照做 —— 用户的原话是「发了三次都没有任何反馈」。
        // 改成在对话流里留一张失败卡片（MessageList 的 FailureCard），随历史落盘。
        // 这仍守住文件头第②条「error 一条都不能丢」：它显示了，只是换了个更醒目、留得住的位置。
        if (e.fatal && e.failure) {
          streamingTurn = null
          turns.push({ role: 'assistant', text: '', execs: [], seq: nextSeq(), failure: { ...e.failure } })
          turnActive = false
          sawExecStartSinceTurnDone = false
          for (const t of turns) for (const x of t.execs) if (x.state === 'running') x.state = 'failed'
          trimTurns()
          break
        }
        // 不致命却带 failure（2026-12-15）：进程还在、后面紧跟 turn.done 的失败（Claude 接口报错、ACP prompt 回 JSON-RPC error）。
        // 同样留一张失败卡、不进 notices；**这一轮不在这里收**，由随后的 turn.done 收（用量、busy 都走它那套）。
        if (e.failure) {
          streamingTurn = null
          turns.push({ role: 'assistant', text: '', execs: [], seq: nextSeq(), failure: { ...e.failure } })
          freshFailure = turns[turns.length - 1]
          break
        }
        // 任何情况都不丢弃：不分 fatal，一律进 notices。
        // 内容完全相同（文本 + fatal 都一样）的，合并到已有那条上计数——**不是丢弃**，
        // 那条 notice 仍然在界面上显示着，只是不再重复占版面（评审 I5，见 Notice.count）。
        // 位置保持不动（不把命中的那条挪到末尾）：一条已经在屏幕上的提醒因为"又发生了
        // 一次"而跳到别处，只会让人以为来了条新的。
        const same = notices.find((n) => n.text === e.message && n.fatal === e.fatal)
        // 停止提示（replace，P1b 尾巴 T4）：旧的那条换成新的一条（新 id、计数从 1）——每一轮停下都是一条干净的提示，不叠成「×N」；
        // 新 id 让界面上关掉过的旧那条不挡住它（ChatToolbar 的 dismissed 按 id 记）
        if (same && e.replace) notices.splice(notices.indexOf(same), 1)
        else if (same) {
          same.count += 1
          break
        }
        noticeSeq += 1
        notices.push({ id: `notice-${noticeSeq}`, text: e.message, fatal: e.fatal, count: 1, kind: e.kind, ...(e.untilNextTurn ? { untilNextTurn: true as const } : {}) })
        if (notices.length > MAX_NOTICES) notices.shift()
        // 致命错误 = 这一轮走不下去了（典型：spawn 失败）。不在这里收的话，
        // turn.done 永远不会来，界面会一直转下去。非致命的不动——那只是条提醒，
        // 会话还在正常跑。
        // 2026-09-14：fatal 就是这一轮结束，三支 busy 判据一起收（与 turn.done 同一套收尾），
        // 不再依赖主进程在每条失败路径上手工合成 turn.done。
        if (e.fatal) {
          turnActive = false
          sawExecStartSinceTurnDone = false
          pluginCallsInFlight.clear()
          for (const t of turns) for (const x of t.execs) if (x.state === 'running') x.state = 'failed'
        }
        break
      }
      case 'plugin.call': {
        if (e.active) {
          pluginCallsInFlight.set(e.callId, e.id)
          if (turnActive && pendingGatewayIds.size < 64) pendingGatewayIds.add(e.id)
        }
        else pluginCallsInFlight.delete(e.callId)
        break
      }
      case 'plugin.status': {
        if ('plugins' in e) {
          // 新形状（P2）：整份覆盖。同 rev 也认（每条消息重发 / 恢复完整工具只改 focus、列表没变所以 rev 不动），更小的 rev 是乱序到达的旧事件
          if (e.rev >= pluginRev) { plugins = e.plugins; pluginRev = e.rev }
        } else {
          // 旧形状（历史回放 / 旧夹具）：当成只接了它一个，不动 rev
          plugins = [e.plugin]
        }
        break
      }
      case 'bizone.status': {
        bizone = e.state
        break
      }
      case 'capabilities': {
        capabilities = {
          ...capabilities,
          ...(e.models !== undefined ? { models: e.models } : {}),
          ...(e.effortLevels !== undefined ? { effortLevels: e.effortLevels } : {}),
          ...(e.modelCatalog !== undefined ? { modelCatalog: e.modelCatalog } : {}),
          ...(e.nativeSlash !== undefined ? { nativeSlash: agentCommands(e.nativeSlash) } : {})
        }
        break
      }
      case 'params.changed': {
        paramsPick = { ...paramsPick, n: (paramsPick?.n ?? 0) + 1, ...(e.model !== undefined ? { model: e.model } : {}), ...(e.effort !== undefined ? { effort: e.effort } : {}) }
        break
      }
      // 要登录不是出错：不进 notices、不收这一轮（主进程进待登录时自己补 turn.done）
      case 'auth.required': {
        authNeed = { need: e.need, methods: e.methods.map((m) => ({ ...m })), ...(e.message ? { message: e.message } : {}) }
        break
      }
      case 'auth.cleared': {
        authNeed = undefined
        break
      }
      // session.ready / thinking / turn.start，以及任何未来新增但这一层还没接的事件类型：
      // 当前视图模型没有对应字段，忽略即可——但绝不能抛。
      //（text.delta 已经在上面接了，不再走这条路。）
      default:
        break
    }
    if (pendingGatewayIds.size) {
      const t = turns.at(-1)
      if (t?.role === 'assistant' && t !== previousRequestTail) {
        const ids = t.usedPluginIds ??= []
        for(const id of pendingGatewayIds) if(ids.length<64 && !ids.includes(id)) ids.push(id)
        pendingGatewayIds.clear()
      }
      if (!turnActive) pendingGatewayIds.clear()
    }
  }

  function view(): ChatView {
    const anyRunning = turns.some((t) => t.execs.some((x) => x.state === 'running'))
    const head = headApproval(approvals)
    return {
      ...(roomReviewDrafts ? { roomReviewDrafts } : {}),
      plan,
      retry,
      ...(autoContinue ? { autoContinue } : {}),
      ...(resuming ? { resuming: true as const } : {}),
      ...(agentBusy ? { agentBusy: true as const } : {}),
      model,
      ...(permissionMode ? { permissionMode } : {}),
      ...(authNeed ? { authNeed } : {}),
      ...(paramsPick ? { paramsPick } : {}),
      plugins,
      pluginRev,
      ...(pluginCallsInFlight.size ? { pluginCalls: [...new Set(pluginCallsInFlight.values())].sort() } : {}),
      bizone,
      quotas,
      turns,
      pending: head ? head.pending : null,
      ...(head ? { pendingPos: { index: head.index, total: head.total } } : {}),
      notices,
      usage,
      costUsd,
      // turnActive 补的是「会话就绪了但第一个字还没来」那一段（实测有 4 秒多，
      // 见它的定义处）——原来那两支都覆盖不到，界面在那段时间是彻底静止的。
      dispatch,
      busy: !!dispatch?.queued || anyRunning || sawExecStartSinceTurnDone || turnActive,
      background: background.map((t) => ({ ...t })),
      trimmedFromHead,
      capabilities
    }
  }

  return { push, view, clearRoomReviewDrafts: () => { roomReviewDrafts = undefined }, mergeRoomReviewDrafts: snapshot => { roomReviewDrafts = mergeReviewDraftSnapshot(roomReviewDrafts, snapshot) } }
}

/** 折叠时：最近三条 ∪ 全部失败项，按原顺序去重；展开时：原样全部返回。
 *  用 filter 而不是「失败项数组 + slice(-3) 拼接」——拼接会在失败项本就落在最近
 *  三条以内时把它重复放进结果两次。 */
export function visibleExecs(execs: ExecItem[], expanded: boolean): ExecItem[] {
  if (expanded) return execs
  const recentStart = Math.max(0, execs.length - 3)
  return execs.filter((e, i) => i >= recentStart || e.state === 'failed')
}
