import { managedPaneConfig } from '../../agentChat/managedPaneConfig.ts'
import type { PaneRef, RoomRefusal } from '../../../../../shared/roomAgent.ts'
import type { HostTaskSelection, RoomSendPreview, RoomSendState } from '../../../../../shared/roomSend.ts'
import { mergeRoomSendState } from './roomSendView.ts'
export interface RoomSendPane {
  current(): boolean
  prepare(current: () => boolean): Promise<void>
  /** Actual owner-scoped SID from decide/read only. Never starts or sends. */
  attach(sessionId: string): void
}
type Api = {
  prepareSend(pane: PaneRef, selection: HostTaskSelection): Promise<RoomSendPreview | RoomRefusal>
  decideSend(id: string, decision: 'send' | 'cancel'): Promise<RoomSendState | RoomRefusal>
  readSend(id: string): Promise<RoomSendState | RoomRefusal>
}
export interface SendView { pane: PaneRef; preview?: RoomSendPreview; state?: RoomSendState; busy: boolean; error?: string }
export function createRoomSendController(api: Api) {
  const panes = new Map<string, RoomSendPane>(); const listeners = new Set<() => void>()
  let active: { view: SendView; provider: RoomSendPane; decided: boolean } | null = null
  let value: SendView | null = null
  const emit = (): void => { value = active ? { ...active.view } : null; for (const cb of listeners) cb() }
  const current = (a: NonNullable<typeof active>): boolean => active === a && panes.get(a.view.pane.agentLeafId) === a.provider && a.provider.current()
  const merge = (a: NonNullable<typeof active>, result: RoomSendState | RoomRefusal): void => {
    if (result.ok && result.intentId === a.view.preview?.intentId && result.sessionId) a.provider.attach(result.sessionId)
    if (active !== a) return
    if (!result.ok) a.view.error = result.error
    else if (a.view.state) a.view.state = mergeRoomSendState(a.view.state, result)
    emit()
  }
  return {
    snapshot: (): SendView | null => value,
    subscribe(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb) } },
    register(leaf: string, provider: RoomSendPane): () => void { panes.set(leaf, provider); return () => { if (panes.get(leaf) === provider) panes.delete(leaf) } },
    async open(pane: PaneRef, selection: HostTaskSelection): Promise<void> {
      if (active) return
      const provider = panes.get(pane.agentLeafId); if (!provider) return
      const frozenSelection = structuredClone(selection)
      const a = { view: { pane: { ...pane }, busy: true } as SendView, provider, decided: false }; active = a; emit()
      try {
        await provider.prepare(() => active === a && panes.get(pane.agentLeafId) === provider)
        if (!current(a)) return
        const result = await api.prepareSend(a.view.pane, frozenSelection)
        if (!current(a)) { if (result.ok) await api.decideSend(result.intentId, 'cancel'); return }
        if (result.ok) { a.view.preview = result; a.view.state = result } else a.view.error = result.error
      } catch (e) { if (current(a)) a.view.error = e instanceof Error ? e.message : 'unknown' }
      finally { if (active === a) { if (!current(a)) active = null; else a.view.busy = false; emit() } }
    },
    async decide(id: string, decision: 'send' | 'cancel'): Promise<void> {
      const a = active
      if (!a || a.view.preview?.intentId !== id || a.view.busy || decision === 'send' && !current(a)) return
      if (decision === 'send' && (a.decided || a.view.state?.phase !== 'preview')) return
      if (decision === 'send') a.decided = true
      let close = decision === 'cancel' && ['unknown', 'handed-off', 'not-sent', 'cancelled', 'stale'].includes(a.view.state?.phase ?? '')
      a.view.busy = true; emit()
      try {
        const result = await api.decideSend(id, decision)
        merge(a, result)
        if (decision === 'cancel' && result.ok && ['cancelled', 'stale', 'not-sent', 'handed-off'].includes(result.phase)) close = true
      } catch { merge(a, { ok: true, intentId: id, phase: 'unknown' }) }
      finally { if (active === a) { a.view.busy = false; if (close) active = null; emit() } }
    },
    async read(id: string): Promise<void> {
      const a = active; if (!a || a.view.preview?.intentId !== id || a.view.busy) return
      a.view.busy = true; emit()
      try { merge(a, await api.readSend(id)) } catch { merge(a, { ok: true, intentId: id, phase: 'unknown' }) }
      finally { if (active === a) { a.view.busy = false; emit() } }
    },
    refreshValidity(): void {
      const a = active
      if (a?.view.state?.phase === 'preview' && !a.decided && !current(a)) { a.view.state = { ...a.view.state, phase: 'stale' }; emit() }
    },
    closePreparation(): void { if (active && !active.view.preview) { active = null; emit() } }
  }
}
export const roomSendController = createRoomSendController({
  prepareSend: (pane, selection) => window.api.room.prepareSend(pane, selection),
  decideSend: (id, decision) => window.api.room.decideSend(id, decision),
  readSend: id => window.api.room.readSend(id)
})

managedPaneConfig.subscribe(() => roomSendController.refreshValidity())
