import { measureAcp } from '../../usage/core.ts'
// ACP 的输出行 → ChatEvent。最早只为 oh-my-pi（omp）写，下面的实测与上游行号都是 omp 的。
//
// ── 各家不同的地方挂在协议声明上（ACP 通用化 P2a 任务 3 起）──────────────────
// `opts.profile`（`acp/profile.ts` 的 `AcpProtocolProfile`）决定：审批回包怎么回（`permissionResult`，omp 照今天、通用按选项 kind）、
// elicitation 答不答（omp 配对、通用不答）、用量缺了算 0 还是「不知道」、花费只认不认美元、兜底那句报错说谁。
// 下面「两条审批通道」那几段讲的是 omp（`elicitation: 'omp-paired'`）；通用声明下只有 `session/request_permission` 一条。
// 通用声明（`approvals: 'host-policy'`，P2a 任务 7）下这一条还要先问 `opts.policy`（宿主审批，`acp/approvalPolicy.ts`）：
// 放行 / 拒绝直接回包、不出卡，只有 'ask' 才弹卡；omp 不传 policy，照今天全部弹卡。
//
// fixture 是真跑出来的（`__fixtures__/omp-acp-bash.jsonl`，omp 18.0.11 + 智谱 glm-5.3-flash，
// 一条 bash 走完全程），不是手写的。评估报告见 `docs/omp接入评估-2026-09-01.html`，
// 接入设计见 `docs/superpowers/specs/2026-09-01-omp-底座接入-design.md` §六。
//
// ── 和 claude / codex 那两个 translator 最大的不同 ──────────────────────────
//
// 它们俩是**单向**的：进程往 stdout 吐行，我们只管解析。
// **ACP 是双向 JSON-RPC** —— agent 会主动向我们发请求并**等我们回话**，不回就整轮挂死
// （实测：不答 elicitation/create，`session/prompt` 干等到 180 秒超时）。
// 所以 push() 除了返回 ChatEvent，还要返回「这一行要求我们回什么」。
//
// ── 两条审批通道，缺一条就挂 ────────────────────────────────────────────────
//
// 实测 `tools.approvalMode: always-ask` 下，同一次 bash 调用 omp 会问**两遍**：
//
//   1. `session/request_permission` —— client-gated 的 bash/edit/delete/move 走这条
//      （上游 `session/acp-permission-gate.ts:8-13` 的 PERMISSION_REQUIRED_TOOLS 就这四个），
//      载荷结构化（toolCall.title / kind / rawInput + 四个选项）
//   2. `elicitation/create` —— 通用审批走这条，形状是一个 JSON Schema 表单
//      （`{ value: enum[Approve, Deny] }`）。**只在客户端声明了 `elicitation.form` 能力时才发**
//
// 只答第 1 条，第 2 条没人理 → 整轮挂死。这是跑起来才知道的事，文档里没写。
//
// ── 为什么两条只能靠「时序 + 文本」配对，不能靠 id ─────────────────────────
//
// `elicitation/create` 的 params 只有 `{mode, sessionId, message, requestedSchema}`
// （fixture 第 10 行；`modes/acp/acp-agent.ts:353-364` 的 unstable_createElicitation 调用），
// **没有 toolCallId**。而外层那条虽然在进程内部带着 `toolName`
// （`session/session-tools.ts:799-813` 传了），却在上线时被丢掉了
// —— `modes/acp/acp-client-bridge.ts:120-128` 组 ToolCallUpdate 时根本没抄 toolName。
// 两条报文之间**没有任何共同的 id 或工具名字段**，所以只剩「上一次决定 + 文本回配」这一条路。
//
// 配得上就复用上一次的决定（用户只看见一张卡片）；配不上就**单独弹一张卡**，
// 绝不「猜一个决定替用户点了」。`write` 这类工具不在上面那四个里，**只来 elicitation 一条**
// —— 那是常态，不是乱序。
//
// ── 完成判据是「决定已作出」，不是「两条都回」 ──────────────────────────────
//
// 拒绝之后内层压根不会执行：`session-tools.ts:837-839` 在 reject 分支直接 throw ToolError，
// 第二条通道再也不来。把「两条都回」当完成判据，界面上那张卡片会永远挂着。

import { normalizeToolContent } from '../toolResult.ts'
import type { ChatEvent, SessionStats } from '../../../shared/agentChat.ts'
import type { AcpPermissionOption, AcpProtocolProfile } from './profile.ts'
import { MAX_LOCATIONS, type AcpApprovalVerdict } from './approvalPolicy.ts'
import { clip, safeText, stripInvisible, visibleText } from './sanitize.ts'
import { tm } from '../../../shared/i18n/current.ts'
import { classifyTurnFailure } from '../../../shared/turnFailure.ts'
import type { CardAnswer, CardSpec } from '../../../shared/chatCard.ts'
import { formElicitationCard, qwenQuestionCard } from './formCards.ts'
import type { AcpAgentDecl, AcpFieldRef } from '../../../shared/acpAgentDecl.ts'
import type { ToolIdentity } from './freeTools.ts'
export type { ToolIdentity }

/** 这一行要求我们往 stdin 回一个 JSON-RPC 响应。null = 不用回。 */
export interface AcpReply {
  /** 对应请求的 JSON-RPC id */
  id: number | string
  /** 直接就是 `result` 字段的值 */
  result: unknown
}

/** 界面上的决定：卡片只有放行 / 拒绝两种 */
export type ApprovalDecision = 'allow' | 'deny'
/** 决定器能给出的结果：多一种「已取消」（用户按停时还没决定的那些，`AcpApprovals.cancelAll`）。
 *  界面事件里它仍是 deny；回给 agent 的包由协议声明的 `permissionResult` 决定（通用声明回 cancelled，omp 照今天按拒绝回） */
export type ApprovalOutcome = ApprovalDecision | 'cancelled'

/** 问用户「这个操作放不放行」时给出的全部信息。 */
export interface ApprovalAsk {
  /** 卡片的身份键，也是 `agentChat:resolveApproval` 回来时的键。三种形态见 `acp/approvals.ts` */
  approvalId: string
  /** 这条审批对应的 JSON-RPC 请求 id。**只用于排障日志** —— 回话用哪个 id 由本文件决定，
   *  不让决定器有机会写错一个 id 把整轮挂死 */
  rpcId: number | string
  kind: 'exec' | 'patch' | 'tool'
  title: string
  detail: string
  /** 对方报的 `toolCall.kind` 原样（execute / read / think / switch_mode …；不是字符串就没有）。宿主审批策略按它判（P2a 任务 7） */
  toolKind?: string
  /** 对方报的 `toolCall.locations[].path`（数组才有；某一项没有字符串 path 记成 ''，策略当越界）。宿主审批策略按它判工作区 */
  locations?: string[]
  /** 按声明认出来的工具名（`toolIdentityOf` 的 `name`；没声明 = `toolCall.name`；名字不明就没有）。免点不看它，看 policy 的第二个参数（P2g 任务 3） */
  toolName?: string
  /** transport 按 `acp/freeTools.ts` 的名单打的标记：摆卡片 / 只看不改的工具，宿主审批直接放行（'desk' = 只在电脑前亲手发的那一轮） */
  freeTool?: 'any' | 'desk'
}

/**
 * 审批时问谁。**真正接进 UI 时它是异步的**（要等用户点卡片，或等 5 分钟超时兜底），
 * 实现见 `acp/approvals.ts`。
 *
 * 返回值刻意收成「同步值 **或** Promise」的联合，而不是光收 Promise：
 * 既有的 24 条测试里有一堆同步决定器（`() => 'allow'`），它们钉的是与异步无关的翻译行为，
 * 为了改签名去动它们等于把「这些行为没变」这条证据也一起抹了。翻译器内部一律 `await`，
 * 所以同步返回只是少一次微任务，没有第二条代码路径。
 */
export type ApprovalDecider = (req: ApprovalAsk) => ApprovalOutcome | Promise<ApprovalOutcome>

export interface AcpTranslateResult {
  events: ChatEvent[]
  /** 要回给 agent 的响应（审批那两条通道）。**不回就会挂死**，见文件头。
   *  审批要等用户，所以多数时候是个 Promise —— 调用方 `await` 它再写 stdin。 */
  reply: AcpReply | Promise<AcpReply> | null
}

/**
 * 会话级的累计数据（翻译器内部这一份）。**比数据层那份多一个 `costUsd`**。
 *
 * `shared/agentChat.ts` 的 `SessionStats` 刻意没有 `costUsd`：花费已经有唯一出口
 * （`turn.done.costUsd` → `SessionRecord.tally`），两处都放同一个数迟早被加两遍。
 * 但 `turnDoneOf()` 要拿它去填那唯一的出口，所以翻译器自己必须攒着。
 * 两个出口因此分开：`stats()` 给 `turnDoneOf()`，`sessionStats()` 给 `SessionBrief.stats`。
 *
 * 全部字段可选，语义是「**没有**」而不是「0」：omp 只在 `cost > 0` 时才报花费，
 * 免费模型（或价格配成 0 的自定义 provider）永远拿不到这个字段。
 * 报成 0 会被界面读成「花了 $0」，那是错误信息不是「没有信息」
 * —— 这条规矩 codexEvents.ts 文件头写过，这里同一条。
 */
export interface AcpSessionStats {
  /** 累计花费（USD）。**累计不是单轮** —— 与 Claude 的 total_cost_usd 同语义，所以不会倒退。
   *  只认美元的声明（`usage.usdOnly`）下只有币种是 USD 的才进这里 */
  costUsd?: number
  /** 上下文窗口大小（token）。omp 在 usage_update 里给 `size` */
  contextWindow?: number
  /** 已占用 token。omp 在 usage_update 里给 `used` */
  contextUsed?: number
}

/** `session/prompt` 这一轮怎么结束的。**两个分支都必须产 turn.done** ——
 *  JSON-RPC error 也是一轮的终点，不产的话 `busy` 三支判据放不倒，界面一直转。 */
export type TurnEnd =
  | { result: Record<string, unknown> }
  | { error: { code?: number; message?: string; /** 这一轮我们取消过：对方回什么错都不出失败卡 */ quiet?: boolean } }

