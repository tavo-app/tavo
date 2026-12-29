import type { HostScopeStamp, ScopeStamp, SessionRoomIdentity, PaneRef, ResolvedScope, ResolvedHostScope, RoomRefusal } from '../../shared/roomAgent.ts'
import { canGoReview, taskPerms, type Task, type TaskMe, type ReviewIdentity } from '../../shared/roomTasks.ts'
import { currentReviewIdentity } from '../../shared/roomTasksV3.ts'
import { parseReviewDraft, reviewDraftDisplayBytes, type ReviewDraftView, type ReviewDraftSnapshot, type ReviewDraftResult, type ReviewDraftActionResult, type ReviewEvidenceRef, type ReviewEvidenceResult } from '../../shared/roomReviewDraft.ts'
import type { TrustedContext, ScopeRetirement } from './agentScope.ts'
import { compareReadSource, sameReadScope, type ReadSource, type ReadSourceSnapshot, type ReceiptResult } from './readReceipts.ts'
export type ReviewAdoption = { ok: true; draftId: string; scope: ScopeStamp; expectedReviewIdentity: ReviewIdentity; via: 'agent'; rejectReason?: string }
export type ReviewFacts = { ok: true; task: Task; me: TaskMe; source: ReadSource } | RoomRefusal
export type ReviewDraftChange = { sessionId: string; revision: number; draft: ReviewDraftView; evictedId?: string } | { sessionId: string; revision: number; draftId: string; status: ReviewDraftView['status'] }
interface Deps {
  identity(sessionId: string): SessionRoomIdentity | null
  resolveRoomScope(ctx: TrustedContext, purpose: 'draft'): Promise<ResolvedScope | RoomRefusal>
  resolvePaneScope(senderId: number, pane: PaneRef): Promise<ResolvedHostScope | RoomRefusal>
  checkScope(scope: ScopeStamp): { ok: true } | RoomRefusal
  current(scope: HostScopeStamp): ReviewFacts
  checkBoundReceipt(ctx: TrustedContext, receipt: string): Promise<ReceiptResult>
  openEvidence(scope: HostScopeStamp, ref: ReviewEvidenceRef): Promise<ReviewEvidenceResult>
  random(): string; now(): number
  changed?(event: ReviewDraftChange): void
}
type Record = { scope: ScopeStamp; source: ReadSourceSnapshot; review: ReviewIdentity; view: ReviewDraftView }
const no = (error: RoomRefusal['error']): RoomRefusal => ({ ok: false, error })
const sameIdentity = (a: SessionRoomIdentity | null, b: SessionRoomIdentity): boolean => !!a && a.sessionId === b.sessionId && a.sessionEpoch === b.sessionEpoch && a.senderId === b.senderId && a.agentLeafId === b.agentLeafId && a.agentNodeId === b.agentNodeId
/** Memory-only local suggestions. No TaskMsg, filesystem, card pause, model or queue dependency.
 * Process lease/CLI completion is deliberately NOT draft lifetime. Logical retirement alone drops.
 * No public locator: human actions independently resolve current pane before inspecting source. */
