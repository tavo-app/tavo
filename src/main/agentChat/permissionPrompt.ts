// Claude 审批工具 permission_prompt（首启 B 期任务 5，2026-11-27）。
// Claude Code 起参带 `--permission-prompt-tool mcp__eas-term__permission_prompt` 后，本来会直接拒绝的工具调用改成调这个 MCP 工具；
// 我们在电脑上弹审批卡问用户，再把 Claude 要的 JSON 回过去。
//
// 安全底线（改之前读 03b「Claude 审批工具」）：
//   · 模型不能自己批准自己：决定只经 IPC agentChat:resolveApproval（session.ts）→ resolvePrompt；这里**没有**、也不许加 HTTP resolve。
//   · 只问电脑前用户亲手发的那一轮（promptMayAsk：来源 desk、无 owner、非 merger），其余一律回拒绝 JSON、不弹卡。
//     有 owner 的只有一个例外：项目 Bot 的主对话，而且它的窗格此刻挂着（botInteractive，session.ts 现查活见证）——卡就弹在那个窗格里。
//     两次 promptMayAsk 都要把它带上：2026-12-10 前两处都漏传，Claude 引擎的 Bot 连用户亲手发的那一轮也被直接拒、从不弹卡。
//   · 伪造 / 重复 / 超量不弹卡：必须带 tool_use_id（缺 id 直接拒）；它必须是本轮流里已出现、还没 tool_result 的那个，tool_name 对得上、
//     请求里的 input 与流里那份深相等（卡片和 updatedInput 都用流里那份，子进程填不进自己的内容）；同一个 id 这一轮只问一次；
//     待决表键 `${sessionId}:${toolUseId}`，同键已在拒新来的、不覆盖；每会话最多挂 PROMPT_MAX_PENDING 张。
//   · 模型自己调本工具（流里有它自己的 permission_prompt tool_use）一律 mismatch、不弹卡、不登记「问过」（⑤b，发版前修复 S3）。
//   · 等完（或敲定那一刻）再验一次租约，撤回了就拒。
//   · 所有拒绝都是格式正确的 {behavior:'deny', message}（mcpBridge 包成正常工具结果，不回 403 / isError）。
//
// 真实入参（__fixtures__/claude-permission-prompt-2.1.332.json，2.1.332 抓取）：arguments = {tool_name, input, tool_use_id}，
// params._meta["claudecode/toolUseId"] 同值。同轮 stream-json 里 assistant 的 tool_use 先于审批调用到达，tool_result 在审批返回之后，
// 所以「核对本轮未结 tool_use」成立；下面留一小段等待只是兜底（TOOL_USE_WAIT_MS）。
//
// 本文件无 electron 依赖：会话视图由 session.ts 经 PromptDeps 注入，CLI 合约探测由 setPromptToolSupport 注入。

import { promptMayAsk, type TurnOrigin } from './turnOrigin.ts'
import { canPersistTool } from './approvalRegistry.ts'

/** 两份 JSON 值是否相同（键顺序无关）。不用 util.isDeepStrictEqual：它连原型一起比，两边来自不同 realm（vm 沙箱里解析的请求体）时会误判不等 */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b)
  const aa = Array.isArray(a), ba = Array.isArray(b)
  if (aa !== ba) return false
  if (aa) {
    const x = a as unknown[], y = b as unknown[]
    return x.length === y.length && x.every((v, i) => sameJson(v, y[i]))
  }
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>
  const kx = Object.keys(x), ky = Object.keys(y)
  return kx.length === ky.length && kx.every((k) => Object.prototype.hasOwnProperty.call(y, k) && sameJson(x[k], y[k]))
}

export const PERMISSION_PROMPT_TOOL = 'mcp__eas-term__permission_prompt'
/** MCP 工具名（服务器 eas-term 下的短名） */
export const PERMISSION_PROMPT_NAME = 'permission_prompt'
/** 等用户回答的上限。必须小于 shim 的 tools/call 超时（mcp/eas-capability-shim.mjs，15 分钟），否则 shim 先断、Claude 拿到的是连接错误 */
export const PROMPT_TIMEOUT_MS = 5 * 60 * 1000
export const PROMPT_MAX_PENDING = 8
/** tool_use 晚于审批请求到达时最多等多久。真实夹具里 tool_use 总是先到，这里只是兜底，所以取小值 */
export const TOOL_USE_WAIT_MS = 300
const POLL_MS = 25

