import crypto from 'node:crypto'
import type { CapabilityContext } from '../capabilitySessions.ts'
import { isPaneRef, isScopeSelection, isPaneScopeFacts, sameBinding, samePane, type PaneRef, type PaneScopeFacts, type PaneScopeQuery, type PaneScopeReply, type SessionRoomIdentity, type HostScopeStamp, type ScopeSelection, type ScopeChange, type ScopeResult, type ResolvedScope, type ScopeStamp, type RoomRefusal } from '../../shared/roomAgent.ts'
export type TrustedContext = CapabilityContext
export type ScopeRetirement = { kind: 'session'; sessionId: string; sessionEpoch?: number } | { kind: 'window'; senderId: number } | { kind: 'all' }
export interface ScopeDeps {
  identity(sessionId: string): SessionRoomIdentity | null
  queryPane(senderId: number, pane: PaneRef, scopeGeneration: number, paneEpoch: number): Promise<PaneScopeFacts | null>
  /** Identity includes room incarnation + current actor/role/membership, never ordinary rev or online. */
  room(spaceId: string): { identity: string; localActor: string; online: boolean } | null
  onInvalidated?(oldStamp: HostScopeStamp): void
  onRetired?(event: ScopeRetirement): void
  onObserverError?(error: unknown): void
  changed?(sessionId: string): void
  selectionChanged?(senderId: number, change: ScopeChange): void
}
const no = (error: RoomRefusal['error']): RoomRefusal => ({ ok: false, error })
const key = (wc: number, leaf: string): string => `${wc}:${leaf}`
type PendingFirstBinding = { scope: HostScopeStamp; identity: SessionRoomIdentity }
type PaneState = { senderId: number; pane: PaneRef; epoch: number; generation: number; stamp?: HostScopeStamp; session?: SessionRoomIdentity; observedSessionId?: string; requestId?: string; pendingFirst?: PendingFirstBinding }
/** All epochs/generations are main-held, monotonically allocated and never restored from history. */
export function createRoomScopeRegistry(deps: ScopeDeps) {
  let sequence = 0
  const panes = new Map<string, PaneState>()
  const retiredSessions = new Map<string, number | undefined>()
  const retiredWindows = new Set<number>()
  let allRetired = false
  function notify(fn: (() => void) | undefined): void {
    try { fn?.() } catch (e) { try { deps.onObserverError?.(e) } catch { /* Observers never restore authority. */ } }
  }
  const rooms = new Map<string, { identity: string | null; generation: number }>()
  function paneState(wc: number, leaf: string): PaneState {
    retiredWindows.delete(wc); allRetired = false
    const k = key(wc, leaf); let p = panes.get(k)
    if (!p) { p = { senderId: wc, pane: { agentLeafId: leaf }, epoch: ++sequence, generation: ++sequence }; panes.set(k, p) }
    return p
  }
  function invalidate(p: PaneState): void {
    const sid = p.session?.sessionId
    const old = p.stamp
    const requestId = p.requestId ?? null
    p.requestId = undefined
    p.generation = ++sequence; p.stamp = undefined; p.session = undefined; p.pendingFirst = undefined
    if (old || requestId) {
      const change = { leafId: p.pane.agentLeafId, requestId, scopeGeneration: p.generation, stamp: null }
      notify(() => deps.selectionChanged?.(p.senderId, change))
    }
    if (old) notify(() => deps.onInvalidated?.({ ...old }))
    if (sid) notify(() => deps.changed?.(sid))
  }
  function roomNow(space: string) {
    const r = deps.room(space); const old = rooms.get(space)
    const identity = r ? `${r.identity}\n${r.localActor}` : null
    if (!old || old.identity !== identity) {
      rooms.set(space, { identity, generation: ++sequence })
      for (const p of panes.values()) if (p.stamp?.spaceId === space) invalidate(p)
    }
    return r ? { ...r, roomGeneration: rooms.get(space)!.generation } : null
  }
  async function facts(wc: number, pane: PaneRef, p: PaneState): Promise<PaneScopeFacts | null> {
    try {
      const f = await deps.queryPane(wc, pane, p.generation, p.epoch)
      return isPaneScopeFacts(f) && samePane(f, pane) ? f : null
    } catch { return null }
  }
  async function resolvePaneScope(senderId: number, pane: PaneRef): Promise<ScopeResult> {
    if (!Number.isSafeInteger(senderId) || !isPaneRef(pane)) return no('bad-input')
    const p = paneState(senderId, pane.agentLeafId); const generation = p.generation, pendingAtQuery = p.pendingFirst
    const f = await facts(senderId, pane, p)
    if (p.generation !== generation) return no('stale')
    if (!f) { invalidate(p); return no('forbidden') }
    const s = p.stamp
    if (!s) return no(f.bindings.length > 1 ? 'ambiguous' : 'no-scope')
    if (!samePane(s, pane) || !f.bindings.some((b) => sameBinding(b, s))) { invalidate(p); return no('stale') }
    const r = roomNow(s.spaceId)
    if (!r || p.generation !== generation || r.roomGeneration !== s.roomGeneration || r.localActor !== s.localActor) return no('stale')
    // A physical first USER may ask MCP before its original renderer receives the SID.
    // A matching confirmation consumes this main-only transition; an older missing reply
    // may then reject its own request, but must not overwrite the newer observed SID.
    if (pendingAtQuery && !p.pendingFirst && f.sessionId === undefined && p.session?.sessionId === pendingAtQuery.identity.sessionId && p.session.sessionEpoch === pendingAtQuery.identity.sessionEpoch) return no('stale')
    const pending = p.pendingFirst
    if (pending) {
      const live = deps.identity(pending.identity.sessionId), original = pending.scope
      if (!live || live.senderId !== senderId || live.sessionId !== pending.identity.sessionId || live.sessionEpoch !== pending.identity.sessionEpoch || !samePane(live, pane) || p.session?.sessionId !== live.sessionId || p.session.sessionEpoch !== live.sessionEpoch || original.paneEpoch !== p.epoch || original.scopeGeneration !== p.generation || original.roomGeneration !== s.roomGeneration || original.localActor !== s.localActor || !samePane(original, s) || !sameBinding(original, s)) { invalidate(p); return no('stale') }
    }
    p.observedSessionId = f.sessionId
    if (p.session && f.sessionId !== p.session.sessionId) {
      // Refusal only: this grants no model scope, does not select, and never locates
      // a new SID. Real owner/binding/room changes above still invalidate normally.
      if (pending && f.sessionId === undefined && r.online) return no('not-managed')
      invalidate(p); return no('stale')
    }
    if (pending && f.sessionId === pending.identity.sessionId) p.pendingFirst = undefined
    if (!r.online) return no('offline')
    if (f.sessionId && !p.session) {
      const current = deps.identity(f.sessionId)
      if (!current || current.senderId !== senderId || !samePane(current, pane)) return no('not-managed')
      p.session = { ...current }
    }
    return { ok: true, stamp: { ...s } }
  }
  async function resolveRoomScope(ctx: TrustedContext, _purpose: 'read' | 'draft' | 'send'): Promise<ResolvedScope | RoomRefusal> {
    if (!ctx.agentSessionId || ctx.ptyId || ctx.teamRole) return no('not-managed')
    const i = deps.identity(ctx.agentSessionId)
    if (!i) return no('not-managed')
    if (!samePane(i, ctx as PaneRef)) return no('forbidden')
    const out = await resolvePaneScope(i.senderId, i)
    if (!out.ok) return out
    const current = deps.identity(i.sessionId)
    const p = paneState(i.senderId, i.agentLeafId)
    if (!current || current.sessionEpoch !== i.sessionEpoch || current.senderId !== i.senderId || !samePane(current, i) || p.generation !== out.stamp.scopeGeneration) return no('stale')
    if (p.observedSessionId !== i.sessionId) { invalidate(p); return no('stale') }
    if (p.session && (p.session.sessionId !== i.sessionId || p.session.sessionEpoch !== i.sessionEpoch)) { invalidate(p); return no('stale') }
    p.session = { ...i }
    return { ok: true, stamp: { ...out.stamp, ...i } }
  }
  /** MAIN ONLY, synchronous consumer fence for an already resolved ORIGINAL stamp.
   * No pane query, selection, renewal or identity fabrication. Must be repeated at every
   * async consumer boundary, including immediately before publishing/returning data. */
  function checkHostScope(stamp: HostScopeStamp): { ok: true } | RoomRefusal {
    const p = panes.get(key(stamp.senderId, stamp.agentLeafId))
    if (!p?.stamp || p.epoch !== stamp.paneEpoch || p.generation !== stamp.scopeGeneration || !samePane(p.stamp, stamp) || !sameBinding(p.stamp, stamp)) return no('stale')
    const r = roomNow(stamp.spaceId)
    if (!r || !p.stamp || p.generation !== stamp.scopeGeneration || r.roomGeneration !== stamp.roomGeneration || r.localActor !== stamp.localActor) return no('stale')
    return r.online ? { ok: true } : no('offline')
  }
  function sessionForPane(stamp: HostScopeStamp): SessionRoomIdentity | null {
    if (!checkHostScope(stamp).ok) return null
    const p = panes.get(key(stamp.senderId, stamp.agentLeafId))!
    if (!p.session) return null
    const i = deps.identity(p.session.sessionId)
    return i && i.senderId === stamp.senderId && samePane(i, stamp) && i.sessionEpoch === p.session.sessionEpoch ? { ...i } : null
  }
  function bindStartedPane(stamp: HostScopeStamp, identity: SessionRoomIdentity): boolean {
    if (!checkHostScope(stamp).ok || identity.senderId !== stamp.senderId || !samePane(identity, stamp)) return false
    const p = panes.get(key(stamp.senderId, stamp.agentLeafId))!
    if (p.session || p.observedSessionId) return false
    const current = deps.identity(identity.sessionId)
    if (!current || current.sessionEpoch !== identity.sessionEpoch || current.senderId !== identity.senderId || !samePane(current, identity)) return false
    p.session = { ...identity }; p.observedSessionId = identity.sessionId
    p.pendingFirst = { scope: { ...stamp }, identity: { ...identity } }
    return true
  }
  function checkRoomScope(stamp: ScopeStamp): { ok: true } | RoomRefusal {
    const gate = checkHostScope(stamp); if (!gate.ok) return gate
    const p = panes.get(key(stamp.senderId, stamp.agentLeafId))!
    const i = deps.identity(stamp.sessionId)
    if (!i || i.senderId !== stamp.senderId || i.sessionId !== stamp.sessionId || i.sessionEpoch !== stamp.sessionEpoch || !samePane(i, stamp) || p.observedSessionId !== stamp.sessionId || p.session?.sessionId !== stamp.sessionId || p.session.sessionEpoch !== stamp.sessionEpoch) return no('stale')
    return { ok: true }
  }
  async function select(senderId: number, request: ScopeSelection, requestId?: string): Promise<ScopeResult> {
    if (!Number.isSafeInteger(senderId) || !isScopeSelection(request)) return no('bad-input')
    const p = paneState(senderId, request.agentLeafId)
    invalidate(p) // Must be before the first await: neither pending query nor UI replacement retains old authority.
    const generation = p.generation
    p.requestId = requestId
    p.pane = { agentLeafId: request.agentLeafId, ...(request.agentNodeId ? { agentNodeId: request.agentNodeId } : {}) }
    const r = roomNow(request.spaceId)
    if (!r) return no('not-found')
    const f = await facts(senderId, request, p)
    if (p.generation !== generation) return no('stale')
    if (!f || !f.bindings.some((b) => sameBinding(b, request))) return no('forbidden')
    const after = roomNow(request.spaceId)
    if (!after || after.roomGeneration !== r.roomGeneration || p.generation !== generation) return no('stale')
    if (!after.online) return no('offline')
    let i: SessionRoomIdentity | null = null
    if (f.sessionId) {
      i = deps.identity(f.sessionId)
      if (!i || i.senderId !== senderId || !samePane(i, request)) return no('not-managed')
    }
    p.observedSessionId = f.sessionId
    p.session = i ?? undefined
    p.stamp = { agentLeafId: request.agentLeafId, ...(request.agentNodeId ? { agentNodeId: request.agentNodeId } : {}), kind: request.kind, spaceId: request.spaceId, taskId: request.taskId, senderId, paneEpoch: p.epoch, scopeGeneration: generation, roomGeneration: after.roomGeneration, localActor: after.localActor }
    const stamp = { ...p.stamp }
    notify(() => deps.selectionChanged?.(senderId, { leafId: request.agentLeafId, requestId: requestId ?? null, scopeGeneration: generation, stamp }))
    if (i) { const sid = i.sessionId; notify(() => deps.changed?.(sid)) }
    return { ok: true, stamp: { ...p.stamp } }
  }
  function revokeForLeaf(senderId: number, leafId: string): void {
    const p = panes.get(key(senderId, leafId)); if (!p) return
    invalidate(p); p.epoch = ++sequence
  }
  function dropSession(sessionId: string, retiringIdentity?: SessionRoomIdentity): void {
    const i = retiringIdentity ?? deps.identity(sessionId)
    if (retiredSessions.has(sessionId) && (!i || retiredSessions.get(sessionId) === i.sessionEpoch)) return
    retiredSessions.set(sessionId, i?.sessionEpoch)
    for (const [k, p] of panes) if (p.session?.sessionId === sessionId || (i && k === key(i.senderId, i.agentLeafId))) revokeForLeaf(Number(k.slice(0, k.indexOf(':'))), k.slice(k.indexOf(':') + 1))
    notify(() => deps.onRetired?.({ kind: 'session', sessionId, ...(i ? { sessionEpoch: i.sessionEpoch } : {}) }))
  }
  function dropWindow(senderId: number): void {
    if (retiredWindows.has(senderId)) return
    retiredWindows.add(senderId)
    for (const [k, p] of panes) if (k.startsWith(`${senderId}:`)) { invalidate(p); panes.delete(k) }
    notify(() => deps.onRetired?.({ kind: 'window', senderId }))
  }
  function dropAll(): void {
    if (allRetired) return
    allRetired = true
    for (const p of panes.values()) invalidate(p)
    panes.clear()
    notify(() => deps.onRetired?.({ kind: 'all' }))
  }
  function refreshRooms(): void { for (const space of [...rooms.keys()]) roomNow(space) }
  return { resolveRoomScope, resolvePaneScope, checkRoomScope, checkHostScope, sessionForPane, bindStartedPane, select, revokeForLeaf, dropSession, dropWindow, dropAll, refreshRooms }
}