export interface AcpTranslator {
  push(line: string): AcpTranslateResult
  /**
   * 延后产出的事件从这里出去（`approval.resolved` 只可能是延后的 —— 决定是等来的）。
   * 返回退订函数。
   */
  onEvent(cb: (e: ChatEvent) => void): () => void
  /** `session/prompt` 落地：收口正文、产 turn.done。error 分支多产一条非致命 error。 */
  endTurn(end: TurnEnd): ChatEvent[]
  /**
   * 这一轮被中断了（用户按停 / 进程退出 / restart）。
   *
   * **必须对每个还没 settle 的审批产 `approval.resolved{deny}`** ——
   * `reduce.ts:126` 的 pending 是单槽位，清它的**唯一入口**就是这个事件
   * （`:323`），不产的话中断之后卡片永远挂在界面上，而它对应的操作早就不会发生了。
   *
   * 未收口的正文缓冲**直接丢弃、不产 text.done**：那半句话是被打断的，
   * 把它当权威版本盖上去等于告诉用户「它说完了」。
   *
   * **它只管事件这一侧。** 那些审批的 Promise（决定器手里那个）要由调用方一并
   * `approvals.abortAll()` settle 掉，否则 reply 永远不 resolve。两边都是幂等的，
   * 谁先到都只产一次事件。
   */
  abort(): void
  /**
   * `session/load` 落地之后调（P2a 任务 5）：按协议，load 的回包之前对方把整段历史以 `session/update` 重放一遍。
   * 握手期 transport 的 `passes()` 挡住了那些事件，**翻译器自己的缓冲却照样攒着**：正文缓冲与它的 messageId 留着，
   * 下一轮第一句新回答一到（换了 messageId 收口，或没有 messageId 时接在后面）重放的旧回答就作为 `text.done` 冒出来。
   * 所以清掉正文缓冲、`textMsgId`、审批配对槽、`execTitles`；**会话累计（花费、上下文）不清** —— 那是会话的账，不是这一轮的。
   * 不产事件（重放本来就不该被看见）；挂着的审批不动（重放里没有请求）。
   */
  resetAfterReplay(): void
  /** 摆出来了、还没决定的卡（原样的 `approval.request`，先摆的在前）：一轮收口把界面上的卡清掉之后，transport 据此再摆一遍（P2d） */
  openCards(): ChatEvent[]
  /** 到此刻为止的累计数据，**含花费** —— 喂给 `turnDoneOf()`。 */
  stats(): AcpSessionStats
  /** 同上，但裁成数据层那份 `SessionStats`（**不含美元花费**，见 AcpSessionStats；非美元的花费按原币种放在 `costAmount`）。
   *  `SessionBrief.stats` 从这里取，不要直接给 `stats()`。 */
  sessionStats(): SessionStats
}

/** ACP 的 toolCall.kind → 我们的 approval kind。
 *
 *  实测 bash 报的是 `execute`。其余取值来自 ACP 规范，我**没有逐个跑出来**，
 *  所以认不出的一律落到 'tool' —— 宁可粒度粗一点，也不要把一个写操作误标成只读。 */
function approvalKind(acpKind: unknown): 'exec' | 'patch' | 'tool' {
  if (acpKind === 'execute') return 'exec'
  if (acpKind === 'edit' || acpKind === 'delete' || acpKind === 'move') return 'patch'
  return 'tool'
}

/** 工具名从哪来的内部形状（P2g 任务 3）：就是声明 `askToolFrom` 的形状。旧声明（`askToolName` / `askToolNameFrom`）由
 *  `genericProtocol.ts` 的 `toolFromOf` 换算成它（`profile.toolFrom`），审批只有这一条解读路径 */
export type NormalizedToolFrom = NonNullable<AcpAgentDecl['askToolFrom']>
/** 没声明认名字的（omp、没写 askToolName / askToolFrom 的通用声明）：名字照今天从 `toolCall.name` 读给宿主看，不拆、不免点 */
const DEFAULT_TOOL_FROM: NormalizedToolFrom = Object.freeze({ name: Object.freeze({ at: 'toolCall' as const, path: Object.freeze(['name']) }) })

/** 按 path 逐段取值：每一层都只认自己的键（`Object.hasOwn`），`__proto__` / `constructor` / `prototype` 段一律当取不到 */
const UNSAFE_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype'])
function valueAt(root: unknown, path: readonly string[]): unknown {
  let cur: unknown = root
  for (const seg of path) {
    if (UNSAFE_SEGMENTS.has(seg) || !cur || typeof cur !== 'object' || !Object.hasOwn(cur, seg)) return undefined
    cur = (cur as Record<string, unknown>)[seg]
  }
  return cur
}
/** 取到的名字：1–200 字、没有控制 / 格式字符（零宽、双向控制符）的字符串才算；否则名字不明 */
function nameValue(v: unknown): string | undefined {
  return typeof v === 'string' && v.length >= 1 && v.length <= 200 && !/[\p{Cc}\p{Cf}]/u.test(v) ? v : undefined
}
/** Cline：标题第一个 `": "` 之前（没有就整个标题），去首尾空白后只许 `[A-Za-z0-9_.-]+` */
const TITLE_PREFIX_RE = /^[A-Za-z0-9_.-]+$/
function titlePrefix(title: unknown): string | undefined {
  if (typeof title !== 'string') return undefined
  const cut = title.indexOf(': ')
  const v = (cut >= 0 ? title.slice(0, cut) : title).trim()
  return TITLE_PREFIX_RE.test(v) ? nameValue(v) : undefined
}

/** 「先前的通知」那张表最多记几条（按会话，先进先出） */
const NOTICE_MAX = 512
/** 同一个 toolCallId 先前到的那条 `tool_call` 通知（`'announced'` 用）：'conflict' = 之后的更新在声明的路径上给了不同的值 */
export type AnnouncedLookup = (toolCallId: string) => Record<string, unknown> | 'conflict' | undefined

/** 请示里的工具身份（P2g 任务 3）：按声明（`how`）从请示的 `toolCall`（`toolCall`）、请示的 `params`（`request`）、
 *  同一 id 先前那条 `tool_call` 通知（`announced`）或标题前缀取。取不到 / 不合规矩 = 名字不明（空对象：免点不命中、按名拒不命中，照常审批）。
 *  结构化的 `mcp` 要服务器、工具两样都取到才有 */
export function toolIdentityOf(params: Record<string, unknown>, tc: Record<string, unknown>, announced: AnnouncedLookup, how: NormalizedToolFrom): ToolIdentity {
  const tcid = typeof tc.toolCallId === 'string' ? tc.toolCallId : ''
  const read = (ref: AcpFieldRef): string | undefined => {
    let root: unknown
    if (ref.at === 'toolCall') root = tc
    else if (ref.at === 'request') root = params
    else {
      const first = tcid ? announced(tcid) : undefined
      root = first === 'conflict' ? undefined : first
    }
    return root === undefined ? undefined : nameValue(valueAt(root, ref.path))
  }
  const out: ToolIdentity = {}
  const name = how.name === undefined ? undefined : how.name === 'title-prefix' ? titlePrefix(tc.title) : read(how.name)
  if (name !== undefined) {
    out.name = name
    if (how.mcp && 'split' in how.mcp) out.split = how.mcp.split
  }
  if (how.mcp && 'server' in how.mcp) {
    const server = read(how.mcp.server)
    const tool = read(how.mcp.tool)
    if (server !== undefined && tool !== undefined) out.mcp = { server, tool }
  }
  return out
}

/** 按名拒（P2g 机制 5）：名字认出来、且一字不差或命中以 * 结尾的前缀。比的是它自己写的完整名；结构化身份按 `server__tool` 拼出来比 */
function deniedByName(id: ToolIdentity, deny: readonly string[] | undefined): boolean {
  if (!deny?.length) return false
  const names = [id.name, id.mcp ? `${id.mcp.server}__${id.mcp.tool}` : undefined].filter((n): n is string => n !== undefined)
  return names.some((n) => deny.some((d) => (d.endsWith('*') ? n.startsWith(d.slice(0, -1)) : n === d)))
}

/** 请示没带 `locations`、声明了 `locationsFrom: 'content'` 时（P2f）：先取 `content[]` 里 diff 的 path；没有 diff 再取文本
 *  「Requesting approval to …」后面的绝对路径与 `~/` 路径（全部带上：有一条在外面就不会自动放行）。都取不出 = 位置不明，给空数组
 *  （策略按「没有位置」处理：电脑前问、别处拒），**不拿会话目录顶** */
