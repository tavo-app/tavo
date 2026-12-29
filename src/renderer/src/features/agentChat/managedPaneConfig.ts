let unsettledGlobalWrites = 0
let uncertainGlobalFinish = false
import type { PaneRef } from '../../../../shared/roomAgent.ts'
export interface PaneConfigTicket { current(): boolean; write(action: () => void): Promise<void>; lifecycle(action: () => void): boolean; retire(): void }
/** Pre-write revocation, not a post-render string comparison. Only panes with a human
 * startup attempts are registered; unrelated ordinary setters retain synchronous semantics. */
export function createManagedPaneConfig(invalidate: (pane: PaneRef) => Promise<{ ok: boolean }>) {
  type Owner = { pane: PaneRef; generation: number; alive(): boolean; tail: Promise<void>; pending: number; bypass: boolean }
  const owners = new Map<string, Owner>()
  const observers = new Set<() => void>()
  const changed = (): void => { for (const cb of observers) { try { cb() } catch { /* Observers cannot interrupt pre-write revocation. */ } } }
  let fallback: (leaf: string) => PaneRef | null = () => null
  let lifetime: ((leaf: string) => () => boolean) | undefined
  const enqueue = (o: Owner, action: () => void): Promise<void> => {
    o.pending++
    const result = o.tail.then(async () => {
      const ack = await invalidate(o.pane)
      if (!ack.ok) throw Error('config-revocation-failed')
      if (owners.get(o.pane.agentLeafId) !== o || !o.alive()) throw Error('stale')
      action()
    }).finally(() => { o.pending-- })
    o.tail = result.catch(() => {})
    return result
  }
  return {
    configure(resolve: (leaf: string) => PaneRef | null, captureLifetime?: (leaf: string) => () => boolean): void { fallback = resolve; lifetime = captureLifetime },
    subscribe(cb: () => void): () => void { observers.add(cb); return () => { observers.delete(cb) } },
    canSkipUnchanged(leaf: string): boolean { return !owners.get(leaf)?.pending },
    revokeLocal(): void { for (const owner of owners.values()) owner.generation++; changed() },
    track(pane: PaneRef, alive: () => boolean, explicit = false): PaneConfigTicket {
      const previous = owners.get(pane.agentLeafId)
      const owner: Owner = { pane: { ...pane }, generation: 0, alive, tail: previous?.tail ?? Promise.resolve(), pending: 0, bypass: false }
      owners.set(pane.agentLeafId, owner)
      changed()
      const generation = owner.generation
      const current = (): boolean => (!explicit || unsettledGlobalWrites === 0) && owners.get(pane.agentLeafId) === owner && owner.generation === generation && owner.alive()
      return { current, lifecycle(action) { if (!current()) return false; owner.bypass = true; try { action() } finally { owner.bypass = false }; return true }, async write(action) {
        if (!current()) throw Error('stale')
        await enqueue(owner, () => {
          if (!current()) throw Error('stale')
          owner.bypass = true
          try { action() } finally { owner.bypass = false }
        })
        if (!current()) throw Error('stale')
      }, retire() { if (owners.get(pane.agentLeafId) === owner) { owner.generation++; void enqueue(owner, () => { if (owners.get(pane.agentLeafId) === owner) owners.delete(pane.agentLeafId) }).catch(() => {}) } } }
    },
    edit(leaf: string, action: () => void): void | Promise<void> {
      let owner = owners.get(leaf)
      if (!owner) {
        const pane = fallback(leaf)
        if (!pane) { action(); return }
        owner = { pane, generation: 0, alive: lifetime?.(leaf) ?? (() => true), tail: Promise.resolve(), pending: 0, bypass: false }
        owners.set(leaf, owner)
      }
      if (owner.bypass) { action(); return }
      owner.generation++
      changed()
      // Configuration edit lifetime is not the old send-selection ticket.
      // A scope change revokes that ticket, but must not deadlock this pane.
      if (lifetime) owner.alive = lifetime(leaf)
      const owned = owner
      return enqueue(owned, () => { owned.bypass = true; try { action() } finally { owned.bypass = false } })
    },
    async editAll(action: () => void): Promise<void> {
      const pending = [...owners.values()].map(o => { o.generation++; return enqueue(o, () => {}) })
      await Promise.all(pending); action()
    }
  }
}
export const managedPaneConfig = createManagedPaneConfig(pane => window.api.room.invalidateSendConfig(pane))
// Until the real store resolver is installed, lack of a local record is NOT proof of no main authority.
managedPaneConfig.configure(leaf => ({ agentLeafId: leaf }))
let globalEditTicket = 0
export async function editManagedGlobals<T>(action: (current: () => boolean) => T | Promise<T>): Promise<T> {
  // This user edit ticket is distinct from send-preparation revocation notifications.
  const ticket = ++globalEditTicket
  const current = (): boolean => ticket === globalEditTicket
  managedPaneConfig.revokeLocal()
  const ack = await window.api.room.invalidateSendGlobals()
  if (!ack.ok) throw Error('config-revocation-failed')
  if (!current()) throw Error('stale')
  return action(current)
}

/** Synchronous local preference mutation, bracketed by a main-owned revoke-only barrier.
 * An uncertain finish is NOT permission to retry the write or roll it back. */
export async function editManagedLocalGlobals(action: () => void): Promise<void> {
  if (uncertainGlobalFinish) throw Error('global-config-finish-unknown')
  const ticket = ++globalEditTicket
  unsettledGlobalWrites++
  managedPaneConfig.revokeLocal()
  let token: string
  try {
    const begin = await window.api.room.beginSendGlobalsEdit()
    if (!begin.ok) throw Error('config-revocation-failed')
    token = begin.token
  } catch (error) { unsettledGlobalWrites--; throw error }
  try {
    if (ticket !== globalEditTicket) throw Error('stale')
    action()
  } finally {
    try {
      const finish = await window.api.room.finishSendGlobalsEdit(token)
      if (!finish.ok) throw Error('unconfirmed')
      unsettledGlobalWrites--
    } catch { uncertainGlobalFinish = true; throw Error('global-config-finish-unknown') }
  }
}
