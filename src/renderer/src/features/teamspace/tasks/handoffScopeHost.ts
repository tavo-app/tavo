// Installed once by TeamSpaceHost, never owned by a transient QuickBar/TaskPanel.
import { useStore } from '../../../store'
import { bindingsOfLeaf, resolveBinding, subscribeBindings, setBeforeBindingsChange } from './handoffBindings.ts'
import { handoffScopes, paneScopeFacts, revokeHandoffScope, setHandoffScopeTransport } from './handoffScope.ts'
import type { PaneScopeQuery } from '../../../../../shared/roomAgent.ts'
export function bindHandoffScopeHost(): () => void {
  const room = window.api.room
  setHandoffScopeTransport({ select: room.scopeSelect, revoke: room.scopeRevoke })
  setBeforeBindingsChange((bindings) => {
    const frames = useStore.getState().canvas.frames
    const leaves = new Set(bindings.flatMap((binding) => [binding.leafId, resolveBinding(binding, frames).leafId]))
    for (const leaf of leaves) revokeHandoffScope(leaf)
  })
  const tracked = new Map<string, { query: PaneScopeQuery; signature: string }>()
  const signature = (q: PaneScopeQuery): string => {
    const facts = paneScopeFacts(useStore.getState(), q, bindingsOfLeaf)
    // First CLI start only adds sessionId; logical retirement is explicit, not this setter.
    return JSON.stringify(facts ? { ...facts, sessionId: undefined } : null)
  }
  const offQuery = room.onScopeQuery((q) => {
    tracked.set(q.agentLeafId, { query: q, signature: signature(q) })
    room.scopeReply({ ...q, facts: paneScopeFacts(useStore.getState(), q, bindingsOfLeaf) })
  })
  const offChanged = room.onScopeChanged((change) => { handoffScopes.update(change) })
  const check = (): void => { for (const [leaf, item] of tracked) { const next = signature(item.query); if (next !== item.signature) { revokeHandoffScope(leaf); tracked.delete(leaf) } } }
  const offBindings = subscribeBindings(check)
  const offStore = useStore.subscribe(check)
  return () => { for (const leaf of tracked.keys()) revokeHandoffScope(leaf); offQuery(); offChanged(); offBindings(); offStore(); setBeforeBindingsChange(() => {}); setHandoffScopeTransport(undefined) }
}
