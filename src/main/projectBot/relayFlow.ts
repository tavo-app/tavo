// Live, main-process-only execution for one explicitly started two-role run. No hydration,
// renderer entrypoint, roster scan, filesystem access, allowance minting or model calls here.
import { createHash } from 'node:crypto'
import { DELIVER_SUMMARY_MAX, directionOk, type TeamEnvelope, type TeamTask } from '../../shared/teamProtocol.ts'
import { createBotRunReview, type BotDeliveryPin, type BotRunScope, type BotTaskBinding } from './runReview.ts'

import { safeArtifactNames, sameDeliveryPin as samePin, sameSealedFiles, sealRelayArtifacts, type RelayArtifactCapture, type RelaySealedFile } from './relayArtifacts.ts'
export type { RelayArtifactCapture, RelaySealedFile } from './relayArtifacts.ts'

export type RelayFlowPhase = 'idle' | 'building' | 'waiting-review' | 'testing' | 'completed' | 'cancelled' | 'failed' | 'declined'
export interface RelayTextDelivery { pin: BotDeliveryPin; text: string; sha256: string; files?: RelaySealedFile[] }
export interface RelayFlowSpec {
  scope: BotRunScope
  revision: string
  builder: BotTaskBinding
  inspector: BotTaskBinding
}
export interface RelayCommand extends BotTaskBinding {
  scope: BotRunScope
  revision: string
  role: 'builder' | 'inspector'
  dispatchId?:string // host-only attempt; not an approval
  delivery?: RelayTextDelivery
}
export interface RelayFlowHost {
  /** True only for this trusted, current project/Bot/conversation incarnation. No history replay. */
  live(): boolean
  /** Synchronous lookup of already-granted, already-captured native bytes for THIS delivery. No path opens here. */
  artifacts?(pin: BotDeliveryPin, names: readonly string[]): RelayArtifactCapture | undefined
  /** Atomic durable one-shot claim for the reviewed revision and this role. Recheck native approval,
   * configured role/sandbox, current budget and cancellation BEFORE consuming. False = no effect.
   * A write failure or ambiguous claim/launch is terminal; do not retry under a new identity. */
  claim(cmd: RelayCommand): boolean
  /** Must submit via the native admitted worker path, not the old role-name-based after trigger. */
  launch(cmd: RelayCommand): void
}
const sameScope = (a: BotRunScope, b: BotRunScope) => a.projectId === b.projectId && a.botId === b.botId &&
  a.parentId === b.parentId && a.runId === b.runId
const copy = (x: RelayTextDelivery): RelayTextDelivery => ({ text:x.text, sha256:x.sha256, pin:{ ...x.pin, scope:{...x.pin.scope} },
  ...(x.files ? {files:x.files.map(f=>({...f}))} : {}) })
const fingerprint = (text: string) => createHash('sha256').update(text,'utf8').digest('hex')

// Always seal the native short text. Any file labels additionally need a matching byte snapshot.
function deliveredText(env: TeamEnvelope, task: TeamTask): { text:string; names:string[] } | undefined {
  const e = (env as TeamEnvelope<'deliver'>).payload, t = task.delivered
  if (!t || !e || e.proxy || t.proxy || !Array.isArray(e.paths) || !Array.isArray(t.paths) || e.paths.length !== t.paths.length ||
    e.paths.some((n,i)=>n!==t.paths[i]) || (e.paths.length>0 && !safeArtifactNames(e.paths)) || typeof e.summary !== 'string' || t.summary !== e.summary ||
    !e.summary.trim() || e.summary.length > DELIVER_SUMMARY_MAX || e.summary.split('\n').filter(x=>x.trim()).length > 3)
    return
  return {text:e.summary, names:[...e.paths]}
}

