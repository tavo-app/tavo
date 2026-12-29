import type { ExplicitSend } from '../explicitSend.ts'
import {startupFailure} from '../../runtime/startupFailure.ts'
import { tm } from '../../../shared/i18n/current.ts'
// omp 那条路的传输层：一条**双向** JSON-RPC over stdio（ACP）。
//
// ── 为什么它不能复用既有那条路 ──────────────────────────────────────────────
// `session.ts` 的既有形状是「stdout 逐行喂翻译器、stdin 写 CLI 自己的 wire format」，
// 两个假设在 ACP 上都不成立：
//   · `session.ts:159` 是 `for (const e of live.translator.push(l)) emit(e)` ——
//     它假定翻译器只回一个事件数组。ACP 的翻译器要回 `{events, reply}`，
//     `reply` 不写回去，`session/prompt` 就**挂死**（实测 180 秒才超时）。
//   · `writeStdin()`（`session.ts:407`）硬写 Claude 的 `{type:'user',…}` 行。
// 所以 omp 整条走这里，`feed()` 与 `writeStdin()` 一个字节都不碰。
//
// ── 这个文件必须 electron-free ──────────────────────────────────────────────
// 它要能在 `node --test` 下裸跑（假 ACP 服务端回放报文），所以进程怎么起、密钥柜、
// MCP 桥、`app.getVersion()` **全部靠 `AcpDeps` 注入**。
// `omp/launch.ts` 才是允许 import electron 的那一层。
// 这条边界由 `acp/electronFree.test.ts` 钉住。
// 同样靠注入的还有协议层的 agent 差异（日志前缀、客户端能力、配置项 id、缺模型、会话失效判据、工具拒绝解析、
// 报错 data 的读法、setup 标记、给用户看的那几句文案）：都在 `AcpLiveOptions.profile`（`acp/profile.ts`），
// omp 的取值在 `omp/acpProtocol.ts`、通用 ACP agent 的在 `acp/genericProtocol.ts`，这个文件不写死它们。
// 同理：不许用 TS 参数属性（`constructor(public x)`）—— node 的 strip-only 模式不支持。
//
// ── 一条时间线 ──────────────────────────────────────────────────────────────
//   dead ──open──▶ opening ──握手完──▶ ready ──发 prompt──▶ prompting ──响应到──▶ ready
//                                                                    └──进程没了──▶ dead
// `opening` / `prompting` 期间到达的用户消息**排队**，不拒收 ——
// Claude 那条路在忙时也是照收的（`planSend` 返回 send、直接写 stdin），
// 同一个界面上两个 CLI 行为不一致，用户只会当成 omp 有 bug。
// 而 omp 自己内部也排队（上游 `acp-agent.ts:175` 的 promptQueue），
// 我们在这一层排是为了守住「同一时刻只有一个 prompt 在飞」——
// `turn.done` 的配对与 `reduce.ts` 的单槽 pending 都建立在这个不变量上。
import path from 'node:path'
import type { AcpProtocolProfile } from './profile.ts'
import type { ChatEvent } from '../../../shared/agentChat'
import {
  createAcpTranslator,
  readConfigOptions,
  type AcpConfigRead,
  type AcpTranslator,
  type ApprovalAsk,
  type ApprovalOutcome
} from './translator.ts'
import { createAcpApprovals, type AcpApprovals } from './approvals.ts'
import { ACP_APPROVAL_VERDICTS, type AcpApprovalVerdict } from './approvalPolicy.ts'
import { closeCapable, isObj, resumeLevelOf, systemPromptCapable, type AgentCaps, type ResumeLevel } from './capabilities.ts'
import { createActionWatch, type ActionWatch } from './actionWatch.ts'
import { freeToolOf, type ToolIdentity } from './freeTools.ts'
import { clip, commandName, safeText, stripInvisible, visibleText } from './sanitize.ts'
import { isAuthenticateRun } from './auth.ts'
import type { CardAnswer, CardSpec } from '../../../shared/chatCard.ts'
import type { TurnOrigin } from '../turnOrigin.ts'

type Caps = AgentCaps

/** 我们对进程的全部要求。**只要这几件事** —— 真实实现包一层 `child_process`，
 *  测试实现是个假 agent，两边都不需要认识对方。 */
export interface AcpProcess {
  /** Actual child close; optional only for protocol test doubles. */
  completed?:Promise<void>
  write(line: string): void
  onLine(cb: (line: string) => void): void
  onStderr(cb: (chunk: string) => void): void
  onExit(cb: (code: number | null, signal: string | null) => void): void
  /** 结束进程。`hard`（只认严格的 true）发 SIGKILL，给不理 SIGTERM 的用；不带就是今天的软结束。会话路径一处都不带 */
  kill(hard?: boolean): void
  /** 告诉对方关会话**之前**调（`close()` 里）：声明了收子孙的（`acp/spawn.ts` 的 reapDescendants）先记下此刻的子孙，
   *  对方收到后自己先退了、我们的 kill 没来（第三方等回包时先退，延后的 kill 作废）也照样收。测试替身可以不实现 */
  markClosing?(): void
  /** 排障用。**只给日志**，别拿它去杀进程 —— 杀这件事只走 `kill()`，
   *  免得出现「按 pid 杀」和「按句柄杀」两条路（3B 的杀进程纪律：只认自己起的那一个）。 */
  pid?: number
}

/** ACP 的 `session/new` 收的 MCP 服务器条目。
 *  **`env` 是数组不是对象、而且必填**：上游 `acp-agent.ts:2716-2722` 的 `#toNameValueMap`
 *  无条件遍历它，省掉就是 TypeError（而且 ACP 的 schema 只校验 agent→client 的响应，
 *  请求这一侧没有友好报错）。 */
export interface AcpStdioServer {
  name: string
  command: string
  args?: string[]
  env: { name: string; value: string }[]
}

/** http / sse 型（schema 的 `McpServerHttp` / `McpServerSse`，带 `type` 判别）。只在对方 initialize 声明了
 *  `mcpCapabilities.http` / `.sse` 时才带（P2a 任务 9，`acp/mcpServers.ts`）；`headers` 同样是必填的数组 */
export interface AcpHttpServer {
  type: 'http' | 'sse'
  name: string
  url: string
  headers: { name: string; value: string }[]
}

/** stdio 型没有 `type`（omp 的报文因此一字不变） */
export type AcpMcpServer = AcpStdioServer | AcpHttpServer

type OpenResult = {ok:true;proc:AcpProcess}|{ok:false;message:string;setup:boolean}
interface Outgoing {
  text: string
  draft: string
  /** 会话层的共用队列已经不认它了（只有 'strict' 会标）：等过登录的，那一轮早收过尾；排在别的消息后面的，前面那条一收尾就把它也放掉了（见 pump）。
   *  没开成要清队列时得由这里还给用户，见 dropQueue */
  waited?: true
}

export interface AcpDeps {
  runPrompt?(message:string,send:()=>Promise<Record<string,unknown>>,signal:AbortSignal,explicit?:ExplicitSend):Promise<Record<string,unknown>>
  /** 仅在准入放行且未取消的实际 session/prompt 写出点调用；队列/未投递恢复保留原文。显式发送（explicit）跳过它——那条路发的是用户已经预览过的冻结原文。 */
  preparePrompt?(message: string): string
  /** Optional main-owned resource admission; handshake starts only after admission. */
  openAsync?(cwd:string,signal:AbortSignal,opts?:OpenOpts):Promise<OpenResult>
  /** 起进程。失败时的 `message` 会原样进 `{k:'error'}`，`setup` 决定它是不是
   *  「去设置」那一类（`kind:'setup'`）而不是普通报错。
   *
   *  `opts.removeTools`：本次**额外**要从 `--tools` 里减掉的工具名（自愈重试用）。
   *  会话层把它叠加在角色 deny 与已落盘的拒绝集之上 —— **只减不加**。 */
  open(cwd: string, opts?: OpenOpts): { ok: true; proc: AcpProcess } | { ok: false; message: string; setup: boolean }
  /** 握手因 `--tools` 被拒而失败时回调（每次会话最多一次）。会话层据此落盘，
   *  让下一个会话不用再吃一次同样的失败。 */
  onToolRejects?(names: readonly string[]): void
  emit(e: ChatEvent): void
  log(msg: string): void
  /** 客户端版本，握手时报给对方。注入而不是自己取 —— `app.getVersion()` 要 electron */
  clientVersion: string
  /** 这个会话要带的 MCP 服务器。**同一份来源**（`agentMcpConfigPath` 写出的那份 JSON），
   *  不另写第二份配置；用户在「扩展能力」里关掉 MCP，下一次 `session/new` 就跟着不带。
   *  `caps`：对方这次 initialize 报的 `agentCapabilities.mcpCapabilities`（没报 / 不是 true 的都当不收；P2a 任务 9），
   *  握手与两轮之间重配都带上 —— 收不收 http / sse 型由启动声明按它定 */
  mcpServers(caps?: { http: boolean; sse: boolean }): AcpMcpServer[]
  now(): number
  /** 握手做完、phase 从 opening 落到 ready 时回调（每次起进程一次；一轮结束的 prompting → ready 不回调，那一轮自己有 turn.done）。
   *  **「真连上了」只有这一个信号**：`session.ready` 之后还要设模型 / 强度、切到「先问」，各有 10 秒上限，哪步都还可能致命失败（会话层据此给登录面板推 `session.connected`）。
   *  会话层拿它重新判共用队列（P1b 裁定 R6）：握手中调整方向时这里撤掉旧那条、补的 turn.done 早于握手做完，之后没有事件，被挑中的那条会一直停在队首。
   *  回调时 transport 还没泵自己的队列：别在里面同步 deliver（会话层排 setTimeout 0） */
  onReady?(): void
  /** 没起成进程（没等到资源 / 被取消）、又没有开着的一轮时回调一次：没有 `turn.done` 会来，途中排进共用队列的那条等不到别的信号，会话层在这里补判一次。
   *  欠着一轮的不走这里（有 `turn.done`），致命的也不用（会话层听 `error` 就放行）。回调时 phase 已经是 dead、错误已经报过 */
  onNotStarted?(): void
  /** 换的模型 / 强度没被接受（已经报过那句提示）时回调：`tried` = 没设上的那几样，`inUse` = 此刻真在用的、选出来的那份（'' = 没选，用对方自己的设置）。
   *  会话层据此把记录退回来，不然工具栏和用量都停在被拒的那个上。之后还会再设的（握手时说要登录、进程没了、带角色的握手、排着的下一次改动）不回调；
   *  等到超时都没回的不算没接受，也不回调（见 noAnswer） */
  paramsRefused?(tried: { model?: string; effort?: string }, inUse: { model: string; effort: string }): void
  /** 这次起进程用的系统提示正文（会话层 `acpSystemPrompt` 拼好、`open()` 存下的那一份；没有就是 undefined）。
   *  握手开头读一次：声明 'acp' 时塞进 session/new|resume|load，'first-message' 时拼在下一条非显式消息前面，'launch-arg' 不用（启动声明已带上）（P2a 任务 6） */
  systemPrompt?(): string | undefined
  /** 宿主审批（P2a 任务 7）：只有声明 `approvals: 'host-policy'` 时用。`session/request_permission` 到达那一刻调（会话层此时才读这一轮的来源），
   *  会话层接 `acp/approvalPolicy.ts` 的 `decideAcpApproval`。缺了一律按 'deny-origin' 拒并记日志 —— 宁可多拒，不许没人判就弹卡或放行 */
  decideApproval?(ask: ApprovalAsk): AcpApprovalVerdict
  /** 把对方的提问摆成征询卡、等用户回应（P2f 任务 4：声明了表单型 elicitation 的、Qwen 借审批通道问的问题；`acp/formCards.ts`）。
   *  会话层摆卡（`chatCards.ts` 的 `publishCard`）、用户点了带着校验过的回应 resolve；null = 取消 / 作废 / 这一轮收尾了；
   *  'unshown' = 摆不出来（征询卡关着 / 定时任务 / 界面没就绪），transport 在对话里说一句再回取消。不接 = 一律回取消 */
  askCard?(spec: CardSpec): Promise<CardAnswer | null | 'unshown'>
  /** 一轮收尾 / 它自己那一段说完 / 进程没了：还摆着的那些卡没人等了，会话层按取消交还、卡标过期（只在有卡开着时调） */
  dropCards?(): void
  /** 这个进程里写出过的每一条合起来的来源（会话层的 `live.procOrigin`，只读）。声明的私有请求 `originGated` 按它答：只有 'desk' 才算「都是电脑前发的」 */
  processOrigin?(): TurnOrigin | undefined
  /** 声明 `projectRules: { into: 'first-message' }` 的：这次起进程找到的项目规矩原文（会话层 open() 时读好、截好，`acp/projectRules.ts` 的 `projectRulesText`）。
   *  握手开头读一次，并进系统提示正文后面，随它一起送（没有系统提示就单独拼在第一条消息前面） */
  projectRules?(): string | undefined
}

/** 宿主审批认得的结论（由 `approvalPolicy.ts` 导出的 `ACP_APPROVAL_VERDICTS` 派生，不另抄一份）：别的值记一行日志，翻译器按 'deny-error' 拒 */
const KNOWN_VERDICTS: ReadonlySet<unknown> = new Set<AcpApprovalVerdict>(ACP_APPROVAL_VERDICTS)

/** 系统提示送达状态，见 `AcpLive.systemPromptState()` */
export type SystemPromptState = 'idle' | 'channel' | 'sent' | 'pending' | 'none'

/** first-message 时系统提示与用户原文之间的分隔 */
const FIRST_MESSAGE_SEP = '\n\n---\n\n' // i18n-allow: 发给 AI 的分隔

/** 握手与首轮的超时。`session/prompt` **刻意不设** —— 一轮可以跑几小时，
 *  该管它的是空闲回收（`sessionState.ts` 的三档阈值），不是这里。
 *  加长或多加一步之前看登录面板的 `MS.limit`：它要比这几步加起来长（acpSetupLive.test.ts 按这两个常量算） */
export const OPEN_TIMEOUT_MS = 30_000
export const CONFIG_TIMEOUT_MS = 10_000
/** 发完 `session/cancel` 等那条 prompt 响应的上限。
 *  上游 `acp-agent.ts:1091-1103` 收到 cancel 会**立刻**以 `stopReason:'cancelled'` 回响应
 *  （后台再跑最多 5s 的清理），所以这里等的是「立刻」而不是「清理完」。 */
const CANCEL_WAIT_MS = 3_000
/** 取消的收尾窗口：上游收到 cancel 立刻回 cancelled，但**后台还要跑最多 5 秒收尾**（同上，`acp-agent.ts:1091-1103`）。
 *  收尾没做完就把进程 kill 掉，下一条 `session/resume` 会「找不到会话」，整段上下文丢失（`interrupt()` 里的注释写着这条）。
 *  比 5 秒多留 1 秒。只有 `close({ graceful: true })` 会等它：「换插件」的主动重起、它自己接着干的那一段里按停（P2d）；关会话 / 退出应用的 close 仍然立刻 kill。 */
const CANCEL_CLEANUP_MS = 6_000
/** 等旧进程退出的上限 = 收尾窗口 + 2 秒：超时就照常起新进程（记一句日志），不能让「旧进程不退」把会话卡死 */
const PREV_EXIT_WAIT_MS = CANCEL_CLEANUP_MS + 2_000
/** 关会话时等 `session/close` 回包的上限（声明了 `close: 'request-by-capability'` 且对方声明了能关的才等，S2）。
 *  到点没回也结束进程：关会话不能被一个不回话的进程拖住。退出应用 / 关窗口带 `immediate`，请求照写、不等 */
const CLOSE_WAIT_MS = 2_000
/** 它自己接着干的那一段（P2d，见 `noteSelfRun`）安静多久算说完了。协议里没有收尾的信号，只能等：太短，模型想下一步的工夫就被当成说完了
 *  （界面多闪一次「完成」，不丢东西）；太长，说完了还在转、用户排着的下一条跟着等 */
export const SELF_RUN_QUIET_MS = 10_000
/** 声明了 `selfRunFromFrames` 的：一轮回包之后这么久内到的正文 / 思考 / 工具帧当上一轮晚到的，不算它又自己干起来了。
 *  取消掉的那一轮、以及按停了它自己那一段之后，按上游的收尾窗口 `CANCEL_CLEANUP_MS` 算（见 `frameWakeAfter`） */
export const SELF_RUN_LATE_MS = 1_500

function answersPrompt(m: Record<string, unknown>): boolean {
  if (m.method === 'session/request_permission' || m.method === 'elicitation/create') return true
  if (m.method !== 'session/update') return false
  const u = ((m.params as Record<string, unknown> | undefined)?.update ?? {}) as Record<string, unknown>
  if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update' || u.sessionUpdate === 'plan') return true
  if (u.sessionUpdate !== 'agent_message_chunk' && u.sessionUpdate !== 'agent_thought_chunk') return false
  const content = u.content as { type?: unknown; text?: unknown } | undefined
  return !!content && (content.type === 'text' || content.type === undefined ? typeof content.text === 'string' && content.text !== '' : true)
}

/** 对方回「忙」之后隔多久重发（P2f `busyRetry`）：1、2、4 秒，再往后都按 4 秒 */
export const BUSY_RETRY_MS: readonly number[] = [1_000, 2_000, 4_000]
/** 等一段时间；用户按停（signal）就提前结束 */
function busyWait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(() => { signal.removeEventListener('abort', done); resolve() }, ms)
    const done = (): void => { clearTimeout(timer); resolve() }
    signal.addEventListener('abort', done, { once: true })
  })
}

/** 起进程时可额外减掉的工具名（唯一用途：`--tools` 被上游点名拒绝后的自愈重试） */
export interface OpenOpts { removeTools?: readonly string[]; explicit?: ExplicitSend }

/** 续接（`session/resume` / `session/load`）报错算哪一种 */
export type ResumeErrorKind = 'auth' | 'setup' | 'systemPrompt' | 'gone' | 'fatal'

/** 续接报错的判定顺序**写死**（P2a 评审 M-B）：要登录 → 要配置 → 「这次请求带了系统提示、还没不带它重试过」→ 会话没了，其余致命。
 *  **前三种都不清 sessionId**：它们的报错常常也是 RPC 错误回包，先判「没了」就会清掉 resumeId、开新会话，配好 / 登好之后原来那段对话再也接不回。
 *  `systemPrompt`：这次续接请求带了系统提示且还没重试过（任务 6 接：不带它重试同一请求）；`auth` / `setup` 由任务 11 接成待登录。
 *  在那之前三种都按致命处理、保留 sessionId */
export function resumeErrorKind(
  e: Error,
  how: { profile: Pick<AcpProtocolProfile, 'isAuthRequired' | 'isSetupError' | 'isSessionGone'>; systemPrompt: boolean }
): ResumeErrorKind {
  if (how.profile.isAuthRequired?.(e)) return 'auth'
  if (how.profile.isSetupError?.(e)) return 'setup'
  if (how.systemPrompt) return 'systemPrompt'
  return how.profile.isSessionGone(e) ? 'gone' : 'fatal'
}

/** 'auth'（P2a 任务 11，只有 'strict' 的声明会进）：会话那一步报了要登录 / 要配置 —— 进程留着、会话没建成，等用户登录。
 *  这期间直投的消息只排队不泵；登录成功（authenticate）从开会话那步接着握手，终端登录完 `reconnect()` 重开 */
type Phase = 'dead' | 'opening' | 'ready' | 'prompting' | 'auth'

/** 等 `authenticate` 回包的上限（S8）：对方常常要开浏览器让人登录，不套 30 秒的 RPC 超时；interrupt() / close() 能撤 */
export const AUTH_WAIT_MS = 600_000

interface Waiter {
  method: string
  resolve: (v: Record<string, unknown>) => void
  reject: (e: Error) => void
  timer?: ReturnType<typeof setTimeout>
}

/** 斜杠命令清单入口的上限（`available_commands_update` 是对方给的不可信数据，见 `liveCommands`；P2a 任务 9 复核） */
const SLASH_MAX = 200

