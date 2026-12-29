// 对话征询卡的网关侧（2026-10-14，一期）。协议与校验在 shared/chatCard.ts；本文件只管：
//   · 收到 card_* 工具调用 → 校验 → 补 id / 状态 → 经会话层推 `card.show` 给对话 → 把「已摆出」回给 AI
//   · 同一条对话里新摆一张征询卡，旧的待回应卡过期（`card.status expired`）——用户已经往前走了，旧卡不该再能点
//
// 为什么在主进程而不是 mcpHandler（渲染层）：卡片要进**对话的事件流**（reducer 在 AgentChatView 里吃 agentChat:event），
// 渲染层的 mcpHandler 够不着它；主进程有会话 id，经会话层 emitEvent 推最直接。mcpBridge.invokeRenderer 里的主进程直处理分支是同样的先例。
// 不依赖三家 CLI 的事件流：omp 的工具开始事件里认不出工具名，卡片从这里发起三家才一致。
import { randomUUID } from 'node:crypto'
import type { ChatEvent } from '../shared/agentChat.ts'
import { validateCardInput, cardToolResult, cardKindOfTool, CARD_INTERACTIVE, type ChatCard, type CardSpec, type CardBrand } from '../shared/chatCard.ts'
import { resolveCardFiles } from './cardFiles.ts'
import { markAwaitingCard, clearAwaitingCard, isUnattendedSession } from './cardPause.ts'
import { chatCardsEnabled, CARD_DISABLED_REFUSAL } from './chatCardPolicy.ts'

export interface CardCallCtx {
  agentSessionId?: string; teamRole?: string; project?: string
  /** 这条对话的工作目录（`files` 里的相对路径按它解析，见 cardFiles.ts）。mcpBridge 从会话表取；取不到就只认绝对路径 */
  cwd?: string
}

const teamExplicit = new Set<string>()
export function setTeamExplicit(sessionId: string, on: boolean): void { if (on) teamExplicit.add(sessionId); else teamExplicit.delete(sessionId) }
function teamCardRefusal(ctx: CardCallCtx): string | null {
  const sid = ctx.agentSessionId
  if (sid && teamExplicit.has(sid)) return null
  return '协作建议卡不能由你主动摆，不要主动提议协作；按单会话把事做完。用户口头说想让几位专家一起做时，告诉用户：协作从项目 Bot 发起，在 Bot 对话的输入框里打「/」选「协作」。' // i18n-allow: 工具返回给 AI 的话
}
export type CardCallResult = { ok: true; data: unknown } | { ok: false; error: string }

/** 会话层注册：把事件推给这条会话的界面；会话不存在返回 false */
type CardEmitter = (sessionId: string, e: ChatEvent) => boolean
let emitter: CardEmitter | null = null
export function setCardEmitter(fn: CardEmitter | null): void { emitter = fn }

/** 每条对话里还在等回应的征询卡 id（新卡摆出时旧的过期；会话没了就清） */
const pendingBySession = new Map<string, string[]>()
/** 还在等回应的那张卡的内容快照（协作面板 P2 T23）：团队成员的卡要浮到「协作」页与看板上，那里没有这条对话的事件流，
 *  只能从会话快照里拿（SessionBrief.pendingCard）。和 pendingBySession 同生同灭 */
const pendingCardSnap = new Map<string, ChatCard>()
export function pendingCardOf(sessionId: string): ChatCard | undefined { return pendingCardSnap.get(sessionId) }

/** 用户点卡回应了（消息带回应标记、被会话接收）：这张卡不再是「等回应」。
 *  原来只有直接打字或摆新卡才清 —— 点卡回应后 hasPendingCard 一直为真：成员的「等你」不灭、收件箱以为还有待答卡投不进去（P2 真机前自查发现） */
