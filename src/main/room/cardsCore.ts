// 房主侧卡片状态机（纯函数）：创建 / 更新 / 撤回 / 增量。房间内容权限的核心，所以：
// - 不依赖 electron / fs / 时钟（now 与随机 id 全由调用方传入）；
// - 每个函数不改入参，返回新 state；
// - 身份（Actor）由调用方按令牌决定，**绝不信任载荷里的作者字段**。
import { capItemsBySize } from './capBySize.ts'
import {
  CARD_LIMITS, HOST_AUTHOR_ID, cpLen, textLimit,
  type Card, type CardError, type CardInput, type CardPatch
} from '../../shared/roomCards.ts'

export interface CardsState {
  rev: number
  /** 墓碑被挤掉后，早于它的 since 无法增量，必须 reset 全量 */
  floor: number
  cards: Card[]
  removed: Array<{ id: string; rev: number }>
  /** 创建请求去重表（不落盘）：key = authorId:nonce */
  seen: Array<{ key: string; at: number; id: string }>
}
export interface Actor { id: string; name: string; role: 'host' | 'collab' | 'viewer' }
export type CardResult = { ok: true; state: CardsState; card?: Card } | { ok: false; error: CardError }

export const emptyCards = (): CardsState => ({ rev: 0, floor: 0, cards: [], removed: [], seen: [] })
const fail = (error: CardError): CardResult => ({ ok: false, error })
const canWrite = (a: Actor): boolean => a.role === 'host' || a.role === 'collab'
const authorIdOf = (a: Actor): string => (a.role === 'host' ? HOST_AUTHOR_ID : a.id)

export function createCard(
  s: CardsState, a: Actor, input: CardInput, now: number, mint: { id: string; nonce?: string }, closed: boolean
): CardResult {
  if (closed) return fail('closed')
  if (!canWrite(a)) return fail('forbidden')
  const authorId = authorIdOf(a)
  const seen = s.seen.filter((x) => now - x.at <= CARD_LIMITS.dedupeMs)
  if (mint.nonce) {
    const dup = seen.find((x) => x.key === `${authorId}:${mint.nonce}`)
    const card = dup && s.cards.find((c) => c.id === dup.id)
    if (card) return { ok: true, state: { ...s, seen }, card }
  }
  if (s.cards.length >= CARD_LIMITS.roomMax || s.cards.filter((c) => c.authorId === authorId).length >= CARD_LIMITS.perAuthorMax) return fail('limit')
  const rev = s.rev + 1
  const card: Card = {
    id: mint.id, kind: input.kind, authorId, authorName: a.name, title: input.title, text: input.text,
    ...(input.project ? { project: input.project } : {}), createdAt: now, updatedAt: now, rev
  }
  const nextSeen = mint.nonce ? [...seen, { key: `${authorId}:${mint.nonce}`, at: now, id: card.id }] : seen
  return { ok: true, state: { ...s, rev, cards: [...s.cards, card], seen: nextSeen }, card }
}

export function updateCard(s: CardsState, a: Actor, id: string, patch: CardPatch, now: number, closed: boolean): CardResult {
  if (closed) return fail('closed')
  const cur = s.cards.find((c) => c.id === id)
  if (!cur) return fail('not-found')
  // 只能改自己的；房主也不能改别人的；被降成 viewer 的作者只读
  if (!canWrite(a) || cur.authorId !== authorIdOf(a)) return fail('forbidden')
  const title = patch.title ?? cur.title
  const text = patch.text ?? cur.text
  if (cpLen(title) > CARD_LIMITS.title || cpLen(text) > textLimit(cur.kind)) return fail('too-long')
  if (cur.kind !== 'project' && text === '') return fail('bad-input')
  const rev = s.rev + 1
  const card: Card = { ...cur, title, text, updatedAt: now, rev }
  return { ok: true, state: { ...s, rev, cards: s.cards.map((c) => (c === cur ? card : c)) }, card }
}

export function removeCard(s: CardsState, a: Actor, id: string, now: number, closed: boolean): CardResult {
  void now
  if (closed) return fail('closed')
  const cur = s.cards.find((c) => c.id === id)
  if (!cur) return fail('not-found')
  const isHost = a.role === 'host'
  if (!isHost && (!canWrite(a) || cur.authorId !== a.id)) return fail('forbidden')
  const rev = s.rev + 1
  let removed = [...s.removed, { id, rev }]
  let floor = s.floor
  if (removed.length > CARD_LIMITS.tombstones) {
    const drop = removed.slice(0, removed.length - CARD_LIMITS.tombstones)
    floor = Math.max(floor, drop[drop.length - 1].rev)
    removed = removed.slice(drop.length)
  }
  return { ok: true, state: { ...s, rev, floor, cards: s.cards.filter((c) => c !== cur), removed } }
}

/** since 为 null / ≤0 / 超前 / 早于 floor → reset 全量；否则只给 rev>since 的卡片与墓碑 */
export function cardsSince(s: CardsState, since: number | null): { rev: number; reset: boolean; cards: Card[]; removed: string[] } {
  if (since === null || since <= 0 || since > s.rev || since < s.floor) return { rev: s.rev, reset: true, cards: s.cards, removed: [] }
  return { rev: s.rev, reset: false, cards: s.cards.filter((c) => c.rev > since), removed: s.removed.filter((r) => r.rev > since).map((r) => r.id) }
}

/** 响应体大小封顶：最近更新的优先保留，结果保持原顺序 */
export function capBySize(cards: Card[], maxBytes: number): { cards: Card[]; truncated: boolean } {
  const r = capItemsBySize(cards, maxBytes)
  return { cards: r.truncated ? r.items : cards, truncated: r.truncated }
}

export const toDisk = (s: CardsState): { version: 1; rev: number; floor: number; cards: Card[]; removed: Array<{ id: string; rev: number }> } =>
  ({ version: 1, rev: s.rev, floor: s.floor, cards: s.cards, removed: s.removed })