/** 发给 AI 的拒绝理由（逐字照 brief） */
export const PROMPT_DENY = {
  notDesk: '这一轮不是用户在电脑前亲手发的，没法当场问用户，这个动作没有被允许。', // i18n-allow: 发给 AI
  cardPaused: '正在等用户回答卡片，这个动作没有被允许。', // i18n-allow: 发给 AI
  mismatch: '这个审批请求和本轮的工具调用对不上，没有被允许。', // i18n-allow: 发给 AI
  timeout: '等了 5 分钟用户没有回应，这个动作没有被允许。', // i18n-allow: 发给 AI
  userDenied: '用户拒绝了这个动作。', // i18n-allow: 发给 AI
  turnEnded: '这一轮已经结束，这个动作没有被允许。', // i18n-allow: 发给 AI
  disabled: 'TAVO 的内置能力已关闭，没法当场问用户，这个动作没有被允许。', // i18n-allow: 发给 AI
  focus: '这条对话当前是插件专线，没法当场问用户，这个动作没有被允许；用户可在对话顶部点「恢复完整工具」。' // i18n-allow: 发给 AI
} as const

/** tools/list 里追加的那一条定义（不进 workbench-tools.json，见 mcpBridge.ts） */
export const PERMISSION_PROMPT_TOOL_DEF = {
  name: PERMISSION_PROMPT_NAME,
  description: 'TAVO 内部使用：Claude Code 在需要权限时自动调用，由用户在电脑上决定。不要主动调用。', // i18n-allow: 发给 AI 的 MCP 描述
  inputSchema: {
    type: 'object',
    properties: {
      tool_name: { type: 'string' },
      input: { type: 'object' },
      tool_use_id: { type: 'string' }
    },
    required: ['tool_name', 'input']
  }
} as const

export type PromptScope = 'once' | 'session-edits'

export interface PromptSessionView {
  cli: string
  origin: TurnOrigin | undefined
  owner?: string
  botInteractive?: boolean
  role?: string
  cardPaused: boolean
  /** 本轮已出现、还没 tool_result 的 tool_use：id → {name, input}（claudeEvents 的翻译器按 tool_use 块 id 跟踪；input 是流里那份原文）。
   *  被 absorbSelfInitiatedDone 吞掉的后台一轮，照样只能批它自己流里真实存在的 tool_use */
  openToolUses(): ReadonlyMap<string, OpenToolUse>
  ask(p: { approvalId: string; toolName: string; input: unknown }): void
}
export interface PromptDeps {
  session(id: string): PromptSessionView | null
  newId(): string
}

export interface OpenToolUse { name: string; input: unknown }
export interface ParsedPrompt { toolName: string; input: Record<string, unknown>; toolUseId: string | undefined }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** 参数形状容错：收整份 params（{arguments, _meta}）或光 arguments。字段名只认真实夹具的 tool_name / input
 *  （Ruling 10：toolName / tool_input 回退已删，没有真实样本也没有测试）；
 *  tool_use_id 取 arguments.tool_use_id，其次 _meta["claudecode/toolUseId"]，都没有 = undefined（handlePermissionPrompt 直接拒，
 *  修复轮 1 / Ruling 9：真实 2.1.332 总带 id，缺 id 不再按名字认领）。形状不对 = null */
export function parsePromptParams(raw: unknown): ParsedPrompt | null {
  if (!isObj(raw)) return null
  const args = isObj(raw.arguments) ? raw.arguments : raw
  const meta = isObj(raw._meta) ? raw._meta : undefined
  const toolName = args.tool_name
  const input = args.input
  if (typeof toolName !== 'string' || !toolName || !isObj(input)) return null
  const id = [args.tool_use_id, meta?.['claudecode/toolUseId']].find((v) => typeof v === 'string' && v.length > 0 && v.length <= 200)
  return { toolName, input, toolUseId: id as string | undefined }
}

interface Pending {
  sessionId: string
  approvalId: string
  toolUseId: string
  canPersist: boolean
  assertAuthorized: () => void
  settle: (decision: 'allow' | 'deny', scope: PromptScope, reason: string) => void
}
/** 待决表：键 `${sessionId}:${toolUseId}` */
const pending = new Map<string, Pending>()
/** 每个会话这一轮已经问过的 tool_use id（修复轮 1）：一个 tool_use 至多问一次——批过之后工具在跑、tool_result 还没来时，
 *  子进程拿租约再问同一个 id 直接拒。登记时加，只在 denyAllPrompts（一轮结束 / 致命 / 会话结束 / 起新进程）时整组清 */
const asked = new Map<string, Set<string>>()