export interface AcpLive {
  /** 待登录（`phase() === 'auth'`，P2a 任务 11）时用对方的 authenticate 登录：只认 authenticate 型（含「终端跑完再 authenticate」）的方法。
   *  最多等 `AUTH_WAIT_MS`（不套 30 秒的 RPC 超时），cancelAuthenticate() / interrupt() / close() 能撤（撤了回 `{ ok: false }`、不提示）。
   *  authenticate 成功 → 会话那一步报的要登录：同一个进程从开会话那步接着握手（不再 initialize）、放队列，会话开成才回 `{ ok: true }`；
   *  运行中（session/prompt）报的要登录：会话一直活着，不重开、直接回 ready 重发被拒的那条，系统提示状态按进待登录前恢复（最终评审 A 的 I-1）。
   *  接着握手又报要登录（再进待登录、再产 auth.required）、致命失败（照握手失败收尾）、或期间被 close / 换了进程 → `{ ok: false, error }`；
   *  失败 → 提示 `chat.acp.loginFailed`（缺的是配置 → `setupFailed`）、再产一次 `auth.required`，`error` 是对方报的原因。
   *
   *  **产的事件**（登录面板照它写；「+ turn.done」= 只在排着的里有还没收过尾的时才补，等登录时直投进来的就是）：
   *  · 登好、会话能用了 → `auth.cleared`，排着的每条真正写出前各一个 `turn.start`（进待登录时收过尾的才有）；没有排着的就只有前一个
   *  · 对方拒绝登录 → 非致命 `error`、`auth.required`、+ turn.done
   *  · 登录收下了、接着握手又要登录 → `auth.required`、+ turn.done；致命失败 → 致命 `error`、+ turn.done。**这两种都不产 `auth.cleared`**
   *  · 被撤掉、进程没了、被关掉 → 这个方法什么都不产（进程没了 / 关掉各有自己的收尾）。「要登录」一直留着，只有 `auth.cleared` 才算撤掉
   *
   *  `onAccepted`：对方收下登录、还没接着握手那一刻叫一次（没开对话的登录据此重新计握手的时限，`cliLogin.ts`） */
  authenticate(methodId: string, onAccepted?: () => void): Promise<{ ok: boolean; error?: string }>
  /** 用户撤掉登录（P2c-2 任务 2）：**只撤在等对方回话的那次 authenticate**，排着的消息、待登录的状态、进程都不动。
   *  别换成 interrupt()：它会清掉用户排着的消息。没在等（含对方已经收下、在接着握手）什么都不做；对方晚到的回包按未知 id 丢。不产任何事件 */
  cancelAuthenticate(): void
  /** 把会话接回来（终端登录跑完、用户点了「重新连接」或登录面板的「再试一次」）：结束进程（不发 session/close），立刻重开
   *  （续接 / 新开照常判，sessionId 没清；资源准入照走）。只在待登录或进程已不在时有效，别的时候只记日志 —— 正在连时再点一次不会起第二个。
   *
   *  **没有排着的消息也真的去握手**（P2c-2 任务 5 修复第二轮；'legacy' 的 omp 照旧到此为止、下一条消息再重开）：这时没有开着的一轮，
   *  一个 `turn.start` / `turn.done` 都不产，结论只有 `onReady`（做完）、致命 `error`、`auth.required` 三种；途中来的消息排着，握手完发一次。
   *
   *  **有排着的时产的事件**：当场（同步）先 `auth.cleared`（推过 `auth.required`、还没清过才有；没有排着的也是），再给队首那条 `turn.start`
   *  （收过尾的才有）—— 重开要几秒，从这一刻起就算在处理、停得下来。之后看重开的结果，`turn.start` 一定有收尾：
   *  · 开成了 → 队首那条照发，后面收过尾的各自写出前再给 `turn.start`
   *  · 其实没登好 → `auth.required`、`turn.done`（「要登录」又挂上，消息还排着）
   *  · 致命失败 / 握手中进程退出 → 致命 `error`、`message.unsent`（还给用户）、`turn.done`（`auth.cleared` 已经推过，「要登录」不再挂回来）；握手中被关掉 → `message.unsent`、`turn.done` */
  reconnect(): void
  /** 只握手（ACP 通用化 P2b 任务 5：只给 `acp/precheck.ts` 的预检用，会话层不调，会话要重新连走 `reconnect()`）：起进程、initialize + 开会话，**不发任何消息** ——
   *  队列是空的，握手完 pump() 什么都不发。结论经 `deps.onReady`（握手做完）与事件（`auth.required` = 要登录 / 要配置、致命 `error`）读，
   *  用完由调用方 close()。只在进程不在、队列为空时有效，别的时候只记日志 */
  handshakeOnly(): void
  /** 最近一次 initialize 报的登录方式（`profile.authPlans`，没握过手是空）。终端型的 args / env 给主进程起登录终端用，界面只看 `view` */
  authPlans(): readonly import('./auth.ts').AcpAuthPlan[]
  /** 待登录时再产一次 `auth.required`（终端登录没跑完时提醒再试；`note` 换掉 message），等登录时直投进来、还没收过尾的跟着补一个 `turn.done`。
   *  不在待登录什么都不做 */
  promptLoginAgain(note?: string): void
  deliver(message: string, explicit?: ExplicitSend, onSent?: () => void, draft?: string): void
  /** 会话中途改模型 / 强度。走 `session/set_config_option`，不重启、不丢上下文 */
  setParams(patch: { model?: string; effort?: string }): void
  /** 关掉重开、换了进程之后，用着的模型 / 强度由这里自己再设一次（'strict'）：会话层别再按 `rec` 补一份 —— `rec.model`
   *  可能落后于对方自己换过的。'legacy'（omp）是 false，照旧由会话层补 */
  readonly keepsParams: boolean
  /** 下一次 `session/prompt` 之前，先按 `deps.mcpServers(caps)`（caps = 对方 initialize 报的 mcpCapabilities）原地重配本会话的 MCP 服务器。
   *
   *  靠的是 omp 的一个实现细节（18.1.2 `acp-agent` 的 `#x/#R`）：对**本进程里已加载**的会话
   *  再发 `session/resume`，它只断开并重连 MCP、刷新工具注册表，不重放历史、不重启进程
   *  （实测 39ms）。工具注册表在一轮开始时就定了，所以只能在两轮之间做 —— 这里挂在下一轮发出前。
   *  用途：omp 笔纵按需载入（`bizoneOnDemand.ts`）。 */
  refreshMcpBeforeNextPrompt(): void
  interrupt(opts?: { forCard?: boolean }): boolean
  /** 关闭当前连接：通知 session/close，退役状态并结束本连接实际进程。
   *
   *  `graceful`（「换插件」这类主动重起、它自己接着干的那一段里按停）：若刚取消过一轮、上游的后台收尾还没跑完（`CANCEL_CLEANUP_MS`），
   *  不立刻 kill，等收尾窗口结束再 kill——立刻 kill 会让下一条 `session/resume` 找不到会话、上下文丢失。
   *  `graceful` 不管在不在窗口内，都记下旧进程的退出：下一次 `deliver` 重新 open 之前会先等它退出（有上限），新旧进程不会同时碰同一个会话文件。
   *  不带 `graceful`（关会话 / 退出应用 / 空闲回收）一律立刻 kill、也不让下一次 open 等，退出路径不能被延后；
   *  之前被 graceful 延后的旧进程也在这时立刻结束（`onProcessGone()` 同理）——它已不是 transport 的 proc，只剩一个 unref 的定时器拿着，
   *  不补这一步，退出应用 / 关会话 / 资源面板「停止」都会漏掉它。
   *  没在跑、而队列里还有没收过尾的消息时（等旧进程退出 / 等资源准入 / 握手中 / 待登录），close 会补一个 interrupted 的 `turn.done`（与 `interrupt()` 的
   *  opening 分支一致），排着的非显式消息逐条产 `message.unsent`；omp 带 `immediate` 时例外：只收正在等的那一轮，不产 `message.unsent`。
   *
   *  告诉对方怎么关由声明的 `close` 定（P2a 任务 5，S2）：'notify'（omp）照旧发通知；'request-by-capability' 只在对方声明了
   *  `sessionCapabilities.close` 时往旧进程直写 `session/close` **请求**（独立 id），收到这个进程的回包或 `CLOSE_WAIT_MS`（2 秒）到点再 kill，
   *  没声明就不发、当场 kill。等回包与 graceful 的收尾窗口共用 `lingering` 那一个槽：同时要用时取两者较晚的时刻、只挂一个定时器（N-d）。
   *  `immediate`（退出应用、关窗口）：请求照写，立刻 kill。删会话那条路 close() 之后紧跟 onProcessGone()，等于当场 kill */
  close(opts?: { graceful?: boolean; immediate?: boolean }): void
  /** 渲染层点了审批卡片。不是这条路的 id 返回 false */
  resolveApproval(approvalId: unknown, decision: unknown): boolean
  /** 进程没了（外部 kill / 空闲回收 / 崩了）。幂等 */
  onProcessGone(): void
  /** 数据层要的会话累计。**是 `sessionStats()` 不是 `stats()`** —— 后者含花费，
   *  而花费已经经 `turn.done.costUsd` 进了 `tally`，两处都给就会被加两遍 */
  stats(): ReturnType<AcpTranslator['sessionStats']>
  /** 当前用的模型（服务端报的那个），会话层用它补 `session.ready` */
  model(): string | undefined
  phase(): Phase
  /** 最近一次 initialize 回包里的 `agentCapabilities`（没握过手是 undefined；回包没带按空对象记 —— schema 的缺省就是「都不支持」） */
  agentCapabilities(): Readonly<Record<string, unknown>> | undefined
  /** 下一次有 resumeId 时会怎么接回会话。声明 'resume-only'（omp）恒 'resume'；'by-capability' 没握过手是 undefined */
  resumeLevel(): ResumeLevel | undefined
  /** 空闲回收能不能收它（G4）：= 声明的 `reapable(agentCapabilities())`，没握过手为 true。
   *  会话层 `reapIdleSessions` 据此跳过接不回上下文的会话；预算回收、关会话、退出应用照常结束它 */
  reapable(): boolean
  /** 系统提示（角色契约、插件指引……）送到没有（P2a 任务 6）。界面绝不能把还没送到的约束当成已生效。五个取值：
   *  'idle'    进程不在（还没开过 / 已关 / 进程没了）—— 还不知道下一次会送什么（正文要到下一次 open() 才重算），**什么都不能算已送达**，
   *            界面按会话层自己手上的角色契约判「待送」；初值就是它，close()、onProcessGone()、进程退出（都经 onGone）都落回它；
   *  'none'    会话开着、这次没有系统提示正文；
   *  'channel' 声明 'launch-arg'，或 'acp' 且这次握手带上了；
   *  'pending' 要拼在下一条非显式消息前面、还没写出（first-message，每次（重）开会话复位到这里；'acp' 握手没落地前也是它）；
   *  'sent'    已随一条非显式消息**真正写进进程 stdin**。
   *  所有声明同一语义；一变就推 `{ k: 'systemPrompt.state' }`（只在声明了 `liveUpdates` 时推，omp 不推） */
  systemPromptState(): SystemPromptState
}

export interface AcpLiveOptions {
  /** 卡片 id 前缀，会话层传 `<liveId>:` —— 两个 omp 会话的 toolCallId 可能撞，
   *  不加前缀会让它们在同一张全局表里互相顶掉 */
  idPrefix: string
  /** 会话建立后要下发的模型 / 强度。**在第一条 prompt 之前发**，
   *  否则用户选的模型一次都不会生效（`session/new` 收不了 model 参数） */
  model?: string
  effort?: string
  /** 恢复用的 ACP sessionId（= `SessionRecord.resumeId`） */
  resumeId?: string
  /** A scoped role start must not silently continue under a new session or a refused model. */
  personalRoleSession?: boolean
  /** 拿到 sessionId 时回调，会话层据此写 `SessionRecord.resumeId` */
  onSessionId?(id: string): void
  /** 协议层的 agent 差异（见 `acp/profile.ts`）。omp 传 `omp/acpProtocol.ts` 的 `ompAcpProtocol` */
  profile: AcpProtocolProfile
  /** 这段对话是不是「不许它换模式」的那一档（带角色、定时任务、团队成员；会话层 `makeAcpLive` 的 `locked`，P2a 任务 8）。
   *  「没先问就动手」时用：锁着的停下这一轮，没锁的只提示。用到那一刻才问，不缓存。不给 = 没锁 */
  locked?: () => boolean
}

/** 退役的握手（close 之后新的 open 已经起来）续跑时抛它：调用方认出来就安静退出，不改 phase、不发事件 */
function retiredHandshake(): Error {
  return Object.assign(new Error('retired handshake'), { retired: true })
}
const isRetired = (e: unknown): boolean => !!(e as { retired?: unknown } | null)?.retired

/** 一条没发出去就收尾的中断 turn.done（每次新造一个：事件对象下游可能就地改） */
const turnAborted = (): ChatEvent => ({ k: 'turn.done', interrupted: true, usageKnown: false, usage: { inputTokens: 0, outputTokens: 0 } })

