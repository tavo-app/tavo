// ACP 的「agent 差异」声明：协议层一份（ACP 通用化 P0「拆」任务 6）、启动一份（任务 8）。
//
// transport（`acp/transport.ts` 的 `createAcpLive`）只读协议声明；会话层（`agentChat/session.ts` 的 `makeAcpLive`）只经启动声明
// 起进程、写受管配置、筛 MCP —— 两处都不再按 agent id 分支、也不再把写死的 agent id 传下去。哪家用哪两份由 `acp/profiles.ts` 的 `acpProfilesFor` 定。
// P0 只拆不加：每个字段只有 omp 一个实现（`omp/acpProtocol.ts`、`omp/acpLaunch.ts`），取值逐字照拆之前的 transport.ts / session.ts。
// P2a 起逐项加字段：omp 取今天的值，通用 ACP agent 的取值集中在 `acp/genericProtocol.ts`。任务 3 加了审批回包、用量口径、elicitation、
// 报错 data 的读法、setup 标记与给用户看的文案（`texts`）——transport / translator 里写死的 TAVO harness 文案都改经声明给，omp 仍用原键。
// 任务 4 把 `configIds` 换成 `config`（先按类别认配置项）并加 `liveUpdates`（会话中途的配置变化）。
// 任务 5 加 `resume` / `close` / `reapable`（续接按能力三级兜底、关会话按请求发、不能续接的不自动回收）与两个可选钩子
// `isAuthRequired` / `isSetupError`（续接报错的判定顺序，任务 11 实现）。任务 6 加 `systemPrompt`（系统提示走哪个通道，送达状态在 transport）。
// 任务 7 加 `approvals` / `cancelApprovalsOnInterrupt`（宿主审批）。任务 8 加 `askFirst` / `askingModes`（模式锁，omp 不声明）。
//
// 纯类型：引用处一律 `import type`（node 的去类型模式下，值 import 一个只有类型的模块，运行时找不到导出）。
// electron-free（`acp/electronFree.test.ts` 钉着）。
import type { HostPaths, StartOpts } from '../../../shared/agentChat.ts'
import type { AcpAgentDecl, AcpToolKind } from '../../../shared/acpAgentDecl.ts'
import type { BuiltinAgentId } from '../../../shared/agentIds.ts'
import type { RoleBounds } from '../../../shared/roleBinding.ts'
import type { AcpMcpServer, AcpProcess } from './transport.ts'

/** `session/request_permission` 里 agent 给的一个选项（ACP `PermissionOption`）。
 *  `kind` 是协议定的（allow_once / allow_always / reject_once / reject_always），`optionId` 是对方自己起的名字 —— 选哪个只看 kind */
export interface AcpPermissionOption {
  optionId: string
  name?: string
  kind: string
}

/** 协议层报给用户的那几句。omp 用原来的 `chat.omp.*` / `errCore.omp.*` 键（中文与 P0 逐字相同）；
 *  通用 ACP agent 用 `chat.acp.*` / `errCore.acp.*`，里面的 {agent} 是它的显示名。调用时按当前界面语言现取 */