type SettledListener = (sessionId: string, approvalId: string, decision: 'allow' | 'deny', scope: PromptScope) => void
const settledListeners = new Set<SettledListener>()
/** 订阅「某张审批工具的卡敲定了」（用户点了 / 超时 / 一轮结束 / 租约撤回），session.ts 据此发 approval.resolved。同 approvalRoute 的 onApprovalSettled */
export function onPromptSettled(cb: SettledListener): () => void {
  settledListeners.add(cb)
  return () => settledListeners.delete(cb)
}

export function pendingPromptCount(sessionId: string): number {
  let n = 0
  for (const p of pending.values()) if (p.sessionId === sessionId) n++
  return n
}

const deny = (message: string): string => JSON.stringify({ behavior: 'deny', message })

/** 这次 permission_prompt 是不是模型自己调的（判据见 handlePermissionPrompt ⑤b）。raw 是整份 params（或光 arguments） */
/** params._meta["claudecode/toolUseId"]（Claude Code 填的，模型填不进；但拿租约的子进程能伪造，见 03b） */
function metaToolUseId(raw: unknown): string | undefined {
  const v = isObj(raw) && isObj(raw._meta) ? raw._meta['claudecode/toolUseId'] : undefined
  return typeof v === 'string' && v ? v : undefined
}

function selfInvoked(open: ReadonlyMap<string, OpenToolUse>, raw: unknown, targetId: string): boolean {
  if (!isObj(raw)) return false
  const args = isObj(raw.arguments) ? raw.arguments : raw
  const metaId = metaToolUseId(raw)
  if (metaId && open.get(metaId)?.name === PERMISSION_PROMPT_TOOL) return true
  if (metaId === targetId) return false
  for (const u of open.values()) if (u.name === PERMISSION_PROMPT_TOOL && sameJson(u.input, args)) return true
  return false
}

/** 处理一次 tools/call permission_prompt。返回给 Claude 的 JSON 文本；**不抛**（任何意外都回拒绝）。
 *  步骤顺序即规范，编号对应 task-5-report.md。opts 只给测试缩短等待 */
