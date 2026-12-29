// Main-only human review adoption. No model, renderer authority, task-body reads or background retry.
import { createHash } from 'node:crypto'
import { parseTaskRequest } from '../../shared/roomTasksV3.ts'
import type { ScopeStamp, RoomRefusal } from '../../shared/roomAgent.ts'
import type { TaskMsg, TaskIpcResult } from '../../shared/roomTasks.ts'
import type { ReviewAdoption } from './reviewDrafts.ts'
import { parseSpaceId, type TaskAttemptRef, type TaskAttemptResult } from './roomIpc.ts'
interface Deps {
  prepare(senderId: number, draftId: string): Promise<ReviewAdoption | RoomRefusal>
  check(prepared: ReviewAdoption): { ok: true } | RoomRefusal
  owner(scope: ScopeStamp, senderId: number): boolean
  stale(prepared: ReviewAdoption): void
  send(scope: ScopeStamp, msg: TaskMsg): Promise<TaskIpcResult> | TaskIpcResult
  lookup(scope: ScopeStamp, ref: TaskAttemptRef): Promise<TaskAttemptResult> | TaskAttemptResult
}
type ReviewMsg = Extract<TaskMsg, { type: 'accept' | 'reject' }>
type Attempt = { prepared: ReviewAdoption; contentHash: string; canonical: ReviewMsg; unconfirmed: boolean; lastRefusal?: Extract<TaskIpcResult, { ok: false }>; result?: TaskIpcResult; pending?: Promise<TaskIpcResult> }
const fail = (error: 'bad-input' | 'adoption-stale' | 'adoption-unknown' | 'adoption-limit'): TaskIpcResult => ({ ok: false, error })
export function createReviewAdoption(deps: Deps) {
  const sessions = new Map<string, Map<string, Attempt>>()
  const resultPermits = new WeakMap<object, { scope: ScopeStamp; senderId: number }>()
  function finish(result: TaskIpcResult, attempt: Attempt, senderId: number): TaskIpcResult {
    if (!deps.owner(attempt.prepared.scope, senderId)) return fail('adoption-stale')
    if (!result.ok) return result
    const copy = structuredClone(result)
    resultPermits.set(copy, { scope: attempt.prepared.scope, senderId })
    return copy
  }
  /** Sole original-owner permit for the final human IPC await; not serialized metadata. */
  function checkResult(result: TaskIpcResult): boolean {
    if (!result.ok) return true
    const permit = resultPermits.get(result)
    return !!permit && deps.owner(permit.scope, permit.senderId)
  }
  const logicalKey = (s: ScopeStamp) => JSON.stringify([s.senderId, s.sessionId, s.sessionEpoch, s.agentLeafId, s.agentNodeId])
  // Existing attempts are located only by opaque id, then checked against their ORIGINAL owner.
  // Unknowns are never evicted to admit new writes. True logical retirement releases the bucket.
  const find = (id: string): Attempt[] => [...sessions.values()].flatMap(m => m.has(id) ? [m.get(id)!] : [])
  async function execute(a: Attempt): Promise<TaskIpcResult> {
    if (a.result?.ok) return structuredClone(a.result)
    // A first definite round refusal is final for this exact package, not a lost reply.
    if (!a.unconfirmed && a.lastRefusal?.error === 'bad-state') return structuredClone(a.lastRefusal)
    if (a.pending) return a.pending
    const run = async (): Promise<TaskIpcResult> => {
      if (!deps.check(a.prepared).ok) {
        // No transport uncertainty means no prior write to reconcile. Preserve a known
        // refusal instead of manufacturing unknown after its authority has gone stale.
        if (!a.unconfirmed) return a.lastRefusal ? structuredClone(a.lastRefusal) : fail('adoption-stale')
        try {
          const r = await deps.lookup(a.prepared.scope, { id: a.canonical.id, type: a.canonical.type, task: a.canonical.task! })
          if (r.ok && r.known) { a.unconfirmed = false; a.result = { ok: true }; return a.result }
        } catch { /* Unknown is not write authority. */ }
        return fail('adoption-unknown')
      }
      let r: TaskIpcResult
      try { r = await deps.send(a.prepared.scope, structuredClone(a.canonical)) }
      catch { a.unconfirmed = true; return fail('adoption-unknown') }
      if (r.ok) { a.unconfirmed = false; a.result = structuredClone(r); return r }
      if (r.error === 'offline') { a.unconfirmed = true; return fail('adoption-unknown') }
      a.lastRefusal = structuredClone(r)
      if (r.error === 'bad-state' && deps.owner(a.prepared.scope, a.prepared.scope.senderId)) deps.stale(a.prepared)
      // A later refusal cannot prove an earlier ambiguous transport did not commit.
      // Fully authorized transient failures remain manually retryable as the same package.
      return a.unconfirmed ? fail('adoption-unknown') : r
    }
    a.pending = run()
    try { return await a.pending } finally { a.pending = undefined }
  }
  async function taskOp(senderId: number, spaceId: unknown, raw: unknown, adoption: unknown): Promise<TaskIpcResult> {
    if (parseSpaceId(spaceId) === null) return fail('bad-input')
    if (!adoption || typeof adoption !== 'object' || Array.isArray(adoption) || Reflect.ownKeys(adoption).length !== 1 || !Object.hasOwn(adoption, 'draftId')) return fail('bad-input')
    const draftId = (adoption as { draftId: unknown }).draftId
    if (typeof draftId !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(draftId)) return fail('bad-input')
    const parsed = parseTaskRequest(raw, 'v3')
    if (!parsed.ok || (parsed.msg.type !== 'accept' && parsed.msg.type !== 'reject') || 'via' in parsed.msg.payload || parsed.msg.expectedReviewIdentity) return fail('bad-input')
    const msg = parsed.msg
    const contentHash = createHash('sha256').update(JSON.stringify([spaceId, msg, draftId])).digest('hex')
    const candidates = find(msg.id)
    const prior = candidates.find(a => deps.owner(a.prepared.scope, senderId))
    if (prior) {
      if (prior.contentHash !== contentHash || prior.prepared.draftId !== draftId || prior.prepared.scope.spaceId !== spaceId) return fail('bad-input')
      const result = await execute(prior)
      return finish(result, prior, senderId)
    }
    // A wrong window cannot even probe a known local success.
    const prepared = await deps.prepare(senderId, draftId)
    if (!prepared.ok) return fail('adoption-stale')
    // Preserve the original prepare permit at the last await boundary, never authorize A using B.
    if (!deps.owner(prepared.scope, senderId) || !deps.check(prepared).ok || prepared.scope.spaceId !== spaceId || prepared.scope.taskId !== msg.task) return fail('adoption-stale')
    const key = logicalKey(prepared.scope)
    let bucket = sessions.get(key)
    if (!bucket) { bucket = new Map(); sessions.set(key, bucket) }
    // Parallel preparations may resume together; only one frozen package may enter transport.
    const concurrent = bucket.get(msg.id)
    if (concurrent) {
      if (concurrent.contentHash !== contentHash) return fail('bad-input')
      const result = await execute(concurrent)
      return finish(result, concurrent, senderId)
    }
    if (bucket.size >= 64) return fail('adoption-limit')
    const canonical = structuredClone({ ...msg, payload: { ...msg.payload, via: 'agent' as const }, expectedReviewIdentity: prepared.expectedReviewIdentity }) as ReviewMsg
    const attempt: Attempt = { prepared, contentHash, canonical, unconfirmed: false }
    bucket.set(msg.id, attempt)
    const result = await execute(attempt)
    return finish(result, attempt, senderId)
  }
  function retire(event: import('./agentScope.ts').ScopeRetirement): void {
    for (const [key, bucket] of sessions) {
      const scope = bucket.values().next().value?.prepared.scope
      if (!scope || event.kind === 'all' || event.kind === 'window' && scope.senderId === event.senderId || event.kind === 'session' && scope.sessionId === event.sessionId && (event.sessionEpoch === undefined || scope.sessionEpoch === event.sessionEpoch)) sessions.delete(key)
    }
  }
  return { taskOp, checkResult, retire }
}