export interface AcpTexts {
  /** prompt 回了 JSON-RPC error 却没给原因 */
  turnFailed(): string
  /** 续接时对方说找不到上次的会话，已开新会话 */
  sessionLost(): string
  /** 改模型 / 强度没被接受 */
  switchFailed(reason: string): string
  /** 改模型 / 强度等到超时都没回：不知道换没换成，不说成「没接受」 */
  switchUnanswered(): string
  /** 外部确认进程已经没了（空闲回收、资源面板「停止」） */
  processGone(): string
  /** 这条对话没有绝对路径的项目目录 */
  noProject(): string
  /** 进程退出（code / signal 已转成字符串） */
  exited(code: string, signal: string): string
  /** 要发请求时进程不在 */
  notRunning(): string
  rpcTimeout(method: string, ms: number): string
  /** 对方的 JSON-RPC error 连 message 都没给 */
  rpcFailed(method: string): string
  /** 握手时上游点名拒绝了这些工具，减掉重试 */
  toolsDegraded(tools: string): string
  /** 两轮之间重配 MCP 没成（omp：笔纵按需载入那句） */
  mcpReloadFailed(reason: string): string
  /** 带角色的会话：角色要的模型 / 强度这家没接受（认不出那一项、或回错误拒了），消息没发（致命，P2b 任务 8）。
   *  omp：原来的 `errCore.chat.personalRoleModelRefused`（中文照旧）；通用：`chat.acp.roleModelRefused`，说出是哪家 */
  roleModelRefused(): string
  /** 带角色的会话：这家没有强度配置项，角色的强度这次丢掉（非致命，一个 AcpLive 只提示一次）。
   *  只有声明了 `roleEffortOptional` 的才给、也只在那时用（通用：`chat.acp.roleEffortDropped`）；omp 不给 */
  roleEffortDropped?(): string
  /** 对话没开成（握手失败、握手中进程退出）、用户那条没发出去时，跟在原因后面补的一句（非致命）。不给 = 不补 */
  notSent?(): string
}

/** 旁路（`AcpProtocolProfile.selfRunSignal`）读出来的一条。`run`：它开始跑一段（`self` = 不是用户消息起的，是它自己起的）；`idle`：这一段完了；
 *  `beat`：它自己那一段还在跑（没内容可报时的心跳）；`update`：那一段里的一条内容，已经是 `session/update` 里 `update` 的形状 */
export type SelfRunSignal =
  | { readonly t: 'run'; readonly self: boolean }
  | { readonly t: 'idle' }
  | { readonly t: 'beat' }
  /** 此刻还在跑的后台任务（整份，空 = 都完了）。和那一段的头尾无关：一轮说完、任务还在跑的那段时间也报 */
  | { readonly t: 'jobs'; readonly tasks: readonly { readonly id: string; readonly label: string; readonly kind: string }[] }
  | { readonly t: 'update'; readonly update: Record<string, unknown> }

/** 旁路的读取器，一个进程一份（omp 的在 `omp/selfRunSignal.ts`） */
export interface SelfRunSignalReader {
  /** 旁路通了没有（收到过对方的 hello）。没通之前 transport 不因为它改任何行为 */
  ready(): boolean
  /** 喂一块 stderr 原文。`rest`：不是信号的那部分（照旧进报错尾巴）；`signals`：这一块里读全了的信号，按到达顺序 */
  feed(chunk: string): { rest: string; signals: SelfRunSignal[] }
}