export async function handlePermissionPrompt(
  params: unknown,
  /** 身份只来自租约：agentSessionId；focused = 租约带插件专线（mcpBridge 用 focusAllowsCall 判） */
  ctx: { agentSessionId?: string; focused?: boolean },
  assertAuthorized: () => void,
  d: PromptDeps,
  opts: { toolUseWaitMs?: number; pollMs?: number } = {}
): Promise<string> {
  try {
    // ① 参数形状
    const p = parsePromptParams(params)
    if (!p) return deny(PROMPT_DENY.mismatch)
    // ② 会话 / CLI
    const sessionId = ctx.agentSessionId
    const view = sessionId ? d.session(sessionId) : null
    if (!sessionId || !view || view.cli !== 'claude') return deny(PROMPT_DENY.notDesk)
    // ③ 卡片暂停（不豁免）
    if (view.cardPaused) return deny(PROMPT_DENY.cardPaused)
    // ③b 插件专线：和别的工具一样不在专线内（只是回拒绝 JSON，不回 isError）
    if (ctx.focused) return deny(PROMPT_DENY.focus)
    // ④ 只问电脑前亲手发的一轮
    if (!promptMayAsk({ origin: view.origin, owner: view.owner, role: view.role, botInteractive: view.botInteractive })) return deny(PROMPT_DENY.notDesk)
    // ⑤ 核对本轮未结 tool_use（允许短暂等待它到达）。修复轮 1：
    //   · 缺 id 直接拒（不再按名字认领）
    //   · 这一轮问过的 id 不再问（批过之后工具在跑、tool_result 未到时它仍「未结」，不能拿它再刷一张卡）
    //   · 名字对得上之外，请求里的 input 必须与流里那个 tool_use 的 input 深相等；卡片与 updatedInput 都用流里那份
    const toolUseId = p.toolUseId
    if (!toolUseId) return deny(PROMPT_DENY.mismatch)
    if (asked.get(sessionId)?.has(toolUseId)) return deny(PROMPT_DENY.mismatch)
    const waitMs = opts.toolUseWaitMs ?? TOOL_USE_WAIT_MS
    const pollMs = opts.pollMs ?? POLL_MS
    const find = (): OpenToolUse | undefined => view.openToolUses().get(toolUseId)
    let use = find()
    if (!use) {
      const until = Date.now() + waitMs
      while (!use && Date.now() < until) {
        await new Promise((r) => setTimeout(r, pollMs))
        use = find()
      }
    }
    if (!use || use.name !== p.toolName || !sameJson(use.input, p.input)) return deny(PROMPT_DENY.mismatch)
    // ⑤b 模型自己调的（发版前修复 T2 / S3）：模型能在同一条消息里先发 Bash、再自己调本工具，带上那个 Bash 的 id 和一模一样的 input，
    //   上面几道核对全过。放它过去会弹卡并把 Bash 的 id 记进「问过」，Claude Code 真来问时反被判 mismatch（用户点了允许、命令没跑）。
    //   这里直接回 mismatch，**不弹卡、不登记「问过」**。判据（_meta 由 Claude Code 填，模型填不进）：
    //   · _meta 的 toolUseId 指向流里一条名为本工具的 tool_use（那是模型自己那条调用的 id）→ 自调；
    //   · 或流里有一条名为本工具、input 与本次 arguments 深相等的未结 tool_use，且 _meta 没有明确指向被审批的那个 id → 自调。
    //     真请求的 _meta 与 arguments.tool_use_id 同值（2.1.332 夹具），所以自调那条还没结束时真审批照常弹卡；
    //     没带 _meta 的请求遇到一模一样的自调 tool_use 按自调拒（偏多拒，方向安全）。
    //   · 窄竞态（修复轮 1，裁定 4）：_meta 有值、不等于被审批的 id、又还没在未结表里 = 模型那条 tool_use 可能晚于本请求进流 →
    //     和上面一样短轮询等它出现（同一个上限）；等不到也拒（真请求的 _meta 等于被审批的 id，走不到这里）
    const metaId = metaToolUseId(params)
    if (metaId && metaId !== toolUseId && !view.openToolUses().has(metaId)) {
      const until = Date.now() + waitMs
      while (!view.openToolUses().has(metaId) && Date.now() < until) await new Promise((r) => setTimeout(r, pollMs))
      if (!view.openToolUses().has(metaId)) return deny(PROMPT_DENY.mismatch)
    }
    if (selfInvoked(view.openToolUses(), params, toolUseId)) return deny(PROMPT_DENY.mismatch)
    const streamInput = use.input
    // 等待期间来源 / 暂停可能已经变了：再判一次（一轮结束会清来源）
    const again = d.session(sessionId)
    if (!again || again.cardPaused || !promptMayAsk({ origin: again.origin, owner: again.owner, role: again.role, botInteractive: again.botInteractive })) return deny(again?.cardPaused ? PROMPT_DENY.cardPaused : PROMPT_DENY.notDesk)
    // ⑥ 上限
    if (pendingPromptCount(sessionId) >= PROMPT_MAX_PENDING) return deny(PROMPT_DENY.mismatch)
    // ⑦ 同键（等待期间另一个同 id 请求可能先登记了）
    const key = `${sessionId}:${toolUseId}`
    if (pending.has(key) || asked.get(sessionId)?.has(toolUseId)) return deny(PROMPT_DENY.mismatch)
    // ⑧ 登记（记进「问过」）、弹卡、等结果或超时
    assertAuthorized()
    let seen = asked.get(sessionId)
    if (!seen) asked.set(sessionId, (seen = new Set()))
    seen.add(toolUseId)
    const approvalId = d.newId()
    const canPersist = canPersistTool(p.toolName)
    const result = await new Promise<{ decision: 'allow' | 'deny'; scope: PromptScope; reason: string }>((resolve) => {
      const timer = setTimeout(() => settleEntry(key, 'deny', 'once', PROMPT_DENY.timeout), PROMPT_TIMEOUT_MS)
      // 不让这只计时器单独撑住进程：Electron 主进程常驻，照样到点；测试里漏敲定时进程会退出、当场报红而不是挂 5 分钟（任务 7 复核 Minor 2）
      ;(timer as { unref?: () => void }).unref?.()
      pending.set(key, {
        sessionId, approvalId, toolUseId, canPersist, assertAuthorized,
        settle: (decision, scope, reason) => { clearTimeout(timer); resolve({ decision, scope, reason }) }
      })
      try { again.ask({ approvalId, toolName: p.toolName, input: streamInput }) }
      catch { settleEntry(key, 'deny', 'once', PROMPT_DENY.mismatch) }
    })
    // ⑨ 等完再验一次租约
    try { assertAuthorized() } catch { return deny(PROMPT_DENY.turnEnded) }
    // ⑩ 回结果
    if (result.decision !== 'allow') return deny(result.reason)
    return JSON.stringify({
      behavior: 'allow',
      updatedInput: streamInput,
      ...(result.scope === 'session-edits' ? { updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] } : {})
    })
  } catch {
    return deny(PROMPT_DENY.turnEnded)
  }
}