export function settleAnsweredCard(sessionId: string, cardId: string): void {
  const pending = pendingBySession.get(sessionId)
  if (!pending?.includes(cardId)) return
  const rest = pending.filter((id) => id !== cardId)
  if (rest.length) pendingBySession.set(sessionId, rest); else pendingBySession.delete(sessionId)
  if (pendingCardSnap.get(sessionId)?.id === cardId) pendingCardSnap.delete(sessionId)
}
/** 卡上带插件的选项（spec 6.6）：用户回应时据此算「已拒绝」的插件。按 cardId 记；卡过期 / 会话关掉时清 */
const attachOptionsByCard = new Map<string, { sessionId: string; options: { id: string; pluginId?: string }[] }>()
export function forgetCardSession(sessionId: string): void {
  pendingBySession.delete(sessionId); pendingCardSnap.delete(sessionId); clearAwaitingCard(sessionId)
  teamExplicit.delete(sessionId)
  for (const [k, v] of attachOptionsByCard) if (v.sessionId === sessionId) attachOptionsByCard.delete(k)
}

/** 用户对一张卡的回应里，哪些插件算「本对话已拒绝」：选了「不用插件」（没选任何带插件的选项）或取消 → 卡上所有插件；选了某个插件 → 没有。
 *  按 cardId 取走记录（一张卡只算一次）；不是带插件的卡 / 记录已清 → 空。由 session.ts 的 deliverMessage 调用，结果记进会话记录（只在内存）。 */
export function declinedPluginsFromReply(cardId: string, status: 'answered' | 'cancelled', answer: unknown): string[] {
  const entry = attachOptionsByCard.get(cardId)
  if (!entry) return []
  attachOptionsByCard.delete(cardId)
  const all = entry.options.map((o) => o.pluginId).filter((x): x is string => !!x)
  if (status === 'cancelled') return all
  const ids = (answer as { ids?: unknown } | undefined)?.ids
  const picked = Array.isArray(ids) ? entry.options.filter((o) => ids.includes(o.id)) : []
  return picked.some((o) => o.pluginId) ? [] : all
}

/** 这条对话还有**正等你处理**的征询卡吗（「等你」、会话预算不收进程 2026-10-20 档位 P3、团队消息收件箱让路）。
 *  只读 */
export function hasPendingCard(sessionId: string): boolean {
  return (pendingBySession.get(sessionId) ?? []).length > 0
}

/** 待回应的卡被作废（被新卡顶掉 / 整条对话的待答卡过期）时通知一声：对方（ACP agent）问的卡有请求在等回应，作废了要按取消交还（session.ts，P2f） */
const expiredListeners = new Set<(sessionId: string, cardId: string) => void>()
export function onCardExpired(fn: (sessionId: string, cardId: string) => void): () => void {
  expiredListeners.add(fn)
  return () => { expiredListeners.delete(fn) }
}
function noteExpired(sessionId: string, cardId: string): void {
  for (const fn of expiredListeners) try { fn(sessionId, cardId) } catch { /* 监听方出错不影响摆卡 */ }
}

/** 这条对话里待回应的卡全部过期：推 card.status expired、清 pending 记录。「等卡中」登记由调用方清（clearAwaitingCard）。 */
export function expirePendingCards(sessionId: string): void {
  const pending = pendingBySession.get(sessionId)
  if (!pending) return
  pendingBySession.delete(sessionId)
  pendingCardSnap.delete(sessionId)
  for (const cardId of pending) { attachOptionsByCard.delete(cardId); emitter?.(sessionId, { k: 'card.status', cardId, status: 'expired' }); noteExpired(sessionId, cardId) }
}

export function skipPendingCards(sessionId: string): number {
  const n = pendingBySession.get(sessionId)?.length ?? 0
  if (n) expirePendingCards(sessionId)
  return n
}

