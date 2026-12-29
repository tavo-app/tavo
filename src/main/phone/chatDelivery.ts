// Body-first extensions. Neither a wait nor a receipt acknowledges a write, drafts, or a notification.
import { headCut } from '../../shared/textCut.ts'
import { MAX_TEXT, type TranscriptEntry } from '../agentChat/transcript.ts'
import { parseTail, type WireTurn } from './chatSync.ts'
import { phoneJson } from './phoneJson.ts'
import { plainLine, type PhoneNotice } from './status.ts'

export const WAIT_BODY_MAX = 32 * 1024
export const READY_BODY_MAX = 48 * 1024
const HINT = { changed: true } as const
const bounded = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max

/** Read-only allowlist; only a current-generation active base is eligible. Never copy arbitrary args. */
export function waitReadArgs(a: Record<string, unknown>, sessionId: string, ownsCursor: boolean, acceptsBase: boolean): Record<string, unknown> | null {
  if (a.body !== 1 || !sessionId || !ownsCursor || !acceptsBase || !bounded(a.oh, 80)) return null
  const tail = parseTail(a.tail)
  return { since: a.since, oh: a.oh, ...(tail && bounded(tail.id, 256) ? { tail } : {}), ...(bounded(a.ch, 80) ? { ch: a.ch } : {}), watch: 1 }
}

type WatchedPage = { v: 2; ver: number; wake: string; wakeBody?: 1; turns: WireTurn[]; returned?: never }
export function changedReply(page: unknown, since: number): { changed: true; chat?: WatchedPage } {
  if (!page || typeof page !== 'object') return HINT
  const p = page as Partial<WatchedPage>
  if (p.v !== 2 || typeof p.ver !== 'number' || !Number.isSafeInteger(p.ver) || p.ver < since || !p.wake || !Array.isArray(p.turns) || 'returned' in p) return HINT
  const body = { changed: true as const, chat: p as WatchedPage }
  return Buffer.byteLength(phoneJson(body), 'utf8') <= WAIT_BODY_MAX ? body : HINT
}

export interface ReadyReply { key: string; sessionId: string; text: string }
type ReplySource = { busy: boolean; completedSeq: number | undefined; turns: readonly { seq?: number; role: string; text: string; failure?: unknown; compact?: unknown; team?: unknown }[]; transcript: readonly TranscriptEntry[] }
const needsReceipt = (n: PhoneNotice) => n.kind === 'done' && n.sessionKind === 'agent'
const seenReplyKeys = (a: Record<string, unknown>) =>
  new Set(Array.isArray(a.seenReplies) ? a.seenReplies.slice(0, 24).filter(k => bounded(k, 256)) : [])

/** Opt-in clients may hold a done notice while waiting for its text. Only a later confirmation suppresses system fallback. */
export function statusDeliveredKeys(a: Record<string, unknown>, notices: readonly PhoneNotice[]): string[] {
  if (a.replyReceipts !== 1) return notices.map(n => n.key)
  const confirmed = seenReplyKeys(a)
  return notices.filter(n => !needsReceipt(n) || confirmed.has(n.key)).map(n => n.key)
}

/** A receipt is of the same authenticated status response, not a guess from its clipped banner preview.
 * Need a finalized transcript entry of this completion and the corresponding full mobile-visible turn.
 * The client can open this actual text while offline; no cards, drafts, or history are persisted by this feature. */
export function readyReplyOf(a: Record<string, unknown>, notices: readonly PhoneNotice[], source: (sid: string) => ReplySource | null): ReadyReply | null {
  if (a.replyReceipts !== 1) return null
  const seen = seenReplyKeys(a)
  const candidates = notices.filter(n => needsReceipt(n) && n.at > 0 && !seen.has(n.key) && n.sessionId !== a.visibleSession)
  for (const n of candidates.sort((x, y) => y.at - x.at).slice(0, 3)) {
    const s = source(n.sessionId)
    if (!s || s.busy || s.completedSeq === undefined) continue
    // Stop at the newest user turn: an earlier reply cannot justify another round's completion.
    const final = [...s.transcript].reverse().find(t => t.role === 'user' || (t.role === 'assistant' && !t.card && t.text.trim()))
    const turn = [...s.turns].reverse().find(t => t.role === 'user' || (t.role === 'assistant' && !t.failure && !t.compact && !t.team && t.text.trim()))
    if (!final || final.role !== 'assistant' || final.at <= 0 || final.at > n.at || !turn || turn.role !== 'assistant' || turn.seq !== s.completedSeq) continue
    const text = turn.text.trim()
    // The transcript projection clips long text and appends a localized “more” line. Compare its exact original prefix.
    const same = text.length <= MAX_TEXT ? final.text === text : final.text.startsWith(headCut(text, MAX_TEXT) + '\n')
    if (!same || plainLine(final.text) !== n.body) continue
    const receipt: ReadyReply = { key: n.key, sessionId: n.sessionId, text }
    if (Buffer.byteLength(phoneJson(receipt), 'utf8') <= READY_BODY_MAX) return receipt
  }
  return null
}