export function createReviewDrafts(deps: Deps) {
  const records = new Map<string, Record>()
  const adoptionPermits = new WeakMap<ReviewAdoption, Record>()
  const revisions = new Map<string, number>()
  const revision = (sid: string): number => { const n = (revisions.get(sid) ?? 0) + 1; revisions.set(sid, n); return n }
  function notify(event: ReviewDraftChange) { try { deps.changed?.(event) } catch { /* Display observers never grant or restore authority. */ } }
  function status(r: Record, next: ReviewDraftView['status']) {
    if (r.view.status === next || r.view.status === 'stale') return
    r.view.status = next
    notify({ sessionId: r.scope.sessionId, revision: revision(r.scope.sessionId), draftId: r.view.draftId, status: next })
  }
  const view = (r: Record): ReviewDraftView => structuredClone(r.view)
  function owned(senderId: number, draftId: string): Record | RoomRefusal {
    const r = records.get(draftId)
    if (!r || r.scope.senderId !== senderId || !sameIdentity(deps.identity(r.scope.sessionId), r.scope)) return no('not-found')
    return r
  }
  function facts(scope: HostScopeStamp): ReviewFacts {
    if (scope.kind !== 'review') return no('forbidden')
    const f = deps.current(scope)
    if (!f.ok) return f
    // Purpose is not an operation permission. Reuse the exact original shared review predicate.
    if (f.task.id !== scope.taskId || f.me.id !== scope.localActor || !canGoReview(f.task, f.me) || !taskPerms(f.task, f.me).reject || !currentReviewIdentity(f.task)) return no('forbidden')
    return f
  }
  function checkReviewDraftScope(scope: ScopeStamp): { ok: true } | RoomRefusal {
    const gate = deps.checkScope(scope); if (!gate.ok) return gate
    const f = facts(scope); return f.ok ? { ok: true } : f
  }
  async function resolveReviewDraftScope(ctx: TrustedContext): Promise<ResolvedScope | RoomRefusal> {
    if (!ctx) return no('not-managed')
    const s = await deps.resolveRoomScope(ctx, 'draft'); if (!s.ok) return s
    const gate = checkReviewDraftScope(s.stamp); return gate.ok ? s : gate
  }
  function checkLocalReviewDraftResult(result: ReviewDraftResult): { ok: true } | RoomRefusal {
    if (!result.ok) return result
    const r = records.get(result.draftId)
    if (!r || r.view.status === 'stale') return no('stale')
    return checkReviewDraftScope(r.scope)
  }
  async function canCreateReviewDraft(ctx: TrustedContext): Promise<boolean> {
    if (!ctx) return false
    const s = await resolveReviewDraftScope(ctx)
    return s.ok && checkReviewDraftScope(s.stamp).ok
  }
  async function createLocalReviewDraft(ctx: TrustedContext, raw: unknown): Promise<ReviewDraftResult> {
    const parsed = parseReviewDraft(raw); if (!parsed.ok) return parsed
    if (!ctx) return no('not-managed')
    const scope = await deps.resolveRoomScope(ctx, 'draft'); if (!scope.ok) return scope
    const f = facts(scope.stamp); if (!f.ok) return f
    // Receipt is consistency only: no lookup by receipt, and B independently resolves again.
    const checked = await deps.checkBoundReceipt(ctx, parsed.input.readReceipt); if (!checked.ok) return checked
    const again = await deps.resolveRoomScope(ctx, 'draft'); if (!again.ok) return again
    if (!sameReadScope(scope.stamp, again.stamp)) return no('stale')
    const gate = deps.checkScope(scope.stamp); if (!gate.ok) return gate
    const current = facts(again.stamp); if (!current.ok) return current
    const compared = compareReadSource(checked.sourceSnapshot, current.source)
    if (!compared.matches) return no('stale')
    for (const ref of parsed.input.evidenceRefs ?? []) {
      const target = ref.from === 'brief' ? current.source.base.refs[ref.index] : current.source.base.delivery?.refs[ref.index]
      if (!target || (target.kind !== 'link' && target.kind !== 'card')) return no('bad-input')
    }
    let draftId = ''
    for (let i = 0; i < 4; i++) { const id = deps.random(); if (!/^[a-zA-Z0-9-]{1,64}$/.test(id)) return no('bad-input'); if (!records.has(id)) { draftId = id; break } }
    if (!draftId) return no('stale')
    const { readReceipt: _receipt, ...body } = parsed.input
    const display: ReviewDraftView = { ...body, draftId, createdAt: deps.now(), truncated: checked.truncated, newActivity: compared.newActivity, status: 'ready' }
    if (!Number.isSafeInteger(display.createdAt) || reviewDraftDisplayBytes(display) > 16384) return no('too-large')
    const review = currentReviewIdentity(current.task)!
    const record: Record = { scope: { ...again.stamp }, source: checked.sourceSnapshot, review: { ...review }, view: display }
    const final = deps.checkScope(scope.stamp); if (!final.ok) return final
    const ids = [...records].filter(([, r]) => r.scope.sessionId === record.scope.sessionId).map(([id]) => id)
    const evictedId = ids.length >= 20 ? ids[0] : undefined
    if (evictedId) records.delete(evictedId) // Revoke BEFORE publishing the replacement or notifying.
    records.set(draftId, record)
    notify({ sessionId: record.scope.sessionId, revision: revision(record.scope.sessionId), draft: view(record), ...(evictedId ? { evictedId } : {}) })
    return { ok: true, draftId }
  }
  /** One synchronous original-source gate for human continuations AND display refresh.
   * No resolver, receipt, messages or new authority; stale is absorbing. */
  function refreshRecord(r: Record): RoomRefusal | undefined {
    if (r.view.status === 'stale') return no('stale')
    const scope = deps.checkScope(r.scope)
    if (!scope.ok) { status(r, scope.error === 'offline' ? 'offline' : 'stale'); return scope }
    const f = facts(r.scope)
    if (!f.ok) { status(r, f.error === 'offline' ? 'offline' : 'stale'); return f }
    if (!compareReadSource(r.source, f.source).matches) { status(r, 'stale'); return no('stale') }
    status(r, 'ready')
    return undefined
  }
  function refresh(sessionId?: string): void {
    for (const r of records.values()) if (sessionId === undefined || r.scope.sessionId === sessionId) refreshRecord(r)
  }
  function readLocalReviewDraft(senderId: number, draftId: string): ReviewDraftView | RoomRefusal {
    const r = owned(senderId, draftId)
    if ('ok' in r) return r
    refreshRecord(r)
    return view(r)
  }
  function listReviewDrafts(senderId: number, sessionId: string): ReviewDraftSnapshot | RoomRefusal {
    const identity = deps.identity(sessionId)
    if (!identity || identity.senderId !== senderId) return no('not-found')
    refresh(sessionId)
    return { revision: revisions.get(sessionId) ?? 0, drafts: [...records.values()].filter(r => sameIdentity(identity, r.scope)).map(view) }
  }
  async function validate(senderId: number, draftId: string): Promise<{ ok: true; record: Record } | RoomRefusal> {
    const r = owned(senderId, draftId); if ('ok' in r) return r
    if (r.view.status === 'stale') return no('stale')
    const scope = await deps.resolvePaneScope(senderId, r.scope)
    // A discard/eviction/retirement or logical replacement during the await cannot resurrect it.
    const after = owned(senderId, draftId)
    if ('ok' in after || after !== r) return no('stale')
    if (!scope.ok) { status(r, scope.error === 'offline' ? 'offline' : 'stale'); return scope }
    if (!sameReadScope(r.scope, { ...scope.stamp, sessionId: r.scope.sessionId, sessionEpoch: r.scope.sessionEpoch })) { status(r, 'stale'); return no('stale') }
    const final = refreshRecord(r); if (final) return final
    return { ok: true, record: r }
  }
  /** Final synchronous fence after the caller resumes from validate's promise. A queued
   * source/retirement change must not slip between that promise and a human operation. */
  function recheck(senderId: number, draftId: string, r: Record): RoomRefusal | undefined {
    const current = owned(senderId, draftId)
    if ('ok' in current || current !== r || r.view.status === 'stale') return no('stale')
    return refreshRecord(r)
  }
  async function prepareReviewAdoption(senderId: number, draftId: string): Promise<ReviewAdoption | RoomRefusal> {
    const checked = await validate(senderId, draftId); if (!checked.ok) return checked
    const r = checked.record
    const final = recheck(senderId, draftId, r); if (final) return final
    const result: ReviewAdoption = { ok: true, draftId, scope: { ...r.scope }, expectedReviewIdentity: { ...r.review }, via: 'agent', ...(r.view.rejectReason !== undefined ? { rejectReason: r.view.rejectReason } : {}) }
    adoptionPermits.set(result, r)
    return result
  }
  function checkReviewAdoption(result: ReviewAdoption): { ok: true } | RoomRefusal {
    const record = adoptionPermits.get(result)
    return record ? recheck(record.scope.senderId, record.view.draftId, record) ?? { ok: true } : no('stale')
  }
  /** Host conditional-write rejection revokes ONLY this original private permit/record.
   * Do not compare an old peer mirror and accidentally restore ready; stale is absorbing. */
  function invalidateReviewAdoption(result: ReviewAdoption): void {
    const r = adoptionPermits.get(result)
    if (!r || owned(r.scope.senderId, r.view.draftId) !== r) return
    status(r, 'stale') // Authority is gone BEFORE the content-free status observer runs.
  }
  async function actLocalReviewDraft(senderId: number, draftId: string, action: 'open' | 'discard'): Promise<ReviewDraftActionResult> {
    if (action !== 'open' && action !== 'discard') return no('bad-input')
    const r = owned(senderId, draftId); if ('ok' in r) return r
    if (action === 'discard') {
      records.delete(draftId)
      notify({sessionId:r.scope.sessionId,revision:revision(r.scope.sessionId),draftId,status:'discarded'})
      return { ok: true, draftId }
    }
    const checked = await validate(senderId, draftId)
    if (!checked.ok) return checked
    const final = recheck(senderId, draftId, r); if (final) return final
    return { ok: true, draftId, openIntent: { draftId, spaceId: r.scope.spaceId, taskId: r.scope.taskId, round: r.review.round, ...(r.view.rejectReason !== undefined ? { rejectReason: r.view.rejectReason } : {}) } }
  }
  async function openReviewEvidence(senderId: number, draftId: string, index: number): Promise<ReviewEvidenceResult> {
    if (!Number.isInteger(index) || index < 0 || index > 9) return no('bad-input')
    const checked = await validate(senderId, draftId); if (!checked.ok) return checked
    const r = checked.record
    const final = recheck(senderId, draftId, r); if (final) return final
    const ref = r.view.evidenceRefs?.[index]
    if (!ref) return no('bad-input')
    // The composition resolves again through existing taskLinks against current main data.
    return deps.openEvidence(r.scope, { ...ref })
  }
  function invalidateScope(scope: HostScopeStamp): void {
    for (const r of records.values()) if (r.scope.senderId === scope.senderId && r.scope.agentLeafId === scope.agentLeafId && r.scope.paneEpoch === scope.paneEpoch && r.scope.scopeGeneration === scope.scopeGeneration) status(r, 'stale')
  }
  function dropSession(sessionId: string, sessionEpoch?: number): void {
    for (const [id, r] of records) if (r.scope.sessionId === sessionId && (sessionEpoch === undefined || r.scope.sessionEpoch === sessionEpoch)) records.delete(id)
    if (![...records.values()].some(r => r.scope.sessionId === sessionId)) revisions.delete(sessionId)
  }
  function retire(event: ScopeRetirement): void {
    if (event.kind === 'session') dropSession(event.sessionId, event.sessionEpoch)
    else if (event.kind === 'window') { for (const r of [...records.values()]) if (r.scope.senderId === event.senderId) dropSession(r.scope.sessionId, r.scope.sessionEpoch) }
    else { records.clear(); revisions.clear() }
  }
  return { refresh, canCreateReviewDraft, resolveReviewDraftScope, checkReviewDraftScope, checkLocalReviewDraftResult, createLocalReviewDraft, readLocalReviewDraft, listReviewDrafts, actLocalReviewDraft, prepareReviewAdoption, checkReviewAdoption, invalidateReviewAdoption, openReviewEvidence, invalidateScope, dropSession, retire }
}
