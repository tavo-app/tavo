import type { HostScopeStamp, PaneRef, RoomRefusal, ScopeResult } from '../../shared/roomAgent.ts'
import { isPaneRef } from '../../shared/roomAgent.ts'
import { roomSendTextFits, isHostTaskSelection, type HostTaskSelection, type RoomSendPreview, type RoomSendState } from '../../shared/roomSend.ts'
import { createExplicitSend, unfinishedSend, type ExplicitSend } from '../agentChat/explicitSend.ts'
import type { FrozenUserEnvelope } from '../agentChat/userEnvelope.ts'
import type { ScopeRetirement } from './agentScope.ts'
export interface RoomSendTarget {
  key: string; version: string; label: string; willQueue: boolean
  sessionId?: string; sessionEpoch?: number
  prepare(text: string, contextVersion: () => string): FrozenUserEnvelope
  enqueue(send: ExplicitSend): boolean
  cancel(send: ExplicitSend): void
}
export interface RoomSendDeps {
  now(): number; random(): string
  resolve(senderId: number, pane: PaneRef): Promise<ScopeResult>
  check(stamp: HostScopeStamp): { ok: true } | RoomRefusal
  source(stamp: HostScopeStamp, selection: HostTaskSelection): { ok: true; version: string; text: string; label: string } | RoomRefusal
  target(senderId: number, pane: PaneRef, stamp: HostScopeStamp): RoomSendTarget | null
}
const no = (error: RoomRefusal['error']): RoomRefusal => ({ ok: false, error })
/** In-memory tombstones only; never restore authorization from disk or an unknown id. */
export function createRoomSendIntents(deps: RoomSendDeps) {
  const entries = new Map<string, { senderId: number; scope: HostScopeStamp; target: RoomSendTarget; send: ExplicitSend; preview: RoomSendPreview; sessionId?: string; timer: ReturnType<typeof setTimeout> }>()
  async function prepareRoomSend(senderId: number, pane: PaneRef, selection: HostTaskSelection): Promise<RoomSendPreview | RoomRefusal> {
    if (!isPaneRef(pane) || !isHostTaskSelection(selection)) return no('bad-input')
    try {
    const selected = structuredClone(selection)
    const resolved = await deps.resolve(senderId, pane); if (!resolved.ok) return resolved
    const scope = resolved.stamp
    if (!deps.check(scope).ok) return no('stale')
    const source = deps.source(scope, selected); if (!source.ok) return source
    const target = deps.target(senderId, pane, scope); if (!target) return no('not-managed')
    for (const old of entries.values()) {
      old.send.validate()
      if (old.target.key === target.key && unfinishedSend(old.send.state().phase)) return no('ambiguous')
    }
    const facts = () => {
      const current = deps.source(scope, selected), live = deps.target(senderId, pane, scope)
      return { valid: deps.check(scope).ok && current.ok && live !== null && live.key === target.key,
        version: JSON.stringify([scope, current.ok ? current.version : null, live?.version]) }
    }
    const initial = facts(); if (!initial.valid) return no('stale')
    const envelope = target.prepare(source.text, () => facts().version)
    if (!roomSendTextFits(envelope.text)) return no('too-large')
    if (!facts().valid || initial.version !== facts().version) return no('stale')
    const intentId = deps.random(), expiresAt = deps.now() + 10 * 60_000
    const send = createExplicitSend({ intentId, envelope, facts, expiresAt, now: deps.now })
    const preview: RoomSendPreview = { ok: true, intentId, phase: 'preview', text: envelope.text, targetLabel: target.label, scopeLabel: source.label, expiresAt, willQueue: target.willQueue }
    const timer = setTimeout(() => { send.validate(); target.cancel(send) }, Math.max(0, expiresAt - deps.now()))
    timer.unref?.()
    entries.set(intentId, { senderId, scope, target, send, preview, sessionId: target.sessionId, timer })
    pruneTombstones()
    return { ...preview }
    } catch { return no('stale') }
  }
  /** Tombstones carry no authority — validate() is permanently false once terminal, and
   * readRoomSendState only ever returns their terminal phase — but nothing deletes them except
   * scope retirement, so a long-lived room could otherwise grow this map without bound. Bound it
   * the same way readReceipts.ts bounds its own records (evict oldest-first once over a cap), but
   * only entries that are already terminal: an unfinished send is never evicted out from under its
   * own decideRoomSend. */
  function pruneTombstones(): void {
    if (entries.size <= 4096) return
    for (const [id, e] of entries) {
      if (entries.size <= 4096) break
      e.send.validate()
      if (!unfinishedSend(e.send.state().phase)) entries.delete(id)
    }
  }
  function readRoomSendState(senderId: number, intentId: string): RoomSendState | RoomRefusal {
    const entry = entries.get(intentId)
    if (!entry) return { ok: true, intentId, phase: 'unknown' }
    if (entry.senderId !== senderId) return no('forbidden')
    entry.send.validate()
    const current = deps.check(entry.scope).ok ? deps.target(senderId, entry.scope, entry.scope) : null
    const sessionId = current?.key === entry.target.key && current.version === entry.target.version ? current.sessionId : undefined
    return { ...entry.send.state(), ...(sessionId ? { sessionId } : {}) }
  }
  async function decideRoomSend(senderId: number, intentId: string, decision: 'send' | 'cancel'): Promise<RoomSendState | RoomRefusal> {
    if (typeof intentId !== 'string' || (decision !== 'send' && decision !== 'cancel')) return no('bad-input')
    const state = readRoomSendState(senderId, intentId), entry = entries.get(intentId)
    if (!state.ok || !entry) return state
    if (decision === 'cancel') {
      const s = entry.send.cancel(); if (s.phase === 'cancelled') entry.target.cancel(entry.send)
      return readRoomSendState(senderId, intentId)
    }
    if (entry.send.queue()) {
      try { if (!entry.target.enqueue(entry.send)) entry.send.fail() } catch { entry.send.fail() }
    }
    const current = deps.target(senderId, entry.scope, entry.scope)
    if (current?.key === entry.target.key) entry.sessionId = current.sessionId
    return readRoomSendState(senderId, intentId)
  }
  function invalidateScope(scope: HostScopeStamp): void {
    for (const e of entries.values()) if (e.scope.senderId === scope.senderId && e.scope.agentLeafId === scope.agentLeafId && e.scope.scopeGeneration === scope.scopeGeneration) {
      e.send.validate(); if (unfinishedSend(e.send.state().phase)) e.send.cancel()
      e.target.cancel(e.send)
    }
  }
  function retire(event: ScopeRetirement): void {
    for (const [id, e] of entries) if (event.kind === 'all' || (event.kind === 'window' && e.senderId === event.senderId) || (event.kind === 'session' && e.sessionId === event.sessionId)) {
      clearTimeout(e.timer); e.send.cancel(); e.target.cancel(e.send); entries.delete(id)
    }
  }
  return { prepareRoomSend, readRoomSendState, decideRoomSend, invalidateScope, retire }
}