const APPROVAL_TEXT = /Requesting approval to ([^\n]+)/
const PATH_IN_TEXT = /(?:^|[\s"'`(=])((?:~\/|\/|[A-Za-z]:[\\/])[^\s"'`)]*)/g
function locationsFromContent(content: unknown): { paths: string[]; fromText: boolean } {
  if (!Array.isArray(content)) return { paths: [], fromText: false }
  const diffs: { path: string }[] = []
  for (const c of content as Record<string, unknown>[]) {
    if (c && typeof c === 'object' && c.type === 'diff' && typeof c.path === 'string' && c.path) diffs.push({ path: c.path })
  }
  if (diffs.length) return { paths: locationsOf(diffs) ?? [], fromText: false }
  const found: { path: string }[] = []
  for (const c of content as Record<string, unknown>[]) {
    const inner = c && typeof c === 'object' && c.type === 'content' ? (c.content as { type?: unknown; text?: unknown } | undefined) : undefined
    if (!inner || inner.type !== 'text' || typeof inner.text !== 'string') continue
    const m = APPROVAL_TEXT.exec(inner.text)
    if (!m) continue
    for (const p of m[1].matchAll(PATH_IN_TEXT)) {
      const path = p[1].replace(/[.,;:!?]+$/, '')
      if (path.length > 1) found.push({ path })
    }
  }
  return { paths: locationsOf(found) ?? [], fromText: true }
}

/** 卡片标题（P2f 任务 6，真机发现）：工具名取自 `title` 的 agent（Kimi），`title` 就是光秃秃的工具名（Edit / Bash），卡上看不出改哪个文件、跑什么。
 *  后面接上它在内容里说的目标：diff 的路径；没有 diff 用「Requesting approval to …」那句。多个 diff 只接第一个、后面写「+N」；路径与动作描述都去掉控制字符和双向控制符、超过 300 字截断补「…」。都没有就原样。**只改显示**：认工具仍用 toolNameOf 取的原名 */
export function titleWithTarget(title: string, content: unknown): string {
  if (!Array.isArray(content)) return title
  const paths: string[] = []
  for (const c of content as Record<string, unknown>[]) {
    if (c && typeof c === 'object' && c.type === 'diff' && typeof c.path === 'string') {
      const p = cleanTarget(c.path)
      if (p && !paths.includes(p)) paths.push(p)
    }
  }
  if (paths.length) return `${title} ${paths[0]}${paths.length > 1 ? ` +${paths.length - 1}` : ''}`
  for (const c of content as Record<string, unknown>[]) {
    const inner = c && typeof c === 'object' && c.type === 'content' ? (c.content as { type?: unknown; text?: unknown } | undefined) : undefined
    const m = inner && inner.type === 'text' && typeof inner.text === 'string' ? APPROVAL_TEXT.exec(inner.text) : null
    const said = m ? cleanTarget(m[1]) : ''
    if (said) return `${title}: ${said}`
  }
  return title
}
/** 卡片标题的对象改从 rawInput 取（`askTitleTarget: 'rawInput'`，P2g 放出 goose）：它自己拼的「<工具> · <对象>」把长路径截成「…」。
 *  键的顺序照 goose 的 default_tool_title；找不到就原样。只管显示 */
const RAW_TARGET_KEYS = ['path', 'file', 'command', 'query', 'url', 'uri', 'name', 'pattern', 'source'] as const
export function titleFromRawInput(title: string, raw: unknown): string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return title
  const r = raw as Record<string, unknown>
  for (const k of RAW_TARGET_KEYS) {
    const v = Object.hasOwn(r, k) ? r[k] : undefined
    const t = typeof v === 'string' ? cleanTarget(v) : ''
    if (t) return `${title.split(' · ')[0]} · ${t}`
  }
  return title
}
/** 「Requesting approval to …」那句被截短时，从请示之前报的参数接回整段（`askTitleTarget: 'announced-args'`，放出 Kimi 前补「短命令卡」）。
 *  Kimi 的请示里命令 / 网址只有前 50 字加「…」、不带 rawInput；同一 toolCallId 先前的 tool_call / tool_call_update 的文字内容是累计的参数 JSON。
 *  只在：那句以「…」结尾、参数是 JSON 对象、RAW_TARGET_KEYS 里第一个非空字符串的**开头**正好是那句「…」前面的一段（至少 MIN_SPLICE 字或整段）时接；
 *  对不上就返回 undefined（调用处退回原标题）。只管显示，不进审批判定 */
const MIN_SPLICE = 20
export function titleFromAnnouncedArgs(title: string, content: unknown, args: string | undefined): string | undefined {
  if (!args || !Array.isArray(content)) return undefined
  let said = ''
  for (const c of content as Record<string, unknown>[]) {
    const inner = c && typeof c === 'object' && c.type === 'content' ? (c.content as { type?: unknown; text?: unknown } | undefined) : undefined
    const m = inner && inner.type === 'text' && typeof inner.text === 'string' ? APPROVAL_TEXT.exec(inner.text) : null
    if (m) { said = m[1]; break }
  }
  if (!said.endsWith('…')) return undefined
  let parsed: unknown
  try { parsed = JSON.parse(args) } catch { return undefined }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
  const r = parsed as Record<string, unknown>
  let full = ''
  for (const k of RAW_TARGET_KEYS) {
    const v = Object.hasOwn(r, k) ? r[k] : undefined
    if (typeof v === 'string' && v) { full = v; break }
  }
  if (!full) return undefined
  const shown = said.slice(0, -1)
  for (let i = 0; i < shown.length; i++) {
    const piece = shown.slice(i)
    if (piece.length < Math.min(MIN_SPLICE, full.length)) break
    if (full.length > piece.length && full.startsWith(piece)) {
      const target = cleanTarget(shown.slice(0, i) + full)
      return target ? `${title}: ${target}` : undefined
    }
  }
  return undefined
}
/** 接到标题后面的目标：去掉控制字符与双向排版控制符（不让它把卡上的字倒过来、藏东西），超过 300 字截断并补「…」 */
const TARGET_MAX = 300
function cleanTarget(s: string): string {
  const t = s.replace(/[\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu, '').trim()
  return t.length > TARGET_MAX ? `${t.slice(0, TARGET_MAX)}…` : t
}

/** omp 的 edit 入参是它自己的哈希行 DSL（`{"input":"[a.txt#C47D]\nPUT 2.=2:\n+x"}`），fileDiff 认不出；
 *  完成更新里 ACP 另带 `content:[{type:'diff', path, oldText, newText}]` 才是真正的前后对比。
 *  这里把它重组成 fileDiff 认得的 `{path, edits:[{oldText,newText}]}`（lineDiff 会自己裁掉公共头尾）。
 *  同一文件多条 diff 并成一份；多个文件时只取第一个文件（卡片一次只展示一个 detail）；过大不要，退回原样。 */
const MAX_EDIT_DIFF_CHARS = 400_000
function editDetailOf(u: Record<string, unknown>): string | undefined {
  if (!Array.isArray(u.content)) return undefined
  let path: string | undefined
  const edits: { oldText: string; newText: string }[] = []
  let size = 0
  for (const c of u.content as Record<string, unknown>[]) {
    if (!c || c.type !== 'diff' || typeof c.path !== 'string' || typeof c.newText !== 'string') continue
    if (path === undefined) path = c.path
    if (c.path !== path) continue
    const oldText = typeof c.oldText === 'string' ? c.oldText : ''
    size += oldText.length + c.newText.length
    edits.push({ oldText, newText: c.newText })
  }
  if (!path || !edits.length || size > MAX_EDIT_DIFF_CHARS) return undefined
  return JSON.stringify({ path, edits })
}

/** 从 toolCall 里取一行给人看的详情。优先用 rawInput（`{command:"ls"}` 这种），
 *  没有就退回 content 里的文本。两个都没有时返回空串，**不返回 undefined** ——
 *  ChatEvent 的 detail 是必填，给 undefined 会让下游渲染出字面的 "undefined"。 */
function detailOf(tc: Record<string, unknown>): string {
  const raw = tc.rawInput
  if (raw && typeof raw === 'object') {
    const cmd = (raw as Record<string, unknown>).command
    if (typeof cmd === 'string') return cmd
    try {
      return JSON.stringify(raw)
    } catch {
      /* 循环引用之类，退回下面那条路 */
    }
  }
  const content = tc.content
  if (Array.isArray(content)) {
    for (const c of content) {
      const t = (c as Record<string, unknown>)?.content as Record<string, unknown> | undefined
      if (t && typeof t.text === 'string') return t.text
    }
  }
  return ''
}

// ── 两条通道的回配 ─────────────────────────────────────────────────────────

/** 外层门控的那四个工具名。抄自上游 `session/acp-permission-gate.ts:8-13`
 *  的 `PERMISSION_REQUIRED_TOOLS`（13-矩阵的跨文件同步项）。
 *  内层 elicitation 报的工具名不在这四个里 → 它**不可能**是刚才那条外层审批的第二半。 */
const ACP_GATED_TOOLS = new Set(['bash', 'edit', 'delete', 'move'])

/** 上游 `tools/approval.ts:43` 的 DEFAULT_PROMPT_TRUNCATE_CHARS。
 *  长命令进 elicitation 的 message 时会被截到这个长度并接一条 `[…Nch elided…]`，
 *  所以回配要按「前 N 个字符对得上」算，不能要求整条相等。 */
const PROMPT_TRUNCATE_CHARS = 2000

/** 两条通道之间的最大间隔。omp 侧对同一次工具调用是严格串行的
 *  （外层 `session-tools.ts:817` 先 await requestPermission，通过后才执行，
 *  内层 `extensibility/extensions/wrapper.ts:331` 才发 elicitation），
 *  中间隔的只有一次工具启动，30 秒是很宽的余量。**过期就单独弹卡**，
 *  绝不拿一个陈年的决定去替用户放行一件新事。 */
const PAIR_WINDOW_MS = 30_000

/** 外层那条审批留下的槽，等内层 elicitation 来认领。**单槽** ——
 *  omp 对同一次工具调用严格串行，同一时刻不可能有两个「等着被内层复用」的决定。
 *
 *  **装的是 Promise 不是已定的值**，槽在 `request_permission` 到达时就**同步**建起来。
 *  换成「决定作出后才写槽」的话，就等于假设「内层一定在我们回话之后才到」——
 *  那是 omp 今天的实现（`session-tools.ts:817` 先 await 才执行），不是协议的承诺，
 *  而这个假设一旦不成立，症状是同一次 bash 弹两张卡、用户点两遍，
 *  没有任何报错能指向这里。装 Promise 则两种顺序都对。 */
export interface DecisionSlot {
  /** 外层那次审批的工具名。**只有 bash 推得出来** ——
   *  `session-tools.ts:804` 只在 `target.name === 'bash'` 时才往上线塞 `kind:'execute'`，
   *  其余三个（edit/delete/move）在报文里一个能认工具名的字段都没有。 */
  tool?: string
  /** 外层 rawInput 里的命令原文（bash 才有） */
  command?: string
  /** 计时起点。建槽时是「请求到达」，**决定作出的那一刻会重置一次** ——
   *  30 秒量的是「两条报文之间」，不该把用户盯着卡片发呆的那几分钟算进去。 */
  at: number
  decision: Promise<ApprovalOutcome>
}

/** elicitation 的 message 首行固定是 `Allow tool: <name>`
 *  （上游 `tools/approval.ts:268` 的 formatApprovalPrompt）。拿不到就返回空串。 */
export function elicitationToolName(message: string): string {
  const first = message.split('\n', 1)[0] ?? ''
  const m = /^Allow tool:\s*(.+)$/.exec(first.trim())
  return m ? m[1].trim() : ''
}

/** message 里有没有 `Command:` 那一行（bash 的 formatApprovalDetails，`tools/bash.ts:580-584`）。
 *  **不取它的值**：命令可以是多行的，`Command: ` 之后的换行不会再带前缀，
 *  取值这件事做不干净；回配改成「命令原文出现在 message 里」，见 commandMatches。 */
function hasCommandLine(message: string): boolean {
  return message.split('\n').some((l) => l.startsWith('Command: '))
}

/** 外层那条命令的原文是否出现在内层的 message 里。 */
function commandMatches(message: string, command: string): boolean {
  if (command && message.includes(command)) return true
  // 被 truncateForPrompt 截过的长命令：只有前 2000 字符对得上
  return command.length > PROMPT_TRUNCATE_CHARS && message.includes(command.slice(0, PROMPT_TRUNCATE_CHARS))
}

/** 这条 elicitation 是不是刚才那条外层审批的第二半。**纯函数，钉在测试里**。 */
export function pairsWithSlot(slot: DecisionSlot | null, message: string, now: number): boolean {
  if (!slot) return false
  if (now - slot.at > PAIR_WINDOW_MS || now < slot.at) return false
  const name = elicitationToolName(message)
  if (!ACP_GATED_TOOLS.has(name)) return false
  if (slot.tool) {
    if (slot.tool !== name) return false
  } else if (name === 'bash') {
    // 槽里没记 tool = 外层不是 bash（只有 bash 带 kind），那内层就不该是 bash
    return false
  }
  if (slot.command !== undefined) return commandMatches(message, slot.command)
  // 外层不是 bash 却来了带 Command 的 elicitation —— 两件不同的事，不配
  return !hasCommandLine(message)
}

export interface AcpTranslatorOptions {
  /** 协议声明（见文件头）。omp 传 `omp/acpProtocol.ts` 的 `ompAcpProtocol`，通用 ACP agent 传 `acp/genericProtocol.ts` 造的那份 */
  profile: AcpProtocolProfile
  /** 卡片 id 的前缀，会话层传 `<liveId>:`。见 `acp/approvals.ts` 的三种形态 */
  idPrefix?: string
  /** 取当前时间。**只为让回配窗口能在测试里被拨动**，生产用 Date.now */
  now?: () => number
  /** 宿主审批（P2a 任务 7，声明 `approvals: 'host-policy'` 时 transport 传）：`session/request_permission` 到了先问它。
   *  'allow' 直接回放行、不出卡也不出事件；'deny-*' 直接回拒绝并产一条非致命说明；'ask' 才走卡片流程。
   *  抛错或回了认不出的值一律按 'deny-error'（拒，原因说「宿主判定出了错」）。不传（omp）= 照今天全部弹卡。
   *  第二个参数是按声明认出来的工具身份（P2g 任务 3）：transport 拿它判免点（`acp/freeTools.ts`）；不进 `ApprovalAsk`，宿主看到的那份形状不变 */
  policy?(ask: ApprovalAsk, tool?: ToolIdentity): AcpApprovalVerdict
  /** 把对方的提问摆成一张征询卡、等用户回应（P2f 任务 4；transport 从会话层接来）：回应已按卡片契约校验过，null = 取消 / 摆不出来。
   *  只给两种来路用：声明了 `elicitation: 'form'` 的表单、Qwen 借审批通道问的问题（`acp/formCards.ts`）。不传 = 一律按摆不出来，回取消并说一句。
   *  `unshown` 是摆不出来时（征询卡关着 / 定时任务 / 界面没就绪）在对话里说的那句，由 transport 发 */
  askCard?(spec: CardSpec, unshown: string): Promise<CardAnswer | null>
}

/** Qwen 借审批通道问的问题：工具名得是提问那个（认名字的声明才有工具名），且 `_meta` 标着 user_question 才算。
 *  回「提交」用的是请示里真给过的 `proceed_once`，且它的 kind 不是 `*_always`；没有这样一项就不当成提问（落回 separateNonApproval 的「没法显示」+ 已取消） */
const QUESTION_TOOLS = new Set(['AskUserQuestion', 'ask_user_question'])

/** 卡片回应换回包；摆卡本身出错（会话没了、征询卡关着）也当取消 */
function viaCard(askCard: AcpTranslatorOptions['askCard'], spec: CardSpec, unshown: string): Promise<CardAnswer | null> {
  if (!askCard) return Promise.resolve(null)
  try {
    return askCard(spec, unshown).then((a) => a ?? null, () => null)
  } catch {
    return Promise.resolve(null)
  }
}

/** 自动拒绝时告诉用户的原因（`chat.acp.denyReason.*`） */
const DENY_REASON = {
  'deny-origin': 'chat.acp.denyReason.origin',
  'deny-outside': 'chat.acp.denyReason.outside',
  'deny-nowhere': 'chat.acp.denyReason.nowhere',
  'deny-mode': 'chat.acp.denyReason.mode',
  'deny-sensitive': 'chat.acp.denyReason.sensitive',
  'deny-role': 'chat.acp.denyReason.role',
  'deny-error': 'chat.acp.denyReason.error',
  // 按名拒（P2g 机制 5）：不是宿主审批的结论，translator 在问宿主之前自己判
  'deny-name': 'chat.acp.denyReason.name'
} as const satisfies Record<Exclude<AcpApprovalVerdict, 'allow' | 'ask'> | 'deny-name', string>

/** 单条位置的长度上限（字符）。更长的不当路径看、记成 ''（截断会改掉路径的意思，所以不截） */
const MAX_LOCATION_CHARS = 4096

/** `toolCall.locations` → 路径数组。不是数组 = 没给；某一项没有字符串 path、或 path 超过 `MAX_LOCATION_CHARS`，记成 ''
 *  （不是绝对路径，策略按越界算，不会被当成「之内」）。去重（保留第一次出现的顺序），不同的凑够 `MAX_LOCATIONS + 1` 条就停：
 *  多出的那一条让策略认得出「超了」、整条不自动放行，一次 realpath 都不做（最终评审 B 的 I1） */
function locationsOf(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const seen = new Set<string>()
  for (const l of raw) {
    const p = l && typeof l === 'object' && typeof (l as { path?: unknown }).path === 'string' ? (l as { path: string }).path : ''
    seen.add(p.length > MAX_LOCATION_CHARS ? '' : p)
    if (seen.size > MAX_LOCATIONS) break
  }
  return [...seen]
}

/** 借审批通道发来、但不是审批的几类请示（P2f）：问用户问题、评审计划、开目标。认的是两家真实的工具名。
 *  `result` 缺省 = 回「已取消」（`deny` = 回拒绝一次）；`note` 是给时间线的一句说明（没有 = 静默）。
 *  计划评审只认「接着改」（optionId 为 plan_revise、kind 不是 *_always）；找不到回已取消 —— 绝不选批准 / 退出那几项 */
function separateNonApproval(name: string, options: readonly AcpPermissionOption[]): { note?: Parameters<typeof tm>[0]; result?: unknown; deny?: true } | undefined {
  if (name === 'AskUserQuestion' || name === 'ask_user_question') return { note: 'chat.acp.questionNotShown' }
  if (name === 'ExitPlanMode' || name === 'exit_plan_mode') {
    const revise = options.find((o) => o.optionId === 'plan_revise' && !o.kind.startsWith('allow'))
    return revise
      ? { note: 'chat.acp.planReviewDeclined', result: { outcome: { outcome: 'selected', optionId: revise.optionId } } }
      : { note: 'chat.acp.planReviewCancelled' }
  }
  if (name === 'CreateGoal') return { deny: true }
  return undefined
}

/** `session/request_permission` 的 options → 交给 `permissionResult` 的那份。认不出的项（缺 optionId / kind、不是字符串）丢掉：
 *  回包只能选对方真给过的 optionId */
function permissionOptionsOf(raw: unknown): AcpPermissionOption[] {
  if (!Array.isArray(raw)) return []
  const out: AcpPermissionOption[] = []
  for (const o of raw as Record<string, unknown>[]) {
    if (!o || typeof o !== 'object' || typeof o.optionId !== 'string' || typeof o.kind !== 'string') continue
    out.push({ optionId: o.optionId, kind: o.kind, ...(typeof o.name === 'string' ? { name: o.name } : {}) })
  }
  return out
}

export function createAcpTranslator(
  decide: ApprovalDecider,
  /** 这个会话在哪个目录跑。进 `approval.request.cwd` —— 卡片上「在哪跑」那一行。 */
  cwd: string,
  opts: AcpTranslatorOptions
): AcpTranslator {
  const profile = opts.profile
  const idPrefix = opts.idPrefix ?? ''
  const now = opts.now ?? Date.now
  /** 已经报过 exec.start 的 toolCallId。tool_call_update 只带 id 不带 title，
   *  要靠这张表把 done 和 start 配上。 */
  const execTitles = new Map<string, string>()
  /** 宿主自动拒掉的 toolCallId → 给用户看的原因。对方随后报那条失败时换上它：它自己多半写「用户拒绝了」，而用户没见过这张卡（P2d） */
  const refused = new Map<string, string>()
  /** 每个 toolCallId 请示过几次。同一个动作会请示不止一次（OpenCode 读项目外的文件：先问能不能碰外面、再问能不能读），
   *  第二次起编号要换：卡片按 approvalId 记「点过了」（`ApprovalCard.tsx`），编号不变的新卡一出来就被藏掉，对话停在那里。不清：下一轮复用同一个 id 也一样。
   *  **前一张还没答、又来一条一模一样的不换**（类别、标题、内容都同）：那是同一件事重发，换了就成两张卡、点一次只放行一条；内容不同的照换。只给 'strict'；omp 照今天 */
  const askedTimes = new Map<string, number>()
  /** 报了「要用哪个工具」、参数还没到的动作（`tool_call` 写明 pending；只给 'strict'）：等同一个 id 的下一条消息再记，记录里才有它到底做了什么。
   *  一轮结束还没等到的 = 没做过，不记（P2d） */
  const announced = new Map<string, Record<string, unknown>>()
  /** 工具身份怎么认（P2g 任务 3）：旧声明已在 genericProtocol 换算成这份；没声明 = 照今天只读 toolCall.name */
  const toolFrom: NormalizedToolFrom = profile.toolFrom ?? DEFAULT_TOOL_FROM
  /** 声明里取自「先前的通知」的那几条路径（goose）。没有就不记通知 */
  const noticeRefs: AcpFieldRef[] = [
    ...(toolFrom.name && toolFrom.name !== 'title-prefix' ? [toolFrom.name] : []),
    ...(toolFrom.mcp && 'server' in toolFrom.mcp ? [toolFrom.mcp.server, toolFrom.mcp.tool] : [])
  ].filter((r) => r.at === 'announced')
  /** 每个 toolCallId 的第一条 `tool_call` 通知（'announced' 用）：之后的通知在声明的路径上给了不同的值 → 'conflict'（名字不明）。
   *  这个翻译器就是这段会话的；最多记 `NOTICE_MAX` 条、先进先出；一轮结束 / 中断 / 重放后清 */
  const toolNotices = new Map<string, Record<string, unknown> | 'conflict'>()
  function noteToolNotice(id: string, u: Record<string, unknown>, first: boolean): void {
    if (!noticeRefs.length || !id) return
    const had = toolNotices.get(id)
    if (had === undefined) {
      // 更新先于 tool_call 到的不记（只认 tool_call 那一条）
      if (!first) return
      toolNotices.set(id, u)
      if (toolNotices.size > NOTICE_MAX) toolNotices.delete(toolNotices.keys().next().value as string)
      return
    }
    if (had === 'conflict') return
    // 后来的这一条在同一路径上带了值、且和第一条不同（第一条没有、后来补上的也算）
    for (const r of noticeRefs) {
      const later = valueAt(u, r.path)
      if (later !== undefined && later !== valueAt(had, r.path)) {
        toolNotices.set(id, 'conflict')
        return
      }
    }
  }
  const announcedOf: AnnouncedLookup = (id) => toolNotices.get(id)
  /** 每个 toolCallId 请示之前报的最新参数文字（只给声明了 `askTitleTarget: 'announced-args'` 的，Kimi）：卡上标题接回截掉的命令用，只管显示。
   *  只记 pending / in_progress 的；最多 NOTICE_MAX 条、先进先出；一轮结束 / 重放后清 */
  const announcedArgs = new Map<string, string>()
  function noteArgs(id: string, u: Record<string, unknown>): void {
    if (profile.askTitleTarget !== 'announced-args' || !id || (u.status !== 'pending' && u.status !== 'in_progress') || !Array.isArray(u.content)) return
    for (const c of u.content as Record<string, unknown>[]) {
      const inner = c && typeof c === 'object' && c.type === 'content' ? (c.content as { type?: unknown; text?: unknown } | undefined) : undefined
      if (!inner || inner.type !== 'text' || typeof inner.text !== 'string') continue
      announcedArgs.delete(id)
      announcedArgs.set(id, inner.text)
      if (announcedArgs.size > NOTICE_MAX) announcedArgs.delete(announcedArgs.keys().next().value as string)
      return
    }
  }

  function startExec(out: ChatEvent[], id: string, u: Record<string, unknown>): void {
    const title = typeof u.title === 'string' ? u.title : ''
    execTitles.set(id, title)
    // kind:'fetch' 在 omp 18.1.2 里只给 web_search（acp-event-mapper 的 R5o）：标题常常只是一句 intent，认不出联网，
    // 所以单独带一个 web 标记给助理的外部内容闸（external.ts）；界面用的 kind / 标签不变（终审 M-1）
    out.push({ k: 'exec.start', execId: id, label: title, detail: detailOf(u), kind: u.kind === 'execute' ? 'terminal' : u.kind === 'edit' || u.kind === 'delete' || u.kind === 'move' ? 'edit' : 'generic', ...(u.kind === 'fetch' ? { web: true as const } : {}), ...(u.kind === 'read' || u.kind === 'search' || u.kind === 'fetch' || u.kind === 'think' ? { hint: u.kind } : {}) })
  }

  /** 先报过名的那个动作有下文了：两条合起来记。后一条没带的（null 也算）留前一条的 */
  function startAnnounced(out: ChatEvent[], id: string, more: Record<string, unknown>): void {
    const first = announced.get(id)
    if (!first) return
    announced.delete(id)
    startExec(out, id, { ...first, ...Object.fromEntries(Object.entries(more).filter(([, v]) => v !== null && v !== undefined)) })
  }
  /** usage_update 攒下来的会话级数据。**这个事件是轮末发的**
   *  （omp 的 #emitEndOfTurnUpdates），所以它到达时正好可以并进 turn.done。 */
  const acc: AcpSessionStats = {}
  /** 币种单独放，不进 acc —— acc 是喂 turnDoneOf 的那份，形状不该被展示字段撑大 */
  let currency: string | undefined
  /** 非美元的累计花费（只认美元的声明下才有）：同理不进 acc，只给 sessionStats 按原币种显示 */
  let costAmount: number | undefined
  const listeners = new Set<(e: ChatEvent) => void>()
  /** 本翻译器已经产过 approval.request、还没产 approval.resolved 的卡片。
   *  **这张表是「事件产没产」的账**，与 `acp/approvals.ts` 那张「Promise settle 没 settle」
   *  的账是两本，故意分开：中断时两边各自幂等地收自己那本，谁先到都只产一次事件。 */
  const openApprovals = new Map<string, ChatEvent>()
  let slot: DecisionSlot | null = null
  /** 正文缓冲与它的 messageId。**收口只认 agent_message_chunk 的 messageId** ——
   *  思考流是另一个 messageId（fixture 5-7 行 vs 14-21 行），
   *  按「来了别的更新就收口」会在一次 bash 中间把半句话当成完整回答盖上去。 */
  let textBuf = ''
  let textMsgId: string | null = null

  const emit = (e: ChatEvent): void => {
    for (const cb of listeners) cb(e)
  }

  /** 产 approval.resolved，且**只产一次**。用户点击 / 超时兜底 / abort 都走这里。 */
  const settle = (approvalId: string, decision: ApprovalDecision): boolean => {
    if (!openApprovals.delete(approvalId)) return false
    emit({ k: 'approval.resolved', approvalId, decision })
    return true
  }

  /** 收口正文。**只有真攒到字才产 text.done** —— 空气泡是噪音不是信息
   *  （与 claudeEvents.ts:214-219 / codexEvents.ts:100 同一条规矩）。 */
  const flushText = (out: ChatEvent[]): void => {
    if (textBuf) out.push({ k: 'text.done', text: textBuf })
    textBuf = ''
    textMsgId = null
  }

  const ask = (
    approvalId: string,
    rpcId: number | string,
    kind: 'exec' | 'patch' | 'tool',
    title: string,
    detail: string,
    out: ChatEvent[]
  ): Promise<ApprovalOutcome> => {
    const card: ChatEvent = { k: 'approval.request', approvalId, kind, title, detail, cwd }
    openApprovals.set(approvalId, card)
    out.push(card)
    // **同步调决定器**，不裹一层 `Promise.resolve().then(…)`：那样卡片会晚一个微任务
    // 才进待决表，而 abort() 可能就发生在这个缝里 —— 表里于是多出一个谁都不会 settle
    // 的条目，reply 永远不写回去。同步调就没有这个缝，代价只是要自己 try 一下。
    let p: Promise<ApprovalOutcome>
    try {
      p = Promise.resolve(decide({ approvalId, rpcId, kind, title, detail }))
    } catch {
      // 决定器抛了也不能让整轮挂死：兜底 deny，和超时同一个方向（宁可少做一件事）
      p = Promise.resolve('deny')
    }
    return p
      .then(
        (d): ApprovalOutcome => (d === 'allow' ? 'allow' : d === 'cancelled' ? 'cancelled' : 'deny'),
        (): ApprovalOutcome => 'deny'
      )
      .then((d) => {
        // 界面事件只有放行 / 拒绝：「已取消」在卡片上就是没放行。回包怎么说由 permissionResult 决定
        settle(approvalId, d === 'allow' ? 'allow' : 'deny')
        return d
      })
  }

  return {
    onEvent(cb: (e: ChatEvent) => void): () => void {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },

    push(line: string): AcpTranslateResult {
      const out: ChatEvent[] = []
      let m: Record<string, unknown>
      // 解析失败一律吞掉 —— CliAdapter 的 ChatEventTranslator 契约明写「绝不抛」。
      // ACP 进程的 stderr 也可能混进来，那不是 JSON。
      try {
        m = JSON.parse(line) as Record<string, unknown>
      } catch {
        return { events: [], reply: null }
      }
      if (!m || typeof m !== 'object') return { events: [], reply: null }

      // ── agent 主动请求：审批。两条通道都要答，见文件头 ────────────────
      if (m.method === 'session/request_permission') {
        const p = (m.params ?? {}) as Record<string, unknown>
        const tc = (p.toolCall ?? {}) as Record<string, unknown>
        const rpcId = (m.id ?? '') as number | string
        const tcid = typeof tc.toolCallId === 'string' ? tc.toolCallId : ''
        // toolCallId 缺席时退回 rpc id：卡片总得有个身份键，
        // 而 JSON-RPC id 在一条连接里本来就是唯一的
        startAnnounced(out, tcid, tc)
        // 工具名、kind、位置按声明解读（P2f）。声明什么都没写 = 今天的行为（`name`、请示带什么用什么）
        // 工具身份按声明解读（P2g 任务 3：旧声明已换算成同一个形状）。名字不明 = 不免点、不按名拒，照常审批
        const identity = toolIdentityOf(p, tc, announcedOf, toolFrom)
        const toolName = identity.name
        const options = permissionOptionsOf(p.options)
        // 同一条请示通道还会拿来问问题 / 请你评审计划 / 开目标：这些**不是审批**，选项里的 allow_once 是「提交答案 / 批准并退出」，
        // 绝不能顺着审批流程放行。只有声明了工具名位置的 agent 才分（OpenCode 不动）
        if (profile.askToolNameFrom !== undefined && toolName !== undefined) {
          // Qwen 的提问（P2f 任务 4，裁定 4）：题目摆成征询卡，用户提交回「proceed_once + 按题序的答案」，取消回已取消。
          // 只认提问那个工具名 + `_meta` 标着 user_question + 选项里真有 proceed_once：别的请示带着这个标记也不当提问（那是审批，proceed_once 是放行）
          // 同名但 kind 是 *_always 的不算（终审裁定 13：永不回 allow_always 一类），没有合格的这一项 → 落回「没法显示」+ 已取消
          const submit = QUESTION_TOOLS.has(toolName) ? options.find((o) => o.optionId === 'proceed_once' && !String(o.kind ?? '').endsWith('_always')) : undefined
          const question = submit ? qwenQuestionCard(tc._meta, profile.agentName()) : null
          if (submit && question && opts.askCard) {
            const cancelled = profile.permissionResult('cancelled', options)
            return {
              events: out,
              reply: viaCard(opts.askCard, question.spec, tm('chat.acp.questionNotShown', { agent: profile.agentName() })).then((a) => ({
                id: rpcId,
                result: a ? { outcome: { outcome: 'selected', optionId: submit.optionId }, answers: question.answer(a) } : cancelled
              }))
            }
          }
          const sep = separateNonApproval(toolName, options)
          if (sep) {
            if (sep.note) out.push({ k: 'error', fatal: false, message: tm(sep.note, { agent: profile.agentName() }) })
            return { events: out, reply: { id: rpcId, result: sep.result ?? profile.permissionResult(sep.deny ? 'deny' : 'cancelled', options) } }
          }
        }
        // kind 带了却不是字符串：算 other，不回头去查名字表（只对声明了按名字推的；没声明照今天）
        const named = typeof tc.kind === 'string' ? tc.kind : profile.askKindFromName && tc.kind !== undefined && tc.kind !== null ? 'other' : undefined
        // 请示没带 kind、声明了按名字推：查表（只认自己的键，原型链上的不算）；表里没有 = other（角色限制下照旧不放）。原 ACP 的 kind 词表
        const fromName = (): string | undefined => profile.askKindFromName && toolName !== undefined && Object.hasOwn(profile.askKindFromName, toolName) ? profile.askKindFromName[toolName] : undefined
        // 报的是 other、声明了 askKindOverridesOther（P2g，goose）：按名字表推；表里只有改文件 / 删 / 挪 / 跑命令（声明校验钉着），只会更严
        const narrowed = profile.askKindOverridesOther && typeof named === 'string' && named.trim().toLowerCase() === 'other' ? fromName() : undefined
        const acpKind = narrowed ?? named ?? (profile.askKindFromName && toolName !== undefined ? (fromName() ?? 'other') : undefined)
        const kind = approvalKind(acpKind)
        const bareTitle = typeof tc.title === 'string' ? tc.title : ''
        const spliced = profile.askTitleTarget === 'announced-args' ? titleFromAnnouncedArgs(bareTitle, tc.content, announcedArgs.get(tcid)) : undefined
        const title = spliced ?? (profile.askToolNameFrom === 'title' ? titleWithTarget(bareTitle, tc.content) : profile.askTitleTarget === 'rawInput' ? titleFromRawInput(bareTitle, tc.rawInput) : bareTitle)
        const detail = detailOf(tc)
        const numbered = (nth: number): string => `${idPrefix}${nth > 1 ? `${tcid}#${nth}` : tcid}`
        /** 还摆着的那张问的就是这件事：重发。问的不一样就另出一张，不然界面只显示前一张、点一次两件都放行 */
        const sameAs = (c: ChatEvent | undefined): boolean => c?.k === 'approval.request' && c.kind === kind && c.title === title && c.detail === detail
        let nth = askedTimes.get(tcid) ?? 1
        if (tcid && profile.lifecycle === 'strict') {
          if (askedTimes.has(tcid) && !sameAs(openApprovals.get(numbered(nth)))) nth++
          askedTimes.set(tcid, nth)
        }
        const approvalId = tcid ? numbered(nth) : `${idPrefix}rpc-${String(rpcId)}`
        const raw = (tc.rawInput ?? {}) as Record<string, unknown>
        const command = typeof raw.command === 'string' ? raw.command : undefined
        // 宿主先判（声明 'host-policy' 才有 policy）：放行 / 拒绝都不出卡、不进待决表，直接回包；只有 'ask' 往下走卡片流程。
        // 回包仍经 permissionResult：永不选 *_always，找不到对应的 *_once 回 cancelled
        /** 自动拒：对话里说一句为什么（标题是对方给的：去看不见的字符、截到 120 个字符再进对话记录，最终评审 B 的 Minor 4），回拒绝一次 */
        const refuse = (reasonKey: (typeof DENY_REASON)[keyof typeof DENY_REASON]): AcpTranslateResult => {
          const reason = tm(reasonKey, { agent: profile.agentName() })
          const message = tm('chat.acp.autoDenied', { agent: profile.agentName(), title: safeText(title, 120), reason })
          out.push({ k: 'error', fatal: false, message })
          if (tcid) refused.set(tcid, message)
          return { events: out, reply: { id: rpcId, result: profile.permissionResult('deny', options) } }
        }
        // 按名拒（P2g 机制 5）：名字认出来且在声明的名单里 → 不问宿主、不弹卡，直接拒。认不出名字的永远不在这里拒（照常审批）
        if (deniedByName(identity, profile.askDenyNames)) return refuse(DENY_REASON['deny-name'])
        if (opts.policy) {
          const toolKind = acpKind
          // 请示没带 locations：声明了 `locationsFrom` 才去内容里找（找不到是空数组 = 位置不明）；没声明照今天（没有这个字段）
          let locations: string[] | undefined
          if (Array.isArray(tc.locations) || profile.locationsFrom !== 'content') locations = locationsOf(tc.locations)
          else {
            const found = locationsFromContent(tc.content)
            // 从动作文本抠出来的路径只能收紧、不能放行：文本里的相对路径、$HOME、通配符、换行拆开的路径都抠不到，只剩一条工作区内的就会把 read / search 自动放行。
            // 所以 read / search 一律当位置不明（交给策略「没有位置」那条：电脑前问、别处拒）；diff 块的 path 是对方明说要写的文件，照用
            const k = (acpKind ?? '').trim().toLowerCase()
            locations = found.fromText && (k === 'read' || k === 'search') ? [] : found.paths
          }

          const full: ApprovalAsk = { approvalId, rpcId, kind, title, detail, ...(toolKind !== undefined ? { toolKind } : {}), ...(locations ? { locations } : {}), ...(toolName !== undefined ? { toolName } : {}) }
          let verdict: AcpApprovalVerdict
          try {
            verdict = opts.policy(full, identity)
          } catch {
            // transport 的包装已经接住并记了日志；这里是给直接传 policy 的调用方兜底
            verdict = 'deny-error'
          }
          if (verdict === 'allow') return { events: out, reply: { id: rpcId, result: profile.permissionResult('allow', options) } }
          if (verdict !== 'ask') {
            // 认不出的结论（不是那六种 deny）是宿主自己的毛病：按「判定出了错」说，别冤枉成来源不对。'deny-name' 不是宿主的结论，宿主回了也按出错算
            const said: string = verdict
            return refuse(said !== 'deny-name' && Object.hasOwn(DENY_REASON, said) ? DENY_REASON[said as keyof typeof DENY_REASON] : DENY_REASON['deny-error'])
          }
        }
        const decision = ask(approvalId, rpcId, kind, title, detail, out)
        // 同步建槽，等内层来认领（见 DecisionSlot 上那段：不假设谁先到）
        const entry: DecisionSlot = {
          tool: tc.kind === 'execute' ? 'bash' : undefined,
          command,
          at: now(),
          decision
        }
        slot = entry
        void decision.then(() => {
          entry.at = now()
        })
        return {
          events: out,
          // 回包由协议声明决定，**永不选 *_always**（那会在对方那边记住，等于我们替用户改了他的配置）：
          // omp 照今天固定回 allow_once / reject_once；通用声明按选项的 kind 找、找不到或已取消回 cancelled
          reply: decision.then((d) => ({ id: rpcId, result: profile.permissionResult(d, options) }))
        }
      }

      if (m.method === 'elicitation/create') {
        // 声明了表单型提问的（P2f 任务 4，Kimi）：每个字段摆成征询卡的一格，提交回 accept + content、取消回 cancel；
        // 有摆不出来的字段（多选数组、对象、url 型）回 cancel 并在对话里说一句。不经审批：这是问问题，不是放行什么
        if (profile.declElicitation === 'form') {
          const rpcId = (m.id ?? '') as number | string
          const cancel: AcpReply = { id: rpcId, result: { action: 'cancel' } }
          const form = formElicitationCard(m.params, profile.agentName())
          if (!form || !opts.askCard) {
            out.push({ k: 'error', fatal: false, message: tm('chat.acp.formNotShown', { agent: profile.agentName() }) })
            return { events: out, reply: cancel }
          }
          return { events: out, reply: viaCard(opts.askCard, form.spec, tm('chat.acp.formNotShown', { agent: profile.agentName() })).then((a) => (a ? { id: rpcId, result: { action: 'accept', content: form.answer(a) } } : cancel)) }
        }
        // 没声明这项能力的 agent 本不该发它；发了也不答、不弹卡 —— transport 对没人答的请求回 -32601，对方不会干等
        if (profile.elicitation === 'off') return { events: [], reply: null }
        const p = (m.params ?? {}) as Record<string, unknown>
        const msg = typeof p.message === 'string' ? p.message : ''
        const rpcId = (m.id ?? '') as number | string
        // 「已取消」也答 Deny（omp 的表单只有 Approve / Deny 两项）
        const answer = (d: ApprovalOutcome): AcpReply => ({
          id: rpcId,
          result: { action: 'accept', content: { value: d === 'allow' ? 'Approve' : 'Deny' } }
        })
        if (slot && pairsWithSlot(slot, msg, now())) {
          // 同一件事的第二半：复用外层那个决定，**不再产 approval.request** ——
          // 那样界面上一次 bash 会弹两张卡片。槽用完就清，一个决定只放行一次。
          const d = slot.decision
          slot = null
          return { events: [], reply: d.then(answer) }
        }
        // 配不上（`write` 这类只走内层的工具是常态）→ 单独弹一张卡，问用户。
        // **绝不因为「刚才批过一个」就替他点了。**
        const approvalId = `${idPrefix}elic-${String(rpcId)}`
        const title = msg.split('\n', 1)[0] ?? ''
        return { events: out, reply: ask(approvalId, rpcId, 'tool', title, msg, out).then(answer) }
      }

      if (m.method !== 'session/update') return { events: [], reply: null }

      const u = ((m.params as Record<string, unknown>)?.update ?? {}) as Record<string, unknown>
      switch (u.sessionUpdate) {
        case 'agent_message_chunk': {
          if ((u.content as { type?: string } | undefined)?.type === 'image') {
            const result = normalizeToolContent([u.content], '')
            if (result.images?.length) out.push({ k: 'images', images: result.images })
            if (result.output) { flushText(out); out.push({ k: 'text.done', text: result.output }) }
          }
          const text = ((u.content ?? {}) as Record<string, unknown>).text
          if (typeof text === 'string' && text) {
            const mid = typeof u.messageId === 'string' ? u.messageId : ''
            // 换了一条 message = 上一条说完了。**收口的唯一判据就是它**
            if (textMsgId !== null && mid !== textMsgId) flushText(out)
            textMsgId = mid
            textBuf += text
            out.push({ k: 'text.delta', text })
          }
          break
        }
        case 'agent_thought_chunk': {
          // 我们的 thinking 事件要的是 **token 数**，而 ACP 给的是文本增量。
          // 按 4 字符 ≈ 1 token 估 —— 这个数只用来在界面上显示「想了多久」，
          // 不参与计费也不参与任何判断，估算够用。**不要为此去接 tokenizer**。
          // 它的 messageId 是另一条，**不参与正文收口**（见 textMsgId 那条注释）。
          const text = ((u.content ?? {}) as Record<string, unknown>).text
          if (typeof text === 'string' && text) {
            out.push({ k: 'thinking', tokens: Math.max(1, Math.round(text.length / 4)) })
          }
          break
        }
        case 'tool_call': {
          const id = String(u.toolCallId ?? '')
          // 声明了名字取自「先前的通知」的（goose）：记下第一条（P2g 任务 3）
          noteToolNotice(id, u, true)
          noteArgs(id, u)
          if (profile.lifecycle === 'strict' && id && u.status === 'pending') announced.set(id, u)
          else startExec(out, id, u)
          break
        }
        case 'tool_call_update': {
          const id = String(u.toolCallId ?? '')
          const status = u.status
          noteToolNotice(id, u, false)
          noteArgs(id, u)
          startAnnounced(out, id, u)
          // **只有终态才产出 exec.done。** in_progress 会来好几次（实测一次 bash 来了两条），
          // 每条都当完成的话，界面上那张卡片会反复在「跑着」和「跑完」之间跳。
          if (status !== 'completed' && status !== 'failed') break
          const editDetail = editDetailOf(u)
          const why = status === 'failed' ? refused.get(id) : undefined
          refused.delete(id)
          out.push({
            k: 'exec.done',
            execId: id,
            ok: status === 'completed',
            ...normalizeToolContent(Array.isArray(u.content) ? u.content.map((c: { content?: unknown }) => c?.content).filter(Boolean) : undefined, detailOf(u)),
            ...(why ? { output: why } : {}),
            ...(status === 'completed' && editDetail ? { detail: editDetail } : {})
          })
          execTitles.delete(id)
          break
        }
        case 'usage_update': {
          // **这个事件比它的名字重要得多**，一度被我整个丢掉过。它装着三样：
          //   size —— 上下文窗口（**分母**）
          //   used —— 已占用 token（分子）
          //   cost —— 会话累计花费 { amount, currency }，omp 只在 > 0 时才带
          //
          // 丢掉的理由当时写的是「那是上下文占用不是计费」—— **说反了，两样都在里面**。
          // 而且 Usage.contextRatio 的规矩是「拿不到分母时不填」，omp 恰恰给了分母，
          // 所以这里填出来的比例是**算出来的不是猜的**。
          // 不产出事件：我们的 ChatEvent 没有轮中用量这一档，攒着并进 turn.done。
          if (typeof u.size === 'number' && u.size > 0) acc.contextWindow = u.size
          if (typeof u.used === 'number') acc.contextUsed = u.used
          const c = u.cost as Record<string, unknown> | undefined
          if (c && typeof c.amount === 'number') {
            // 只认美元的声明（`usage.usdOnly`，通用 ACP agent）：只有 USD 进 costUsd —— costUsd 进账本、喂会话预算，
            // 别的币种按美元记就是错账（S7）；别的币种只按原币种留在 sessionStats 的 costAmount。omp 照今天：不看币种
            if (!profile.usage.usdOnly || c.currency === 'USD') {
              acc.costUsd = c.amount
              costAmount = undefined
            } else costAmount = c.amount
            // 已知、无害的不一致：币种从 USD 换成别的之后，acc.costUsd 停在最后一次美元值 —— turn.done 继续报这个旧数，
            // sessionStats 显示的是新币种的 costAmount。tally 每轮取 turn.done 报的最新累计值（不是逐轮相加），不会重复记账
          }
          // 币种原样收着，不假定美元（上游今天恒为 'USD'，`acp-agent.ts:2150-2159`，
          // 但那是它的实现细节不是协议承诺）
          if (c && typeof c.currency === 'string' && c.currency) currency = c.currency
          break
        }
        // available_commands_update / session_info_update：纯元信息
        //（可用斜杠命令、时间戳），翻译器这里丢掉。斜杠命令对声明了 `liveUpdates` 的（通用）由 transport 在原始报文上读、
        // 随 capabilities 的 `nativeSlash` 发（`acp/transport.ts` 的 `liveCommands`，P2a 任务 9；理由同下面的 config_option_update）。
        // resume 之后 50ms 这两条必到（omp 的 #scheduleBootstrapUpdates），
        // 更不能让它们产出任何东西。
        // config_option_update / current_mode_update 在这里也丢：omp（`liveUpdates: false`）照今天整条丢；
        // 声明了 `liveUpdates` 的（通用）由 transport 在原始报文上读（`acp/transport.ts` 的 `noteConfigUpdate`，P2a 任务 4）——
        // 握手期翻译器产的事件会被 passes() 挡掉，而 transport 还要拿它更新配置项 id 与当前模型，所以只在一处读、一处发
        default:
          break
      }
      return { events: out, reply: null }
    },

    endTurn(end: TurnEnd): ChatEvent[] {
      const out: ChatEvent[] = []
      flushText(out)
      refused.clear()
      announced.clear()
      toolNotices.clear()
      announcedArgs.clear()
      if ('error' in end) {
        // prompt 回了 JSON-RPC error：这一轮**也结束了**。
        // 只推 error 不推 turn.done，`busy` 放不倒，界面会一直转。
        const raw = end.error?.message
        const msg = typeof raw === 'string' && profile.cleanErrorText ? visibleText(raw) : raw
        // 对方真回了 JSON-RPC error（有 code）才归类出失败卡（shared/turnFailure.ts，同 Codex）。不出卡的：
        // 对方回的取消（-32800）、我们取消过的这一轮（quiet）、进程没了（transport 的 onGone 不带 code）、登录失效（归类函数自己跳过）
        const shown = typeof msg === 'string' && msg ? msg : profile.texts.turnFailed()
        const failure = typeof end.error?.code === 'number' && end.error.code !== -32800 && !end.error.quiet
          ? classifyTurnFailure({ native: typeof msg === 'string' && msg ? msg : undefined, message: shown })
          : undefined
        out.push({
          k: 'error',
          fatal: false,
          message: shown,
          ...(failure ? { failure } : {})
        })
        out.push({...turnDoneOf({}, acc, { missing: profile.usage.missing }), interrupted: true})
      } else {
        out.push(turnDoneOf(end.result ?? {}, acc, { missing: profile.usage.missing }))
      }
      return out
    },

    abort(): void {
      // 被打断的半句话不收口 —— 见接口上的注释
      textBuf = ''
      textMsgId = null
      slot = null
      // 先前通知那张表（P2g 任务 3）：中断 / 进程退出后的请示不再认之前记下的名字
      toolNotices.clear()
      announcedArgs.clear()
      for (const id of [...openApprovals.keys()]) settle(id, 'deny')
    },

    resetAfterReplay(): void {
      // 见接口上的注释：只清这一轮的缓冲，acc / currency / costAmount（会话累计）留着
      textBuf = ''
      textMsgId = null
      slot = null
      execTitles.clear()
      announced.clear()
      toolNotices.clear()
      announcedArgs.clear()
    },

    openCards: () => [...openApprovals.values()],

    stats(): AcpSessionStats {
      return { ...acc }
    },

    sessionStats(): SessionStats {
      const s: SessionStats = {}
      if (acc.contextWindow !== undefined) s.contextWindow = acc.contextWindow
      if (acc.contextUsed !== undefined) s.contextUsed = acc.contextUsed
      if (currency !== undefined) s.currency = currency
      if (costAmount !== undefined) s.costAmount = costAmount
      return s
    }
  }
}

/** `session/prompt` 的响应 → turn.done。
 *
 *  **要两份数据才拼得全**：
 *   · promptResult.usage —— **本轮**的 token 增量（omp 的 #buildTurnUsage 算的 current − previous）
 *   · translator.stats() —— **会话累计**的花费与上下文占用（从 usage_update 攒的）
 *
 *  **不在 push() 里做**：prompt 的响应是一个请求的回值（带我们自己发的 id），
 *  不是事件流的一部分，由发起方拿到 Promise 之后自己转（`endTurn()` 就是那条路）。
 *  放这儿是为了让「怎么转」和事件翻译待在一起。
 *
 *  `how.missing`（翻译器传协议声明的 `usage.missing`）：'missing' 时本轮 token 缺了（inputTokens / outputTokens 有一个不是合法数字）
 *  就记成「不知道」—— usageKnown:false、没有 meter，不补 0 冒充「用了 0」（N4）；缺省 'zero' 照今天补 0。 */
export function turnDoneOf(
  promptResult: Record<string, unknown>,
  stats: AcpSessionStats = {},
  how: { missing?: 'zero' | 'missing' } = {}
): Extract<ChatEvent, { k: 'turn.done' }> {
  const usage = (promptResult?.usage ?? {}) as Record<string, number>
  // 分母拿得到才填比例 —— 这条原则一个字没改，只是 omp 恰好给了分母
  const ratio =
    stats.contextWindow && stats.contextWindow > 0 && typeof stats.contextUsed === 'number'
      ? Math.min(1, stats.contextUsed / stats.contextWindow)
      : undefined
  const meter = measureAcp(usage)
  if (how.missing === 'missing' && !meter) {
    // 上下文占用与累计花费来自 usage_update，不受本轮 token 缺失影响，照填
    return {
      k: 'turn.done',
      usageKnown: false,
      interrupted: promptResult.stopReason === 'cancelled',
      usage: { inputTokens: 0, outputTokens: 0, contextRatio: ratio },
      costUsd: stats.costUsd
    }
  }
  return {
    k: 'turn.done',
    meter,
    interrupted: promptResult.stopReason === 'cancelled',
    usage: {
      inputTokens: usage.inputTokens ?? 0,
      outputTokens: usage.outputTokens ?? 0,
      // omp 报 cachedReadTokens（实测见过 10944），我们的字段叫 cachedInputTokens
      cachedInputTokens: usage.cachedReadTokens ?? 0,
      contextRatio: ratio
    },
    // **缺就是缺，不补 0。** omp 只在 cost > 0 时报 —— 免费模型永远没有这个字段，
    // 显示「花了 $0」是错的信息，不是「没有信息」（同 codexEvents 文件头那条）
    costUsd: stats.costUsd
  }
}

// ── session/new、session/resume 与 config_option_update 的 configOptions ──────

export interface AcpCapabilities {
  /** 有没有模型那一项。**omp 上没有 = 还没配 provider** ——
   *  2026-09-02 实测：没配 provider 时 configOptions 只有 mode 与 thinking 两项。
   *  这是「要引导用户去配」的**唯一判据**，不要去猜别的字段（通用声明下没有它不算错，照常开，见 `missingModel`）。 */
  hasModel: boolean
  /** 分组的选项展平后带 `group`（组的显示名，S11）；平铺的没有这个键 */
  models?: { id: string; label: string; group?: string }[]
  effortLevels?: { id: string; label: string }[]
  /** 服务端当前选中的值（`<provider>/<model>`）。session.ready 的 model 用它 */
  model?: string
  thinking?: string
}

/** `readConfigOptions` 读出来的全部：能力清单 + 实际认出来的那几项的配置项 id（发 `session/set_config_option` 用）+ 当前模式。
 *  id 与模式几项只在按类别认（`config.categories`）时才有 —— 只按 id 认的（omp）读出来与旧 `fromConfigOptions` 逐字相同，
 *  transport 那边认不出就退回声明的 `ids` */
export type AcpConfigRead = AcpCapabilities & {
  modelConfigId?: string
  effortConfigId?: string
  /** mode 类别那一项（P2a 任务 8 的模式锁用；它不是我们工具栏上的「模型 / 强度」，不进 models） */
  modeConfigId?: string
  mode?: string
  modes?: { id: string; label: string }[]
}

/** schema 1.35.0 的配置项类别（`SessionConfigOptionCategory`）里我们认的三个 */
const CONFIG_CATEGORY = Object.freeze({ model: 'model', effort: 'thought_level', mode: 'mode' })

/** 按类别读的（第三方 agent 的）显示名最长多少字；平铺的、每个分组各最多列多少条（P2c-2 任务 7） */
const LABEL_MAX = 120
const GROUP_MAX = 500

/** `session/new` / `session/resume` 响应（以及 `config_option_update`）里的 `configOptions` → 能力清单。
 *
 *  **它是数组不是对象**（fixture 第 2 行：`[{id:'mode'…},{id:'model'…},{id:'thinking'…}]`）。怎么认由 `how`（协议声明的 `config`）定：
 *
 *  · `categories: false`（omp）：照旧只按 `ids` 取项（`find(o => o.id === …)`），不看类别、不展平分组，结果与旧 `fromConfigOptions`
 *    逐字相同（`acp/translator.generic.test.ts` 拿旧函数原样比）。`id === 'mode'`（default / plan）**显式忽略**：
 *    那是 omp 的运行模式，与我们工具栏上的「模型 / 强度」不是一回事，混进 models 会让下拉里冒出两个没人认识的选项。
 *  · `categories: true`（通用）：先按类别 `model` / `thought_level` / `mode` 找（配置项的 id 是对方自己起的名字，协议只规定类别），
 *    找不到再按 `ids`（只有模型 / 强度两项）；分组的选项（`[{ group, name, options: [...] }]`）展平成 `{ id, label, group }`（S11）；
 *    另外报出认出来的那几项的配置项 id 与当前模式。mode 那一项照样不进 models。 */
export function readConfigOptions(configOptions: unknown, how: AcpProtocolProfile['config']): AcpConfigRead {
  const list = Array.isArray(configOptions) ? (configOptions as Record<string, unknown>[]) : []
  const isObj = (o: unknown): o is Record<string, unknown> => !!o && typeof o === 'object'
  // 只认下拉：`type: 'select'` 或没写 type 的老写法（omp 今天不写 type）。schema 1.35.0 还有 `type: 'boolean'` 的开关（`currentValue` 是布尔、没有 options），
  // 它当不了下拉 —— 不然一个「思考开 / 关」开关会被认成强度那一项，set_config_option 发过去的字符串值对方只会回错误。
  // **按类别与按声明 id 两条路同一口径**（P2a 交接 F，P2b 任务 4 统一）：以前按类别那条写的是「不是 boolean 就收」，schema 再出第三种类型时
  // 两条路一个认、一个不认；现在第三种类型两条路都不认（`acp/translator.generic.test.ts` 钉着）。omp 只走按 id 那条，口径与以前相同
  const isSelect = (o: Record<string, unknown>): boolean => o.type === undefined || o.type === 'select'
  const byId = (id: string | undefined): Record<string, unknown> | undefined =>
    id === undefined ? undefined : list.find((o) => isObj(o) && o.id === id && isSelect(o))
  const byCategory = (category: string): Record<string, unknown> | undefined =>
    list.find((o) => isObj(o) && o.category === category && isSelect(o))
  /** 去掉 group 键：只有模型下拉按组分节，强度 / 模式不分 */
  const plain = (xs: { id: string; label: string }[] | undefined): { id: string; label: string }[] | undefined =>
    xs?.map(({ id, label }) => ({ id, label }))
  /** 显示名：第一个有字的。按类别读的（第三方 agent）去掉看不见的字符、截到 LABEL_MAX 字；omp 原样。只管显示，value 从不动 —— 那是要发回给对方的 */
  const nameOf = (...xs: unknown[]): string | undefined => {
    for (const x of xs) {
      const s = typeof x === 'string' && how.categories ? clip(stripInvisible(x).trim(), LABEL_MAX) : x
      if (typeof s === 'string' && s) return s
    }
    return undefined
  }
  /** 一个选项 → `{ id, label }`；value 不是非空字符串的不要 */
  const itemOf = (raw: unknown): { id: string; label: string } | undefined => {
    if (!isObj(raw)) return undefined
    const value = raw.value
    if (typeof value !== 'string' || !value) return undefined
    return { id: value, label: nameOf(raw.name, value) ?? value }
  }
  const items = (o: Record<string, unknown> | undefined): { id: string; label: string; group?: string }[] | undefined => {
    if (!o || !Array.isArray(o.options)) return undefined
    const out: { id: string; label: string; group?: string }[] = []
    let flats = 0
    for (const raw of o.options as unknown[]) {
      const flat = itemOf(raw)
      if (flat) {
        if (!how.categories || ++flats <= GROUP_MAX) out.push(flat)
      } else if (how.categories && isObj(raw) && Array.isArray(raw.options)) {
        // 分组（schema 的 SessionConfigSelectGroup）：组名用显示名，没有就用组 id；只有平铺的读法（omp）不认它，照旧读不出来
        const group = nameOf(raw.name, raw.group)
        const subs = (raw.options as unknown[]).flatMap((sub) => itemOf(sub) ?? []).slice(0, GROUP_MAX)
        for (const it of subs) out.push(group === undefined ? it : { ...it, group })
      }
    }
    return out
  }
  const cur = (o: Record<string, unknown> | undefined): string | undefined =>
    o && typeof o.currentValue === 'string' && o.currentValue ? o.currentValue : undefined
  const model = (how.categories ? byCategory(CONFIG_CATEGORY.model) : undefined) ?? byId(how.ids?.model)
  const thinking = (how.categories ? byCategory(CONFIG_CATEGORY.effort) : undefined) ?? byId(how.ids?.effort)
  // 键序照旧（hasModel、models、effortLevels、model、thinking）：capabilities 事件直接由它拼
  const caps: AcpConfigRead = { hasModel: !!model }
  const models = items(model)
  if (models && models.length) caps.models = models
  const effortLevels = plain(items(thinking))
  if (effortLevels && effortLevels.length) caps.effortLevels = effortLevels
  const m = cur(model)
  if (m) caps.model = m
  const t = cur(thinking)
  if (t) caps.thinking = t
  if (!how.categories) return caps
  const idOf = (o: Record<string, unknown> | undefined): string | undefined => (o && typeof o.id === 'string' && o.id ? o.id : undefined)
  const modelConfigId = idOf(model)
  if (modelConfigId) caps.modelConfigId = modelConfigId
  const effortConfigId = idOf(thinking)
  if (effortConfigId) caps.effortConfigId = effortConfigId
  const modeOpt = byCategory(CONFIG_CATEGORY.mode)
  const modeConfigId = idOf(modeOpt)
  if (modeConfigId) caps.modeConfigId = modeConfigId
  const mode = cur(modeOpt)
  if (mode) caps.mode = mode
  const modes = plain(items(modeOpt))
  if (modes && modes.length) caps.modes = modes
  return caps
}
