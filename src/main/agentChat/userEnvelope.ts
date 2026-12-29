import { createHash } from 'node:crypto'
import type { TimelineReminder, TimelineRuntime } from '../plugins/timelineRuntime.ts'
import { withPlanHint } from './planResumeHint.ts'

export interface UserEnvelopePlan<P = unknown> {
  progress: P | null
  hint: string | null
  ownerKey?: string | null
}
export interface UserEnvelopeInput<P = unknown> {
  /** Actual composed user text, including quoted references/attachment paths. */
  message: string
  /** Pure main-only getter: include session/owner/scope/source generations. */
  contextVersion: () => string
  timeline?: { runtime: Pick<TimelineRuntime, 'peekReminder' | 'consumeReminder'>; sessionId: string }
  /** Same pure plan calculation as ordinary delivery, AFTER timeline assembly. */
  plan: (message: string) => UserEnvelopePlan<P>
  effects: {
    /** One main-owned object per logical send, shared across its re-preparations. Not the Live. */
    identity: object
    /** Publish captured plan.progress / mark delivered hint only at the final transport commit. */
    commit: (plan: UserEnvelopePlan<P>) => void
  }
}
declare const mainOnlyEffects: unique symbol
/** Opaque main-only token. No callbacks/authority are serialized with preview data. */
export interface UserEnvelopeEffects { readonly [mainOnlyEffects]: true }
export interface FrozenUserEnvelope {
  readonly text: string
  readonly version: string
  readonly effects: UserEnvelopeEffects
}
interface Snapshot<P> { text: string; version: string; reminder: TimelineReminder | null; plan: UserEnvelopePlan<P> }
interface Authority { current: () => string; consume: () => boolean; apply: () => void; identity: object }
const authorities = new WeakMap<FrozenUserEnvelope, Authority>()
const committed = new WeakSet<object>()

/** Single formatter shared with the original ordinary-message pipeline. */
export function withTimelineReminder(message: string, reminder: string): string {
  return reminder ? message + '\n\n[宿主时间线提醒] ' + reminder : message
}

function snapshot<P>(input: UserEnvelopeInput<P>): Snapshot<P> {
  const context = input.contextVersion()
  const reminder = input.timeline?.runtime.peekReminder(input.timeline.sessionId) ?? null
  const message = withTimelineReminder(input.message, reminder?.text ?? '')
  const plan = structuredClone(input.plan(message))
  const text = withPlanHint(message, plan.hint)
  const version = createHash('sha256').update(JSON.stringify([context, input.message, reminder, plan])).digest('hex')
  return { text, version, reminder, plan }
}

/** Pure preparation: no timeline consumption, plan emission, user-turn/card/queue work. */
export function prepareUserEnvelope<P>(input: UserEnvelopeInput<P>): FrozenUserEnvelope {
  // Capture inputs/callbacks, never keep a caller-mutable envelope or effect container.
  const captured = { ...input, timeline: input.timeline && { ...input.timeline }, effects: { ...input.effects } }
  const state = snapshot(captured)
  const envelope: FrozenUserEnvelope = Object.freeze({ text: state.text, version: state.version, effects: Object.freeze({}) as UserEnvelopeEffects })
  authorities.set(envelope, {
    identity: captured.effects.identity,
    current: () => snapshot(captured).version,
    consume: () => !state.reminder?.text || captured.timeline!.runtime.consumeReminder(captured.timeline!.sessionId, state.reminder.version),
    apply: () => captured.effects.commit(state.plan)
  })
  return envelope
}

/** Read-only original-object fence for resource/dispatch/preview validation; never claims. */
export function validateUserEnvelope(envelope: FrozenUserEnvelope): boolean {
  const authority = authorities.get(envelope)
  return !!authority && !committed.has(authority.identity) && authority.current() === envelope.version
}

/**
 * Main-only synchronous final-transport boundary, NOT an admission/queue validator.
 * D2 must validate scope/deadline/source first and call this once immediately before
 * its irreversible transport handoff, with no await in between. Failed validation
 * consumes nothing. A copied/serialized envelope has no authority. A successful
 * logical identity cannot commit again, even via another prepared object.
 */
export function commitUserEnvelope(envelope: FrozenUserEnvelope, currentVersion: string): boolean {
  const authority = authorities.get(envelope)
  if (!authority || committed.has(authority.identity) || envelope.version !== currentVersion) return false
  // Read EVERY contributor before the first consumption: a stale later plan must
  // not consume an earlier timeline reminder. All getters must be synchronous/pure.
  if (authority.current() !== envelope.version) return false
  if (!authority.consume()) return false
  committed.add(authority.identity) // claim before effect callbacks (including reentry)
  authority.apply()
  return true
}