export function createRelayFlow(spec: RelayFlowSpec, host: RelayFlowHost) {
  const scope = { ...spec.scope }, builder = { ...spec.builder }, inspector = { ...spec.inspector }, revision = spec.revision
  if (typeof revision !== 'string' || !revision.trim() || revision !== revision.trim()) throw new TypeError('Invalid reviewed revision')
  const review = createBotRunReview(scope,[builder, inspector])
  let state: RelayFlowPhase = 'idle', busy = false
  let handed: RelayTextDelivery | undefined, verdict: RelayTextDelivery | undefined
  let declined:string|undefined
  let ackRole:RelayCommand['role']|undefined
  const last = new Map<string, number>()
  const stopped = () => state === 'declined' || state === 'failed' || state === 'cancelled' || state === 'completed'
  function end(phase: 'failed' | 'cancelled') {
    if (!stopped()) { state = phase; handed = undefined; verdict = undefined }
  }
  function live() {
    try { if (host.live() === true) return true } catch { /* host unavailable: fail closed */ }
    end('failed')
    return false
  }
  function launch(role: RelayCommand['role'], delivery?: RelayTextDelivery) {
    if (busy || stopped() || !live()) return false
    const binding = role === 'builder' ? builder : inspector
    const command = (): RelayCommand => ({role,...binding,revision,scope:{...scope},...(delivery?{delivery:copy(delivery)}:{})})
    busy = true
    try {
      if (host.claim(command()) !== true || stopped() || !live()) return false
      // Mark running before invoking native launch: assignment callbacks can be synchronous.
      state = role === 'builder' ? 'building' : 'testing'
      host.launch(command())
      return true
    } catch { end('failed'); return false } finally { busy = false }
  }
  function observe(source: BotRunScope, env: TeamEnvelope, task: TeamTask): void {
    if (state === 'idle' || stopped() || !sameScope(source,scope) || !live()) return
    const checking = state === 'testing', ref = checking ? inspector : builder
    if (env.parent !== scope.parentId || task.parent !== scope.parentId || env.task !== ref.taskId ||
      task.task !== ref.taskId || task.batchId !== ref.batchId) return
    const before = last.get(ref.taskId) ?? 0
    const prior=checking?verdict:undefined
    review.observe(scope,env,task)
    const pin = review.currentPin(scope,ref)
    let snapshot = checking ? verdict : handed
    if (snapshot && (!pin || !samePin(pin,snapshot.pin))) snapshot = undefined
    if (env.type === 'deliver' && pin && pin.deliveryId === env.id && pin.deliverySeq === env.seq) {
      const body = deliveredText(env,task)
      // A duplicate callback must never rewrite the approved bytes even with the same id/seq.
      if (snapshot && (!body || snapshot.text !== body.text || (snapshot.files?.length ?? 0) !== body.names.length ||
        snapshot.files?.some((f,i)=>f.name !== body.names[i]))) { end('failed'); return }
      if (body && env.seq > before) {
        let files: RelaySealedFile[] | undefined
        if(body.names.length) {
          try {
            const capture = host.artifacts?.({...pin,scope:{...pin.scope}}, [...body.names])
            files = sealRelayArtifacts(revision,pin,body.names,capture)
          } catch { /* unavailable or invalid capture never establishes an artifact */ }
          if (stopped() || !live()) return
        }
        if (!body.names.length || files) snapshot = {pin, text:body.text, sha256:fingerprint(body.text), ...(files?{files}:{})}
      }
    }
    if (checking) verdict = snapshot
    else handed = snapshot
    if (env.seq <= before) return
    if (env.seq !== before + 1 || env.seq !== task.lastSeq || task.lastType !== env.type || !directionOk(env)) {
      end('failed'); return
    }
    last.set(ref.taskId, env.seq)
    if(env.type==='ack' && task.state==='running' && env.from===ref.taskId)ackRole=checking?'inspector':'builder'
    // A returned inspection is the inspector's own exact finding followed immediately by
    // the parent's matching ledger rejection. A worker's prose or a stale pin is not enough.
    if (checking && prior && !prior.files?.length && prior.pin.deliverySeq===before && env.type==='reject' &&
        task.state==='running' && (env.payload as {reason?:unknown}).reason===prior.text && task.rejectReasons.at(-1)===prior.text) {
      state='declined';declined=prior.text;handed=undefined;verdict=undefined;return
    }
    if (env.type === 'cancel' && task.state === 'cancelled') { end('cancelled'); return }
    if ((env.type === 'fail' && task.state === 'failed') || task.state === 'escalated') { end('failed'); return }
    if (env.type === 'accept' && task.state === 'accepted') {
      if (!snapshot || review.inspect(scope,[snapshot.pin]).state !== 'satisfied') { end('failed'); return }
      if (checking) state = 'completed'
    }
    if (!checking) state = snapshot ? 'waiting-review' : 'building'
  }
  function releaseInspector(reviewed: RelayTextDelivery): boolean {
    if (state !== 'waiting-review' || !handed || !reviewed?.pin?.scope ||
      reviewed.text !== handed.text || reviewed.sha256 !== handed.sha256 || !samePin(reviewed.pin,handed.pin) || !sameSealedFiles(reviewed.files,handed.files) ||
      review.inspect(scope,[handed.pin]).state !== 'satisfied') return false
    // Always hand over our own copy, not any renderer-supplied review object.
    return launch('inspector',handed)
  }
  return {
    start: () => state === 'idle' && launch('builder'),
    observe, releaseInspector,
    currentDelivery: () => !stopped() && handed && live() ? copy(handed) : undefined,
    declineReason: () => state==='declined'?declined:undefined,
    pendingInspection: () => state==='testing'&&verdict ? copy(verdict) : undefined,
    result: () => state === 'completed' && verdict ? copy(verdict) : undefined,
    phase: (): RelayFlowPhase => state,
    acknowledgedRole:()=>ackRole,
    cancel: () => end('cancelled')
  }
}