/** 一家 agent 在 ACP 协议层与别家不同的那几处 */
export interface AcpProtocolProfile {
  /** 日志前缀，例如 '[omp]' */
  logTag: string
  /** 读完 initialize 回包后问一声认不认（P2a 任务 12，S9）：返回一句话 = 不认，transport 按握手致命收尾（报这句、清队列、杀进程，不硬跑）；
   *  null = 照常往下走。通用声明：`protocolVersion !== 1` → `errCore.acp.protocolMismatch`（带对方报的版本与官网链接）；
   *  数据声明写了 `versions` 的再看 `agentInfo.version`，没报 / 读不懂 / 不在实测范围 → `errCore.acp.versionUntested`（P2d）。
   *  不声明 = 不查（omp） */
  acceptInitialize?(res: Readonly<Record<string, unknown>>): string | null
  /** initialize 时原样发出的 clientCapabilities（键的顺序就是报文里的顺序，金样会比） */
  clientCapabilities: Readonly<Record<string, unknown>>
  /** 怎么从 configOptions 里认出模型 / 强度（/ 模式）那几项（`acp/translator.ts` 的 `readConfigOptions`）。
   *  `categories`：先按 ACP 的配置项类别（`model` / `thought_level` / `mode`）认，认不出再按 `ids`；false = 只按 `ids`、不看类别、不展平分组。
   *  按类别与按 `ids` 两条路同一口径：只收 `type: 'select'` 或没写 type 的配置项（schema 1.35.0 的 `type: 'boolean'` 开关没有 options，当不了下拉）。
   *  发 `session/set_config_option` 用当前配置快照（握手回包、之后的 `config_option_update` 或上一次 set_config_option 回包）里
   *  实际认出来的那一项的 id，认不出才用 `ids`；
   *  两样都没有就不发那一项（只记日志；带角色的会话按「对方没接受」致命 —— 强度那一项另见 `roleEffortOptional`）。
   *  omp：`{ categories: false, ids: { model: 'model', effort: 'thinking' } }` */
  config: { readonly categories: boolean; readonly ids?: { readonly model?: string; readonly effort?: string } }
  roleEffortOptional?: true
  /** 对方报错的原文（JSON-RPC 的报错、致命错误带的 stderr 尾巴）给人看之前先清洗：换行留着，颜色码与看不见的字符去掉
   *  （`acp/sanitize.ts` 的 `visibleText`，P2c-2 任务 7）。通用声明写 true；omp 不写，原文一个字节不变 */
  cleanErrorText?: true
  /** 会话中途的配置变化接不接。true：`config_option_update`（以及 `session/set_config_option` 回包带的完整清单）一到就按 `config`
   *  重读、补一条 `capabilities`，握手期到的记下最新值、握手完补发一次（M9：握手期 `passes()` 只放审批与报错）；新旧按报文到达先后比。
   *  omp：false —— `config_option_update` / `available_commands_update` / `current_mode_update` 照今天丢，set_config_option 回包不看 */
  liveUpdates: boolean
  /** 握手后没有模型配置项时：给出就发 setup 致命错并中止握手；null = 照常继续 */
  missingModel: null | { message(): string; error: string; matches(message: string): boolean }
  /** 有 resumeId 时怎么接回上一次的会话（P2a 任务 5）。'resume-only'：只发 `session/resume`（omp：不重放历史，它没声明也照发）；
   *  'by-capability'：按对方 initialize 回包的 `agentCapabilities` 走 —— 声明了 `sessionCapabilities.resume` 发 `session/resume`，
   *  只有 `loadSession` 发 `session/load`（回包前的历史重放不冒出来：握手期 `passes()` 挡事件、回包后清翻译器的正文缓冲），
   *  都没有就开新会话并明说上下文丢了 */
  resume: 'resume-only' | 'by-capability'
  /** 关会话怎么告诉对方。'notify'：发 `session/close` 通知、当场结束进程（omp 今天的做法，金样钉着）；
   *  'request-by-capability'：对方声明了 `sessionCapabilities.close` 才发，按请求发（schema 的 CloseSessionRequest，带 id），
   *  等它回包或 2 秒到点再结束进程；没声明就不发、当场结束（S2） */
  close: 'notify' | 'request-by-capability'
  /** 进程生命周期的收尾口径（任务 5 复核修复）。握手中途进程退出两种都是致命（清队列、报进程退出那句），sessionId / resumeId 不动
   *  —— omp 2026-12-10 起；之前只记日志、排着的消息留到下次重开，用户的下一条一直停在排队里。
   *  握手失败（不重试的那条，transport 的 `handshakeFatal`）两种都结束没开成的进程，不再由声明选（omp 同日起；待登录 / 待配置不算握手失败，进程留着）。
   *  'legacy'（omp）：被关掉 / 退役的旧进程说的话照样进翻译器；「会话没了」发 session/new 之前就清掉 sessionId；
   *  退出应用 / 关窗口（`close({ immediate: true })`）时握手里排着的不补收尾、不产 message.unsent。
   *  'strict'（通用）：非当前进程的报文
   *  （除了它的 session/close 回包）一律丢，不产事件、也不经 send() 写进新进程；「会话没了」等 session/new 成功才清 sessionId。
   *  单独一个字段，别借 `resume` / `close` 的取值判（那两样管的是协议能力，不是收尾口径） */
  lifecycle: 'legacy' | 'strict'
  /** 系统提示（角色契约、插件指引……，会话层 `acpSystemPrompt` 拼好、经 `AcpDeps.systemPrompt()` 给）怎么送到（P2a 任务 6）。
   *  'launch-arg'：起进程时由启动声明带上（omp 的 `--append-system-prompt=`），协议层什么都不加，状态恒 `channel`；
   *  'acp'：对方 initialize 声明了 `sessionCapabilities.systemPrompt` 时 `session/new|resume|load` 都带
   *  `systemPrompt: { mode: 'append', content: [{ type: 'text', text }] }`；没声明 → 退 'first-message' 并记日志；
   *  带了却回非 -32000 的错误 → 不带它重发一次、改 'first-message'、记日志（续接被拒同样，不当成会话没了）；
   *  'first-message'：拼在第一条**非显式**消息前面（正文 + 分隔线 + 原文），真正写进进程 stdin 才算送到；每次（重）开会话再带一遍。
   *  状态见 transport 的 `AcpLive.systemPromptState()`。omp：'launch-arg' */
  systemPrompt: 'launch-arg' | 'acp' | 'first-message'
  /** 空闲回收能不能收它（G4）：收了之后下一条消息要靠续接接回上下文，接不回的就别自动收。`caps` 是 initialize 回包的
   *  `agentCapabilities`（没握过手由 transport 当作能收，不来问）。omp：恒 true；通用：声明了 `sessionCapabilities.resume` 或 `loadSession` */
  reapable(caps: Readonly<Record<string, unknown>> | undefined): boolean
  /** session/resume | session/load 失败时，这个错误算不算「对方那边已经没有这个会话」（只在 isAuthRequired / isSetupError 都没认出、
   *  也不是「带了系统提示」那一档之后才问，判定顺序见 transport 的 `resumeErrorKind`） */
  isSessionGone(error: Error): boolean
  /** 这个错误是「要先登录」（续接报错的判定顺序里排第一，认出来就不清 sessionId）。不声明 = 不认（omp）；通用声明认 -32000（任务 11）。
   *  `session/new|resume|load` 报它（以及 `session/prompt` 报它）时，'strict' 的声明进待登录（transport 的 `phase: 'auth'`，进程留着、产 `auth.required`） */
  isAuthRequired?(error: Error): boolean
  /** 这个错误是「要先配置」（排第二，同样不清 sessionId）。不声明 = 不认（omp）；通用声明按数据声明的 setupErrors 认（任务 11），
   *  会话那一步报它同样进待登录、`need: 'setup'`（不另发 kind:'setup' 的 error） */
  isSetupError?(error: Error): boolean
  /** 对方 initialize 回包的 `authMethods`（原样）→ 登录方式（`acp/auth.ts` 的 `planAuthMethods`，P2a 任务 11）。omp：恒 `[]`（它永不进待登录） */
  authPlans(raw: unknown): readonly import('./auth.ts').AcpAuthPlan[]
  /** 握手失败时从报错与 stderr 尾巴里认出上游点名拒绝的工具；不声明 = 不做自愈重试 */
  parseToolRejects?(text: string): string[]
  /** 给用户看的文案里这家 agent 的名字（{agent}）。omp：`tm('roles.harness.omp')` */
  agentName(): string
  /** 协议层报给用户的那几句 */
  texts: AcpTexts
  /** 审批的回包（`session/request_permission` 的 result）。决定只有放行 / 拒绝 / 已取消（按停时还没决定的）三种；
   *  `options` 是对方这次给的选项。**永不选 `*_always`**：那会在对方那边记住，等于替用户改了他的配置。
   *  omp：不看选项，放行回 allow_once、其余回 reject_once（今天的回法）；通用：按 kind 找第一个 `*_once`，找不到或已取消回 cancelled */
  permissionResult(decision: 'allow' | 'deny' | 'cancelled', options: readonly AcpPermissionOption[]): unknown
  /** 审批谁先判（P2a 任务 7）。'agent-enforced'：agent 自己按它的审批档决定问不问，问来的一律弹卡（omp 今天的做法）；
   *  'host-policy'：`session/request_permission` 先经会话层的 `AcpDeps.decideApproval`（`acp/approvalPolicy.ts` 的 `decideAcpApproval`）——
   *  白名单与工作区之内的直接放行、不出卡，来源不对的直接拒并说原因，只有电脑前亲手发的那一轮才弹卡（缺了 `decideApproval` 一律拒）。omp：'agent-enforced' */
  approvals: 'agent-enforced' | 'host-policy'
  /** 审批里 `search` 没带位置是什么意思（P2d，数据声明的 `searchWithoutPath`）：'cwd' = 就是在会话目录里搜，宿主按会话目录判；
   *  不给 = 不知道搜哪里，电脑前问、别的来源拒 */
  searchWithoutPath?: 'cwd'
  /** 先报「开始执行」、再请示（P2d，数据声明的 `startsBeforeAsking`）：`actionWatch.ts` 改成做完了还没见过请示才报 */
  startsBeforeAsking?: true
  /** 请示时 `toolCall.name` 就是它接下来按名执行的那个、MCP 工具是 `<服务器>_<工具>`（P2d，数据声明的 `askToolName`）：免点的那几个据此认（`acp/freeTools.ts`）。
   *  不给 = 不认名字 */
  askToolName?: 'server_tool' | 'mcp__server__tool'
  /** 以下是数据声明的通用字段（P2f 任务 1）：只带着，行为由后面的任务接上；不给 = 今天的行为 */
  askToolNameFrom?: 'name' | 'meta.toolName' | 'title'
  askKindFromName?: Readonly<Record<string, AcpToolKind>>
  /** 请示报 other 时也按 askKindFromName 推（P2g，goose）；声明校验保证表里只有 edit / delete / move / execute */
  askKindOverridesOther?: true
  /** 卡片标题的对象从 rawInput 取（P2g，goose）；'announced-args' 从请示之前报的参数接回截掉的命令（放出 Kimi）。只管显示 */
  askTitleTarget?: 'rawInput' | 'announced-args'
  locationsFrom?: 'content'
  askFirstAlways?: true
  managedConfig?: AcpAgentDecl['managedConfig']
  privateRequests?: AcpAgentDecl['privateRequests']
  busyRetry?: AcpAgentDecl['busyRetry']
  /** 对方正跑着**它自己起的那一段**（一轮说完以后后台的活回来、它接着干）时拒收新消息报的错（omp：-32003 + `data.reason`，2026-12-16）。
   *  同 `busyRetry` 一样不算失败、隔一会儿原样再发，差别有三处：① 不设次数上限（那一段实测跑过 5 分多钟）；
   *  ② 等的时候用户按停，发 `session/cancel` 把它那一段也停掉（omp 18.17.0 在没有在飞的 prompt、会话却在跑时认这条），这条消息照实还给用户；
   *  ③「真写出去了」的回调只在第一次写出时调（它带着计费与来源的记账）。只给内置声明用，不进数据声明 */
  busyHold?: { readonly code: number; readonly reason: string }
  /** 它自己起的那一段走旁路报上来（omp，2026-12-16）：那一段它不往 ACP 上发任何更新，靠进程 stderr 上的一种行把开头、结尾、内容报给宿主。
   *  `reader` 每个进程建一份；transport 把 stderr 原文先喂给它，信号行拿走、其余照旧进报错尾巴。读出的内容已经是 `session/update` 的 update 形状，
   *  transport 当普通帧交给翻译器。和 'strict' 的 `noteSelfRun` 差在三处：① 头尾由信号定，不靠「安静了多久」；② `silenceMs` 这么久一条信号都没有
   *  （含心跳）才当结尾丢了、自己收尾；③ 用户按停发 `session/cancel`、不关进程。旁路没通（读取器没收到 hello）时一切照今天。只给内置声明用，不进数据声明 */
  selfRunSignal?: { readonly reader: () => SelfRunSignalReader; readonly silenceMs: number }
  /** 两轮之间它从 ACP 上冒出正文 / 思考 / 工具 / 请示 = 它自己在干（忙碌兜底，2026-12-17；引擎换版本后行为变了也看得见）。
   *  和 'strict' 那套（`noteSelfRun`）同一条路，差两处：回包 / 按停之后晚到的正文类帧在迟到窗口里不算（请示不受限）；
   *  按停只发 `session/cancel`、**不关进程**（关了它后台的任务全没了）。'strict' 本来就有这套，不用声明。只给内置声明用 */
  selfRunFromFrames?: true
  /** 数据声明的 `elicitation`（字段名避开下面已有的 `elicitation`）：对方只接表单型 */
  declElicitation?: 'form'
  withheldSlash?: readonly string[]
  /** 以下是数据声明的 P2g 通用字段（P2g 任务 1）：只带着，行为由后面的任务接上；不给 = 今天的行为。
   *  `askToolFrom` 原样带着；审批只认下面的 `toolFrom` */
  refuseProjectPaths?: AcpAgentDecl['refuseProjectPaths']
  askToolFrom?: AcpAgentDecl['askToolFrom']
  /** 工具身份怎么认（P2g 任务 3）：`askToolFrom`，或旧的 `askToolName` / `askToolNameFrom` 换算成的同一个形状（`genericProtocol.ts` 的 `toolFromOf`）。
   *  翻译器只读它（`translator.ts` 的 `toolIdentityOf`）。不给（omp、没声明认名字的）= 只从 `toolCall.name` 读名字给宿主看，不拆、不免点 */
  toolFrom?: NonNullable<AcpAgentDecl['askToolFrom']>
  onceOptionIds?: AcpAgentDecl['onceOptionIds']
  configLocks?: AcpAgentDecl['configLocks']
  askDenyNames?: AcpAgentDecl['askDenyNames']
  clientCapabilitiesMeta?: AcpAgentDecl['clientCapabilitiesMeta']
  /** 用户按停时，挂着的审批卡要不要先回「已取消」（`interrupt()` 发完 `session/cancel` 立刻 `approvals.cancelAll()`，再等 prompt 回包）。
   *  不回的话，对方可能一直等那张卡、不回 stopReason，3 秒后进程被杀、上下文丢。omp：false（照今天，金样钉着） */
  cancelApprovalsOnInterrupt: boolean
  /** 用量口径。`missing`：prompt 的响应里缺本轮 token 时，'zero' 照今天补 0，'missing' 记成「不知道」（usageKnown:false、不带 meter）；
   *  `usdOnly`：只有币种是 USD 的花费才进 costUsd（进账本、喂会话预算），别的币种只按原币种留在 sessionStats */
  usage: { readonly missing: 'zero' | 'missing'; readonly usdOnly: boolean }
  /** `elicitation/create` 怎么办。'omp-paired'：和外层审批按时序 + 文本配对（见 `acp/translator.ts` 文件头）；
   *  'off'：不声明这项能力、不答，transport 对没人答的请求回 -32601 */
  elicitation: 'omp-paired' | 'off'
  /** JSON-RPC error 的原因除了 `data.details`，还认 `data` 本身是字符串、`data.message`（S3：goose / cursor 的形状）。omp：false */
  richErrorData: boolean
  /** 「没有项目目录」、起进程时的「要去设置」这类报错标不标 `kind: 'setup'`（会在工具栏摆「去设置」，那条路是老三家的设置流程）。
   *  omp：true；通用：false，只显示文字（S-a） */
  setupKind: boolean
  /** 模式锁（P2a 任务 8）：「动手前先问」的那个模式。握手完、落 ready 前当前模式不是它就设成它 —— 对方报了 mode 类别的配置项
   *  （`readConfigOptions` 的 `modeConfigId`；认不出类别时按这里的 `configId` 找）发 `session/set_config_option`，只报了旧 `modes`
   *  发 `session/set_mode`；都没有或被拒 → 致命 `errCore.acp.askFirstFailed`、不开。不声明 = 不管模式（omp） */
  askFirst?: { readonly value: string; readonly configId?: string }
  /** 算「先问」的那几个模式（非空才判，且要和 `askFirst` 一起声明）。对方自己切到这之外：一轮在跑就停下并提示，
   *  握手期 / 两轮之间只记 + 日志；下一条写出前先设回 `askFirst`，设不回这条就不发。不声明 = 不判（omp） */
  askingModes?: readonly string[]
}

