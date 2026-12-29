import { cleanText } from './roomCards.ts'
import { stripMarkersDeep } from './roomTasks.ts'
import type { RoomRefusal } from './roomAgent.ts'
export interface ReviewEvidenceRef { from: 'delivery' | 'brief'; index: number }
export interface ReviewDraftInput {
  readReceipt: string; verdict: 'accept' | 'changes' | 'uncertain'; summary: string
  changes?: string[]; rejectReason?: string; evidenceRefs?: ReviewEvidenceRef[]
}
/** Display-only projection. No receipts, scope authority, delivery identity or source hashes. */
export interface ReviewDraftView {
  draftId: string; verdict: ReviewDraftInput['verdict']; summary: string; changes?: string[]
  rejectReason?: string; evidenceRefs?: ReviewEvidenceRef[]
  truncated: boolean; newActivity: boolean; createdAt: number; status: 'ready' | 'offline' | 'stale' | 'discarded'
}
export interface ReviewDraftSnapshot { revision: number; drafts: readonly ReviewDraftView[] }
export type ReviewDraftResult = { ok: true; draftId: string } | RoomRefusal
export type ReviewDraftOpenIntent = { draftId: string; spaceId: string; taskId: string; round: number; rejectReason?: string }
export type ReviewDraftActionResult = { ok: true; draftId: string; openIntent?: ReviewDraftOpenIntent } | RoomRefusal
/** Human-only controlled locator, produced from main's current visible canonical ref.
 * C2 consumes cardTarget ONLY via existing focusTeamCard; no body or model locator input. */
export type ReviewEvidenceResult = { ok: true; cardTarget?: { kind: 'card'; spaceId: string; cardId: string } } | RoomRefusal
const no = (error: RoomRefusal['error']): RoomRefusal => ({ ok: false, error })
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const only = (x: object, keys: string[]) => Reflect.ownKeys(x).every(k => typeof k === 'string' && keys.includes(k))
class Limit extends Error {}
class Input extends Error {}
function text(x: unknown, max: number, required = false): string {
  if (typeof x !== 'string') throw new Input()
  if (x.length > 16384) throw new Limit()
  // Use the existing fixed-point text/marker pipeline, never normalize an unbounded input.
  // The 16-iteration cap only bounds convergence to cleanText+stripMarkersDeep's fixed point;
  // stripMarkersDeep itself loops unconditionally to its own fixed point (roomTasks.ts), so each
  // iteration here already ends marker-free regardless of this cap. Marker-safety comes from
  // stripMarkersDeep's convergence, not from this number — do not shrink it or reorder the steps.
  let s = x
  for (let i = 0; i < 16; i++) { const next = stripMarkersDeep(cleanText(s) ?? ''); if (next === s) break; s = next }
  if (Array.from(s).length > max) throw new Limit()
  if (required && !s.trim()) throw new Input()
  return s
}
export function reviewDraftDisplayBytes(view: ReviewDraftView): number { return new TextEncoder().encode(JSON.stringify(view)).byteLength }
export function parseReviewDraft(v: unknown): { ok: true; input: ReviewDraftInput } | RoomRefusal {
  if (!object(v) || !only(v, ['readReceipt', 'verdict', 'summary', 'changes', 'rejectReason', 'evidenceRefs'])) return no('bad-input')
  if (typeof v.readReceipt !== 'string' || !/^[a-f0-9]{64}$/.test(v.readReceipt) || !['accept', 'changes', 'uncertain'].includes(v.verdict as string)) return no('bad-input')
  try {
    const input: ReviewDraftInput = { readReceipt: v.readReceipt, verdict: v.verdict as ReviewDraftInput['verdict'], summary: text(v.summary, 2000, true) }
    if (v.changes !== undefined) {
      if (!Array.isArray(v.changes)) return no('bad-input')
      if (v.changes.length > 10) return no('too-large')
      input.changes = v.changes.map(x => text(x, 500))
    }
    if (v.rejectReason !== undefined) input.rejectReason = text(v.rejectReason, 200)
    if (v.evidenceRefs !== undefined) {
      if (!Array.isArray(v.evidenceRefs)) return no('bad-input')
      if (v.evidenceRefs.length > 10) return no('too-large')
      input.evidenceRefs = []
      for (const r of v.evidenceRefs) {
        if (!object(r) || !only(r, ['from', 'index']) || (r.from !== 'delivery' && r.from !== 'brief') || !Number.isInteger(r.index) || (r.index as number) < 0 || (r.index as number) > 9) return no('bad-input')
        input.evidenceRefs.push({ from: r.from, index: r.index as number })
      }
    }
    const { readReceipt: _receipt, ...display } = input
    // Reserve the maximum actual generated id/timestamp and flags; the store rechecks its exact view.
    if (reviewDraftDisplayBytes({ ...display, draftId: 'x'.repeat(64), createdAt: Number.MAX_SAFE_INTEGER, status: 'offline', truncated: false, newActivity: false }) > 16384) return no('too-large')
    return { ok: true, input }
  } catch (e) { return no(e instanceof Limit ? 'too-large' : 'bad-input') }
}

/** Full snapshots are monotonic; a partial gap never advances the accepted revision. */
export function isReviewDraftRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
export function mergeReviewDraftSnapshot(current: ReviewDraftSnapshot | undefined, incoming: ReviewDraftSnapshot): ReviewDraftSnapshot | undefined {
  if (!isReviewDraftRevision(incoming.revision)) return current
  return !current || incoming.revision > current.revision ? incoming : current
}
export type ReviewDraftEvent = { k: 'room.review-draft.show'; revision: number; draft: ReviewDraftView; evictedId?: string }
  | { k: 'room.review-draft.status'; revision: number; draftId: string; status: ReviewDraftView['status'] }
export function isReviewDraftEvent(e: { k: string }): e is ReviewDraftEvent {
  return e.k === 'room.review-draft.show' || e.k === 'room.review-draft.status'
}
export function reviewDraftEventNeedsRefresh(current: ReviewDraftSnapshot | undefined, event: ReviewDraftEvent): boolean {
  if (!isReviewDraftRevision(event.revision) || event.revision === 0) return true
  if (event.revision <= (current?.revision ?? 0)) return false
  return event.revision !== (current?.revision ?? 0) + 1 || (event.k === 'room.review-draft.status' && !current?.drafts.some(d => d.draftId === event.draftId))
}
export function reduceReviewDraftEvent(current: ReviewDraftSnapshot | undefined, event: ReviewDraftEvent): ReviewDraftSnapshot | undefined {
  if (event.revision <= (current?.revision ?? 0) || reviewDraftEventNeedsRefresh(current, event)) return current
  const drafts = current?.drafts ?? []
  return mergeReviewDraftSnapshot(current, { revision: event.revision, drafts: event.k === 'room.review-draft.show'
    ? [...drafts.filter(d => d.draftId !== event.draft.draftId && d.draftId !== event.evictedId), event.draft]
    : event.status === 'discarded' ? drafts.filter(d => d.draftId !== event.draftId)
    : drafts.map(d => d.draftId === event.draftId ? { ...d, status: event.status } : d) })
}
