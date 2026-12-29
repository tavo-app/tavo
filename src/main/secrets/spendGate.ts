// 付费闸门的中心（2026-10-14）：Eas-Term 自己控制得到的每一条「会花钱的通道」都从这里问同一个问题——用户现在有没有开着授权窗口。
// 授权窗口只能由用户在确认卡上输口令开（spendAuth.ts）。**没接线 = 一律不放行**（fail-closed）：忘了 setSpendGate 只会让付费操作被拦，不会漏。
//
// 目前接在闸上的通道（新增通道在这里登记，并补 03b「确认卡 ≠ 工具审批」里的清单）：
//   1. 笔纵生成类提交（bizoneGenerationGuard，报价不拦）
//   2. 插件清单声明 `spends` 的工具，由 AI 经 shim 调用时（pluginHost tools/call）；面板里用户亲手点的不拦
// 不在闸内（控制不到的通道）：AI 自己用 Bash / 脚本直接调外部付费 API（如 lovart-api skill），只能靠规则文字与用户的全局红线。
import type { PluginInfo } from '../../shared/types.ts'
import { chatCardsEnabled } from '../chatCardPolicy.ts'
import { toolSpends } from '../../shared/pluginSpends.ts'

/** 谁在调：团队成员会话、定时任务（无人值守）的会话永远不能借用户开的授权窗口花钱——窗口是「用户人在场」的证明，它们不在场 */
export interface SpendCaller { agentSessionId?: string; teamRole?: string; [turnSnapshot]?: SpendTurn | null }
export interface SpendGate { active(): boolean }
export type SpendTurnOrigin = 'manual' | 'auto'
interface SpendTurn { origin: SpendTurnOrigin }
// 只由实际投递点登记。开关、turn.done、用户原文都没有写入权。
const turns = new Map<string, SpendTurn>()
const turnSnapshot = Symbol('host-spend-turn')
let autoSpendBlocked: (sessionId: string) => void = () => {}
export function recordSpendTurn(sessionId: string, origin: SpendTurnOrigin): void { turns.set(sessionId, { origin }) }
export function spendTurnOrigin(sessionId: string): SpendTurnOrigin | undefined { return turns.get(sessionId)?.origin }
export function forgetSpendTurn(sessionId: string): void { turns.delete(sessionId) }
export function setAutoSpendBlocked(fn: (sessionId: string) => void): void { autoSpendBlocked = fn }
/** 认证租约后、任何 await/排队之前捕获；Symbol 随 spread 保留，但 JSON/工具参数不能伪造。 */
export function captureSpendCaller<T extends SpendCaller>(caller: T): T {
  if (turnSnapshot in caller) return caller
  return { ...caller, [turnSnapshot]: turns.get(caller.agentSessionId ?? '') ?? null }
}
function spendTurns(caller?: SpendCaller): { current?: SpendTurn; captured?: SpendTurn | null } {
  const current = turns.get(caller?.agentSessionId ?? '')
  return { current, captured: caller && turnSnapshot in caller ? caller[turnSnapshot] : current }
}
let gate: SpendGate | null = null
let unattended: (sessionId: string) => boolean = () => false
export function setSpendGate(g: SpendGate | null): void { gate = g }
/** 定时任务注册：这条会话是不是定时运行起的 */
export function setUnattendedCheck(fn: (sessionId: string) => boolean): void { unattended = fn }
export const spendActive = (caller?: SpendCaller): boolean => {
  // 认不出调用方的会话（没有 agentSessionId：不是从受管对话来的，或调用没带租约）一律不放行：授权卡只存在于对话里，
  // 而定时任务 / 团队成员会话里的模型可以自己 POST 网关、不带身份，不能让它借用户开着的窗口（发版前安全审查）
  if (!caller?.agentSessionId) return false
  if (caller.teamRole) return false
  if (unattended(caller.agentSessionId)) return false
  const { current, captured } = spendTurns(caller)
  if (!current || current.origin !== 'manual' || captured !== current) return false
  return gate?.active() === true
}

export const PAYMENT_REQUIRED_MESSAGE = '这一步会花钱，需要用户先授权：请调用 card_confirm 摆确认卡，带 pay 字段（amount 花费、unit 单位、item 内容），用户在卡片上输入口令并确认后，再重新调用本工具。不要重复摆卡，也不要用别的办法绕过。' // i18n-allow: 工具返回给 AI 的话
const PAYMENT_CARDS_DISABLED_MESSAGE = '这一步会花钱，尚无有效付费授权；用户已关闭征询卡，请用户先在「设置 → AI → 征询卡」重新开启，再通过带 pay 字段的确认卡输入口令授权。文字同意不能替代授权，不要绕过或反复重试。' // i18n-allow: 工具返回给 AI 的话
const AUTO_PAYMENT_BLOCKED_MESSAGE = '自动续跑轮不能执行付费操作，已有授权窗口也不适用；宿主已暂停后续自动继续，本次未提交下游。请等待用户手动发起新一轮；不要自动摆付费授权卡、重试或换通道绕过。' // i18n-allow: 工具返回给 AI 的话

/** 退给 AI 的 MCP 结果：不调下游、不产生任何副作用 */
export function paymentRequiredResult(caller?: SpendCaller): { isError: true; content: { type: 'text'; text: string }[]; structuredContent: { status: 'payment_authorization_required' | 'auto_continuation_payment_blocked'; message: string } } {
  const { current, captured } = spendTurns(caller)
  const automatic = current?.origin === 'auto' || captured?.origin === 'auto'
  // 旧 auto 请求照拒，但不能让它暂停无关的新 manual 轮。
  if (current?.origin === 'auto' && caller?.agentSessionId) autoSpendBlocked(caller.agentSessionId)
  const body = automatic
    ? { status: 'auto_continuation_payment_blocked' as const, message: AUTO_PAYMENT_BLOCKED_MESSAGE }
    : { status: 'payment_authorization_required' as const, message: chatCardsEnabled() ? PAYMENT_REQUIRED_MESSAGE : PAYMENT_CARDS_DISABLED_MESSAGE }
  return { isError: true, content: [{ type: 'text', text: JSON.stringify(body) }], structuredContent: body }
}

/** 仅宿主最后发送点抛出；派发前拒绝可明确返回，已经派发的未知结果不能拿它冒充未提交。 */
export class SpendBlockedError extends Error {
  readonly result: ReturnType<typeof paymentRequiredResult>
  constructor(result: ReturnType<typeof paymentRequiredResult>) { super(result.structuredContent.message); this.name = 'SpendBlockedError'; this.result = result }
}

/** 这次插件工具调用要不要被付费闸门拦：插件声明了 spends 覆盖这个工具、且现在没有授权窗口 */
export function paymentBlockFor(info: Pick<PluginInfo, 'spends'>, toolName: string, caller?: SpendCaller): ReturnType<typeof paymentRequiredResult> | null {
  if (!toolSpends(info.spends, toolName)) return null
  return spendActive(caller) ? null : paymentRequiredResult(caller)
}
