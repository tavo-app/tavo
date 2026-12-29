// Read-only projection for one logical Bot run, not an alternative team state machine.
// The future host binding must supply the scope and actual native task/batch identities.
// Never derive those from a role name, model text, a client request, or an editable project file.
// A 'satisfied' result is evidence for review, not a token/lease to dispatch or waive a gate.
import { directionOk, type TeamEnvelope, type TeamTask, type TeamTaskState } from '../../shared/teamProtocol.ts'

export interface BotRunScope { projectId: string; botId: string; runId: string; parentId: string }
export interface BotTaskBinding { batchId: string; taskId: string }
/** Native successful deliver id AND sequence, not a content hash, path or timestamp. */
export interface BotDeliveryPin extends BotTaskBinding { scope: BotRunScope; deliveryId: string; deliverySeq: number }
type Dependency = 'awaiting-delivery' | 'awaiting-acceptance' | 'accepted' | 'different-delivery' | 'needs-review' | 'incomplete' | 'unbound'
interface Review { state: 'outside-run' | 'no-prerequisites' | 'waiting' | 'satisfied'; dependencies: Dependency[] }

interface TaskView {
  batchId: string
  seq: number
  eventId?: string
  nativeState: TeamTaskState
  incomplete: boolean
  proxy: boolean
  witnessedAcceptance: boolean
  pin?: BotDeliveryPin
}

const id = (s: unknown): s is string => typeof s === 'string' && !!s.trim() && s.trim() === s
const sameRun = (a: BotRunScope, b: BotRunScope) =>
  a.projectId === b.projectId && a.botId === b.botId && a.runId === b.runId && a.parentId === b.parentId

/** One projection per host-owned run. No I/O, listener, timer, CLI calls, transcript or artifact payload stored.
 * Feed the (envelope,task) pair from the native ledger's successful transition, in per-task order.
 * An incomplete stream is not repaired by a later accept. Rebuild from a complete trusted stream,
 * or request re-verification; recent JSONL and role-name lookups do not establish authority. */
export function createBotRunReview(owner: Readonly<BotRunScope>, bindings: readonly BotTaskBinding[]) {
  const scope = { ...owner }
  if (![scope.projectId, scope.botId, scope.runId, scope.parentId].every(id)) throw new TypeError('Invalid Bot run scope')
  const tasks = new Map<string, TaskView>()
  for (const { batchId, taskId } of bindings) {
    if (!id(batchId) || !id(taskId) || tasks.has(taskId)) throw new TypeError('Invalid or ambiguous native task binding')
    tasks.set(taskId, { batchId, seq: 0, nativeState: 'pending', incomplete: false, proxy: false, witnessedAcceptance: false })
  }
  const bound = (ref: Readonly<BotTaskBinding>) => {
    const v = tasks.get(ref.taskId)
    return v?.batchId === ref.batchId ? v : undefined
  }
  function observe(source: Readonly<BotRunScope>, e: TeamEnvelope, t: TeamTask): void {
    if (!sameRun(scope, source) || e.parent !== scope.parentId) return
    const v = tasks.get(e.task)
    if (!v || v.incomplete || t.batchId !== v.batchId || t.parent !== scope.parentId || t.task !== e.task) return
    const invalidate = () => { v.incomplete = true; v.pin = undefined }
    if (!directionOk(e) || !id(e.id) || !Number.isSafeInteger(e.seq) || e.seq < 1 ||
      t.lastSeq !== e.seq || t.lastType !== e.type) { invalidate(); return }
    if (e.seq < v.seq) {
      // Ignore old work, but a collision at the exact revision we are certifying is ambiguous.
      if (v.pin?.deliverySeq === e.seq && v.pin.deliveryId !== e.id) invalidate()
      return
    }
    if (e.seq === v.seq) { if (e.id !== v.eventId) invalidate(); return }
    if (e.seq !== v.seq + 1 || (v.seq === 0 && e.type !== 'assign')) { invalidate(); return }
    v.seq = e.seq; v.eventId = e.id; v.nativeState = t.state
    v.witnessedAcceptance = e.type === 'accept' && t.state === 'accepted' && !!v.pin
    if (e.type === 'deliver' && t.state === 'delivered' && t.delivered) {
      v.proxy = t.delivered.proxy === true
      v.pin = v.proxy ? undefined : { taskId: e.task, batchId: v.batchId, scope, deliveryId: e.id, deliverySeq: e.seq }
    } else if (e.type === 'reject' || e.type === 'revise' || e.type === 'fail' || e.type === 'cancel') {
      v.pin = undefined; v.proxy = false
    }
  }
  function currentPin(source: Readonly<BotRunScope>, ref: Readonly<BotTaskBinding>): BotDeliveryPin | undefined {
    if (!sameRun(scope, source)) return
    const pin = bound(ref)?.pin
    return pin && { ...pin, scope: { ...scope } }
  }
  function inspect(source: Readonly<BotRunScope>, refs: readonly BotDeliveryPin[]): Review {
    if (!sameRun(scope, source)) return { state: 'outside-run', dependencies: [] }
    if (!refs.length) return { state: 'no-prerequisites', dependencies: [] }
    const dependencies: Dependency[] = refs.map(ref => {
      if (!ref.scope || !sameRun(scope, ref.scope)) return 'unbound'
      const v = bound(ref)
      if (!v) return 'unbound'
      if (v.incomplete) return 'incomplete'
      if (v.proxy || v.nativeState === 'failed' || v.nativeState === 'cancelled' || v.nativeState === 'escalated') return 'needs-review'
      if (!v.pin) return v.nativeState === 'accepted' ? 'needs-review' : 'awaiting-delivery'
      if (v.pin.deliveryId !== ref.deliveryId || v.pin.deliverySeq !== ref.deliverySeq) return 'different-delivery'
      return v.witnessedAcceptance ? 'accepted' : 'awaiting-acceptance'
    })
    return { state: dependencies.every(v => v === 'accepted') ? 'satisfied' : 'waiting', dependencies }
  }
  return { observe, currentPin, inspect }
}