export function handleCardTool(tool: string, args: unknown, ctx: CardCallCtx, now: () => number = Date.now): CardCallResult {
  const sessionId = ctx.agentSessionId
  // 终端里手敲的 CLI 不摆卡：没有对话界面。
  // 团队成员 P2 起可以摆（D5：成员的征询卡浮到「协作」页与看板上，用户在那里直接点选）—— 只暂停成员自己这一轮，编排者不受影响。
  // 例外：协作建议卡只给用户主动 /协作 的那一轮（teamCardRefusal）；带花钱信息的确认卡不给成员（花钱的事由编排者问用户）
  if (!sessionId) return { ok: false, error: '卡片只能摆在 TAVO 的 AI 对话里（当前调用不是从对话来的）。' } // i18n-allow: 工具返回给 AI 的话
  const kind = cardKindOfTool(tool)
  if (kind && CARD_INTERACTIVE[kind] && !chatCardsEnabled()) return { ok: false, error: CARD_DISABLED_REFUSAL }
  if (cardKindOfTool(tool) === 'team') {
    if (ctx.teamRole) return { ok: false, error: '你是团队成员，不能再提议拉团队：需要更多人手就用 team_report（type: ask）告诉上级。' } // i18n-allow: 工具返回给 AI 的话
    const no = teamCardRefusal(ctx); if (no) return { ok: false, error: no }
  }
  const checked = validateCardInput(tool, args)
  if (!checked.ok) return { ok: false, error: `卡片没摆出：${checked.error}。改正后重新调用。` } // i18n-allow: 工具返回给 AI 的话
  if (ctx.teamRole && checked.value.kind === 'confirm' && checked.value.body.pay) return { ok: false, error: '团队成员不能摆花钱的确认卡：用 team_report（type: ask）问你的上级，由它问用户。' } // i18n-allow: 工具返回给 AI 的话
  // files（2026-11-19）：相对路径按对话工作目录解析成绝对路径、核对文件真在 / 不在敏感位置；不对就把原因回给 AI 让它改了重调（不悄悄丢掉那一项）
  let spec: CardSpec = checked.value
  if (spec.files?.length) {
    const resolved = resolveCardFiles(spec.files, ctx.cwd)
    if (!resolved.ok) return { ok: false, error: `卡片没摆出：${resolved.error}。改正后重新调用。` } // i18n-allow: 工具返回给 AI 的话
    spec = { ...spec, files: resolved.value } as CardSpec
  }
  const shown = publishCard(sessionId, spec, undefined, now)
  return shown.ok ? { ok: true, data: cardToolResult(shown.card) } : shown
}

/** 把校验过的卡摆进某条对话；宿主工具与插件结果两条路共用。brand 只由宿主填（插件调用时 = 该插件）。 */
export function publishCard(sessionId: string, spec: CardSpec, brand?: CardBrand, now: () => number = Date.now, opts?: { returned?: true }): { ok: true; card: ChatCard } | { ok: false; error: string } {
  const interactive = CARD_INTERACTIVE[spec.kind]
  // 宿主 card_* 与插件结果卡都在同一处拦；必须先于 card.show / pending / 暂停登记，不能只在界面隐藏。
  if (interactive && !chatCardsEnabled()) return { ok: false, error: CARD_DISABLED_REFUSAL }
  if (interactive && isUnattendedSession(sessionId)) return { ok: false, error: '定时任务里没有人能回应征询卡，不要摆卡；按任务说明自己决定，需要用户确认的事项写进结果里。' } // i18n-allow: 工具返回给 AI 的话
  const card = { ...spec, id: 'c' + randomUUID().replace(/-/g, '').slice(0, 7), status: interactive ? 'pending' : 'shown', at: now(), ...(brand ? { brand } : {}), ...(opts?.returned ? { returned: true } : {}) } as ChatCard
  if (!emitter) return { ok: false, error: '对话界面还没就绪，稍后再试。' } // i18n-allow: 工具返回给 AI 的话
  if (!emitter(sessionId, { k: 'card.show', card })) return { ok: false, error: '找不到这条对话（可能已经关闭）。' } // i18n-allow: 工具返回给 AI 的话
  if (interactive) {
    for (const old of pendingBySession.get(sessionId) ?? []) { attachOptionsByCard.delete(old); emitter(sessionId, { k: 'card.status', cardId: old, status: 'expired' }); noteExpired(sessionId, old) }
    pendingBySession.set(sessionId, [card.id])
    pendingCardSnap.set(sessionId, card)
    if (spec.kind === 'choose' && spec.body.options.some((o) => o.attachPluginId)) {
      attachOptionsByCard.set(card.id, { sessionId, options: spec.body.options.map((o) => ({ id: o.id, pluginId: o.attachPluginId })) })
    }
    markAwaitingCard(sessionId, card.id)
  }
  return { ok: true, card }
}
