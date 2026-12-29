import type { RoomSendState, RoomSendPhase } from '../../shared/roomSend.ts'
import { commitUserEnvelope, validateUserEnvelope, type FrozenUserEnvelope } from './userEnvelope.ts'
export interface ExplicitSendFacts { valid: boolean; version: string }
export interface ExplicitSend {
  readonly text: string
  readonly intentId: string
  state(): RoomSendState
  queue(): boolean
  dispatch(): boolean
  validate(): boolean
  commit(write: () => unknown): RoomSendState
  cancel(): RoomSendState
  fail(): RoomSendState
}
export const unfinishedSend = (phase: RoomSendPhase): boolean => phase === 'preview' || phase === 'queued' || phase === 'dispatching'
/** Main-only per-logical-SEND object. Earlier layers validate only; transport owns commit.
 * Never infer handoff from acceptance, turn.start, empty spawn or ACP session/new. */
export function createExplicitSend(input: { intentId: string; envelope: FrozenUserEnvelope; facts(): ExplicitSendFacts; expiresAt: number; now(): number }): ExplicitSend {
  const expected = input.facts().version
  let phase: RoomSendPhase = 'preview', claimed = false, invoked = false
  const state = (): RoomSendState => ({ ok: true, intentId: input.intentId, phase })
  function validate(): boolean {
    if (claimed || !unfinishedSend(phase)) return false
    let valid = false
    try { const current = input.facts(); valid = input.now() < input.expiresAt && current.valid && current.version === expected && validateUserEnvelope(input.envelope) } catch { /* fail closed */ }
    if (!valid) phase = 'stale'
    return valid
  }
  return Object.freeze({
    text: input.envelope.text, intentId: input.intentId, state,
    validate,
    queue() { if (phase !== 'preview' || !validate()) return false; phase = 'queued'; return true },
    dispatch() { if (phase !== 'queued' || !validate()) return false; phase = 'dispatching'; return true },
    commit(write: () => unknown) {
      if (phase === 'preview' || !validate()) return state()
      claimed = true; phase = 'dispatching' // before ANY observer/reentry; failures never roll back
      try {
        if (!commitUserEnvelope(input.envelope, input.envelope.version)) { phase = 'stale'; return state() }
        if (phase !== 'dispatching') return state() // observer reentry may already have settled this ref
        const afterEffects = input.facts()
        if (phase !== 'dispatching') return state()
        if (!afterEffects.valid || afterEffects.version !== expected || input.now() >= input.expiresAt) { phase = 'stale'; return state() }
        // No await between the final full fence, CAS, effects and actual transport write.
        invoked = true
        write() // false = accepted backpressure, NOT a refusal
        if (phase === 'dispatching') phase = 'handed-off' // never overwrite synchronous physical-write failure
      } catch { if (invoked) phase = 'unknown'; else if (unfinishedSend(phase)) phase = 'not-sent' }
      return state()
    },
    cancel() { if (!invoked && unfinishedSend(phase)) phase = 'cancelled'; return state() },
    fail() { if (phase === 'handed-off' || (claimed && invoked)) phase = 'unknown'; else if (unfinishedSend(phase)) phase = 'not-sent'; return state() }
  })
}