export function createAcpLive(deps: AcpDeps, cwd: string, opts: AcpLiveOptions): AcpLive {
  // 只在这里读一次：下面 `open(admitted?, opts?)` 与 `close(opts?)` 的参数也叫 opts，会遮蔽外层的
  const profile = opts.profile
  /** 同上：open() 里（握手中途进程退出那条致命错误）要用，那里的 opts 是 OpenOpts */
  const personalRoleSession = opts.personalRoleSession === true
  const approvals: AcpApprovals = createAcpApprovals()
  const decide = (ask: ApprovalAsk): Promise<ApprovalOutcome> => approvals.decide(ask)
  const texts = profile.texts
  // **翻译器只造一次，跨 restart 复用。**
  // 它的累计（花费、上下文分母）活在自己的闭包里；重建就归零，
  // 于是一个被空闲回收又唤醒的会话，团队面板同一行上 `tally.costUsd` 还是 $1.2、
  // 而 `stats` 变成空 —— 两个花费数字自相矛盾，还没人报错。
  // 宿主审批（P2a 任务 7）：只有 'host-policy' 的声明才先问会话层；omp（'agent-enforced'）不传，照今天全部弹卡
  /** 最近一次交给对方的 MCP 服务器名（建 / 续会话、两轮之间重配时换）：免点的工具只认这段对话真接着的（`acp/freeTools.ts`） */
  let attachedServers: readonly string[] = []
  const mcpServersNow = (): AcpMcpServer[] => {
    const servers = deps.mcpServers(mcpCapsNow())
    attachedServers = servers.map((s) => s.name)
    return servers
  }
  const policy =
    profile.approvals === 'host-policy'
      ? (ask: ApprovalAsk, tool?: ToolIdentity): AcpApprovalVerdict => {
          if (deps.decideApproval) {
            // 判定抛错：记下原因再拒（结论 'deny-error'，界面说「宿主判定出了错」，不冤枉成来源不对）
            try {
              // 工具身份由翻译器按声明解读（P2g 任务 3：旧的 askToolName 已换算成同一个形状）；没有 = 名字不明，不免点
              const freeTool = freeToolOf(tool ?? {}, attachedServers)
              const v = deps.decideApproval(freeTool ? { ...ask, freeTool } : ask)
              // 认不出的结论：翻译器会按 'deny-error' 拒；这里只记结论值（不记工具标题与内容）
              if (!KNOWN_VERDICTS.has(v)) deps.log(`${profile.logTag} 宿主审批回了认不出的结论，已拒：${String(v).slice(0, 80)}`)
              return v
            } catch (e) {
              deps.log(`${profile.logTag} 宿主审批判定出错，已拒：${e instanceof Error ? e.message : String(e)}`)
              return 'deny-error'
            }
          }
          deps.log(`${profile.logTag} 没接 decideApproval，审批一律按「不是电脑前发的」拒`)
          return 'deny-origin'
        }
      : undefined
  /** 摆出去还没人回的征询卡（对方的提问，P2f 任务 4）：它自己接着干的那一段里，有卡等着就还没说完（waitForQuiet） */
  let cardsOpen = 0
  const askCard = deps.askCard
    ? (spec: CardSpec, unshown: string): Promise<CardAnswer | null> => {
        cardsOpen++
        let p: Promise<CardAnswer | null | 'unshown'>
        try {
          p = Promise.resolve(deps.askCard?.(spec) ?? null)
        } catch {
          p = Promise.resolve(null)
        }
        return p
          .then((a) => {
            if (a !== 'unshown') return a
            deps.emit({ k: 'error', fatal: false, message: unshown })
            return null
          })
          .finally(() => { cardsOpen-- })
      }
    : undefined
  /** 没人等的卡收掉（见 `deps.dropCards`） */
  const dropCards = (): void => { if (cardsOpen > 0) deps.dropCards?.() }
  const translator = createAcpTranslator(decide, cwd, { profile, idPrefix: opts.idPrefix, now: deps.now, ...(policy ? { policy } : {}), ...(askCard ? { askCard } : {}) })
  translator.onEvent((e) => deps.emit(e))

  let admission: AbortController | null = null
  let phase: Phase = 'dead'
  let proc: AcpProcess | null = null
  let sessionId = opts.resumeId
  /** 最近一次 initialize 回包里对方声明的能力（续接 / 关会话 / 能不能回收都看它）。跨进程留着：重开时新的 initialize 回包会盖掉它 */
  let agentCaps: Caps | undefined
  let currentModel: string | undefined
  let buf = ''
  let stderrTail: string[] = []
  let nextId = 0
  let waiters = new Map<number, Waiter>()
  let activePrompt: object | null = null
  let dispatchAbort:AbortController|null=null
  let promptSent=false
  let cancelTimer: ReturnType<typeof setTimeout> | undefined
  /** 最近一次「取消之后收到 session/prompt 的响应」的时刻（deps.now()）；上游的后台收尾从这时起约 5 秒，见 CANCEL_CLEANUP_MS */
  let lastCancelSettledAt = -Infinity
  /** 当前进程的退出信号（open() 里建，进程 exit 时 resolve） */
  let currentExit: Promise<void> | null = null
  /** 已被 close() 的旧进程的退出信号；下一次 open 之前等它（有上限），等完清空 */
  let exiting: Promise<void> | null = null
  /** close() 之后延后 kill 的旧进程（transport 的 proc 已清空，只剩这个记录和它的定时器）。两种延后共用**这一个槽**（N-d）：
   *  graceful close 在取消收尾窗口内（等收尾跑完）、对方声明了 close 时等 `session/close` 回包（最多 CLOSE_WAIT_MS）。
   *  同时要用就取两者较晚的时刻，只挂一个定时器：`closeId` 还在 = 回包没到；`cleanupUntil`（deps.now() 的时刻）= 收尾窗口到哪，
   *  没有收尾窗口就不带（回包一到当场 kill，不去拿可能往回跳的墙钟算剩余）。
   *  不带 graceful 的 close()、onProcessGone() 先 killLingering()：退出应用 / 关会话 / 资源面板「停止」都经 acp.close()，一处覆盖。 */
  let lingering: { proc: AcpProcess; timer: ReturnType<typeof setTimeout>; closeId?: number; cleanupUntil?: number } | null = null
  function killLingering(): void {
    if (!lingering) return
    const { proc: old, timer } = lingering
    lingering = null
    clearTimeout(timer)
    exiting = null // 立刻结束了，下一次 open 不用再等
    old.kill()
  }
  /** 延后 `delayMs` 再 kill 这个旧进程（占 lingering 那一个槽）。它自己先退出了，定时器作废 */
  function linger(old: AcpProcess, oldExit: Promise<void> | null, delayMs: number, closeId: number | undefined, cleanupUntil: number | undefined): void {
    lingering = { proc: old, timer: lingerTimer(old, delayMs), closeId, cleanupUntil }
    void oldExit?.then(() => { if (lingering?.proc === old) { clearTimeout(lingering.timer); lingering = null } })
  }
  function lingerTimer(old: AcpProcess, delayMs: number): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => { if (lingering?.proc === old) lingering = null; old.kill() }, delayMs)
    timer.unref?.()
    return timer
  }
  /** 旧进程回了 `session/close`：收尾窗口也过了就当场 kill，没过就把那一个定时器改到窗口结束（不另挂一个）。
   *  不清 `exiting`：graceful 的下一次 open 仍等它真的退出 */
  function closeReplied(): void {
    const l = lingering
    if (!l) return
    l.closeId = undefined
    // 时钟往回跳时剩余时长可能超过窗口本身：最多按 CANCEL_CLEANUP_MS 算（同 close() 里 sinceCancel 的处理）
    const rest = l.cleanupUntil === undefined ? 0 : Math.min(CANCEL_CLEANUP_MS, l.cleanupUntil - deps.now())
    clearTimeout(l.timer)
    if (rest > 0) {
      l.timer = lingerTimer(l.proc, rest)
      return
    }
    lingering = null
    l.proc.kill()
  }
  function clearCancel(): void {
    if (cancelTimer) clearTimeout(cancelTimer)
    cancelTimer = undefined
  }
  /** `ended`：这条所在的那一轮在等登录时已经收过尾（界面上不转了），真正重发之前要重新给个开头 —— 见 startAgain。只有进过待登录的会置（omp 永远没有） */
  const queue: { message: Outgoing; explicit?: ExplicitSend; onSent?: () => void; ended?: true }[] = []
  const clearQueue = (): void => { for (const entry of queue) entry.explicit?.fail(); queue.length = 0 }
  /** 排着的里还有没收过尾的一轮（会话层投递时推过 turn.start，显式的只置了忙）：这些发不出去了，就欠一个 turn.done ——
   *  主进程的忙（rec.busy）对 ACP 会话只由它清，致命错误不清；漏了，用户的下一条一直停在共用队列里（「待发送 · 1」）。
   *  清队列 / 标收尾**之前**算；几条一起只欠一个。已经收过尾的不算，免得同一轮收两次（按停撤掉的本来就不在队列里了） */
  const turnOwed = (): boolean => queue.some((entry) => !entry.ended)
  /** 没开成（握手失败 / 握手中进程退出），报完致命错误、欠着一轮时怎么收：声明给了就补一句「那条没发出去」（用户那条还在对话里，
   *  光有原因看不出它去没去成；「没接受角色要的模型」那句自己说了、或都已经还给用户了（`told`），不重复），再补中断的 turn.done */
  const settleOwed = (reason: string, told: boolean): void => {
    const note = told || reason === texts.roleModelRefused() ? undefined : texts.notSent?.()
    if (note) deps.emit({ k: 'error', fatal: false, message: note, untilNextTurn: true })
    deps.emit(turnAborted())
  }
  /** 进程都还没有就没起来的两个出口（没装 / 文件夹不在、资源准入报错）：收法同上。omp 这两处一直只有原因，不补那句；
   *  `said` = 原因自己就说了没启动（等资源超时、已取消等待） */
  const settleUnopened = (told: boolean, said = false): void => settleOwed('', told || said || profile.lifecycle !== 'strict')
  /** 没开成的几个出口清队列都走这里（显式发送按失败落地）。返回的那步在报完原因之后、补 turn.done 之前叫：
   *  **等过登录的逐条还给用户**（message.unsent，对话里一句「没发出去」带「恢复草稿」，同 close()）—— 只清掉的话它无声丢了：气泡还在，
   *  看着像发出去了（2026-12-10 真机）。没等过登录的不在这里还：从共用队列放出来的由它放回队首，再还就成了两份；直投的由 settleOwed 那句说明。
   *  回 true = 排着的都还了，不用再补那句 */
  function dropQueue(): () => boolean {
    const back = queue.filter((entry) => entry.message.waited && !entry.explicit).map((entry) => entry.message.draft)
    const told = back.length > 0 && back.length === queue.length
    clearQueue()
    return () => {
      for (const text of back) deps.emit({ k: 'message.unsent', text, reason: tm('chat.acp.notSent') })
      return told
    }
  }

  // ── 待登录（P2a 任务 11，S8 / G3 / M-B）──────────────────────────────────
  // 只有 'strict' 的声明会进（omp 不声明 isAuthRequired / isSetupError，永不进）。会话那一步（session/new | resume | load）报要登录 /
  // 要配置、或 session/prompt 报要登录 → phase 'auth'：进程留着，产 auth.required，不产 error、不清 sessionId（M-B：登好 / 配好之后
  // 原来那段对话还接得回）。这期间直投的消息只排队；会话层的共用队列不放行 'auth'（M-A），登录收尾由会话层重新判。
  /** 最近一次 initialize 回包的 authMethods（原样；登录方式按声明现算） */
  let authRaw: unknown
  /** 进待登录时那次要求：要登录还是要配置、对方原话（再产 auth.required 时用） */
  let authNeed: { need: 'login' | 'setup'; message?: string } | null = null
  /** 撤掉在等的 authenticate（interrupt() 用）；没在等是 null */
  let authCancel: (() => void) | null = null
  /** 这个报错要先登录 / 先配置吗（只认 'strict' 声明；退役的握手不算） */
  function authNeedOf(e: unknown): 'login' | 'setup' | null {
    if (profile.lifecycle !== 'strict' || !(e instanceof Error) || isRetired(e)) return null
    if (profile.isAuthRequired?.(e)) return 'login'
    if (profile.isSetupError?.(e)) return 'setup'
    return null
  }
  /** 会话那一步的报错：要登录 / 要配置的打上标记再抛（握手失败那条按标记进待登录，别的步骤的同样错误码不算） */
  function markAuth(e: unknown): unknown {
    const need = authNeedOf(e)
    return need ? Object.assign(e as Error, { needsAuth: need }) : e
  }
  /** 对方报错原文给 auth.required 的 message：data 里的原因优先（goose 的 message 只是 "Internal error"）。横幅里只放一行：
   *  控制字符（`\p{Cc}`，含换行）先换成空格，免得前后两行的字粘在一起；再去掉双向 / 零宽，截 300 字 */
  function authMessageOf(e: unknown): string | undefined {
    const rpc = (e as { rpc?: { message?: unknown; data?: unknown } } | null)?.rpc
    const raw = rpc ? errorDetail(rpc.data) || (typeof rpc.message === 'string' ? rpc.message : '') : e instanceof Error ? e.message : ''
    return clip(stripInvisible(raw.replace(/\p{Cc}/gu, ' ')).trim(), 300) || undefined
  }
  function emitAuthRequired(note?: string): void {
    if (!authNeed) return
    const message = note ?? authNeed.message
    const methods = profile.authPlans(authRaw).map((p) => ({ ...p.view }))
    authShown = true
    deps.emit({ k: 'auth.required', agent: profile.agentName(), methods, need: authNeed.need, ...(message ? { message } : {}) })
  }
  /** 推过 auth.required、还没清：界面上挂着「要登录」（P2c-2 任务 3）。只有 emitAuthRequired 置它，所以 omp 永远是 false、下面那句一次都不推 */
  let authShown = false
  /** 登好了（会话能用了，或用户说登好了、开始重新接上）：让界面撤掉「要登录」。**等登录时进程没了、撤掉登录不许调** —— 用户仍然没登录 */
  function clearAuthShown(): void {
    if (!authShown) return
    authShown = false
    deps.emit({ k: 'auth.cleared' })
  }
  /** 要等登录了：排着的这些跟着这一次收尾。返回还欠不欠一个 turn.done（调用方推，次序各有各的）。
   *  显式发送不留着等：那个中断的 turn.done 一到，会话层就把它判成失败（session.ts handleEvent 开头），登好再发没有意义，
   *  留在队里还会让重连卡在它的校验上、把排在后面的普通消息一起丢掉 —— 当场按失败落地、提示一句、移出队列（和 session/prompt 报要登录时同一句） */
  function settleWaiting(): boolean {
    const owed = turnOwed()
    const ordinary = queue.filter((entry) => !entry.explicit)
    if (ordinary.length < queue.length) {
      clearQueue()
      queue.push(...ordinary)
      deps.emit({ k: 'error', fatal: false, message: tm('errCore.chat.explicitSendStopped') })
    }
    for (const entry of queue) { entry.ended = true; entry.message.waited = true }
    return owed
  }
  /** 待登录期间又问了一次要登录（对方拒绝了登录、登录终端没跑成）：等登录时直投进来的消息，会话层给过 turn.start 而它们只能排着 ——
   *  补一个中断的 turn.done，别让界面在「要登录」下面一直转。没有开着的轮次就只再问一次 */
  function askLoginAgain(note?: string): void {
    const owed = settleWaiting()
    emitAuthRequired(note)
    if (owed) deps.emit(turnAborted())
  }
  /** 收过尾的那条真正要重发了：重新给它一个开头，界面才会重新显示在处理、停止键才出得来（P2c-2 任务 3）。没收过尾的什么都不推
   *  （收过尾的不会是显式发送，settleWaiting 已经移走）。开头只能在这里推，不能放进 onSent（会话层那个回调里不许推事件，loginIpc.test.ts 钉着）。
   *  **推了开头就一定要有收尾**：重连之后没开成的那几条路都按 turnOwed 补（handshakeFatal、握手中进程退出、close） */
  function startAgain(entry: (typeof queue)[number]): void {
    if (!entry.ended) return
    entry.ended = undefined
    deps.emit({ k: 'turn.start' })
  }
  /** 进待登录时这个进程上的会话已经建成（只有 session/prompt 报要登录那条路给，P2a 最终评审 A 的 I-1）：哪个进程、进待登录前的系统提示状态
   *  与通道、被拒的那条写出时有没有消耗 first-message 前缀。authenticate 成功且进程没换时据此直接回 ready、**不重开会话** ——
   *  原来那个会话一直活着：重开的话接不回的（kiro）会开新会话丢上下文，只能 load 的会把整段历史再重放一遍，前缀也会在同一段对话里再拼一次。
   *  每次进待登录都重设（会话那一步进来的是 null：会话没建成，登好照旧接着握手）；终端登录 reconnect() 换了进程，`proc` 就对不上 */
  let authLive: { proc: AcpProcess; state: SystemPromptState; attach: boolean; consumed: boolean } | null = null
  /** 进待登录。`turnDone`：队列里排着的消息这一轮发不出去了，补一个中断的 turn.done（session/prompt 那条路由 endTurn 补，不再补；
   *  都已经收过尾的也不补 —— 登录通过、接着握手又报要登录就是这样）。
   *  `live`：会话已经建成时的快照（见 authLive），会话那一步进来的不给 */
  function enterAuth(need: 'login' | 'setup', e: unknown, turnDone: boolean, live: typeof authLive = null): void {
    phase = 'auth'
    authLive = live
    const message = authMessageOf(e)
    authNeed = { need, ...(message ? { message } : {}) }
    // 会话没建成：挂在会话请求上的通道 / 已写出的前缀都不作数，下一次握手开头按正文重算（登录后重发的那条会再带前缀）
    spAttach = false
    setSpState('idle')
    deps.log(`${profile.logTag} 要先${need === 'login' ? '登录' : '配置'}，进程留着、等登录`)
    const owed = settleWaiting()
    emitAuthRequired()
    if (turnDone && owed) deps.emit(turnAborted())
  }
  /** 握手失败（不重试的那条）收尾：报致命（带 stderr 尾巴 —— 对方自己的报错比我们编的准）、清队列、回 dead；
   *  排着的里有没收过尾的，最后补一个中断的 turn.done（见 turnOwed）。
   *  openOrPump 的握手失败与登录后接着握手失败共用（任务 11a 复核 Minor 2）。
   *  「缺模型」那支已经在 handshake 里发过一条更准的了，这里不重复发（没声明 missingModel 的 agent 一条都不压）。
   *  **没开成的进程一律结束**（通用声明 P2b 任务 5 起；omp 2026-12-10 起）：没人再用它，留着就每重发失败一次多一个，直到退出应用；
   *  没设成「动手前先问」的那种还停在一个不先问的模式里。它之后的 exit 被 p.onExit 的 proc !== p 挡掉，不会再报一次。
   *  待登录 / 待配置不经这里（openOrPump 与 continuedHandshakeFailed 先认 needsAuth 进 enterAuth），进程照留着等登录或重连 */
  function handshakeFatal(msg: string, failed: AcpProcess | null): void {
    if (!profile.missingModel?.matches(msg)) {
      deps.emit({ k: 'error', fatal: true, message: opts.personalRoleSession ? msg : `${msg}${tail()}` })
    }
    const owed = turnOwed()
    const handBack = dropQueue()
    failed?.kill()
    onGone('握手失败')
    const told = handBack()
    if (owed) settleOwed(msg, told)
  }
  /** 登录后接着握手失败了：照握手失败那条收尾（只是没有工具自愈重试）；又报要登录的再进待登录。
   *  返回给 authenticate 的结果：退役（被 close / 换了进程）、致命、又要登录都是 `{ ok: false }`（任务 11a 复核 Minor 1） */
  function continuedHandshakeFailed(e: unknown, me: AcpProcess | null): { ok: false; error: string } {
    if (isRetired(e) || proc !== me) return { ok: false, error: texts.notRunning() }
    const need = (e as { needsAuth?: 'login' | 'setup' }).needsAuth
    if (need) {
      enterAuth(need, e, true)
      return { ok: false, error: authNeed?.message ?? texts.rpcFailed('authenticate') }
    }
    const msg = (e as Error).message || String(e)
    handshakeFatal(msg, me)
    return { ok: false, error: msg }
  }
  /** 见 `refreshMcpBeforeNextPrompt`。握手本身就会按最新清单连 MCP，所以握手会清掉它 */
  let mcpDirty = false
  /** 待下发的模型/强度。握手期改的排到这里，握手完与首次下发合并成一次 */
  let pendingParams: { model?: string; effort?: string } = {
    model: opts.model,
    effort: opts.effort
  }
  /** 这个会话此刻用着的、选出来的模型 / 强度（对方接受过的，或它自己中途换的）。待下发的那份第一次握手就发掉清空了；换了新进程
   *  （登录后重连、对方进程退出后重开、空闲回收）对方报的是它自己的默认，不再设一次，用户选的就悄悄没了（P2c-2 整支终审）。
   *  重开会话时整份取出、并进待下发（sessionStep），接受了再记回来 —— 不再被接受的就不会每次重开都试。
   *  从没选过、对方也没换过就是空的：什么都不发。'legacy'（omp）也记，但只用来回答「没换成时真在用哪个」（switchRefused），重开不取它、报文照今天 */
  let inUse: { model?: string; effort?: string } = {}
  /** 上一次换模型等到超时都没回：`currentModel` 记的是我们要的那个（`wanted`），换没换成不知道。这时选哪个都要发，不走「本来就是它」那条近路。
   *  对方报了它在用哪个、接受了下一次、或换了进程，就又确定了；报的不是 `wanted` = 其实没换，见 settleUnsure。
   *  `from` / `was` = 最后一次确定时它在用的模型、与那时 `inUse` 记的（没选过是 undefined） */
  let unsure: { wanted: string; from?: string; was?: string } | null = null
  /** 这个会话里认出过的配置项 id。重开的回包没带配置项清单时（schema 里是可选的，只有 session/load 的几家没有记录）照它发；
   *  带了清单、里面却没有那一项，就是真没有了，不猜 */
  let knownIds: { model?: string; effort?: string } = {}
  /** 这个进程报过配置项清单没有（每次起进程清） */
  let optionsSeen = false

  // ── 系统提示（P2a 任务 6）────────────────────────────────────────────────
  // 三个通道由声明的 `systemPrompt` 定（见 `acp/profile.ts`）。首批 10 家握手时都没声明 `sessionCapabilities.systemPrompt`，
  // 所以通用 agent 实际多半走 first-message：拼在第一条**非显式**消息前面。「送到」只认**真正写进进程 stdin** 那一刻
  // （`call()` 里非显式那支的 `send()` 返回 true —— 见 prompt() 交给 call 的 onSent），不在入队、准入、交给 runPrompt 时算：
  // 准入被取消 / dispatchAbort 撤掉 / 写失败的那条都没写出去，前缀留给下一条。显式发送（用户预览过的冻结原文）不拼、不消耗。
  /** 这次握手读到的正文（每次握手开头重读 `deps.systemPrompt()`） */
  let spText: string | undefined
  /** 这次握手的 session/new|resume|load 要带 systemPrompt 字段（'acp' 且对方声明了通道、还没被拒过） */
  let spAttach = false
  /** 初值 'idle'：还没开过，不知道这次会送什么（不是「没有正文」） */
  let spState: SystemPromptState = 'idle'
  function setSpState(next: SystemPromptState): void {
    if (next === spState) return
    spState = next
    // 状态一变就推；只在 liveUpdates 的声明下推（omp 不推，金样不变）
    if (profile.liveUpdates) deps.emit({ k: 'systemPrompt.state', state: next })
  }
  /** session/new|resume|load 的 systemPrompt 字段（schema 1.35.0 的 `mode: 'append'` + 内容块） */
  function withSystemPrompt(params: Record<string, unknown>): Record<string, unknown> {
    return spAttach && spText ? { ...params, systemPrompt: { mode: 'append', content: [{ type: 'text', text: spText }] } } : params
  }
  /** 带了 systemPrompt 的请求被对方拒了：只认 JSON-RPC 错误回包，且不是 -32000（要登录不是「不认这个字段」）、
   *  也不是 -32002（schema 的 Resource not found = 会话没了，直接走「会话没了」开新会话，新会话照样带通道；任务 6 复核 Minor 1）；
   *  超时 / 进程退出不算 */
  function rejectsSystemPrompt(e: unknown): boolean {
    const rpc = (e as { rpc?: { code?: unknown } } | null)?.rpc
    return !!rpc && rpc.code !== -32000 && rpc.code !== -32002
  }
  /** 通道走不通：退成拼在第一条消息前面，记日志 */
  function fallBackToFirstMessage(why: string): void {
    spAttach = false
    // why 里可能夹着对方的错误文本：净化截断再进日志（最终评审 B 的 Minor 3）
    deps.log(`${profile.logTag} ${safeText(why, 300)}，系统提示改为拼在第一条消息前面（systemPrompt first-message）`)
    setSpState('pending')
  }
  /** 握手开头：读正文、按声明定通道。每次（重）开会话都走这里 —— first-message 复位成 pending、再带一遍 */
  function beginSystemPrompt(): void {
    spAttach = false
    const text = deps.systemPrompt?.()
    // 声明了规矩进首条的（P2f `projectRules: { into: 'first-message' }`）：规矩原文接在说明后面，随它一起送
    const rules = deps.projectRules?.()
    spText = [text, rules].filter((x): x is string => !!x).join(FIRST_MESSAGE_SEP) || undefined
    if (!spText) return setSpState('none')
    // 'acp' 握手没落地前也是 pending：通道要等对方声明过、请求成功了才算 channel
    setSpState(profile.systemPrompt === 'launch-arg' ? 'channel' : 'pending')
  }
  /** initialize 回包到了：'acp' 看对方声明没声明 `sessionCapabilities.systemPrompt` */
  function chooseSystemPromptChannel(): void {
    if (!spText || profile.systemPrompt !== 'acp') return
    if (systemPromptCapable(agentCaps)) spAttach = true
    else fallBackToFirstMessage('对方没声明 sessionCapabilities.systemPrompt')
  }
  /** 开新会话：带了 systemPrompt 被拒（非 -32000）→ 不带它重发一次、改 first-message */
  async function newSession(mcpServers: AcpMcpServer[]): Promise<Record<string, unknown>> {
    const attached = spAttach
    const me = proc
    try {
      const res = await call('session/new', withSystemPrompt({ cwd, mcpServers }), OPEN_TIMEOUT_MS)
      if (proc !== me) throw retiredHandshake()
      if (attached) setSpState('channel')
      return res
    } catch (e) {
      // 退役的握手不再往（新的）进程补发请求（P2a 任务 8 修的竞态，见 handshake）
      if (isRetired(e) || proc !== me) throw retiredHandshake()
      if (!attached || !rejectsSystemPrompt(e)) throw e
      fallBackToFirstMessage(`session/new 带 systemPrompt 被拒（${(e as Error).message}）`)
      return call('session/new', { cwd, mcpServers }, OPEN_TIMEOUT_MS)
    }
  }

  // ── 会话状态快照（M9）────────────────────────────────────────────────────
  // 配置项可能来自握手回包、`session/set_config_option` 的回包（schema 1.35.0 规定带完整清单），也可能来自 `config_option_update`
  // 通知（任务 9 起斜杠命令也走这套）。**新旧按报文到达的先后比**（onLine 给每一行编的号 `lineSeq`），不按「哪段代码先跑到」比：
  // spawn.ts 收到一块 stdout 后同步逐行回调，而等回包的那段（握手 / applyParams）要再等一个微任务才续跑 —— 回包后面紧跟的通知
  // （同一块里）会先被处理，续跑时再拿较旧的回包去盖，就把新的丢了（任务 4 复核 Important #1）。
  // 所以：通知在 onLine 里当场按自己的号收；回包的号由 onLine 记进 `replyAt`，续跑时拿它去比，比手上的旧就不收（`stamped`）。
  // 握手期（opening）收下的只标 `capsHeld`，落到 ready 时按最新那份补发一次 capabilities（passes() 在握手期只放审批与报错）。
  /** 每处理一行加一 */
  let lineSeq = 0
  /** 我们请求的回包（resolve 出去的那个对象）是第几行到的 */
  const replyAt = new WeakMap<object, number>()
  /** 一个回包是第几行到的；不是对象（记不了）就当作刚到 —— 等同今天「回包说了算」 */
  const seqOf = (res: unknown): number => (res && typeof res === 'object' ? replyAt.get(res) : undefined) ?? lineSeq
  /** 当前的配置项快照（握手回包、set_config_option 回包或 config_option_update）。发 set_config_option 用它认出来的配置项 id，
   *  认不出才退回声明的 `config.ids`（omp 的读法不报 id，所以永远走声明的 model / thinking，报文照旧）。
   *  `fromSession`：来自握手回包 —— 发 capabilities 时认不出的那项不带（omp 金样照旧）；会话中途来的发 []，界面清掉旧下拉 */
  let config: { read: AcpConfigRead; seq: number; fromSession: boolean } | undefined
  /** 当前的斜杠命令清单快照（`available_commands_update`，P2a 任务 9；只有声明了 `liveUpdates` 的才收，omp 照今天丢）。
   *  和配置快照同一套：按报文到达的号比新旧、每次起进程清空。session/new 回包本身不带命令，命令只靠通知送来 ——
   *  要紧的是「握手期到的记着、落 ready 时随同一次 capabilities 补发」（opencode 在 session/new 回包后立刻就推，握手期
   *  passes() 会挡翻译器的事件，所以和配置一样在原始报文上读）。**别拆成单独的事件又共用 `capsHeld`**：握手期到的命令会丢 */
  let commands: { list: { name: string; description?: string }[]; seq: number } | undefined
  /** 握手期收下过新的配置或命令、还没发给界面：落到 ready 时补发一次 */
  let capsHeld = false
  /** 最近一次 session.ready 报的模型（握手期间对方自己换了模型时，落到 ready 判要不要补一条） */
  let readyModel: string | undefined

  /** 收下一份配置项快照；比手上的旧（号更小）就不收、返回 false。收下就以它为准更新当前模型 */
  function stamped(read: AcpConfigRead, seq: number, fromSession: boolean): boolean {
    if (config && seq < config.seq) return false
    config = { read, seq, fromSession }
    knownIds = { model: read.modelConfigId ?? knownIds.model, effort: read.effortConfigId ?? knownIds.effort }
    currentModel = read.model
    return true
  }

  /** 换模型没回应之后，对方报了它在用哪个：不是要的那个 = 其实没换，把选的退回来（同「没接受」，提示当时已经报过）。回退没退 */
  function settleUnsure(read: AcpConfigRead): boolean {
    const doubt = unsure
    if (!doubt || !read.model) return false
    unsure = null
    if (read.model === doubt.wanted) return false
    if (inUse.model === doubt.wanted) {
      const back = read.model === doubt.from ? doubt.was : read.model
      if (back === undefined) delete inUse.model
      else inUse.model = back
    }
    deps.paramsRefused?.({ model: doubt.wanted }, { model: inUse.model ?? '', effort: inUse.effort ?? '' })
    return true
  }

  /** 快照 → capabilities 事件：配置项按配置快照，`nativeSlash` 按命令快照（收到过才带；omp 永远收不到，事件形状照旧） */
  function capabilitiesOf(snap: NonNullable<typeof config>): ChatEvent {
    const r = snap.read
    const slash = commands ? { nativeSlash: commands.list.map((c) => ({ ...c })) } : {}
    if (snap.fromSession) return { k: 'capabilities', models: r.models, effortLevels: r.effortLevels, ...slash }
    return { k: 'capabilities', models: r.models ?? [], effortLevels: r.effortLevels ?? [], ...slash }
  }

  /** 这个命令名不放给用户（声明的 `withheldSlash`，大小写不分）。没声明 = 都放 */
  function withheld(name: string): boolean {
    return !!profile.withheldSlash?.includes(name.trim().toLowerCase())
  }
  /** 这条消息开头是不是硬敲的、不放给用户的斜杠命令：返回命令名（原话和真正写出去的那份都看） */
  function withheldSlashOf(message: Outgoing): string | undefined {
    if (!profile.withheldSlash?.length) return undefined
    for (const t of [message.draft, message.text]) {
      const m = /^\/([^\s/]+)/.exec(t.trimStart())
      if (m && withheld(m[1])) return m[1].toLowerCase()
    }
    return undefined
  }

  /** 会话中途 / 握手期来的一份命令清单（原始报文的 `availableCommands`）：不是数组的畸形更新整条忽略（不清掉已知的）；
   *  没名字的条目跳过、`description` 可缺。比手上的旧就不收；收下了握手期先记着（落 ready 补发），其余时候当场发 */
  function liveCommands(raw: unknown, seq: number): void {
    if (!Array.isArray(raw) || (commands && seq < commands.seq)) return
    // 对方给的数据不可信，在入口一次收紧（任务 9 复核）：最多 SLASH_MAX 条；name 不合规的整条丢、不改名（`commandName`，P2c-2 任务 7）；
    // description 只收字符串、去看不见的字符、截到 512 字；非对象项忽略
    const list: { name: string; description?: string }[] = []
    for (const c of raw) {
      if (list.length >= SLASH_MAX) break
      const name = isObj(c) && typeof c.name === 'string' ? commandName(c.name) : undefined
      // 不放给用户的（声明的 `withheldSlash`，P2f）：不进清单；硬敲出来的由 prompt() 拦下
      if (name && withheld(name)) continue
      if (name) list.push(typeof c.description === 'string' ? { name, description: clip(stripInvisible(c.description), 512) } : { name })
    }
    commands = { list, seq }
    if (phase === 'opening' || !config) {
      capsHeld = true
      return
    }
    deps.emit(capabilitiesOf(config))
  }

  /** 对方 initialize 报的 `mcpCapabilities`（schema：`{ http?: boolean; sse?: boolean }`，缺省都不收），交给 `deps.mcpServers` */
  function mcpCapsNow(): { http: boolean; sse: boolean } {
    const m = isObj(agentCaps?.mcpCapabilities) ? agentCaps.mcpCapabilities : {}
    return { http: m.http === true, sse: m.sse === true }
  }

  /** 报一次 session.ready（会话层对重复的幂等），顺手记下报的是哪个模型 */
  function emitReady(model: string): void {
    if (!sessionId) return
    readyModel = model
    deps.emit({ k: 'session.ready', sessionId, model, cwd })
  }

  /** 会话中途来的一份配置（通知或 set_config_option 回包）：收下了就让界面知道 —— 握手期先记着，其余时候当场发。
   *  `notice`：来自对方的通知；它换了模型时补一条 session.ready（set_config_option 回包那条路由 applyParams 自己报） */
  function liveConfig(read: AcpConfigRead, seq: number, notice: boolean): void {
    const before = currentModel
    const effortBefore = config?.read.thinking
    optionsSeen = true
    if (!stamped(read, seq, false) || !config) return
    const settled = settleUnsure(read)
    if (phase === 'opening') {
      capsHeld = true
      return
    }
    deps.emit(capabilitiesOf(config))
    if (notice) followAgent(read, settled ? read.model : before, effortBefore)
    if (notice && read.model && read.model !== before) emitReady(read.model)
  }

  /** 对方自己中途换了模型 / 强度（典型是用户敲了它自己的 `/model`）：重开时照它现在用的设。带角色的不跟 —— 角色要的是约好的那个。
   *  待设里还压着的空串（一轮在跑时选回了「使用 CLI 设置」）比它早，一并去掉，不然重开又回到默认 */
  function followAgent(read: AcpConfigRead, modelBefore: string | undefined, effortBefore: string | undefined): void {
    if (profile.lifecycle !== 'strict' || opts.personalRoleSession) return
    if (read.model && read.model !== modelBefore) {
      inUse.model = read.model
      if (pendingParams.model === '') delete pendingParams.model
    }
    if (read.thinking && read.thinking !== effortBefore) {
      inUse.effort = read.thinking
      if (pendingParams.effort === '') delete pendingParams.effort
    }
  }

  /** 对方接受了我们要的模型：记成「此刻用着的」。换模型常连强度一起变，回包报了就跟着它 —— 照旧记着原来那档，
   *  重开时会拿一个新模型没有的强度去设。`res` 不带 = 本来就是它、没发 */
  function acceptedModel(model: string, res?: Record<string, unknown>): void {
    inUse.model = opts.personalRoleSession ? model : currentModel ?? model
    if (inUse.effort && res && config && config.seq >= seqOf(res)) inUse.effort = config.read.thinking
  }

  /** set_config_option 的回包带着完整清单（schema 1.35.0 必带；不守 schema 不带的就当只是「接受了」）：只有声明了 `liveUpdates` 的才收 */
  function liveConfigReply(res: Record<string, unknown>): void {
    // 配置项锁（P2g）不看 liveUpdates：声明了锁就读（没声明的 noteLocks 什么都不做）。我们自己设锁的回包在这之前「不对」，不会被当成改走
    noteLocks(res.configOptions, seqOf(res), true)
    if (!profile.liveUpdates || !Array.isArray(res.configOptions)) return
    const read = readConfigOptions(res.configOptions, profile.config)
    liveConfig(read, seqOf(res), false)
    noteModeOptions(res.configOptions, read, seqOf(res))
  }

  // ── 模式锁与「没先问就动手」（P2a 任务 8）────────────────────────────────
  // 只有声明了 `askFirst` 的才管模式（omp 不声明，一条模式报文都不发）。当前模式在**原始报文**上读（不经翻译器与 passes()：
  // 握手期 passes() 只放审批与报错，而握手期被切走也要算）：会话回包的 mode 类别配置项或旧 `modes.currentModeId`、
  // `config_option_update`、`current_mode_update`。新旧按报文到达的先后比（同「会话状态快照」的 lineSeq / replyAt）。
  /** 模式锁开着（声明了 askFirst） */
  const lockModes = !!profile.askFirst
  /** 当前模式与怎么设它：`configId` = mode 那一项的配置项 id（按类别认出来的，认不出按 askFirst.configId 找）；`legacy` = 对方报过旧 modes。
   *  `offers` = 最近一份清单里 mode 那一项能选的值（没报过 = undefined，不判）；它的新旧单独记在 `offersSeq`（不带清单的模式通知也会推进 `seq`）。
   *  每次起进程清空（新进程的握手回包重读） */
  let mode: { current?: string; seq: number; configId?: string; legacy: boolean; offers?: readonly string[]; offersSeq?: number } = { seq: -1, legacy: false }
  /** 被切到「不先问」的模式之后记着：下一条写出前先设回 askFirst（握手收尾那一步也会顺手设回、清掉它） */
  let modeResetDue = false
  /** 「没先问就动手」的检测（只在 host-policy 下有，每次起进程新造一个）；这一轮已经提示过的 kind（一轮结束清） */
  let actionWatch: ActionWatch | null = null
  const newActionWatch = (): ActionWatch => createActionWatch({ startsBeforeAsking: profile.startsBeforeAsking })
  /** 它自己接着干的那一段（P2d）：两轮之间醒过来接着说、接着动手。null = 没有；`tools` = 这一段里还开着的工具 */
  let selfRun: { tools: Set<string>; timer?: ReturnType<typeof setTimeout>; fromAcp?: true } | null = null
  /** `selfRunFromFrames`：上一轮什么时候收的尾、之后多久内到的正文类帧算它晚到的（不开新的一段） */
  let turnEndedAt = -Infinity
  let turnLateMs = 0
  /** `selfRunFromFrames`：什么时候按停了它自己那一段。之后 `CANCEL_CLEANUP_MS` 内它还在路上的话与请示一律不放（请示回「已取消」） */
  let framesMutedAt = -Infinity
  /** 从 `from` 起 `ms` 之内。时钟往回跳（deps.now() 是墙钟）按「已过」算，别把界面长时间压住 */
  const within = (from: number, ms: number): boolean => { const d = deps.now() - from; return d >= 0 && d < ms }
  /** 这一次写出的 `session/prompt` 之后对方给过内容没有（`answersPrompt`） */
  let replied = false
  /** 这个进程有没有说过「引擎扩展没接上」（只说一次） */
  let signalsMissingLogged = false
  const unaskedKinds = new Set<string>()
  /** session/load 在飞（对方正在重放历史）：这期间不喂 actionWatch —— 历史里做完的动作不是「刚发生的」（复核 Important 1） */
  let replaying = false
  /** 被模式锁停下的那一轮（noteMode 停它之前记下）：设回之后、写出之前被切走时，prompt() 据此把这条按「没发出去」落地 */
  let modeAbortTurn: object | null = null
  /** 正在做写出前准备（重配 MCP、补发模型 / 强度）的那一轮：这条还没写出去，这时被切走没有什么要停的 —— 只记「写出前设回」，
   *  准备完紧接着就设回「先问」再写出，不退回、不提示（和空闲时换模型同一口径） */
  let settlingTurn: object | null = null

  /** 配置项清单里 mode 那一项：按类别认出来的优先，认不出再按声明的 askFirst.configId 找 */
  function modeOptionOf(list: unknown, read: AcpConfigRead): { configId?: string; current?: string; offers?: readonly string[] } {
    const id = read.modeConfigId ?? profile.askFirst?.configId
    const hit = id && Array.isArray(list) ? (list as unknown[]).find((o) => isObj(o) && o.id === id) : undefined
    if (!isObj(hit)) return {}
    // 选项平铺或分了组都认；一个值都读不出来 = 不知道有哪些，不判
    const values = (xs: unknown): string[] => (Array.isArray(xs) ? xs.flatMap((o) => (!isObj(o) ? [] : typeof o.value === 'string' ? [o.value] : values(o.options))) : [])
    const offers = values(hit.options)
    return { configId: id, ...(typeof hit.currentValue === 'string' && hit.currentValue ? { current: hit.currentValue } : {}), ...(offers.length ? { offers } : {}) }
  }
  /** 收下一份清单：比手上的旧就不收（回包后面、同一块里紧跟的那份更新，已经先收下了） */
  const noteOffers = (offers: readonly string[] | undefined, seq: number): void => {
    if (!offers || seq < (mode.offersSeq ?? -1)) return
    mode.offers = offers
    mode.offersSeq = seq
  }
  /** 对方报过清单、里面却没有「先问」那个模式：当前值说是它也不算数（可能是从旧会话里读出来的，配置其实没被认出来） */
  const lacksAskFirst = (): boolean => !!mode.offers && !!profile.askFirst && !mode.offers.includes(profile.askFirst.value)

  /** 报文里看到的模式（会话中途的通知或 set_config_option 回包）：比手上的旧就不收；切到 askingModes 以外（非空才判）算被切走 */
  function noteMode(next: string | undefined, seq: number): void {
    if (!lockModes || next === undefined || seq < mode.seq) return
    mode.seq = seq
    const before = mode.current
    mode.current = next
    if (next === before) return
    escalate(next)
  }

  /** 切到了 askingModes 以外（非空才判）：记「下一条前设回」；一轮在跑就停下并提示 */
  function escalate(next: string): void {
    if (!profile.askingModes?.length || profile.askingModes.includes(next)) return
    modeResetDue = true
    deps.log(`${profile.logTag} 对方切到了不先问的模式 ${safeText(next, 64)}（${phase}），下一条前设回`)
    // 一轮在跑、它自己接着干的那一段：停下并提示。握手期 / 两轮之间 / 取消收尾 / 写出前的准备（settlingTurn）只记着（上面那行日志），写出前设回
    if (!selfRun && (phase !== 'prompting' || settlingTurn === activePrompt)) return
    modeAbortTurn = activePrompt
    interrupt()
    deps.emit({ k: 'error', fatal: false, message: tm('chat.acp.modeEscalated', { agent: profile.agentName() }) })
  }

  function noteModeOptions(list: unknown, read: AcpConfigRead, seq: number): void {
    if (!lockModes) return
    const o = modeOptionOf(list, read)
    if (o.configId) mode.configId = o.configId
    noteOffers(o.offers, seq)
    noteMode(o.current, seq)
    // 会话中途「先问」那个模式从清单里没了：当前值还写着它，也在下一条前重新设一次（设不上就不发）
    if (lacksAskFirst()) modeResetDue = true
  }

  /** 会话回包（session/new | resume | load）里的模式：只记当前值与怎么设，不算「被切走」（落 ready 前那一步会设成先问） */
  function noteSessionMode(res: Record<string, unknown>, read: AcpConfigRead): void {
    if (!lockModes) return
    const o = modeOptionOf(res.configOptions, read)
    const legacy = isObj(res.modes) && typeof res.modes.currentModeId === 'string' && res.modes.currentModeId ? res.modes.currentModeId : undefined
    mode.configId = o.configId ?? mode.configId
    if (legacy !== undefined) mode.legacy = true
    const seq = seqOf(res)
    noteOffers(o.offers, seq)
    // 回包后面（同一块 stdout 里）紧跟的模式通知比它新，已经先收下了：以那份为准
    if (seq < mode.seq) return
    mode.seq = seq
    mode.current = o.current ?? legacy ?? mode.current
  }

  /** 设成「先问」。已经是就不发；有 mode 配置项发 session/set_config_option，只有旧 modes 发 session/set_mode；都没有或被拒回 false。
   *  开头先清掉 modeResetDue：等回包期间（或回包后面紧跟着）又被切走，noteMode 会再记上。退役（进程换了）抛 retiredHandshake */
  async function setAskFirst(): Promise<boolean> {
    const want = (profile.askFirst as NonNullable<AcpProtocolProfile['askFirst']>).value
    modeResetDue = false
    // 声明了每次都设的（P2f `askFirstAlways`）：报回的当前值不可信（Kimi 写死 default、Qwen 的配置默认档一直生效到被设一次），不走「已是就不发」
    if (!profile.askFirstAlways && mode.current === want && !lacksAskFirst()) return true
    /** 设之前的模式：回包后面紧跟的报文报了别的值，noteMode 已经当场判过，下面只补判「报的和设之前一样」那种 */
    const before = mode.current
    const me = proc
    if (!sessionId) return failAskFirst('还没有会话')
    // mode 那一项的 id：按类别认出来的，或按 askFirst.configId 在清单里找到的（modeOptionOf）
    const configId = mode.configId
    try {
      let res: Record<string, unknown>
      if (configId) res = await call('session/set_config_option', { sessionId, configId, value: want }, CONFIG_TIMEOUT_MS)
      else if (mode.legacy) res = await call('session/set_mode', { sessionId, modeId: want }, CONFIG_TIMEOUT_MS)
      else return failAskFirst('对方没报 mode 配置项也没报 modes')
      if (proc !== me) throw retiredHandshake()
      const seq = seqOf(res)
      // 回包带着完整清单：它报的当前模式不是要的那个 = 嘴上说行、没切过去，按没设成办（P2d：要的那个模式可能是我们自己的配置定义的，
      // 配置没被认出来时它没有这个模式）。没带清单的照旧当接受了
      // 清单里没有 mode 那一项、或能选的里面没有它，同样不算设上
      const now = profile.liveUpdates && Array.isArray(res.configOptions) ? modeOptionOf(res.configOptions, readConfigOptions(res.configOptions, profile.config)) : undefined
      noteOffers(now?.offers, seq)
      if (now && now.current !== want) {
        if (seq >= mode.seq) {
          mode.seq = seq
          mode.current = now.current ?? mode.current
        }
        return failAskFirst(`回了成功，但当前模式是 ${now.current ?? '（没报）'}`)
      }
      if (lacksAskFirst()) return failAskFirst('回了成功，但它报的清单里没有这个模式')
      // 旧 modes 路径回包没带清单（schema 里 set_mode 的回包本来就是空的）：ACP 没有读当前模式的请求，以紧跟着的 current_mode_update 为准 ——
      // 回包之后（同一块里）先到的模式报文报的不是要的那个，就按没设成办，不开（P2f `askFirstAlways`）。一条都没来 = 对方收下了，照接受算
      if (profile.askFirstAlways && !now && mode.legacy && seq < mode.seq && mode.current !== want) return failAskFirst(`回了成功，但随后报的当前模式是 ${mode.current ?? '（没报）'}`)
      if (seq >= mode.seq) {
        mode.seq = seq
        mode.current = want
      } else if (mode.current !== undefined && mode.current === before) {
        // 回包后面（同一块 stdout 里）紧跟着又报了模式：那份比我们这次设上的新。它报的值和设之前一样时，
        // noteMode 当时按「没变」放过了 —— 这里按设上之后的变化补判一次（复核 Minor 2）。报了别的值的 noteMode 已经判过，
        // 再判一次「已停下」提示和日志会出两遍（复核第 2 轮）
        escalate(mode.current)
      }
      liveConfigReply(res)
      return true
    } catch (e) {
      if (isRetired(e) || proc !== me) throw retiredHandshake()
      return failAskFirst(`被拒（${(e as Error).message}）`)
    }
  }
  function failAskFirst(why: string): false {
    modeResetDue = true
    deps.log(`${profile.logTag} 没设成动手前先问的模式：${safeText(why, 300)}`)
    return false
  }

  // ── 配置项锁（P2g 任务 5，声明的 `configLocks`）─────────────────────────────
  // 和模式锁同一套：在原始报文上读（会话回包、set_config_option 回包、config_option_update），新旧按报文到达的先后比；
  // 开会话（new / resume / load）后逐项核对，不在 → 不开；值不对 → set_config_option 设过去、要从**发出之后**到的清单里读回，对不上 → 不开；
  // 会话中途被改走 → 和模式被切走同一条路（停这一轮、挂着的请示回已取消、对话里一句），下一条写出前设回、设不回不发。
  // 比值按原类型严格比（布尔 false ≠ 字符串 "false"），读不到、类型对不上一律按「不对」。没声明的（omp、首批三家）这里一样都不做
  const locks = profile.configLocks ?? []
  /** 最近一份清单里各锁定项的原值（`present` = 这一项在清单里；值原样留着，比的时候按类型严格比）。每次起进程清空 */
  let lockSnap: { seq: number; items: Map<string, { present: boolean; value: unknown }> } | undefined
  /** 被改走之后记着：下一条写出前先设回（握手收尾那一步也会核一遍、清掉它） */
  let lockResetDue = false
  /** 被配置项锁停下的那一轮：设回之后、写出之前又被改走时，prompt() 据此说「设置被改掉了」 */
  let lockAbortTurn: object | null = null

  /** 清单里同一项出现多次时记的值：类型是 symbol，和任何声明值都不相等 */
  const AMBIGUOUS = Symbol('ambiguous-config-lock')
  /** 一份清单里各锁定项的当前值 */
  function lockItemsOf(list: readonly unknown[]): Map<string, { present: boolean; value: unknown }> {
    const out = new Map<string, { present: boolean; value: unknown }>()
    for (const l of locks) {
      const hits = list.filter((o) => isObj(o) && o.id === l.configId)
      const hit = hits[0]
      // 同一 configId 出现不止一次：不知道它认哪一份，一律按「不对」（值记成谁都不等于的占位，照样去设、读回仍重复就不开）
      if (hits.length > 1) out.set(l.configId, { present: true, value: AMBIGUOUS })
      else out.set(l.configId, isObj(hit) && 'currentValue' in hit ? { present: true, value: hit.currentValue } : { present: false, value: undefined })
    }
    return out
  }
  /** 这一条锁在快照里是不是对的：在、且值与声明的同类型同值 */
  const lockHolds = (snap: typeof lockSnap, l: (typeof locks)[number]): boolean => {
    const it = snap?.items.get(l.configId)
    return !!it && it.present && typeof it.value === typeof l.value && it.value === l.value
  }
  const locksHold = (snap: typeof lockSnap): boolean => locks.every((l) => lockHolds(snap, l))

  /** 收下一份清单（比手上的旧就不收）。`live`：会话中途来的 —— 从「都对」变成「有不对」算被改走；不是 live 的（会话回包、我们自己设的回包）只记 */
  function noteLocks(list: unknown, seq: number, live: boolean): void {
    if (!locks.length || !Array.isArray(list)) return
    if (lockSnap && seq < lockSnap.seq) return
    const before = lockSnap
    lockSnap = { seq, items: lockItemsOf(list) }
    if (locksHold(lockSnap)) return
    lockResetDue = true
    if (live && before && locksHold(before)) lockBroken()
  }

  /** 锁定的配置项被改走了：记「下一条前设回」；一轮在跑（或它自己接着干的那一段）就停下并提示，同模式被切走（escalate） */
  function lockBroken(): void {
    const off = locks.filter((l) => !lockHolds(lockSnap, l)).map((l) => safeText(l.configId, 64))
    deps.log(`${profile.logTag} 锁定的配置项被改走了：${off.join(', ')}（${phase}），下一条前设回`)
    if (!selfRun && (phase !== 'prompting' || settlingTurn === activePrompt)) return
    lockAbortTurn = activePrompt
    interrupt()
    deps.emit({ k: 'error', fatal: false, message: tm('chat.acp.configLockBroken', { agent: profile.agentName() }) })
  }

  /** 把每一条锁设成声明的值并读回。已经对的不发；读回只认请求发出之后到的清单（回包带的，或随后的 config_option_update）。
   *  不在、被拒、读不回、读回对不上都回 false（并记着下一条前再设）。退役（进程换了）抛 retiredHandshake */
  async function setConfigLocks(): Promise<boolean> {
    lockResetDue = false
    const me = proc
    if (!sessionId) return failLock('还没有会话')
    for (const l of locks) {
      if (lockHolds(lockSnap, l)) continue
      if (!lockSnap?.items.get(l.configId)?.present) return failLock(`没有 ${l.configId} 这一项`)
      const sentAt = lineSeq
      try {
        const res = await call('session/set_config_option', { sessionId, configId: l.configId, value: l.value }, CONFIG_TIMEOUT_MS)
        if (proc !== me) throw retiredHandshake()
        // 回包带的清单：锁定项照收（liveConfigReply 里），模型 / 强度照常（只有声明了 liveUpdates 的才收）
        liveConfigReply(res)
      } catch (e) {
        if (isRetired(e) || proc !== me) throw retiredHandshake()
        return failLock(`${l.configId} 被拒（${(e as Error).message}）`)
      }
      if (!lockSnap || lockSnap.seq <= sentAt) return failLock(`${l.configId} 回了成功，但读不回当前值`)
      if (!lockHolds(lockSnap, l)) return failLock(`${l.configId} 回了成功，但读回的值不是要的那个`)
    }
    // 设后一项可能把前一项带走：最后整体再核一遍
    if (!locksHold(lockSnap)) return failLock('设完以后有一项又不对了')
    lockResetDue = false
    return true
  }
  function failLock(why: string): false {
    lockResetDue = true
    deps.log(`${profile.logTag} 没锁住配置项：${safeText(why, 300)}`)
    return false
  }

  /** 没先问就动了手（host-policy 下才有）：每次都记日志（不记标题与内容，给 P2d 当证据）；同一轮同一 kind 的提示只出一次。
   *  锁着的对话（带角色 / 定时 / 团队）一轮在跑、它自己接着干的那一段就停下 */
  function noteUnasked(hit: { toolCallId: string; kind: string; failed?: true }): void {
    // 没问就失败的不算动手（见 actionWatch.ts）：不提示、不停，只留一行
    if (hit.failed) return deps.log(`${profile.logTag} unasked-failed kind=${hit.kind} tool=${safeText(hit.toolCallId, 80)}`)
    const locked = opts.locked?.() === true
    deps.log(`${profile.logTag} unasked-action kind=${hit.kind} tool=${safeText(hit.toolCallId, 80)} locked=${locked}`)
    const stop = locked && (phase === 'prompting' || selfRun !== null)
    if (stop) interrupt()
    if (unaskedKinds.has(hit.kind)) return
    unaskedKinds.add(hit.kind)
    const key = stop ? 'chat.acp.unaskedStopped' : 'chat.acp.unaskedAction'
    deps.emit({ k: 'error', fatal: false, message: tm(key, { agent: profile.agentName(), kind: hit.kind }) })
  }

  /** onLine 里的原始报文：模式变化与「没先问就动手」都在这里看（不经 passes()）。会话关了、不是当前进程说的不看 */
  function watchFrame(m: Record<string, unknown>, seq: number, from: AcpProcess): void {
    if (phase === 'dead' || from !== proc) return
    if (actionWatch && !replaying) {
      const hit = actionWatch.observe(m)
      if (hit) noteUnasked(hit)
    }
    if ((!lockModes && !locks.length) || m.method !== 'session/update') return
    const u = ((m.params as Record<string, unknown> | undefined)?.update ?? {}) as Record<string, unknown>
    if (u.sessionUpdate === 'current_mode_update') noteMode(typeof u.currentModeId === 'string' && u.currentModeId ? u.currentModeId : undefined, seq)
    else if (u.sessionUpdate === 'config_option_update' && Array.isArray(u.configOptions)) {
      noteModeOptions(u.configOptions, readConfigOptions(u.configOptions, profile.config), seq)
      // 配置项锁（P2g）：会话中途被改走就停（握手期只记，收尾那一步会核）
      noteLocks(u.configOptions, seq, true)
    }
  }

  // ── 它自己接着干的那一段（P2d）──────────────────────────────────────────────
  // 一轮说完以后，放后台的命令跑完、子任务回话，有的 agent（OpenCode）会自己醒来接着说、接着动手，外面收到的是没有头也没有尾的一串通知。
  // 不管的话界面从第一条起一直转，要动手的也全按「不是你在电脑前发的」拒。这里给它补上头和尾，中间照一轮普通的来。
  // 'strict' 走这套；声明了 `selfRunFromFrames` 的（omp，2026-12-17 忙碌兜底）也走，差别见那个字段

  /** 内容到了才算醒：正文、思考、新的工具、请示。迟到的工具状态 / 用量 / 改标题不算 */
  function wakes(m: Record<string, unknown>, u: Record<string, unknown>): boolean {
    // 声明了表单型提问的（P2f）：它醒来就问一张表，也算醒（不然这一段没有头，摆的卡没人认）；omp 的审批有一条走 elicitation，同理
    if (m.method === 'elicitation/create' && (profile.declElicitation === 'form' || profile.selfRunFromFrames)) return true
    return m.method === 'session/request_permission' || (m.method === 'session/update' && ['agent_message_chunk', 'agent_thought_chunk', 'tool_call'].includes(String(u.sessionUpdate)))
  }

  // ── 同一件事的另一种来法：由旁路报上来（`profile.selfRunSignal`，omp；2026-12-16）──────────
  // omp 自己起的那一段在 ACP 上一条更新都不发（18.17.0 只在有 prompt 开着时转发），上面那套「看见通知才算醒」用不上。
  // 我们带进去的引擎扩展把那一段的开头、结尾、内容写到 stderr（`omp/selfRunSignal.ts`），这里读来补上头尾、把内容当普通帧交给翻译器。
  // 头尾听信号，不走 waitForQuiet；旁路没通（没收到 hello）时这里什么都不做，发消息被拒收仍由 busyHold 等着

  /** 当前进程的旁路读取器（open() 里按进程建；没声明的恒为 null） */
  let signals: import('./profile.ts').SelfRunSignalReader | null = null
  /** 由旁路开的那一段（`=== selfRun` 时才算数）：按停发 session/cancel、不关进程 */
  let signalRun: object | null = null
  /** 用户按停了它自己那一段：它收住之前还在路上的话不再放出来，等它报这一段完了 / 下一段开始 */
  let signalMuted = false
  /** 旁路上一次报的在跑后台任务（编号串）。一样的不再往上报（扩展隔一阵重报一遍，防丢行）；进程没了替它清掉（onGone）：任务是它的子进程 */
  let signalJobs = ''

  /** stderr 的一块原文：信号拿走（只认当前进程的），不是信号的还给调用方进报错尾巴 */
  function readSignals(reader: import('./profile.ts').SelfRunSignalReader, chunk: string, from: AcpProcess): string {
    const r = reader.feed(chunk)
    if (from === proc) for (const s of r.signals) onSignal(s)
    return r.rest
  }

  function onSignal(s: import('./profile.ts').SelfRunSignal): void {
    // 后台任务：和那一段的头尾、按没按停、此刻在哪个阶段都无关，照实转成 Claude 后台任务用的那个事件（界面与会话层认的就是它）
    if (s.t === 'jobs') {
      const key = s.tasks.map((t) => t.id).join(' ')
      if (key === signalJobs) return
      signalJobs = key
      deps.emit({ k: 'background.tasks', tasks: s.tasks.map((t) => ({ id: t.id, label: t.label, kind: t.kind })) })
      return
    }
    // 这一段完了；或它开始跑用户消息起的一轮（那一轮的内容 ACP 上有，上一段的结尾要是丢了就在这里补上）
    if (s.t === 'idle' || (s.t === 'run' && !s.self)) {
      signalMuted = false
      if (selfRun && selfRun === signalRun) endSelfRun(false)
      return
    }
    // 它明确说又起了一段：按停时压下的话从这一段起照常放
    if (s.t === 'run') { signalMuted = false; framesMutedAt = -Infinity }
    if (signalMuted) return
    // 心跳与内容也算「它在跑」：开头那条正赶上用户那一轮收尾（那时不接）或丢了，后面任何一条都能把这一段接上
    const run = wakeBySignal()
    // 同一段的内容 ACP 上已经在出了（换了版本开始转发）：旁路那份不再放，免得同一句出两遍
    if (!run || s.t !== 'update' || !sessionId || run.fromAcp) return
    const r = translator.push(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: s.update } }))
    for (const e of r.events) if (passes(e)) deps.emit(e)
  }

  /** 旁路说它自己那一段在跑。只在两轮之间接：正跑着用户那一轮、握手、已关都不接（那时它的内容不往界面放，用户那条由 busyHold 等它空下来）。
   *  帧先开的那一段（`selfRunFromFrames`），旁路的信号到了就归旁路管。
   *  每来一条信号把静默计时重新起一遍：`silenceMs` 里一条都没有（心跳也没有）= 结尾那条丢了，自己收尾，不让界面一直转 */
  function wakeBySignal(): NonNullable<typeof selfRun> | null {
    if (phase !== 'ready' || !sessionId) return null
    const run = selfRun ?? startSelfRun()
    signalRun = run
    if (run.timer) clearTimeout(run.timer)
    const silence = profile.selfRunSignal?.silenceMs ?? SELF_RUN_QUIET_MS
    run.timer = setTimeout(() => {
      if (selfRun !== run) return
      deps.log(`${profile.logTag} 它自己那一段 ${silence}ms 没有任何信号，当结尾丢了收尾`)
      endSelfRun(false)
    }, silence)
    run.timer.unref?.()
    return run
  }

  /** 在交给翻译器之前看：先说它醒了（会话层据此补 turn.start、把来源接上），内容再出 */
  function noteSelfRun(m: Record<string, unknown>): void {
    // 旁路那套：它自己那一段里的请示走的是 ACP（stdout），可能比旁路（stderr）那条「开始了」先到 —— 一样算它醒了，卡才有一轮可挂
    if (signals?.ready() && !signalMuted && (m.method === 'session/request_permission' || m.method === 'elicitation/create')) wakeBySignal()
    if ((profile.lifecycle !== 'strict' && !profile.selfRunFromFrames) || phase !== 'ready') return
    const u = ((m.params as Record<string, unknown> | undefined)?.update ?? {}) as Record<string, unknown>
    if (!selfRun) {
      if (!wakes(m, u)) return
      // 上一轮晚到的几帧。只挡正文类：请示是它停下来等人答，晚到也得有一段可挂
      if (profile.selfRunFromFrames && m.method === 'session/update' && within(turnEndedAt, turnLateMs)) return
    }
    const woke = !selfRun, run = selfRun ?? startSelfRun()
    // 两轮之间就已经停在不先问的模式上（平时等下一条消息发出前设回）：它先自己醒了，等不到那一步，当场停
    if (woke && mode.current !== undefined) escalate(mode.current)
    if (selfRun !== run) return
    if (profile.selfRunFromFrames && m.method === 'session/update' && answersPrompt(m)) run.fromAcp = true
    // 旁路开的那一段由旁路定头尾：这里只算它还活着，别用「安静一会儿就收尾」把它提前收掉
    if (run === signalRun) { if (answersPrompt(m)) wakeBySignal(); return }
    if (typeof u.toolCallId === 'string') {
      if (u.status === 'completed' || u.status === 'failed') run.tools.delete(u.toolCallId)
      // 不写状态的更新不算又开了：做完之后再补一个标题，这一段就永远收不了尾
      else if (u.sessionUpdate === 'tool_call' || (u.sessionUpdate === 'tool_call_update' && typeof u.status === 'string')) run.tools.add(u.toolCallId)
    }
    waitForQuiet(run)
  }

  function startSelfRun(): NonNullable<typeof selfRun> {
    const run: NonNullable<typeof selfRun> = { tools: new Set() }
    selfRun = run
    deps.emit({ k: 'background.wake', continues: true })
    return run
  }

  /** 一轮收口，界面、手机、归约器都当卡全答完了、一起清掉。还等着人点的（子任务的请示，在主对话还说着话时到的）再摆一遍：
   *  不摆就没人点得到，五分钟后自动按拒绝算。同一张卡同一个编号，没清过的地方收到等于没收到 */
  function showCardsAgain(): void {
    for (const e of translator.openCards()) deps.emit(e)
  }

  function waitForQuiet(run: NonNullable<typeof selfRun>): void {
    if (run.timer) clearTimeout(run.timer)
    run.timer = setTimeout(() => {
      if (selfRun !== run) return
      // 工具还开着、卡还等着人点：没说完，接着等（和普通一轮一样不设上限，用户能按停）
      if (run.tools.size > 0 || approvals.pendingCount() > 0 || cardsOpen > 0) waitForQuiet(run)
      else endSelfRun(false)
    }, SELF_RUN_QUIET_MS)
    run.timer.unref?.()
  }

  /** 收尾。`selfInitiated`：用户的下一条已经开始了的话，会话层认得出这不是那一轮的结束 */
  function endSelfRun(interrupted: boolean): void {
    if (!selfRun) return
    if (selfRun.timer) clearTimeout(selfRun.timer)
    selfRun = null
    unaskedKinds.clear()
    actionWatch?.endTurn()
    dropCards()
    for (const e of translator.endTurn({ result: {} })) {
      deps.emit(e.k === 'turn.done' ? { ...e, selfInitiated: true, ...(interrupted ? { interrupted: true, usageKnown: false } : {}) } : e)
    }
  }

  // ── 帧 ────────────────────────────────────────────────────────────────────

  function send(obj: Record<string, unknown>): boolean {
    if (!proc) return false
    try {
      proc.write(JSON.stringify(obj) + '\n')
      return true
    } catch {
      // 进程可能正在退出。写失败不算致命 —— 与 `writeStdin` 的容错方式一致，
      // 真正的收尾由 exit 回调统一做
      return false
    }
  }

  function call(method: string, params: unknown, timeoutMs?: number, explicit?: ExplicitSend, onSent?: () => void): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      // 这几句（不在 / 超时 / 失败 / 退出）是我们自己拼的、会进握手失败那条 fatal（没有失败卡，进电脑红条与手机 status.notice）：
      // 走词典（裁定 R14），经协议声明的 texts 给（omp 用原键，通用 agent 带它自己的名字）
      if (!proc) return reject(new Error(texts.notRunning()))
      const id = nextId++
      const w: Waiter = { method, resolve, reject }
      if (timeoutMs) {
        w.timer = setTimeout(() => {
          if (!waiters.delete(id)) return
          const late = new Error(texts.rpcTimeout(method, timeoutMs))
          unanswered.add(late)
          reject(late)
        }, timeoutMs)
        w.timer.unref?.()
      }
      waiters.set(id, w)
      if (explicit) {
        const process = proc
        const line = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'
        const state = explicit.commit(() => { promptSent = true; process.write(line); onSent?.() })
        if (state.phase !== 'handed-off') { waiters.delete(id); reject(new Error(tm('errCore.chat.explicitSendStopped'))) }
      } else if (send({ jsonrpc: '2.0', id, method, params })) onSent?.()
    })
  }

  /** 通知：不带 id，不等回话 */
  function notify(method: string, params: unknown): void {
    send({ jsonrpc: '2.0', method, params })
  }

  /** 往要关掉的那个进程直写 `session/close` 请求（schema 的 CloseSessionRequest，S2）。用独立 id、不进 waiters
   *  （close 紧接着 onGone 会清掉那张表）；回包由 onLine 按进程认（lingering.closeId）。写不进去返回 undefined —— 进程多半已在退出，当场 kill */
  function closeRequest(target: AcpProcess, sid: string): number | undefined {
    const id = nextId++
    try {
      target.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'session/close', params: { sessionId: sid } }) + '\n')
      return id
    } catch {
      return undefined
    }
  }

  /** `from`：这一行是哪个进程说的（open() 里按进程挂的回调带进来）。close() 之后旧进程还会说话（等 session/close 回包、
   *  取消收尾窗口里迟到的通知），它已经不是 `proc` 了 —— 它的 session/close 回包要认出来，它报的配置不许再算数（见 noteConfigUpdate） */
  function onLine(line: string, from: AcpProcess): void {
    let m: Record<string, unknown>
    try {
      m = JSON.parse(line) as Record<string, unknown>
    } catch {
      return // 不是 JSON 就不是 ACP 的话。吞掉——翻译器的契约也是「绝不抛」
    }
    if (!m || typeof m !== 'object') return
    const seq = ++lineSeq

    const isReply = m.method === undefined && m.id !== undefined
    // 被关掉的旧进程回了 session/close（它的 id 不在 waiters 里：那张表 onGone 时已经清了）
    if (isReply && lingering && lingering.proc === from && lingering.closeId !== undefined && m.id === lingering.closeId) {
      closeReplied()
      return
    }
    // 'strict'（通用声明，任务 5 复核 Important 2）：不是当前进程说的话一律不算 —— 迟到的正文 / 工具事件不产事件（也不留在翻译器里，
    // 等下一轮被收口成 text.done 冒出来），它发来的请求不答（答了会经 send() 写进当前进程，id 和新进程自己的请求撞号、答错审批）。
    // 它的回包本来也配不上（nextId 单调递增，waiters 里没有它的号），一起丢没有风险。'legacy'（omp）照今天往下走
    if (profile.lifecycle === 'strict' && from !== proc) return

    // ① 我们请求的响应
    if (isReply) {
      const w = waiters.get(m.id as number)
      if (!w) return
      waiters.delete(m.id as number)
      if (w.timer) clearTimeout(w.timer)
      if (w.method === 'session/prompt') {
        if (cancelTimer) lastCancelSettledAt = deps.now() // 这是取消的响应：上游后台收尾从现在起约 5 秒
        clearCancel()
      }
      if (m.error) w.reject(rpcError(w.method, m.error))
      else {
        const result = (m.result ?? {}) as Record<string, unknown>
        // 记下它是第几行到的：等它的那段续跑时，拿这个号和之后（同一块里）先到的通知比新旧，见「会话状态快照」
        if (result && typeof result === 'object') replyAt.set(result, seq)
        w.resolve(result)
      }
      return
    }

    // ② 服务端发来的通知 / 请求，交给翻译器（会话中途的配置变化先在原始报文上按号收下，见 noteConfigUpdate）
    noteConfigUpdate(m, seq, from)
    // 按停了它自己那一段之后还在路上的话与请示（`selfRunFromFrames`）：不放、不翻；请示回「已取消」，不让对方干等
    if (phase === 'ready' && !selfRun && within(framesMutedAt, CANCEL_CLEANUP_MS) && answersPrompt(m)) {
      if (m.id !== undefined) send({ jsonrpc: '2.0', id: m.id, result: m.method === 'elicitation/create' ? { action: 'cancel' } : profile.permissionResult('cancelled', []) })
      return
    }
    if (from === proc && answersPrompt(m)) replied = true
    noteSelfRun(m)
    // 模式锁与「没先问就动手」也在原始报文上看（P2a 任务 8；omp 两样都不开，这里什么都不做）
    watchFrame(m, seq, from)
    // 上面两步会当场停下（strict：进程退役、这一段已经收口）：这一行不再往下走，不然收口之后又冒出一步，界面一直转
    if (profile.lifecycle === 'strict' && from !== proc) return
    const r = translator.push(line)
    for (const e of r.events) if (passes(e)) deps.emit(e)
    if (r.reply) {
      void Promise.resolve(r.reply).then((rep) => send({ jsonrpc: '2.0', id: rep.id, result: rep.result }))
    }

    // ③ 我们不认识的服务端**请求**必须回话，否则对方可能一直等。
    //    翻译器认识的那两条（审批双通道）已经在上面回了 reply。
    if (typeof m.method === 'string' && m.id !== undefined && !r.reply) {
      // 声明过回法的私有请求（P2f `privateRequests`，只认自己的键）：照声明回；表里没有的照旧 -32601
      const own = profile.privateRequests && Object.hasOwn(profile.privateRequests, m.method) ? profile.privateRequests[m.method] : undefined
      if (own) send({ jsonrpc: '2.0', id: m.id, result: privateReply(m.method, own) })
      else send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `未实现：${m.method}` } })
    }
  }

  /** 私有请求的回法：`reply` 原样回；`originGated`（比如 Qwen 后台的活做完了要自己开一轮）只有这个进程里写出过的每一条都是电脑前发的才回 accepted，
   *  其余（含还没写出过、来源不知道的）回 refused —— 它接着干的那一段照最严的来源算，同 `live.procOrigin` 的口径 */
  function privateReply(method: string, how: NonNullable<AcpProtocolProfile['privateRequests']>[string]): unknown {
    if ('reply' in how) return structuredClone(how.reply)
    const desk = deps.processOrigin?.() === 'desk'
    deps.log(`${profile.logTag} 私有请求 ${safeText(method, 80)}：${desk ? 'accepted' : 'refused'}`)
    return structuredClone(desk ? how.originGated.accepted : how.originGated.refused)
  }

  /** 会话中途配置变了（`session/update` 的 `config_option_update`，带的是完整的配置项清单）。只有声明了 `liveUpdates` 的才接
   *  （omp 照今天丢）。**在原始报文上读、不经翻译器与 passes()**（M9）：握手期 passes() 只放审批与报错，翻译器产的事件会被挡掉，
   *  而这里还要拿它更新配置项 id 与当前模型（applyParams 靠这两样；对方自己换了模型不记下，用户再选回原来那个就以为「本来就是它」不发）。
   *  `configOptions` 不是数组的畸形更新整条忽略 —— 照读会读成「什么都没有」，把已经认出的配置项 id 和当前模型全清掉。
   *
   *  **会话关掉了（`dead`）就不收**（P2a 任务 5，任务 4 复核带过来）：取消收尾窗口 / 等 session/close 回包期间旧进程迟到的模型变化，
   *  收下就会补发 session.ready，会话层的 `recordAdapterIdentity` 把已关会话的 `rec.alive` 改回 true。
   *  **不是当前进程说的也不收**：重开之后还没退的旧进程报的配置，不能盖掉新进程的快照 */
  function noteConfigUpdate(m: Record<string, unknown>, seq: number, from: AcpProcess): void {
    if (!profile.liveUpdates || phase === 'dead' || from !== proc || m.method !== 'session/update') return
    const u = ((m.params as Record<string, unknown> | undefined)?.update ?? {}) as Record<string, unknown>
    // 斜杠命令清单（P2a 任务 9）走同一道门：omp（liveUpdates false）照今天丢，退役 / 关掉的进程报的不收
    if (u.sessionUpdate === 'available_commands_update') return liveCommands(u.availableCommands, seq)
    if (u.sessionUpdate !== 'config_option_update' || !Array.isArray(u.configOptions)) return
    liveConfig(readConfigOptions(u.configOptions, profile.config), seq, true)
  }

  /** 握手期把「像是上一轮回放」的事件挡掉。
   *
   *  omp 用的是 `session/resume`，上游实测**不重放**（`acp-agent.ts:731-740` 没有
   *  `#replaySessionHistory`，而 `loadSession` 有），对它这道守卫是兜底。只声明了 `loadSession` 的通用 agent
   *  （P2a 任务 5）续接走 `session/load`，回包前真会重放整段历史 —— 这时它就是正面防线：没有它的症状是
   *  「每次续聊，整段历史被重新打一遍」，而且 `transcripts.notePartial` 会被历史文本刷掉。
   *  它只挡事件，翻译器自己的缓冲由 load 落地后的 `translator.resetAfterReplay()` 清（见 reopen）。
   *
   *  **审批类一律放行**：那是要回话的，挡掉就挂死。 */
  function passes(e: ChatEvent): boolean {
    if (phase !== 'opening') return true
    return e.k === 'approval.request' || e.k === 'approval.resolved' || e.k === 'error'
  }

  function rpcError(method: string, err: unknown): Error {
    const o = (err ?? {}) as { message?: string; code?: number; data?: unknown }
    const detail = errorDetail(o.data)
    const base = (profile.cleanErrorText && typeof o.message !== 'string' ? '' : o.message) || texts.rpcFailed(method)
    const text = detail && !base.includes(detail) ? `${base}：${detail}` : base
    return Object.assign(new Error(profile.cleanErrorText ? visibleText(text) || texts.rpcFailed(method) : text), { rpc: o })
  }

  /** JSON-RPC error 的 data 里的原因（见 rpcError）。先认 data.details；richErrorData 的再认字符串 data 与 data.message */
  function errorDetail(data: unknown): string {
    const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
    const d = data && typeof data === 'object' ? (data as { details?: unknown; message?: unknown }) : undefined
    const details = text(d?.details)
    if (details || !profile.richErrorData) return details
    return typeof data === 'string' ? text(data) : text(d?.message)
  }

  // ── 起进程与握手 ──────────────────────────────────────────────────────────

  function open(admitted?:OpenResult, opts?:OpenOpts): boolean {
    // `kind:'setup'` 会在工具栏摆「去设置」，那条路是老三家的设置流程：只有声明了 `setupKind` 的（omp）才标，通用 agent 只显示文字（S-a）
    if (!path.isAbsolute(cwd)) {
      deps.emit({ k: 'error', fatal: true, ...(profile.setupKind ? { kind: 'setup' as const } : {}), message: texts.noProject() })
      return false
    }
    const got = admitted ?? deps.open(cwd, opts)
    if (!got.ok) {
      deps.emit({ k: 'error', fatal: true, message: got.message, ...(got.setup && profile.setupKind ? { kind: 'setup' as const } : {}) })
      return false
    }
    const p = got.proc
    proc = p
    phase = 'opening'
    buf = ''
    stderrTail = []
    waiters = new Map()
    // 上一个进程的配置不作数：握手回包会重读；上一次握手没做完时记着的补发也作废
    config = undefined
    optionsSeen = false
    unsure = null
    commands = undefined
    capsHeld = false
    readyModel = undefined
    // 模式锁：新进程的模式由它自己的握手回包重读，落 ready 前那一步照样设成先问
    mode = { seq: -1, legacy: false }
    modeResetDue = false
    // 配置项锁（P2g）：同上，新进程由它自己的会话回包重读，落 ready 前那一步照样核
    lockSnap = undefined
    lockResetDue = false
    actionWatch = profile.approvals === 'host-policy' ? newActionWatch() : null
    replaying = false
    // 握手期 / 上一个进程命中过的 kind 不吞下一轮的同类提示（复核 Minor 1）
    unaskedKinds.clear()

    // 按进程分派：close() 之后这个 p 退役了还会说话（session/close 的回包、迟到的通知），onLine 要分得清是谁
    p.onLine((line) => onLine(line, p))
    // 旁路（`profile.selfRunSignal`）：读取器按进程建（它认的号、拼到一半的信号都是这个进程的），信号行先拿走，剩下的才是给人看的报错
    const reader = profile.selfRunSignal?.reader() ?? null
    signals = reader
    signalMuted = false
    signalsMissingLogged = false
    turnEndedAt = -Infinity
    framesMutedAt = -Infinity
    p.onStderr((chunk) => {
      const text = reader ? readSignals(reader, chunk, p) : chunk
      if (!text) return
      stderrTail.push(text)
      if (stderrTail.length > 40) stderrTail = stderrTail.slice(-40)
    })
    // **exit / error 只认闭包里自己这一个 `p`。**
    // 空闲回收 kill 之后会同步把 `live.proc` 清掉，而 exit 事件要之后才到；
    // 这个窗口里用户发一条消息就会起一个新进程 —— 旧进程的 exit 若操作「当前」引用，
    // 会把**新**进程的句柄清掉、把新的 rpc 关掉，于是新进程还活着却谁都杀不掉，
    // 成了孤儿（`session.ts:904-915` 那段注释描述的正是这类事故）。
    let markExited: () => void = () => {}
    currentExit = new Promise<void>((resolve) => { markExited = resolve })
    /** open() 已经挂完、返回了。exit 回调要是在挂的当下就同步回来（只有测试替身会这样，真进程的 exit 是事件），
     *  握手那边拿到的 openingProcess 已经是 null、会自己报「进程不在」—— 这时不再另报，免得报两次 */
    let attached = false
    p.onExit((code, signal) => {
      markExited() // 不论是不是当前进程：close() 之后旧进程的 exit 要让「等旧进程退出」放行
      if (proc !== p) return
      const midHandshake = attached && phase === 'opening'
      // 死在待登录里（只有 'strict' 会进，P2a 最终评审 A 的 M-3）：登录横幅还挂着，用户却没有任何信号 —— 补一条非致命提示。
      // 排着的普通消息与横幅都不动（之后登录 / reconnect() 会重开并把它们发出去，任务 11a 的设计）；一个进程只退出一次，同一次待登录不会重复提示。
      // 等登录时直投进来的还没收过尾：补一个 turn.done，不然界面停在「正在处理」、主进程的忙也落不下（P2c-2 任务 3 修复第一轮）
      const diedInAuth = phase === 'auth'
      const why = texts.exited(String(code), String(signal))
      onGone(why)
      if (profile.lifecycle === 'strict' && diedInAuth) {
        deps.emit({ k: 'error', fatal: false, message: texts.processGone() })
        if (settleWaiting()) deps.emit(turnAborted())
      }
      // 握手中途进程自己退出了 = 致命（任务 5 复核 Important 1；omp 2026-12-10 起同样）。不收的话：handshake 的 catch 因 proc 已空直接 return、
      // 不报错也不清队列，会话层早推过 turn.start，界面一直「正在处理」、按停也只补 turn.done，被打断的消息留在队列里、下一次重开时连同新的一起发出去。
      // 所以清队列（显式发送按失败落地）、报一条致命错误（进程退出那句，带 stderr 尾巴）、欠着的那一轮补 turn.done（见 turnOwed）；
      // sessionId / resumeId 不动，下一条照样续接原来那个。
      // 只认「进程自己退出」这一条：close() / 工具自愈 / 预算回收 / 资源面板停止都先 onGone 置空 proc，exit 到时被上面 proc !== p 挡掉；
      // handshake 那边的 catch 照旧因 proc 已空提前 return，不会报两次
      if (midHandshake) {
        const owed = turnOwed()
        const handBack = dropQueue()
        deps.emit({ k: 'error', fatal: true, message: personalRoleSession ? why : `${why}${tail()}` })
        const told = handBack()
        if (owed) settleOwed(why, told)
      }
    })
    attached = true
    return true
  }

  /** 进程没了：把在飞的请求全 reject、审批全 deny 落地、状态回 dead。**幂等**。 */
  function onGone(why: string): void {
    dropCards()
    dispatchAbort?.abort();dispatchAbort=null
    admission?.abort(); admission = null
    clearCancel()
    activePrompt = null
    const wasPrompting = phase === 'prompting'
    proc = null
    phase = 'dead'
    for (const [, w] of waiters) {
      if (w.timer) clearTimeout(w.timer)
      w.reject(new Error(why))
    }
    waiters = new Map()
    // 两边都要叫：翻译器管事件（产 approval.resolved 清掉界面上的卡片），
    // 审批表管那些 Promise（不 settle 的话 reply 永远不 resolve）。各自幂等。
    translator.abort()
    approvals.abortAll()
    // 旁路报过的后台任务跟着进程没了。排在收尾前面：收尾时会话层才不会以为还有任务在跑、接着等它醒
    if (signalJobs) { signalJobs = ''; deps.emit({ k: 'background.tasks', tasks: [] }) }
    // prompt 在飞时进程没了 —— 那一轮不会有响应了，必须自己把 turn.done 补上，
    // 否则 `reduce.ts` 的 busy 三支判据一支都放不倒，界面一直转
    // （`session.ts:1215-1221` 的注释记着同一个坑）。
    if (wasPrompting) for (const e of translator.endTurn({ error: { message: why } })) deps.emit(e)
    else endSelfRun(true)
    // 系统提示落回 'idle'（任务 6 复核 Important 1）：进程不在了，上一份契约的 sent / channel 不再作数 ——
    // 换角色 / 换提示词靠「close → 下一条消息 open() 重算」生效（会话层 closeIdleAcp），这期间不能把新约束报成已送达。
    // close() / onProcessGone() / 进程退出 / 握手失败都经这里
    setSpState('idle')
    deps.log(`${profile.logTag} ${why}`)
  }

  /** 这一次续接用哪一档：'resume-only'（omp）恒 resume；'by-capability' 看对方这次 initialize 声明的能力 */
  function levelNow(): ResumeLevel {
    return profile.resume === 'resume-only' ? 'resume' : resumeLevelOf(agentCaps)
  }

  /** 上一次的会话接不回了：明说上下文丢了，开一个新的（带角色的会话不能悄悄换成新会话，照今天致命） */
  async function startOver(mcpServers: AcpMcpServer[]): Promise<Record<string, unknown>> {
    // 用户按停之后接着聊，最坏情况是那一轮没落盘，他有权知道
    if (opts.personalRoleSession) throw new Error(tm('errCore.chat.personalRoleRestore'))
    if (profile.lifecycle !== 'strict') {
      // 'legacy'（omp）照今天：先提示、发 session/new 之前就清掉
      deps.emit({ k: 'error', fatal: false, message: texts.sessionLost() })
      sessionId = undefined
      return call('session/new', { cwd, mcpServers }, OPEN_TIMEOUT_MS)
    }
    // 'strict'（任务 5 复核 Minor 4 与随后的裁定）：session/new 成功了才换掉旧 id、才说「已开新对话」——
    // 它也失败时原来那个 id 留着，下一条照样先试续接（S1 把 -32000 以外的 RPC 错误都算「没了」，判错的代价不能是原对话永久丢失），
    // 界面上也只有那条致命错误，不会先说一句「已开新对话」再报没开成。清掉之后 handshake 的 gotId 只认回包里的新 id
    const res = await newSession(mcpServers)
    deps.emit({ k: 'error', fatal: false, message: texts.sessionLost() })
    sessionId = undefined
    return res
  }

  /** 有 resumeId 时接回上一次的会话（P2a 任务 5：按能力三级兜底）。
   *
   *  **能 resume 就不用 load。** `session/load` 按协议要把整段历史以 `session/update` 重放一遍（omp 上游
   *  `acp-agent.ts:705` 显式调 `#replaySessionHistory`），我们的归约器会把旧轮次当新轮次再画一遍；resume 不重放（`:731-740`）。
   *  只能 load 的：重放期间 phase 还是 opening，`passes()` 把事件挡掉；翻译器自己的正文缓冲照样攒着，load 落地后
   *  （成也好、败也好）`resetAfterReplay()` 清掉，不然下一轮第一句新回答一到，旧回答就作为 text.done 冒出来。
   *
   *  报错按 `resumeErrorKind` 的写死顺序判：要登录 / 要配置 / 带了系统提示 这三种**不清 sessionId**（任务 11、6 接上之前按致命抛），
   *  只有「会话没了」才开新会话并明说（怎么认由 `profile.isSessionGone` 定：omp 认 `not found`，判据看得见 `data.details`
   *  是因为 `rpcError` 把它拼进了 message；通用的见 `acp/genericProtocol.ts`，超时 / 进程半路退出不算） */
  async function reopen(level: 'resume' | 'load', resumeId: string, mcpServers: AcpMcpServer[]): Promise<Record<string, unknown>> {
    const method = level === 'load' ? 'session/load' : 'session/resume'
    const attached = spAttach
    const me = proc
    // load 回包之前对方会重放整段历史：这期间不喂「没先问就动手」的检测（finally 里放开并换一个新的 watch）
    if (level === 'load') replaying = true
    try {
      const res = await call(method, withSystemPrompt({ sessionId: resumeId, cwd, mcpServers }), OPEN_TIMEOUT_MS)
      if (proc !== me) throw retiredHandshake()
      if (attached) setSpState('channel')
      return res
    } catch (e) {
      // 退役的握手：不重试、不开新会话（那会往新进程写请求、清掉 sessionId）
      if (isRetired(e) || proc !== me) throw retiredHandshake()
      // 'systemPrompt'（任务 6）：这次续接带了系统提示、被对方以非 -32000 的错误回包拒了 —— 不带它重试同一请求、改 first-message，
      // **不当成会话没了**、sessionId 不清（spAttach 清掉了，重试那次的报错照常从头判）。任务 11 接 'auth' / 'setup'（进待登录）
      const kind = resumeErrorKind(e as Error, { profile, systemPrompt: attached && rejectsSystemPrompt(e) })
      if (kind === 'systemPrompt') {
        fallBackToFirstMessage(`${method} 带 systemPrompt 被拒（${(e as Error).message}）`)
        // 递归只会有一层（spAttach 已清，下一次 attached 为 false 不会再判成 'systemPrompt'）。**必须 await**：async 函数里
        // `return p`（不 await）会让这一层的 finally 先跑 —— load 时就会在内层重试刚置 replaying、重放还没开始时把它放开、换掉 watch，
        // 内层重放的历史动作照样被当成刚发生的（任务 8 复核第 2 轮）。await 之后顺序是：内层 finally（重放完、resetAfterReplay、换 watch）
        // → 这一层 finally（再 resetAfterReplay、再换一次空 watch），都发生在下一轮之前，清的是同一份缓冲，无害
        return await reopen(level, resumeId, mcpServers)
      }
      if (kind !== 'gone') throw e
      return startOver(mcpServers)
    } finally {
      if (level === 'load') {
        translator.resetAfterReplay()
        // 重放完了：换一个新的 watch，历史里的 toolCallId 不留（退役的 load 不动新进程的状态，open() 已经重置过）
        if (proc === me) {
          replaying = false
          if (actionWatch) actionWatch = newActionWatch()
        }
      }
    }
  }

  async function handshake(): Promise<void> {
    // **每个 await 之后都核「我还是当前这次握手」**（P2a 任务 8 修的竞态）：close() 之后紧跟一次 deliver，新的 open 把 phase 置回
    // opening、起新握手；旧握手卡在某个 await 上（典型是 applyParams 的 set_config_option），续跑时吞掉 switchFailed、走到
    // 下面的 `phase === 'opening'` 收尾，就把**新**握手提前标成 ready、泵出 prompt。不是当前这次就抛 retiredHandshake：
    // ensureAndSend 的 catch 认得「proc 换了」，安静退出、不改 phase、不发事件。omp 也走这段 —— 只在退役握手上生效，金样不变
    const me = proc
    const still = (): void => {
      if (proc !== me) throw retiredHandshake()
    }
    // 每次（重）开会话：重读系统提示、按声明定通道（first-message 复位成 pending）
    beginSystemPrompt()
    const init = await call(
      'initialize',
      {
        protocolVersion: 1,
        clientInfo: { name: 'Eas-Term', version: deps.clientVersion },
        // 原样发出，键序就是报文里的顺序（omp 为什么必须声明 elicitation.form，见 `omp/acpProtocol.ts`）
        clientCapabilities: profile.clientCapabilities
      },
      OPEN_TIMEOUT_MS
    )
    still()
    // 认不认这份回包（P2a 任务 12，S9；通用声明查 protocolVersion，omp 不声明）：不认就按握手致命收尾、杀进程（handshakeFatal），不硬跑
    const refused = profile.acceptInitialize?.(init) ?? null
    if (refused !== null) throw new Error(refused)
    // 对方这次声明的能力：续接走哪一档、关会话发不发请求、空闲回收能不能收都看它。没带就是「都不支持」（schema 的缺省）
    agentCaps = isObj(init.agentCapabilities) ? init.agentCapabilities : {}
    // 登录方式（P2a 任务 11）：原样记下，要登录时按声明分类
    authRaw = init.authMethods
    // 'acp'：对方声明了系统提示通道才带，没声明退 first-message（记日志）
    chooseSystemPromptChannel()
    return sessionStep(me)
  }

  /** 握手从「开会话」那一步起（initialize 之后）。authenticate 成功后从这里接着走（P2a 任务 11）：同一个进程、不再 initialize。
   *  `me` = 这次握手的进程，每个 await 之后都核（同 handshake 的注释） */
  async function sessionStep(me: AcpProcess | null): Promise<void> {
    const still = (): void => {
      if (proc !== me) throw retiredHandshake()
    }
    mcpDirty = false
    // 带上对方刚报的 mcpCapabilities：收不收 http / sse 型由启动声明定（P2a 任务 9）
    const mcpServers = mcpServersNow()
    let res: Record<string, unknown>
    try {
      if (sessionId) {
        const level = levelNow()
        res = level === 'none' ? await startOver(mcpServers) : await reopen(level, sessionId, mcpServers)
      } else {
        res = await newSession(mcpServers)
      }
    } catch (e) {
      // 要登录 / 要配置（'strict' 声明，P2a 任务 11）：打上标记，握手失败那条进待登录、不报致命、不清 sessionId
      throw markAuth(e)
    }
    still()

    // **`session/resume` 的响应里没有 sessionId**（上游 `ResumeSessionResponse` 只有
    // configOptions 与 modes），只有 `session/new` 有 —— 所以 resume 那支沿用请求里那个。
    const gotId = typeof res.sessionId === 'string' ? res.sessionId : sessionId
    if (opts.personalRoleSession && (!gotId || (sessionId && gotId !== sessionId))) throw new Error(tm('errCore.chat.personalRoleRestore'))
    if (gotId) {
      sessionId = gotId
      if (!opts.personalRoleSession) opts.onSessionId?.(gotId)
    }

    // 怎么认配置项由声明定（omp 照今天只按 id；通用先按类别、再按声明的 id，分组展平）。收不收按报文先后（见「会话状态快照」）：
    // 回包后面（同一块 stdout 里）紧跟的 config_option_update 比它新，已经先收下了，就以那份为准；它之前到的那些比回包旧，被回包盖掉。
    // 无论哪份，下面这条 capabilities 就是到此为止最新的，握手期记着的补发作废。
    // 回包没带清单、而这个进程已经报过一份（先推来的，或登录前那次）：留着那份，别拿「没带」把它盖空
    const listed = Array.isArray(res.configOptions)
    if (listed) optionsSeen = true
    if (listed || !config) stamped(readConfigOptions(res.configOptions, profile.config), seqOf(res), true)
    const snap = config as NonNullable<typeof config>
    const caps: AcpConfigRead = snap.read
    capsHeld = false
    // 模式锁：回包里的当前模式与怎么设它（mode 配置项 / 旧 modes），按报文先后收
    noteSessionMode(res, readConfigOptions(res.configOptions, profile.config))
    // 配置项锁（P2g）：回包里各锁定项的当前值，按报文先后收（只记，落 ready 前那一步核）。
    // 回包没带清单：比它早的那份不作数（可能是上一段会话的），核的时候读不到 = 不开
    if (Array.isArray(res.configOptions)) noteLocks(res.configOptions, seqOf(res), false)
    else if (lockSnap && lockSnap.seq < seqOf(res)) lockSnap = undefined
    if (!caps.hasModel && profile.missingModel) {
      // 没有模型配置项（omp 上这就是「没配 provider」的唯一判据，见 `omp/acpProtocol.ts`）。
      // 发 'setup' 而不是 'auth' —— 'auth' 会让工具栏摆出「去登录」，那条路只认 claude/codex，点下去是死路。
      deps.emit({ k: 'error', fatal: true, kind: 'setup', message: profile.missingModel.message() })
      throw new Error(profile.missingModel.error)
    }
    currentModel = caps.model
    deps.emit(capabilitiesOf(snap))

    if (sessionId && !opts.personalRoleSession) {
      emitReady(currentModel ?? '')
    }
    // 重开的会话：先前用着的那份并进来一起设，后改的优先（见 inUse）
    if (profile.lifecycle === 'strict' && (inUse.model || inUse.effort)) {
      // '' = 选回了「使用 CLI 设置」：也是后改的，照它来。带角色的不认 —— 角色要的是约好的那个
      const pick = (next: string | undefined, was: string | undefined): string | undefined => (opts.personalRoleSession ? next || was : next ?? was)
      pendingParams = { model: pick(pendingParams.model, inUse.model), effort: pick(pendingParams.effort, inUse.effort) }
    }
    inUse = {}
    // 握手期排队的改动与首次下发合并成一次发出去（见 applyParams 的注释）
    //
    // 旧路径：**角色带来的 model/effort 不合法时 `session/set_config_option` 会被服务端拒掉而抛** ——
    // 这时 session/new 已经成功、sessionId 也拿到了，会话是活的，不该被这一步打死。
    // 对齐 setParams() 里「切换没生效」那条处理：非致命地报一句，握手照样算完、会话继续。
    const requested = pendingParams
    try {
      await applyParams(!opts.personalRoleSession)
    } catch (e) {
      // 带角色的会话、或设到一半进程没了（自己退出 / 被关掉）：这次要的模型 / 强度放回去，下一次握手照设 ——
      // 不放回的话用户直接再发一条，会悄悄换成默认模型跑
      if (opts.personalRoleSession || proc !== me) pendingParams = { ...requested, ...pendingParams }
      // 退役的握手：不报「切换没生效」、不往下走到落 ready（那正是这次修的竞态）
      if (isRetired(e)) throw e
      still()
      // 续接时不拦、到设模型这一步才说要登录：照要登录办，这次要的放回去，登好再设 —— 别说成「没接受这个模型」。
      // 只认要登录：要配置的多半只是那个模型的服务商没配，普通会话照旧报一句、用默认的接着聊
      if (authNeedOf(e) === 'login') {
        pendingParams = { ...requested, ...pendingParams }
        throw markAuth(e)
      }
      // 带角色的会话：文案经声明给（P2b 任务 8：通用说出是哪家，omp 照旧原句）
      if (opts.personalRoleSession) throw new Error(texts.roleModelRefused())
      switchRefused(e)
    }
    still()
    // 模式锁（P2a 任务 8）：落 ready 前设成「先问」（握手期被切走记着的那次也在这里设回）。设不上 = 这次不开：
    // 抛出去走 ensureAndSend 的握手失败那条（致命、清队列、结束进程）
    if (profile.askFirst && (profile.askFirstAlways || modeResetDue || mode.current !== profile.askFirst.value || lacksAskFirst())) {
      if (!(await setAskFirst())) throw new Error(tm('errCore.acp.askFirstFailed', { agent: profile.agentName() }))
      still()
    }
    // 配置项锁（P2g）：每次开会话（new / resume / load）都逐项核，不在 / 设不上 / 读不回 = 这次不开（同 askFirst 那条路）
    if (locks.length) {
      if (!(await setConfigLocks())) throw new Error(tm('errCore.acp.configLockFailed', { agent: profile.agentName() }))
      still()
    }
    // For an archived/overridden role the provider's default is not the promised configuration.
    // Only publish a resumable session once BOTH model and thinking settings were accepted
    // (thinking may instead be dropped when the agent has no such option and declares `roleEffortOptional`; see noConfigId).
    if (sessionId && opts.personalRoleSession) {
      opts.onSessionId?.(sessionId)
      emitReady(currentModel ?? '')
    }
    // 首轮配置也是握手的一部分；结束前新消息不能绕过配置直接 pump。
    if (phase === 'opening') {
      phase = 'ready'
      // 握手期收下过新的配置（M9）：按最新那份补发一次；期间对方自己换了模型、上一条 session.ready 报的不是它，补一条。
      // 在 onReady 之前发 —— 会话层在 onReady 里排下一条消息
      if (capsHeld && config) {
        deps.emit(capabilitiesOf(config))
        if (currentModel && currentModel !== readyModel) emitReady(currentModel)
      }
      capsHeld = false
      // 会话开成了 = 登着：界面上还挂着「要登录」就撤（登录后接着握手成功；等登录时进程没了、之后一条新消息重新开成的也在这里）
      clearAuthShown()
      deps.onReady?.()
    }
  }

  /** 发 set_config_option 用哪个配置项 id：当前快照里认出来的那一项（按类别或 id），认不出退回声明的 `config.ids`。
   *  都没有就是 undefined —— 调用方不发那一项（不猜一个名字去发） */
  function configIdFor(what: 'model' | 'effort'): string | undefined {
    return (what === 'model' ? config?.read.modelConfigId : config?.read.effortConfigId) ?? profile.config.ids?.[what] ?? (optionsSeen ? undefined : knownIds[what])
  }

  /** 带角色的会话里「这家没有强度项、强度丢掉了」那句已经提示过（P2b 任务 8）：一个 AcpLive 只提示一次，跨进程重开也不再提示 */
  let roleEffortNoticed = false
  function noConfigId(what: 'model' | 'effort'): void {
    if (opts.personalRoleSession) {
      if (what !== 'effort' || !profile.roleEffortOptional) throw new Error(texts.roleModelRefused())
      const note = texts.roleEffortDropped?.()
      if (!note) throw new Error(texts.roleModelRefused())
      if (!roleEffortNoticed) {
        roleEffortNoticed = true
        deps.emit({ k: 'error', fatal: false, message: note })
      }
    }
    deps.log(`${profile.logTag} 认不出${what === 'model' ? '模型' : '强度'}配置项，没发 session/set_config_option`)
  }

  async function applyParams(emitModel = true): Promise<void> {
    const want = pendingParams
    pendingParams = {}
    if (!sessionId) return
    // 选回「使用 CLI 设置」：没有东西可发，但换了进程别又把旧的设上去（带角色的不清，见 sessionStep）。
    // 强度那半放在模型之后：换模型时界面会顺手带一个空的强度，模型没被接受的话原来的强度还在用
    const clears = !opts.personalRoleSession
    if (clears && want.model === '') delete inUse.model
    // 等回包期间进程换了（close 之后紧跟一次 deliver）：不再往新进程补发下一项、不拿旧回包盖快照（P2a 任务 8）
    const me = proc
    let modelSet = false
    try {
      if (want.model && want.model === currentModel && !unsure) acceptedModel(want.model)
      else if (want.model) {
        const configId = configIdFor('model')
        if (configId === undefined) noConfigId('model')
        else {
          const res = await call('session/set_config_option', { sessionId, configId, value: want.model }, CONFIG_TIMEOUT_MS)
          if (proc !== me) throw retiredHandshake()
          // 回包之后（同一块 stdout 里）已经收下了更新的配置：当前模型以它为准，不拿想要的值盖掉对方后来报的
          if (!config || config.seq < seqOf(res)) currentModel = want.model
          unsure = null
          // 声明了 liveUpdates 的：回包带的完整清单并进快照（当前模型以回包报的为准）
          liveConfigReply(res)
          acceptedModel(want.model, res)
          // 握手时的 session.ready 带的是服务端默认值（它在这一步之前发）；切换成功后再报一次，
          // 否则界面一直显示默认模型，而实际跑的是选中的这个（2026-10-17 真机）。session 层对重复的 session.ready 幂等。
          if (emitModel) emitReady(currentModel ?? '')
        }
      }
      modelSet = true
      if (clears && want.effort === '') delete inUse.effort
      if (want.effort) {
        const configId = configIdFor('effort')
        if (configId === undefined) noConfigId('effort')
        else {
          const res = await call('session/set_config_option', { sessionId, configId, value: want.effort }, CONFIG_TIMEOUT_MS)
          if (proc !== me) throw retiredHandshake()
          const before = currentModel
          inUse.effort = want.effort
          liveConfigReply(res)
          // 强度回包里报的当前模型和我们记的不同（对方趁这次回包换了模型）：和模型那一支同一口径补一条 session.ready，
          // 否则界面停在旧模型。只在回包真的改了 currentModel 时报；握手期报过的落 ready 时按 readyModel 去重，不会再补
          if (emitModel && currentModel && currentModel !== before) emitReady(currentModel)
        }
      }
    } catch (e) {
      // 进程换了 / 关了（close 里的 onGone 以普通错误拒掉等着的回包，所以按 proc 判、不按 isRetired 判）：
      // 这次取走的模型 / 强度整份放回，下一次握手照发 —— 模型已发给旧进程、强度没发的，新会话两项都要（任务 8 复核修复）。
      // 按键合并、后来改的覆盖先前的。'legacy'（omp）握手里的那次由 sessionStep 放回，空闲时改的照今天不放回（setParams 会报没切成）
      if (profile.lifecycle === 'strict' && proc !== me) pendingParams = { ...want, ...pendingParams }
      if (e instanceof Error) notSet.set(e, proc === me && unanswered.has(e) ? noAnswer(want, modelSet) : modelSet ? { effort: want.effort } : { ...want })
      throw e
    }
  }

  /** 等到超时都没回的那些错误（call 里拒的）。**没回 ≠ 没接受**：对方多半只是慢，过一会儿就换上了 */
  const unanswered = new WeakSet<Error>()
  /** 没回的那一样照用户选的算（工具栏不退、重开照它设）。停在模型那一步时强度根本没发，只有它算没设上；
   *  换模型时界面顺手带的空强度不算 —— 那是「跟着新模型的默认」 */
  function noAnswer(want: { model?: string; effort?: string }, modelSet: boolean): { effort?: string } {
    if (modelSet) {
      inUse.effort = want.effort
      return {}
    }
    if (want.model) {
      unsure = { wanted: want.model, from: unsure ? unsure.from : currentModel, was: unsure ? unsure.was : inUse.model }
      inUse.model = currentModel = want.model
    }
    if (want.effort) return { effort: want.effort }
    if (want.effort === '' && !opts.personalRoleSession) delete inUse.effort
    return {}
  }

  /** applyParams 抛出的那个错误 → 哪几样没设上（停在模型那一步的，后面的强度也没设）。按错误记：omp 连改两次是一起发的，两次的结果可能挨着回来 */
  const notSet = new WeakMap<Error, { model?: string; effort?: string }>()

  /** 换的没被接受（或没回应，见 noAnswer）：报一句，再告诉会话层此刻真在用的是哪个（deps.paramsRefused）。排着下一次改动的那样不说 —— 以那次的结果为准 */
  function switchRefused(e: unknown): void {
    deps.emit({ k: 'error', fatal: false, message: unanswered.has(e as Error) ? texts.switchUnanswered() : texts.switchFailed((e as Error).message) })
    const want = e instanceof Error ? notSet.get(e) : undefined
    const tried: { model?: string; effort?: string } = {}
    for (const key of ['model', 'effort'] as const) if (want?.[key] !== undefined && pendingParams[key] === undefined) tried[key] = want[key]
    if (tried.model === undefined && tried.effort === undefined) return
    deps.paramsRefused?.(tried, { model: inUse.model ?? '', effort: inUse.effort ?? '' })
  }

  /** 空闲时改的模型 / 强度正在发（只等、不抛；没在发是 null）。两样是一先一后发的，prompt() 写出前等它 ——
   *  不等的话「换完立刻发」只换上了模型、强度还没发出去（Bot 那条路总是改完接着就发） */
  let applying: Promise<unknown> | null = null
  function trackApplying(run: Promise<void>): void {
    const all: Promise<unknown> = Promise.all([applying, run]).finally(() => { if (applying === all) applying = null })
    applying = all
  }

  // ── 送消息 ────────────────────────────────────────────────────────────────

  function pump(): void {
    if (phase !== 'ready' || queue.length === 0) return
    const next = queue.shift()
    if (next === undefined) return
    // 还排在后面的：这条的 turn.done 一到，共用队列就把它们也放掉了（它一次只记一条）。之后再没开成，只有这里还得了
    if (profile.lifecycle === 'strict') for (const entry of queue) entry.message.waited = true
    startAgain(next)
    void prompt(next.message, next.explicit, next.onSent)
  }

  async function prompt(message: Outgoing, explicit?: ExplicitSend, onSent?: () => void): Promise<void> {
    // 它自己那一段还没收尾，用户的话先到了：先收尾再发（P2d）。记下来：被拒时，写出之后冒出来的字多半是那一段的、不是在回这条
    const sentDuringSelfRun = !!selfRun
    if (selfRun) {
      endSelfRun(false)
      showCardsAgain()
    }
    framesMutedAt = -Infinity
    /** 对方一直回「忙」、最后放弃的那条：它从没收下，原话一定退回 */
    let refusedBusy: unknown
    const turn = {}
    activePrompt = turn
    phase = 'prompting'
    const abort=new AbortController();dispatchAbort=abort;promptSent=false
    // 「没先问就动手」的提示一轮一次：两轮之间命中过的 kind 不吞这一轮的（复核 Minor 1）
    unaskedKinds.clear()
    /** 这一条写出时消耗掉了 first-message 前缀（pending → sent 是它置的）：被拒时据此决定退不退回 pending（P2a 最终评审 A 的 I-1 / M-2） */
    let consumed = false
    /** 进这一轮时的「最近一次取消收到响应」：报错回来时它变了 = 这一轮是我们取消掉的，不算被拒（M-2） */
    const cancelMark = lastCancelSettledAt
    /** 写出之前就停下了：照实说这条没发出去（非显式的草稿回输入框，显式的按失败落地），补中断的 turn.done */
    const stoppedBeforeWrite = (reason: string): void => {
      if (explicit) explicit.fail()
      else deps.emit({ k: 'message.unsent', text: message.draft, reason })
      deps.emit(turnAborted())
    }
    settlingTurn = turn
    try {
      // 硬敲的、不放给用户的斜杠命令（P2f `withheldSlash`：会改它的审批方式、登录之类）：写出之前拦下，原话还给输入框
      const blocked = withheldSlashOf(message)
      if (blocked) {
        const reason = tm('chat.acp.slashWithheld', { agent: profile.agentName(), name: blocked })
        if (explicit) deps.emit({ k: 'error', fatal: false, message: reason })
        return stoppedBeforeWrite(reason)
      }
      if (mcpDirty && sessionId) {
        mcpDirty = false
        try {
          const reloaded = await call('session/resume', { sessionId, cwd, mcpServers: mcpServersNow() }, OPEN_TIMEOUT_MS)
          // 模式锁（复核 Important 2）：对方重建会话时可能落回默认的不先问模式、又不另发 current_mode_update ——
          // 回包里报的模式照会话回包收下，不是先问就记着，下面写出前先设回
          if (profile.askFirst) {
            noteSessionMode(reloaded, readConfigOptions(reloaded.configOptions, profile.config))
            if (mode.current !== undefined && mode.current !== profile.askFirst.value) modeResetDue = true
            // 每次开会话都设的（P2f）：重建会话也是一次 resume，报回的值不可信，写出前照设一次
            if (profile.askFirstAlways) modeResetDue = true
          }
          // 配置项锁（P2g）：重建会话也是开会话，回包里的值照收，下面写出前照核一遍（都对就一条报文都不发）。
          // 回包没带清单：重建之前那份不作数（紧跟着到的更新比它新的除外），核的时候读不到 = 这条不发
          if (locks.length) {
            if (Array.isArray(reloaded.configOptions)) noteLocks(reloaded.configOptions, seqOf(reloaded), false)
            else if (lockSnap && lockSnap.seq < seqOf(reloaded)) lockSnap = undefined
            lockResetDue = true
          }
        } catch (e) {
          // 重配失败不拦这一轮：工具还是旧清单，模型照样能答，只是暂时用不上新工具；下一轮再试
          mcpDirty = true
          deps.emit({ k: 'error', fatal: false, message: texts.mcpReloadFailed((e as Error).message) })
        }
      }
      // 空闲时改的还在发：等它发完（没切成由 setParams 那边提示）
      if (applying) await applying
      // 上面两处等回包期间进程没了：这一轮已经由 onGone 收尾，别往后来的进程里写，也别把待设的取走（留给下一次握手）
      if (activePrompt !== turn) { explicit?.fail(); return }
      // 上一轮在跑时（或握手正下发那一步时）改过的模型 / 强度：写出之前补发，界面说的「下一条消息起生效」靠这里。
      // 放在重配 MCP 之后（对方重建会话可能把模型带回去）、设回「先问」之前（换模型也可能带走模式）
      if (sessionId && (pendingParams.model || pendingParams.effort)) {
        const requested = pendingParams
        const me = proc
        try {
          await applyParams()
        } catch (e) {
          // 进程没了：选的留到下一次握手照设，不报「没切成」。对方没接受：报一句，这条照样发、用原来的
          if (proc !== me) pendingParams = { ...requested, ...pendingParams }
          else switchRefused(e)
        }
        if (activePrompt !== turn) { explicit?.fail(); return }
      }
      settlingTurn = null
      // 等回包期间用户按了停
      if (abort.signal.aborted) return stoppedBeforeWrite(tm('errCore.rt.dispatchCanceled'))
      // 模式锁（P2a 任务 8）：上一轮 / 两轮之间被切到了不先问的模式 —— 写出之前先设回。设不回这条就不发：
      // 非显式的产 message.unsent（照 makeAcpLive 里 runPrompt 失败那条路，草稿回输入框），显式的按失败落地并提示；再补中断的 turn.done
      if (profile.askFirst && modeResetDue && sessionId) {
        let ok: boolean
        try {
          ok = await setAskFirst()
        } catch {
          // 等回包期间进程换了：这一轮已经由 onGone 收尾（补过 turn.done），这里只把显式发送按失败落地
          explicit?.fail()
          return
        }
        if (activePrompt !== turn) { explicit?.fail(); return }
        if (!ok) {
          const reason = tm('chat.acp.modeResetFailed', { agent: profile.agentName() })
          if (explicit) {
            explicit.fail()
            deps.emit({ k: 'error', fatal: false, message: reason })
          } else deps.emit({ k: 'message.unsent', text: message.draft, reason })
          deps.emit(turnAborted())
          return
        }
      }
      // 配置项锁（P2g）：上一轮 / 两轮之间被改走、或重建过会话 —— 写出之前设回并读回。设不回这条就不发，落地同上面的模式锁
      if (locks.length && lockResetDue && sessionId && !abort.signal.aborted) {
        let ok: boolean
        try {
          ok = await setConfigLocks()
        } catch {
          explicit?.fail()
          return
        }
        if (activePrompt !== turn) { explicit?.fail(); return }
        if (!ok) {
          const reason = tm('chat.acp.configLockResetFailed', { agent: profile.agentName() })
          if (explicit) {
            explicit.fail()
            deps.emit({ k: 'error', fatal: false, message: reason })
          } else deps.emit({ k: 'message.unsent', text: message.draft, reason })
          deps.emit(turnAborted())
          return
        }
      }
      // 设回之后、写出之前又被切走 / 改走（noteMode / noteLocks 已经停下这一轮、提示过；记号还在，下一条照样先设回，复核 Minor 2），或用户按了停
      if (abort.signal.aborted) {
        const why = modeAbortTurn === turn
          ? tm('chat.acp.modeEscalated', { agent: profile.agentName() })
          : lockAbortTurn === turn
            ? tm('chat.acp.configLockBroken', { agent: profile.agentName() })
            : tm('errCore.rt.dispatchCanceled')
        return stoppedBeforeWrite(why)
      }
      /** 第一次写出的那份原文（含首条前缀）：对方回「忙」重试时原样再发，前缀与显式发送的状态都不再动（P2f `busyRetry`） */
      let sentText: string | undefined
      /** 被 `busyHold` 拒收过：之后的重发不再调「真写出去了」的回调——它带着计费与来源的记账（会话层的 noteSpendDelivery 等），只该记一次 */
      let heldBack = false
      const sendOnce = (): Promise<Record<string, unknown>> => {
        if (abort.signal.aborted) throw Error(tm('errCore.rt.dispatchCanceled'))
        replied = false
        if (sentText !== undefined) {
          promptSent = true
          return call('session/prompt', { sessionId, prompt: [{ type: 'text', text: sentText }] }, undefined, undefined, heldBack ? undefined : onSent)
        }
        // 显式发送（explicit）跳过 preparePrompt：那条路发的是用户已经预览过的冻结原文，不能再被装饰。
        const body = explicit ? message.text : (deps.preparePrompt?.(message.text) ?? message.text)
        // first-message：系统提示还没送到（pending）就拼在这条**非显式**消息前面；显式发送不拼、不消耗，顺延到下一条非显式的。
        // 置 sent 挂在 call() 非显式那支真正写进 stdin 成功之后（onSent 只在 send() 返回 true 时调）—— 写失败不消耗
        const prefix = !explicit && spState === 'pending' && spText ? spText : undefined
        const text = prefix ? `${prefix}${FIRST_MESSAGE_SEP}${body}` : body
        const written = prefix ? (): void => { if (spText === prefix) { setSpState('sent'); consumed = true } onSent?.() } : onSent
        if (!explicit) promptSent = true
        sentText = text
        return call('session/prompt', { sessionId, prompt: [{ type: 'text', text }] }, undefined, explicit, written)
      }
      const busy = profile.busyRetry
      const hold = profile.busyHold
      /** 带着首条前缀的那条一直被回「忙」、最后没送进去：前缀（系统提示 + 项目规矩）退回 pending，下一条非显式消息再带一次（P2f 修复轮 1） */
      const unconsume = (): void => {
        if (!consumed || spState !== 'sent') return
        consumed = false
        deps.log(`${profile.logTag} 带系统提示的那条一直回忙、没送进去，下一条消息再带一次（systemPrompt first-message）`)
        setSpState('pending')
      }
      /** 对方说它正忙，这一轮不收尾、不报错，隔 1、2、4 秒原样再发。两种声明：
       *  · `busyRetry`（后台的活还在跑，Kimi 回 -32600 + data.code turn.agent_busy）：最多 maxTries 次，用完还忙就照常收尾，报 `chat.acp.agentBusy`；
       *    等的时候用户按停 = 照「我们取消的」收尾。
       *  · `busyHold`（它正跑着它自己起的那一段，omp 回 -32003 + data.reason session_busy，2026-12-16）：**不设上限**，一直等到它空下来；
       *    等的时候用户按停 = 发 `session/cancel` 把它那一段也停掉，这条消息照实还给用户（message.unsent），再照「我们取消的」收尾。
       *  头一次被拒推一条 `agent.busy`（界面把忙碌提示换成「在忙后台的活」），收尾 / 出字时界面自己撤。
       *  **别把等的这段改成收尾后排队**：收尾会让界面回到空闲、排着的下一条跟着放出去，又撞一次拒收 */
      const send = !busy && !hold
        ? sendOnce
        : async (): Promise<Record<string, unknown>> => {
            let told = false
            for (let tries = 0; ; tries++) {
              try {
                return await sendOnce()
              } catch (e) {
                const rpc = (e as { rpc?: { code?: unknown; data?: unknown } }).rpc
                const data = rpc && isObj(rpc.data) ? rpc.data : undefined
                const held = !!hold && !!rpc && !!data && rpc.code === hold.code && data.reason === hold.reason
                const isBusy = held || (!!busy && !!rpc && !!data && rpc.code === busy.code && data.code === busy.dataCode)
                if (!isBusy || abort.signal.aborted || activePrompt !== turn) throw e
                if (!held && busy && tries >= busy.maxTries) {
                  unconsume()
                  const text = tm('chat.acp.agentBusy', { agent: profile.agentName() })
                  refusedBusy = Object.assign(new Error(text), { rpc: { ...rpc, message: text } })
                  throw refusedBusy
                }
                if (held) heldBack = true
                // 写出去到被拒的这一下用户按了停：interrupt 走的是「在飞」那条，cancel 已经发了（它自己那一段跟着停），这条拒收就是那次取消等到的回包
                // （判据同下面 catch 里的 lastCancelSettledAt !== cancelMark）。再等再发的话，它一空下来这条就被发进去了，不是「停」
                let stopped = lastCancelSettledAt !== cancelMark
                if (!stopped) {
                  // 等的这一段没有在飞的 prompt：按停走「还没写出」那条（interrupt 只撤 dispatchAbort，不起杀进程的兜底）
                  promptSent = false
                  if (!told) { told = true; deps.emit({ k: 'agent.busy' }) }
                  const ms = BUSY_RETRY_MS[Math.min(tries, BUSY_RETRY_MS.length - 1)]
                  // `busyHold` 可能等上几分钟：头几次与之后每 15 次记一行，不刷屏
                  if (!held || tries < 3 || tries % 15 === 0) deps.log(`${profile.logTag} 对方正忙，${ms}ms 后重发（第 ${tries + 1} 次）`)
                  await busyWait(ms, abort.signal)
                  if (activePrompt !== turn) throw Error(tm('errCore.rt.dispatchCanceled')) // 进程没了：onGone 已经收过尾
                  stopped = abort.signal.aborted
                  // `busyHold`：没有在飞的 prompt，它那一段却在跑——omp 这时认 `session/cancel`（18.17.0 实测），不发的话界面停了它还在改文件
                  if (stopped && held && sessionId) notify('session/cancel', { sessionId })
                }
                // 用户按停：照我们取消的那一轮收尾（中断的 turn.done，不报错）；`busyHold` 的这条它从没收下，原话还给输入框
                if (stopped) {
                  unconsume()
                  if (held && !explicit) deps.emit({ k: 'message.unsent', text: message.draft, reason: tm('chat.acp.heldStopped', { agent: profile.agentName() }) })
                  return { stopReason: 'cancelled' }
                }
              }
            }
          }
      const res = await (deps.runPrompt?deps.runPrompt(message.draft,send,abort.signal,explicit):send())
      for (const e of translator.endTurn({ result: res })) deps.emit(e)
    } catch (e) {
      // 要登录（P2a 任务 11，G3；只有 'strict' 声明会认，常见是 OAuth 过期）：不产 error，这条消息放回队首、登录后重发（重发时 onSent 会再调一次，
      // 会话层对重复调用安全；系统提示前缀会按新会话重新带）。已经交出去的显式发送（handed-off）不能再提交一次：当场按失败落地并提示（N-f）。
      // 这一轮由 endTurn 收口（补中断的 turn.done、冲掉半句缓冲），再进待登录（不再补 turn.done）
      if (phase === 'prompting' && activePrompt === turn && profile.lifecycle === 'strict' && e instanceof Error && profile.isAuthRequired?.(e)) {
        if (explicit) {
          explicit.fail()
          deps.emit({ k: 'error', fatal: false, message: tm('errCore.chat.explicitSendStopped') })
        } else queue.unshift({ message, onSent })
        for (const ev of translator.endTurn({ result: { stopReason: 'cancelled' } })) deps.emit(ev)
        // 会话已经建成（I-1）：记下进待登录前的系统提示状态与这条有没有消耗前缀，authenticate 成功时不重开会话、按它恢复（enterAuth 照样先落 idle）
        enterAuth('login', e, false, proc ? { proc, state: spState, attach: spAttach, consumed } : null)
        return
      }
      explicit?.fail()
      // **JSON-RPC error 也是一轮的终点。** 配错 key / baseUrl 时最常见的就是这条路，
      // 不产 turn.done 的话界面永远停在「正在处理」。
      const err = e as Error & { rpc?: { code?: number; message?: string } }
      // 带着 first-message 前缀写出的这条被对方以错误包拒了（P2a 最终评审 A 的 M-2，只在 'strict' 下）：对方多半没把它记进历史，
      // 角色契约之后就再也送不到 —— 退回 pending，下一条非显式消息再带一次（最坏多花 token，宁可多送不少送）。
      // 不算的：我们取消掉的这一轮（取消响应已到，或对方回 -32800 Request cancelled）、要登录（走上面待登录的恢复规则）、没有 rpc 的（进程没了，onGone 已落 idle）
      if (
        consumed && profile.lifecycle === 'strict' && err.rpc && err.rpc.code !== -32800 && lastCancelSettledAt === cancelMark &&
        !profile.isAuthRequired?.(err) && spState === 'sent'
      ) {
        deps.log(`${profile.logTag} 带系统提示的那条被拒（${safeText(err.message, 300)}），下一条消息再带一次（systemPrompt first-message）`)
        setSpState('pending')
      }
      // quiet：这一轮我们发过取消且对方已应答 —— 之后回什么错都是取消的余波，不出失败卡（判据同上面那条 lastCancelSettledAt === cancelMark）
      if (phase === 'prompting') {
        // 消息兜底（2026-12-17）：被拒、这一轮它一个字没回 —— 不认错误码和文字（引擎换版本会变），原话退回。不算的：显式发送（团队派活，按失败落地）、
        // 我们取消掉的、对方回 -32800、要登录（有自己的重发路）、没有 rpc 的（进程没了 / 本地拦下的，各有各的处理）。
        // 两种「回过话」不算数：发的时候它自己那一段还在出字；它一直回「忙」、最后放弃（从没收下）
        const back = !explicit && activePrompt === turn && !!err.rpc && err.rpc.code !== -32800 && lastCancelSettledAt === cancelMark && !abort.signal.aborted &&
          !profile.isAuthRequired?.(err) && (!replied || sentDuringSelfRun || e === refusedBusy)
        for (const ev of translator.endTurn({ error: err.rpc ? { ...err.rpc, ...(lastCancelSettledAt !== cancelMark ? { quiet: true } : {}) } : { message: err.message } })) {
          // 排在收尾前面：会话层认团队消息、暂停队列都按「这一轮还开着」处理
          if (back && ev.k === 'turn.done') deps.emit({ k: 'message.unsent', text: message.draft, reason: tm('chat.acp.noReply'), unanswered: true })
          deps.emit(ev)
        }
      }
    } finally {
      if (activePrompt === turn) {
        // 晚到帧的窗口（`selfRunFromFrames`）：取消掉的那一轮，上游后台收尾约 5 秒
        turnEndedAt = deps.now()
        turnLateMs = abort.signal.aborted || lastCancelSettledAt !== cancelMark ? CANCEL_CLEANUP_MS : SELF_RUN_LATE_MS
        // 带进去的引擎扩展没接上（版本对不上 / 扩展坏了）：界面只是静默缺功能，记一行让排障的人看得见
        if (signals && !signals.ready() && !signalsMissingLogged) {
          signalsMissingLogged = true
          deps.log(`${profile.logTag} 引擎扩展没接上（第一轮结束还没收到 hello，版本对不上或扩展没加载）：后台任务提示不会显示`)
        }
        clearCancel()
        activePrompt = null
        dispatchAbort=null;promptSent=false
        // 「没先问就动手」的提示一轮一次：一轮结束清；已到终态的 toolCallId 也忘掉，跨轮复用 id 不被旧记录放过（复核 Minor 3）
        unaskedKinds.clear()
        actionWatch?.endTurn()
        dropCards()
      }
      if (phase === 'prompting') phase = 'ready'
      // 这一轮说完了，还有卡等着人点（P2d）：接着就是它自己的那一段
      if (profile.lifecycle === 'strict' && phase === 'ready' && !selfRun && approvals.pendingCount() > 0) {
        waitForQuiet(startSelfRun())
        showCardsAgain()
      }
      pump()
    }
  }

  /** 等被 close() 的旧进程退出。`signal` 被取消（用户中途按停）或超过上限都放行；放行后清掉 `exiting` */
  function waitForPreviousExit(signal: AbortSignal): Promise<void> {
    const prev = exiting
    if (!prev) return Promise.resolve()
    return new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const finish = (settled: boolean): void => {
        if (timer) clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        if (settled && exiting === prev) exiting = null // 被取消的不算等完：旧进程可能还在，下一次 open 接着等
        resolve()
      }
      const onAbort = (): void => finish(false)
      timer = setTimeout(() => { deps.log(`${profile.logTag} 等旧进程退出超时，照常起新进程`); finish(true) }, PREV_EXIT_WAIT_MS)
      timer.unref?.()
      signal.addEventListener('abort', onAbort, { once: true })
      void prev.then(() => finish(true))
    })
  }

  async function ensureAndSend(message: Outgoing, explicit?: ExplicitSend, onSent?: () => void, ended?: true): Promise<void> {
    if (explicit && !explicit.validate()) return
    // 等登录时共用队列不放行，这时来的都是直投的：没发成同样由这里还
    if (phase === 'auth') message.waited = true
    queue.push({ message, explicit, onSent, ended })
    return openOrPump(explicit)
  }

  /** 队列里有东西了：进程活着就泵（待登录时 pump 自己不放行），不在就起进程、握手、再泵。
   *  `explicit` = 触发这次起进程的那条显式发送（资源准入带上它；准入时它被撤了只丢它自己）。`reconnect()` 拿队首那条的重开 */
  async function openOrPump(explicit?: ExplicitSend): Promise<void> {
    if (phase !== 'dead') {
      pump()
      return
    }
    // 契约自愈：上游把 `--tools` 里不认识的工具名点名报出来时，减掉那几个重起一次。
    // **只做减法**；每次会话最多一次（第二次还失败就是真故障，原样报）。
    let extraRejects: readonly string[] = []
    for (let attempt = 0; ; attempt++) {
      // 旧进程还在收尾（close() 之后它没退出，例如刚取消过一轮、graceful close 延后了 kill）：先等它退出再起新进程，
      // 免得新旧两个进程同时碰同一个会话文件，resume 找不到会话。phase 先置 opening、admission 先立，
      // 等待期间的 deliver 照常排队、interrupt 能取消（与下面的准入等待同一套）；有上限，超时照常继续
      if (exiting) {
        const waiting = new AbortController()
        admission = waiting; phase = 'opening'
        await waitForPreviousExit(waiting.signal)
        if (waiting.signal.aborted || admission !== waiting) return
        admission = null; phase = 'dead' // 交回下面的正常起进程路径（同步，中间没有 await）
      }
      if (deps.openAsync) {
        const current = new AbortController()
        admission = current; phase = 'opening'
        try {
          if (!path.isAbsolute(cwd)) throw Error(texts.noProject())
          const got = await deps.openAsync(cwd,current.signal,{removeTools:extraRejects, explicit})
          if (current.signal.aborted || admission !== current) { if(got.ok)got.proc.kill(); return }
          admission = null
          if (!open(got)) { phase='dead'; const owed=turnOwed(), told=dropQueue()(); if(owed)settleUnopened(told); return }
        } catch(error) {
          if(current.signal.aborted || admission!==current)return
          admission=null; phase='dead'
          if (explicit && ['cancelled', 'stale'].includes(explicit.state().phase)) {
            // Only this original request was revoked before a process existed. Other
            // already-queued USERs get their own admission; never requeue this intent.
            const remaining = queue.splice(0).filter(entry => entry.explicit !== explicit)
            for (const entry of remaining) void ensureAndSend(entry.message, entry.explicit, entry.onSent, entry.ended)
            // 剩下的都收过尾了（等登录时留下的）也补：撤掉的这条置过忙，而它们自己还没重新开头，等不到别的 turn.done（omp 没有收过尾的，同「一条不剩」）
            if (!remaining.some((entry) => !entry.ended)) deps.emit({k:'turn.done',interrupted:true,usageKnown:false,usage:{inputTokens:0,outputTokens:0}})
            return
          }
          // 没有排着的消息（reconnect() 只握手）就没有开着的一轮，不补收尾；有消息时排着的都没收过尾，同以前
          const owed = turnOwed()
          const handBack = dropQueue()
          const failure = startupFailure(error)
          deps.emit({k:'error',...failure})
          const told = handBack()
          if (owed) settleUnopened(told, !failure.fatal)
          else deps.onNotStarted?.()
          return
        }
      } else if (!open(undefined, { removeTools: extraRejects })) { dropQueue()(); return }
      const openingProcess = proc
      try {
        await handshake()
      } catch (e) {
        if (proc !== openingProcess) return // a retired handshake cannot clear its replacement
        // 会话那一步报要登录 / 要配置（P2a 任务 11）：进待登录，进程与队列都留着，不报致命
        const needsAuth = (e as { needsAuth?: 'login' | 'setup' }).needsAuth
        if (needsAuth) return enterAuth(needsAuth, e, true)
        const msg = (e as Error).message || String(e)
        // 报文可能在 rpc error 里（session/new 回错误），也可能只在 stderr 尾巴里
        //（进程在校验参数时就退出了 —— 那才是 18.1.2 实测到的形态）。两处都要看。
        // 没声明 `parseToolRejects` 的 agent 不做这次自愈重试。
        const found = attempt === 0 ? (profile.parseToolRejects?.(`${msg}\n${stderrTail.join('')}`) ?? []) : []
        if (found.length) {
          deps.onToolRejects?.(found)
          deps.emit({ k: 'error', fatal: false, message: texts.toolsDegraded(found.join(', ')) })
          deps.log(`${profile.logTag} --tools 被上游拒绝：${found.join(', ')}；缩小工具集重试一次`)
          openingProcess?.kill()
          onGone('工具集被上游拒绝，重试')
          extraRejects = [...new Set([...extraRejects, ...found])]
          continue
        }
        // 握手失败：报致命（带 stderr 尾巴）、清队列、回 dead（见 handshakeFatal）
        handshakeFatal(msg, openingProcess)
        return
      }
      break
    }
    pump()
  }

  /** 致命错误后面带的 stderr 最后 8 行。声明了 `cleanErrorText` 的先过 `visibleText`（颜色码可能拆在两块里，所以拼起来再清） */
  function tail(): string {
    const raw = stderrTail.join('')
    const s = profile.cleanErrorText ? visibleText(raw, 8) : raw.trim().split('\n').slice(-8).join('\n')
    return s ? `\n${s}` : ''
  }

  // ── 对外 ──────────────────────────────────────────────────────────────────

  // 起名再返回：模式锁与「没先问就动手」（P2a 任务 8）要从里面停下一轮（`interrupt()` 转调 `live.interrupt()`）
  const live: AcpLive = {
    keepsParams: profile.lifecycle === 'strict',

    deliver(message: string, explicit?: ExplicitSend, onSent?: () => void, draft = message): void {
      void ensureAndSend({ text: message, draft }, explicit, onSent)
    },

    refreshMcpBeforeNextPrompt(): void {
      mcpDirty = true
    },

    setParams(patch): void {
      // 带角色的不认空串（「使用 CLI 设置」）：它要的模型 / 强度可能还在待设里（在等登录、设到一半进程没了），盖掉就悄悄用默认跑了
      const kept = profile.lifecycle === 'strict' && opts.personalRoleSession
        ? Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== '')) : patch
      pendingParams = { ...pendingParams, ...kept }
      // 握手没完 / 正在跑一轮：先记着。握手完那一步会合并发出去；
      // 跑一轮时立刻发也可以（ACP 允许），但那会让「这一轮用的是哪个模型」
      // 变成时序问题 —— 记到下一轮之前发（prompt() 写出之前补），语义更干净。
      if (phase !== 'ready') return
      const me = proc
      // 上一次改的还在发：排在它后面（'strict'；omp 照今天）。一起发的话，换过去又换回来时第二次会以为「本来就是它」不发、停在中间那个；
      // 等的时候开始跑一轮了由 prompt() 补发，进程没了留给下一次握手
      const behind = profile.lifecycle === 'strict' ? applying : null
      const run = (behind ? behind.then(() => (phase === 'ready' ? applyParams() : undefined)) : applyParams()).catch((e) => {
        // 进程已经换了 / 关了：不算「没被接受」，不报（'strict' 下 applyParams 已把这次改动放回、下一次握手照发；复核 Minor 4）。
        // close 里的 onGone 以普通错误拒掉等着的回包，所以按 proc 判；'legacy'（omp）照今天报
        if (isRetired(e) || (profile.lifecycle === 'strict' && proc !== me)) return
        switchRefused(e)
      })
      trackApplying(run)
    },

    interrupt(opts?: { forCard?: boolean }): boolean {
      // 待登录（P2a 任务 11）：没有在飞的轮次 —— 清掉排着的（显式发送按失败落地）、撤掉在等的 authenticate，
      // 如实说没接手（调用方补 turn.done）；进程留着，等用户登录。
      // 'strict' 下进程死了（典型是死在待登录里）而队列还排着：同样清掉（任务 11a 复核 Important 1）—— 不清的话用户按过停的那条
      // 会在下一次 deliver 重开时被悄悄发出去。没按停就 reconnect() 的照样会把它发出去（所以不在 onExit 里清）。omp 照今天不动
      if (phase === 'auth' || (phase === 'dead' && profile.lifecycle === 'strict' && queue.length > 0)) {
        clearQueue()
        authCancel?.()
        return false
      }
      if(phase==='prompting'&&!promptSent&&dispatchAbort){dispatchAbort.abort();return true}
      // 还没发 session/prompt 就没有可 cancel 的 RPC。撤掉待发送的旧方向，
      // 保留握手和会话；确认后收到的新方向继续等同一握手完成。
      if (phase === 'opening' && queue.length > 0) {
        if (admission) onGone('已取消资源等待')
        clearQueue()
        deps.emit({ k: 'turn.done', interrupted: true, usageKnown: false, usage: { inputTokens: 0, outputTokens: 0 } })
        return true
      }
      // 它自己接着干的那一段（P2d）：没有在飞的 prompt 可取消，对方多半不认 session/cancel（OpenCode 只取消正在回的那条 prompt）。
      // 用户按停就要真停 —— 关掉它（能关会话的先请它关），下一条消息等它退干净再接回原来那段（不等的话同一段会话同时开在两个进程里）；
      // 放在它后台的命令跟着结束。摆了征询卡的不关：不是用户要它停，它说完这句就安静了，关掉会连累后台的别的事
      if (phase === 'ready' && selfRun) {
        if (opts?.forCard) return true
        // 旁路开的那一段（omp）：没有在飞的 prompt 它也认 session/cancel（18.17.0 实测：约 50ms 收住，放在后台的命令不受影响、会话还在），不用关进程。
        // 界面当场收尾；它收住之前还在路上的那几句不再放出来（signalMuted，等它报这一段完了）
        // 帧开的那一段（`selfRunFromFrames`）同理：只发 session/cancel。**不许杀进程**——它后台的任务全在里面
        const viaSignal = selfRun === signalRun
        if ((viaSignal || profile.selfRunFromFrames) && sessionId) {
          deps.log(`${profile.logTag} 它自己接着干的时候停下：发 session/cancel`)
          notify('session/cancel', { sessionId })
          if (viaSignal) signalMuted = true
          if (profile.selfRunFromFrames) { framesMutedAt = deps.now(); approvals.cancelAll() }
          endSelfRun(true)
          return true
        }
        deps.log(`${profile.logTag} 它自己接着干的时候停下：结束进程，下一条消息再接回来`)
        live.close({ graceful: true })
        return true
      }
      // 没有在飞的轮次就**如实说没接手**，让调用方补 turn.done。
      // 进程已死（phase === 'dead'）走的正是这条 —— 那是用户撞到的那次。
      if (phase !== 'prompting' || !sessionId) return false
      if (cancelTimer) return true // 同一轮重复点击不叠加取消和计时器
      const cancelledPrompt = activePrompt
      const cancelledProcess = proc
      // `session/cancel` 是**通知**（上游没有对应的响应），收到后它会立刻用
      // `stopReason:'cancelled'` 回掉在飞的那条 prompt。所以这里发完就等那条响应，
      // **不 kill 进程**：kill 会打断它后台那 5 秒的收尾，而收尾没做完的话
      // 下一条消息 `session/resume` 会以「找不到会话」失败 —— 用户看到的是
      // 「我只是停了一下，整段对话没了」，比 Claude 那边的表现还差一档。
      notify('session/cancel', { sessionId })
      // 挂着的审批卡先回「已取消」（声明 cancelApprovalsOnInterrupt 才做，omp 照今天不回）：ACP 规定取消时客户端要把待决的
      // request_permission 答成 cancelled，不答的话对方可能一直等那张卡、不回 stopReason，3 秒后被下面的兜底杀掉、上下文丢
      if (profile.cancelApprovalsOnInterrupt) approvals.cancelAll()
      cancelTimer = setTimeout(() => {
        cancelTimer = undefined
        // 只准结束当初取消的轮次/进程，不准误杀新方向或重启后的进程。
        if (phase !== 'prompting' || activePrompt !== cancelledPrompt || proc !== cancelledProcess) return
        // 等不到就退回硬手段：这时 turn.done 由 onGone 补
        deps.log(`${profile.logTag} cancel 之后没等到 prompt 响应，改为结束进程`)
        cancelledProcess?.kill()
      }, CANCEL_WAIT_MS)
      cancelTimer.unref?.()
      return true
    },

    close(opts?: { graceful?: boolean; immediate?: boolean }): void {
      // 先把之前被延后的旧进程立刻结束（点停 / 关会话 / 退出应用 / 资源面板「停止」/ 空闲回收都走这里；
      // 再来一次 close 也只记一个）——它已经不是 transport 的 proc，只剩那个 unref 的定时器拿着，退出应用时不会等它
      killLingering()
      const closingProcess = proc
      const closingExit = currentExit
      // 告诉对方关会话：omp 照旧发通知；通用声明只在对方声明了能关时发请求（独立 id，直写旧进程），回包由 onLine 按进程认
      let closeId: number | undefined
      // 待登录（P2a 任务 11）：会话没建成（或对方不认这个会话了），不发 session/close，直接结束
      if (sessionId && closingProcess && phase !== 'auth') {
        // 说之前先记子孙（markClosing）：对方收到后可能自己先退，那时子孙已被 1 收养、认不回来
        if (profile.close === 'notify') {
          closingProcess.markClosing?.()
          notify('session/close', { sessionId })
        } else if (closeCapable(agentCaps)) {
          closingProcess.markClosing?.()
          closeId = closeRequest(closingProcess, sessionId)
        }
      }
      // 正在等（旧进程退出 / 资源准入）且队列里有消息：close 会把等待取消、队列清掉，界面上那条消息还显示着「正在处理」——
      // 照 interrupt() 的 opening 分支补一个 interrupted 的 turn.done，免得卡住。握手进行中（运行中心点「停止」）、待登录里有没收过尾的同样补（见 turnOwed）
      /** 在跑的那一轮由下面 onGone 收口，这里不算 */
      const running = phase === 'prompting'
      /** omp 退出应用 / 关窗口：界面跟着就没了，没有下一条要放 —— 照旧只收正在等的那一轮（上面那句），别的一个事件都不补。第三方不分 immediate */
      const leaving = profile.lifecycle === 'legacy' && opts?.immediate === true
      const abortingQueued = !running && turnOwed() && (!leaving || admission !== null)
      const givesBack = profile.lifecycle === 'strict' || (!running && !leaving)
      if (givesBack) {
        for (const entry of queue) if (!entry.explicit) deps.emit({ k: 'message.unsent', text: entry.message.draft, reason: tm('chat.acp.closedBeforeSend') })
      }
      clearQueue()
      onGone('会话已关闭')
      if (abortingQueued) deps.emit({ k: 'turn.done', interrupted: true, usageKnown: false, usage: { inputTokens: 0, outputTokens: 0 } })
      if (!closingProcess) return
      // graceful（换插件的主动重起、它自己接着干时按停）才记：下一次 open 之前先等旧进程退出。关会话 / 回收的 close 保持原样——
      // 立刻重开不等（admission.test.ts「a retired handshake cannot reset a newly opened connection」钉着）
      if (opts?.graceful) exiting = closingExit
      // 退出应用 / 关窗口：请求照写（上面），不等回包、不等收尾
      if (opts?.immediate) {
        closingProcess.kill()
        return
      }
      // 时钟往回跳（Date.now()）时 sinceCancel 可能为负：按 0 算，延时最多 CANCEL_CLEANUP_MS
      const sinceCancel = Math.max(0, deps.now() - lastCancelSettledAt)
      // 刚取消过一轮，上游后台收尾还在跑：graceful 等收尾窗口结束再 kill（立刻 kill 会让 resume 找不到会话）
      const cleanupMs = opts?.graceful && sinceCancel < CANCEL_CLEANUP_MS ? CANCEL_CLEANUP_MS - sinceCancel : 0
      // 两种延后共用 lingering 一个槽、一个定时器，按较晚的那个（N-d）：回包早到了由 closeReplied 把定时器改到收尾窗口结束
      const delay = Math.max(cleanupMs, closeId === undefined ? 0 : CLOSE_WAIT_MS)
      if (delay <= 0) {
        closingProcess.kill()
        return
      }
      if (cleanupMs > 0) deps.log(`${profile.logTag} 取消收尾窗口内关闭，${Math.ceil(cleanupMs / 1000)} 秒后再结束进程`)
      linger(closingProcess, closingExit, delay, closeId, cleanupMs > 0 ? deps.now() + cleanupMs : undefined)
    },

    resolveApproval(approvalId, decision): boolean {
      return approvals.resolve(approvalId, decision)
    },

    onProcessGone(): void {
      killLingering() // 会话没了 / 外部确认进程该结束：被延后的旧进程不再等
      if (phase !== 'dead') onGone(texts.processGone())
    },

    stats: () => translator.sessionStats(),
    model: () => currentModel,
    phase: () => phase,
    agentCapabilities: () => agentCaps,
    resumeLevel: () => (profile.resume === 'resume-only' ? 'resume' : agentCaps === undefined ? undefined : resumeLevelOf(agentCaps)),
    // 没握过手：不知道接不接得回，按今天的行为让空闲回收照常收（也不会有这种会话 —— 握手中的 opening 本来就不收）
    // 待登录的不收（M-1）：它手里攥着用户键入、还没发出去的消息；预算回收不经这里，那条路走 close()（排着的非显式消息产 message.unsent）
    reapable: () => phase !== 'auth' && (agentCaps === undefined || profile.reapable(agentCaps)),
    systemPromptState: () => spState,

    // ── 登录（P2a 任务 11）────────────────────────────────────────────────
    authPlans: () => profile.authPlans(authRaw),

    cancelAuthenticate(): void {
      authCancel?.()
    },

    async authenticate(methodId: string, onAccepted?: () => void): Promise<{ ok: boolean; error?: string }> {
      const plan = phase === 'auth' ? profile.authPlans(authRaw).find((p) => p.view.id === methodId) : undefined
      const viaAgent = !!plan && isAuthenticateRun(plan.run)
      // 已经有一次在等：不发，回一句给用户看的话（任务 11b 复核：别让「authenticate 失败」这种内部词漏到界面）
      if (authCancel) return { ok: false, error: tm('errCore.acp.loginInProgress') }
      // 不在待登录、方法不认识、不是 authenticate 型：不发（会话层 IPC 已先判过、换成给用户看的句子）
      if (!viaAgent) return { ok: false, error: proc ? texts.rpcFailed('authenticate') : texts.notRunning() }
      const me = proc
      const outcome = await new Promise<{ ok: true } | { ok: false; e: unknown } | null>((resolve) => {
        // call() 同步分配 id（nextId++）：记下这次的号，撤的时候把 waiter 从表里抠掉、清掉定时器，对方晚到的回包按未知 id 丢（复核 Minor 3）
        const before = nextId
        call('authenticate', { methodId }, AUTH_WAIT_MS).then(
          () => resolve({ ok: true }),
          (e: unknown) => resolve({ ok: false, e })
        )
        const authId = nextId === before + 1 ? before : undefined
        authCancel = () => {
          const w = authId === undefined ? undefined : waiters.get(authId)
          if (w && authId !== undefined) {
            waiters.delete(authId)
            if (w.timer) clearTimeout(w.timer)
          }
          resolve(null)
        }
      })
      authCancel = null
      // 被 interrupt() 撤了、进程没了 / 被关了、又换了一次握手：不提示（用户自己撤的，或已经有别的收尾）
      if (!outcome || proc !== me || phase !== 'auth') return { ok: false }
      if (!outcome.ok) {
        const reason = authMessageOf(outcome.e) ?? texts.rpcFailed('authenticate')
        deps.emit({ k: 'error', fatal: false, message: tm(authNeed?.need === 'setup' ? 'chat.acp.setupFailed' : 'chat.acp.loginFailed', { agent: profile.agentName(), reason }) })
        askLoginAgain()
        return { ok: false, error: reason }
      }
      onAccepted?.()
      // 运行中报的要登录（会话已经建成，I-1）、进程没换：原来那个会话一直活着，**不跑 sessionStep**（不发 session/new | load | resume、
      // 不提示「已开新对话」、不重放）—— 直接回 ready、泵队列（被拒的那条已放回队首）。系统提示：被拒的那条消耗了前缀 → pending（重发再带一次），
      // 否则恢复进待登录前的状态与通道。终端登录走 reconnect() 换新进程、照旧重开，不经这里
      const resumed = authLive && authLive.proc === me ? authLive : null
      authLive = null
      authNeed = null
      if (resumed) {
        phase = 'ready'
        spAttach = resumed.attach
        setSpState(resumed.consumed ? 'pending' : resumed.state)
        deps.log(`${profile.logTag} 登好了，原来的会话还在，不重开`)
        clearAuthShown()
        deps.onReady?.()
        pump()
        return { ok: true }
      }
      // 会话没建成（会话那一步报的要登录）：同一个进程从开会话那步接着握手（系统提示按正文重算），成了就放队列
      phase = 'opening'
      try {
        beginSystemPrompt()
        chooseSystemPromptChannel()
        await sessionStep(me)
      } catch (e) {
        return continuedHandshakeFailed(e, me)
      }
      if (proc !== me) return { ok: false, error: texts.notRunning() }
      pump()
      return { ok: true }
    },

    reconnect(): void {
      if (phase !== 'auth' && phase !== 'dead') {
        deps.log(`${profile.logTag} 不在待登录（${phase}），不重连`)
        return
      }
      const old = proc
      if (old) {
        // 不发 session/close：会话没建成；在等的 authenticate 由 onGone 拒掉
        onGone('登录完重连')
        old.kill()
      }
      authNeed = null
      // 先撤「要登录」，再给排着的那条重新开头：重开要几秒，从这一刻起就算在处理、停得下来。其实没登好的话，握手会再报一次 auth.required 并收尾
      clearAuthShown()
      const first = queue[0]
      if (!first) {
        // 没有排着的也真的去握手（P2c-2 任务 5 修复第二轮）：用户点的是「把这个会话接回来」，只结束进程等于什么都没做，
        // 登录面板却会照检测的结论说「可以用了」。'legacy'（omp）照今天：到此为止，下一条消息再重开
        if (profile.lifecycle === 'strict') void openOrPump()
        return
      }
      startAgain(first)
      void openOrPump(first.explicit)
    },

    handshakeOnly(): void {
      // 只握手（P2b 任务 5 的预检）：队列是空的才走 —— 起进程、握手，握手完 openOrPump 末尾那次 pump() 什么都不发。
      // 进程在 / 有排着的消息时不动（那是会话，重新连走 reconnect()）
      if (phase !== 'dead' || queue.length > 0) {
        deps.log(`${profile.logTag} 不在空闲（${phase}，排着 ${queue.length} 条），不单独握手`)
        return
      }
      void openOrPump()
    },

    promptLoginAgain(note?: string): void {
      if (phase === 'auth') askLoginAgain(note)
    }
  }
  return live

  /** 内部停下一轮（模式锁、没先问就动手）：和用户按停走同一条路。只在收到对方报文时调，那时 live 早已赋值 */
  function interrupt(): boolean {
    return live.interrupt()
  }
}
