import crypto from 'node:crypto'
import type { ScopeStamp, HostScopeStamp, RoomRefusal, BoundTaskBase, BoundTaskComment } from '../../shared/roomAgent.ts'
import type { ReviewIdentity } from '../../shared/roomTasks.ts'

/** Main-only, filtered and normalized *full* base, not the budgeted prefix. Current comments are
 * unwindowed; only readCommentIds are signed. No renderer source or whole task/rev hashing. */
export interface ReadSource {
  base: BoundTaskBase
  reviewIdentity: ReviewIdentity | null
  comments: BoundTaskComment[]
  readCommentIds: string[]
  allCommentIds: string[]
  truncated: boolean
  asOfRev: number
}
/** Main-only result, NOT a tool payload. C retains sourceSnapshot from this successful
 * check; it must never return/spread SHA snapshots into model/renderer results. */
export type ReceiptResult = { ok: true; truncated: boolean; newActivity: boolean; asOfRev: number; sourceSnapshot: ReadSourceSnapshot } | RoomRefusal
const stale = (): RoomRefusal => ({ ok: false, error: 'stale' })
const hash = (value: unknown): string => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')
function scopeData(s: ScopeStamp) {
  return [s.senderId, s.agentLeafId, s.agentNodeId ?? null, s.paneEpoch, s.scopeGeneration, s.roomGeneration, s.sessionId, s.sessionEpoch, s.kind, s.spaceId, s.taskId, s.localActor]
}
export const sameReadScope = (a: ScopeStamp, b: ScopeStamp): boolean => JSON.stringify(scopeData(a)) === JSON.stringify(scopeData(b))
function baseFingerprint(s: ReadSource): string {
  const b = s.base, d = b.delivery
  return hash([b.id, b.title, b.brief, !!b.briefRedacted, b.due ?? null, b.refs, b.project ?? null,
    b.state, b.round, b.assigner, b.assignee, s.reviewIdentity,
    d ? [d.by, d.at, d.round, d.summary, d.refs, d.git ?? null, !!d.redacted] : null])
}
function commentFingerprint(c: BoundTaskComment): string {
  // Display names and confirm are intentionally absent. Full content, not a clipped prefix.
  return hash([c.id, c.by, c.at, c.text, !!c.ask, c.round ?? null, c.editedAt ?? null,
    !!c.withdrawn, !!c.redacted, c.anchor ?? null, c.via ?? null, c.batch ?? null])
}
export interface ReadSourceSnapshot {
  readonly base: string
  readonly comments: ReadonlyArray<readonly [string, string]>
  readonly knownCommentIds: readonly string[]
  readonly truncated: boolean
}
/** Shared main-only source identity for receipts and later draft adoption. No TTL or scope
 * authorization lives here: a consumer must independently resolve/recheck its own scope. */
export function snapshotReadSource(source: ReadSource): ReadSourceSnapshot {
  const byId = new Map(source.comments.map(c => [c.id, c]))
  const comments = source.readCommentIds.map(id => {
    const c = byId.get(id); if (!c) throw new Error('Incomplete read source')
    return Object.freeze([id, commentFingerprint(c)] as const)
  })
  return Object.freeze({ base: baseFingerprint(source), comments: Object.freeze(comments), knownCommentIds: Object.freeze([...source.allCommentIds]), truncated: source.truncated })
}
export function compareReadSource(snapshot: ReadSourceSnapshot, current: ReadSource): { matches: boolean; newActivity: boolean; truncated: boolean } {
  const byId = new Map(current.comments.map(c => [c.id, c]))
  const matches = snapshot.base === baseFingerprint(current) && snapshot.comments.every(([id, fingerprint]) => { const c = byId.get(id); return !!c && commentFingerprint(c) === fingerprint })
  const known = new Set(snapshot.knownCommentIds)
  return { matches, newActivity: current.allCommentIds.some(id => !known.has(id)), truncated: snapshot.truncated }
}
/** Receipt-local conservative elapsed clock; not a global clock or wall timestamp.
 * Sum max(monotonic delta, wall delta, 0) between samples: wall rollback never subtracts
 * lifetime, and ordinary wall progress covers suspend even if monotonic pauses on that OS.
 * Wall jumps/oscillation may expire early (safe); hidden manipulated wall intervals are not
 * reconstructable. Invalid samples or a monotonic regression propagate NaN to fail closed. */