/** Dedicated host query: an unrelated window cannot consume a nonce, nor can an old generation reply. */
export function createPaneQueryBroker(deps: { send(wc: number, query: PaneScopeQuery): boolean; now?: () => number; setTimer?: (fn: () => void, ms: number) => unknown; clearTimer?: (timer: any) => void }) {
  const pending = new Map<string, { wc: number; query: PaneScopeQuery; expires: number; finish: (f: PaneScopeFacts | null) => void }>()
  const now = deps.now ?? Date.now
  function query(wc: number, pane: PaneRef, scopeGeneration: number, paneEpoch: number): Promise<PaneScopeFacts | null> {
    return new Promise((resolve) => {
      const q = { agentLeafId: pane.agentLeafId, ...(pane.agentNodeId ? { agentNodeId: pane.agentNodeId } : {}), nonce: crypto.randomBytes(32).toString('hex'), scopeGeneration, paneEpoch }
      let timer: unknown
      const finish = (f: PaneScopeFacts | null): void => { pending.delete(q.nonce); (deps.clearTimer ?? clearTimeout)(timer as any); resolve(f) }
      pending.set(q.nonce, { wc, query: q, expires: now() + 5000, finish })
      timer = (deps.setTimer ?? setTimeout)(() => finish(null), 5000)
      if (!deps.send(wc, q)) finish(null)
    })
  }
  function reply(wc: number, data: unknown): boolean {
    if (!data || typeof data !== 'object') return false
    const r = data as PaneScopeReply; const p = pending.get(r.nonce)
    if (!p || p.wc !== wc || now() >= p.expires || !samePane(p.query, r) || p.query.paneEpoch !== r.paneEpoch || p.query.scopeGeneration !== r.scopeGeneration) return false
    p.finish(isPaneScopeFacts(r.facts) ? r.facts : null); return true
  }
  function dropLeaf(wc: number, leafId: string): void { for (const p of pending.values()) if (p.wc === wc && p.query.agentLeafId === leafId) p.finish(null) }
  function dropWindow(wc: number): void { for (const p of pending.values()) if (p.wc === wc) p.finish(null) }
  function dropAll(): void { for (const p of pending.values()) p.finish(null) }
  return { query, reply, dropLeaf, dropWindow, dropAll }
}