function settleEntry(key: string, decision: 'allow' | 'deny', scope: PromptScope, reason: string): void {
  const e = pending.get(key)
  if (!e) return
  pending.delete(key)
  let d = decision
  let why = reason
  if (d === 'allow') {
    // 敲定那一刻租约已撤回（进程被停 / 重启）：按拒绝敲定，事件与回给 Claude 的一致
    try { e.assertAuthorized() } catch { d = 'deny'; why = PROMPT_DENY.turnEnded }
  }
  // 会话级放行只给能持久的那类（改文件），其余一律只算这一次
  const s: PromptScope = d === 'allow' && scope === 'session-edits' && e.canPersist ? 'session-edits' : 'once'
  e.settle(d, s, why)
  for (const cb of settledListeners) {
    try { cb(e.sessionId, e.approvalId, d, s) } catch { /* 订阅方出错不影响敲定 */ }
  }
}

/** 用户在电脑上（IPC）或手机上（approveExternal，scope 恒 once）回答。命中这个会话正挂着的这张卡才返回 true */
export function resolvePrompt(sessionId: string, approvalId: string, decision: 'allow' | 'deny', scope: PromptScope): boolean {
  if (typeof sessionId !== 'string' || typeof approvalId !== 'string' || !approvalId) return false
  for (const [key, e] of pending) {
    if (e.sessionId !== sessionId || e.approvalId !== approvalId) continue
    settleEntry(key, decision === 'allow' ? 'allow' : 'deny', scope === 'session-edits' ? 'session-edits' : 'once', PROMPT_DENY.userDenied)
    return true
  }
  return false
}

/** 一轮结束（含打断）、致命错误、会话结束 / 重启：这个会话挂着的全按拒绝敲定 */
export function denyAllPrompts(sessionId: string, reason: string = PROMPT_DENY.turnEnded): void {
  for (const [key, e] of [...pending]) if (e.sessionId === sessionId) settleEntry(key, 'deny', 'once', reason)
  asked.delete(sessionId) // 「问过」的记录随这一轮一起清（翻译器的未结表由 session.ts 在同几处 resetOpenToolUses）
}

// ── 起参与列出：两处共用同一判据 ──────────────────────────────

let promptToolSupported: () => boolean = () => false
/** CLI 合约探测认不认得 --permission-prompt-tool（session.ts 注册时注入 cliFeatureSupported；没注入 = 不认得 = 不加参数） */
export function setPromptToolSupport(fn: () => boolean): void { promptToolSupported = fn }
let mcpAccessOn: () => boolean = () => false
/** 「MCP 接入」总开关（session.ts 注册时注入 mcpBridge 的 mcpAccessEnabled；本文件不读 prefs）。关着时审批工具调到也只会回拒绝，
 *  不如干脆不拼参数，让 Claude 按它自己的设置走（终审 I-1）；没注入 = 当关着 */
export function setPromptMcpAccess(fn: () => boolean): void { mcpAccessOn = fn }

/** 起 Claude 会话要不要带 --permission-prompt-tool（session.ts，assemblePlugins 之后、buildArgs 之前）：
 *  六个条件全满足才给参数值，缺一个就 undefined */
export function permissionPromptArgFor(o: { cli: string; servers: readonly { name: string }[]; owner?: string; role?: string; botInteractive?:boolean }): string | undefined {
  if (o.cli !== 'claude') return undefined
  if (!o.servers.some((s) => s.name === 'eas-term')) return undefined
  if (o.owner && !(o.owner === 'bot' && o.botInteractive === true)) return undefined
  if (o.role === 'merger') return undefined
  let on = false
  try { on = mcpAccessOn() === true } catch { on = false }
  if (!on) return undefined
  let ok = false
  try { ok = promptToolSupported() === true } catch { ok = false }
  return ok ? PERMISSION_PROMPT_TOOL : undefined
}

/** tools/list 要不要追加 permission_prompt：租约会话是 claude、起参时真带了这个参数、此刻仍无 owner 且非 merger */
export function permissionPromptListed(v: { cli: string; promptToolOn: boolean; owner?: string; role?: string; botInteractive?:boolean } | null | undefined): boolean {
  return !!v && v.cli === 'claude' && v.promptToolOn === true && (!v.owner || v.owner === 'bot' && v.botInteractive === true) && v.role !== 'merger'
}

/** mcpBridge 用：把 handlePermissionPrompt 的结果包成 MCP 工具结果（永远是正常结果，不带 isError） */
export function promptToolResult(text: string): { content: Array<{ type: 'text'; text: string }> } {
  return { content: [{ type: 'text', text }] }
}

/** 测试用：清空待决表与订阅 */
export function __resetPromptsForTest(): void {
  pending.clear()
  asked.clear()
  promptToolSupported = () => false
  mcpAccessOn = () => false
}