export function createReceiptClock(deps: { monotonicNow: () => number; wallNow: () => number }): () => number {
  let monotonic = deps.monotonicNow(), wall = deps.wallNow(), elapsed = 0
  return () => {
    const nextMonotonic = deps.monotonicNow(), nextWall = deps.wallNow()
    const valid = Number.isFinite(monotonic) && Number.isFinite(wall) && Number.isFinite(nextMonotonic) && Number.isFinite(nextWall) && nextMonotonic >= monotonic
    const step = Math.max(nextMonotonic - monotonic, nextWall - wall, 0)
    monotonic = nextMonotonic; wall = nextWall
    if (!valid) return NaN
    elapsed += step
    return elapsed
  }
}
type Record = { scope: ScopeStamp; issuedAt: number; source: ReadSourceSnapshot }
/** Volatile consistency registry, never an authority or a locator. Callers resolve scope BEFORE
 * check. now() is finite monotonic elapsed milliseconds (production: createReceiptClock conservatively
 * combines Node performance.now and wall elapsed),
 * sampled once per issue/check; timestamps are never renewed. An observed injected-clock
 * regression invalidates all existing receipts, then permits a fresh clock era. This fallback
 * detects observed regressions only, not elapsed time from an arbitrary non-monotonic clock.
 * An opaque result may be recorded by CLI logs; the registry itself is never persisted. */
export function createReadReceipts(deps: { now: () => number; random: () => string }) {
  const records = new Map<string, Record>()
  let observedAt: number | undefined
  function prune(): number {
    const now = deps.now()
    if (!Number.isFinite(now) || (observedAt !== undefined && now < observedAt)) records.clear()
    observedAt = Number.isFinite(now) ? now : undefined
    for (const [id, r] of records) if (now - r.issuedAt >= 300_000) records.delete(id)
    return now
  }
  function dropSession(sessionId: string): void { for (const [id, r] of records) if (r.scope.sessionId === sessionId) records.delete(id) }
  function dropScope(scope: HostScopeStamp): void {
    for (const [id, r] of records) if (r.scope.senderId === scope.senderId && r.scope.agentLeafId === scope.agentLeafId && r.scope.paneEpoch === scope.paneEpoch && r.scope.scopeGeneration === scope.scopeGeneration) records.delete(id)
  }
  function dropWindow(senderId: number): void { for (const [id, r] of records) if (r.scope.senderId === senderId) records.delete(id) }
  function issue(scope: ScopeStamp, source: ReadSource): string {
    const issuedAt = prune()
    if (!Number.isFinite(issuedAt)) throw new Error('Invalid receipt clock')
    let id = ''
    for (let i = 0; i < 4; i++) { const next = deps.random(); if (!/^[a-f0-9]{64}$/.test(next)) throw new Error('Invalid receipt entropy'); if (!records.has(next)) { id = next; break } }
    if (!id) throw new Error('Duplicate receipt entropy')
    // Snapshot scalars + fingerprints, never caller-owned mutable objects or task bodies.
    const captured: ScopeStamp = { senderId: scope.senderId, agentLeafId: scope.agentLeafId, ...(scope.agentNodeId !== undefined ? { agentNodeId: scope.agentNodeId } : {}), paneEpoch: scope.paneEpoch, scopeGeneration: scope.scopeGeneration, roomGeneration: scope.roomGeneration, sessionId: scope.sessionId, sessionEpoch: scope.sessionEpoch, kind: scope.kind, spaceId: scope.spaceId, taskId: scope.taskId, localActor: scope.localActor }
    records.set(id, { scope: captured, issuedAt, source: snapshotReadSource(source) })
    const sessionIds = [...records].filter(([, r]) => r.scope.sessionId === captured.sessionId).map(([id]) => id)
    while (sessionIds.length > 8) records.delete(sessionIds.shift()!)
    while (records.size > 256) records.delete(records.keys().next().value!)
    return id
  }
  function check(receipt: string, scope: ScopeStamp, current: ReadSource): ReceiptResult {
    if (!Number.isFinite(prune())) return stale()
    if (typeof receipt !== 'string' || !/^[a-f0-9]{64}$/.test(receipt)) return stale()
    const r = records.get(receipt)
    if (!r || !sameReadScope(r.scope, scope)) return stale()
    const comparison = compareReadSource(r.source, current)
    if (!comparison.matches) return stale()
    records.delete(receipt); records.set(receipt, r) // LRU touch, NOT TTL renewal.
    return { ok: true, truncated: comparison.truncated, newActivity: comparison.newActivity, asOfRev: current.asOfRev, sourceSnapshot: r.source }
  }
  return { issue, check, dropSession, dropScope, dropWindow, dropAll: (): void => records.clear() }
}