/** 会话层交给启动声明的一次起进程所需的全部输入（`makeAcpLive` 的 `open()` 算好） */
export interface AcpLaunchInput {
  cwd: string
  host: HostPaths
  /** 会话层 acpSystemPrompt 拼好的系统提示正文，没有就是 undefined */
  systemPrompt: string | undefined
  roleBounds: RoleBounds | undefined
  approvalMode: StartOpts['approvalMode']
  cloudPreferred: boolean
  model: string | undefined
  /** 这次额外要减掉的工具（自愈重试带下来的） */
  removeTools: readonly string[]
  mcpEnv: Record<string, string>
  finalizeEnv(env: Record<string, string>): NodeJS.ProcessEnv
  onStopped(): void
  onLaunchArgs(args: readonly string[]): void
}

/** 一家 agent 怎么起、起之前要准备什么、MCP 收得下哪些 —— 会话层只经它做这些事 */
export interface AcpLaunchProfile {
  /** 这份声明服务的 agent 对外的名字（日志、计量、资源名、登录 IPC；插件指引 / 路由也照收它，`CHANNELS` 里没有的回 ''）。
   *  omp：'omp'；通用 ACP agent：它数据声明里的 id（`string`：测试声明的 id 不一定在声明表里，ACP 通用化 P2a 任务 2） */
  id: string
  /** 内置身份，只有内置三家有（omp：'omp'）。只认内置三家的地方从这里取：总纲领影子对账（`charterShadowChat`）、
   *  角色回执（`launchedRoleAccess`）。没有就跳过影子、回执用保守的 `unverifiedAccess`。
   *  类型是 `BuiltinAgentId`（P2b 任务 3）：AgentId 放宽到声明表之后，第三方 id 填不进来、借不到内置三家的判法 */
  builtin?: BuiltinAgentId
  /** 资源面板里的名字与资源估算。名字调用时按当前界面语言现取（omp：`chat.omp.resStart` / `resRun`，中文是 'TAVO harness 启动' /
   *  'TAVO harness 对话'），cost 照拆之前的 session.ts */
  resources: { start(): string; run(): string; cost: { cpu: number; memoryBytes: number } }
  /** 起进程前的闸（omp：打包版里版本不符就拒，用 host.isPackaged） */
  preflight(host: HostPaths): { ok: true } | { ok: false; message: string; setup: boolean }
  /** 起进程前整份重写受管配置；抛错 = 这次不起 */
  prepare(host: HostPaths, o: { guidanceEnabled: boolean; cloudPreferred: boolean }): void
  /** prepare 抛错时给用户看的那句（omp：`errCore.omp.prepareFailed`，中文是今天的原文 `写不进 TAVO harness 的配置目录：${reason}`） */
  /** `error` = prepare 抛出的原对象（通用声明从里面取出事的那份文件；omp 不看） */
  prepareFailed(reason: string, error?: unknown): string
  /** 声明里第一份受管配置的相对名（登录终端的受管配置失败又拿不到出事那份时，退回它；不是绝对路径）。没声明受管配置的不给 */
  managedFile?: string
  /** 声明 `projectRules: { into: 'first-message' }` 的（P2f）：这次起进程要并进第一条消息的项目规矩原文（`acp/projectRules.ts` 的 `projectRulesText`）。
   *  会话层 open() 时调一次、交给 transport 的 `deps.projectRules`；没声明这一项的不给这个方法（omp、OpenCode） */
  firstMessageRules?(cwd: string): string | undefined
  /** 起进程。没起来时 `notInstalled: true` = 沿 PATH 没找到它的程序（通用声明写；只读预检 `acp/precheck.ts` 据此报 not-installed，ACP 通用化 P2b 任务 5）。
   *  omp 不写这个键（金样不变） */
  launch(input: AcpLaunchInput): { ok: true; proc: AcpProcess } | { ok: false; message: string; setup: boolean; notInstalled?: true }
  /** 读完 MCP 配置之后：按角色剔除、只留它收得下的；返回保留的与丢掉的名字。
   *  `caps`：对方 initialize 报的 `mcpCapabilities`（transport 经 `AcpDeps.mcpServers(caps)` 带过来，P2a 任务 9）——
   *  通用声明据此决定带不带 http / sse 型（`acp/mcpServers.ts` 的 `readMcpServers` 第四个参数）；omp 不看，只收 stdio */
  mcpServers(configPath: string, roleBounds: RoleBounds | undefined, caps?: { http: boolean; sse: boolean }): { servers: AcpMcpServer[]; dropped: string[] }
  /** 角色不许的 `toolCall.kind`（P2b 任务 7）：会话层（`makeAcpLive` 的 `decideApproval`）按 `live.rec.roleBounds`（合过知识库与严格退化的那份）
   *  算一次交给宿主审批，命中就 `deny-role`（不论来源、在弹卡之前）。通用声明按 `bindRole(…, decl.id, { acpDecl }).acp.denyKinds` 算；
   *  omp 不声明（审批由它自己执行，金样不变）。角色换算只许在声明里做，`makeAcpLive` 体内不出现 `bindRole` */
  denyKinds?(bounds: RoleBounds | undefined): readonly string[]
  /** 丢掉的怎么跟用户说（omp：`chat.omp.mcpDropped`，名字用 `chat.acp.listSep` 连；中文是拆之前 session.ts 的原文） */
  droppedNotice(names: string[]): string
  /** 笔纵按需载入（能力租约的 bizoneOnDemand 选项）；影子参数里的 bizoneOnDemand、系统提示里「要生成图片先调用 bizone_attach」
   *  那句（`acpSystemPrompt` 按 `bizoneOnDemand && !live.rec.bizoneAttached` 拼）同样由它决定（omp：true，取今天的值）。
   *  不支持按需载入的 agent 拿全量笔纵工具、没有 bizone_attach，那句就不出（ACP 通用化 P2a 任务 2） */
  bizoneOnDemand: boolean
  secretGrants?: 'request-only'
  pluginServers?: 'workbench-only' | 'allowlist'
  /** 上游点名拒绝过的工具落盘（omp：照拆之前的 session.ts 原样——契约报告里有版本号就按那个版本记，不和钉死版本比） */
  toolRejects?: { add(host: HostPaths, names: readonly string[]): void }
  /** 终端登录（P2a 任务 11）：一种终端型登录方式（`plan.run.kind === 'terminal'`）在登录终端里跑什么。主进程（`acp/loginPty.ts` 的
   *  `startAcpLogin` → `pty.ts` 的 `spawnDirectPty`）把返回值**原样**交给终端：不经登录 shell、不往 env 里加任何东西 ——
   *  环境净化（不带透传值、不带 EAS_*、不带密钥）在这里做完。返回 null = 这个方式跑不了。omp 不声明；通用实现在任务 12 */
  login?: { command(plan: import('./auth.ts').AcpAuthPlan, ctx: { host: HostPaths; cwd: string }): { bin: string; args: string[]; env: Record<string, string>; cwd: string } | null }
}

/** 一家 ACP agent 的两份声明 */
export interface AcpProfiles {
  protocol: AcpProtocolProfile
  launch: AcpLaunchProfile
}
