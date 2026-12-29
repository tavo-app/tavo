// Explicit selection mirror only. History and the default first QuickBar row never enter this store.
import { collectLeaves, type LayoutNode } from '../../../layout.ts'
import { samePane, type PaneRef, type PaneScopeFacts, type ScopeSelection, type ScopeResult, type ScopeChange } from '../../../../../shared/roomAgent.ts'
import type { BindingFrames, LeafBinding } from './handoffBindings.ts'
type HostState = { tabs: ReadonlyArray<{ root: LayoutNode }>; canvas: { frames: readonly BindingFrames[] } }
export function paneScopeFacts(state: HostState, pane: PaneRef, bindings: (leaf: string, frames: readonly BindingFrames[]) => LeafBinding[]): PaneScopeFacts | null {
  const leaf = state.tabs.flatMap((tab) => collectLeaves(tab.root)).find((l) => l.id === pane.agentLeafId)
  if (!leaf || leaf.pane.kind !== 'agent' || leaf.pane.owner) return null
  const nodes = state.canvas.frames.flatMap((f) => f.nodes).filter((n) => n.leafId === leaf.id)
  // A canvas node must match exactly, even if the caller omits it. Split panes have no node.
  if (nodes.length > 1 || !samePane(pane, { agentLeafId: leaf.id, ...(nodes[0] ? { agentNodeId: nodes[0].id } : {}) })) return null
  return { ...pane, kind: 'agent', ...(leaf.pane.sessionId ? { sessionId: leaf.pane.sessionId } : {}), bindings: bindings(leaf.id, state.canvas.frames).filter((b) => (b.binding.nodeId ?? undefined) === pane.agentNodeId).map((b) => ({ kind: b.kind, spaceId: b.spaceId, taskId: b.taskId })) }
}
export function createHandoffScopeController(api: { select(request: ScopeSelection, requestId: string): Promise<ScopeResult>; revoke(leaf: string): void }) {
  const selections = new Map<string, { requestId: string; key: string }>()
  const requests = new Map<string, string | null>()
  const generations = new Map<string, number>()
  const listeners = new Set<() => void>(); let revision = 0
  const emit = (): void => { revision++; for (const cb of listeners) cb() }
  // Main events and invoke results merge through the same generation/request fence.
  const update = (change: ScopeChange): void => {
    const { leafId: leaf, requestId, scopeGeneration, stamp } = change
    if (scopeGeneration < (generations.get(leaf) ?? -1)) return
    if (stamp) {
      if (!requestId || requests.get(leaf) !== requestId) return
      generations.set(leaf, scopeGeneration)
      selections.set(leaf, { requestId, key: `${stamp.kind}\n${stamp.spaceId}\n${stamp.taskId}` })
    } else {
      generations.set(leaf, scopeGeneration)
      if (requestId && requests.get(leaf) === requestId) requests.set(leaf, null)
      if (selections.get(leaf)?.requestId !== requestId) return
      selections.delete(leaf)
    }
    emit()
  }
  return {
    selected: (leaf: string): string | null => selections.get(leaf)?.key ?? null,
    revision: (): number => revision,
    subscribe: (cb: () => void): (() => void) => { listeners.add(cb); return () => { listeners.delete(cb) } },
    update,
    async select(request: ScopeSelection): Promise<ScopeResult> {
      const leaf = request.agentLeafId; const requestId = crypto.randomUUID(); requests.set(leaf, requestId)
      // Correlation is UI ordering only, never an authority supplied by renderer.
      const result = await api.select(request, requestId)
      if (requests.get(leaf) === requestId) {
        if (result.ok) update({ leafId: leaf, requestId, scopeGeneration: result.stamp.scopeGeneration, stamp: result.stamp })
        else { requests.set(leaf, null); selections.delete(leaf); emit() }
      }
      return result
    },
    revoke(leaf: string): void { requests.set(leaf, null); api.revoke(leaf); selections.delete(leaf); emit() }
  }
}
let transport: { select(request: ScopeSelection, requestId: string): Promise<ScopeResult>; revoke(leaf: string): void } | undefined
export function setHandoffScopeTransport(api: typeof transport): void { transport = api }
export const handoffScopes = createHandoffScopeController({ select: (r, id) => transport?.select(r, id) ?? Promise.resolve({ ok: false, error: 'offline' }), revoke: (leaf) => transport?.revoke(leaf) })
export const selectHandoffScope = (request: ScopeSelection): Promise<ScopeResult> => handoffScopes.select(request)
export const revokeHandoffScope = (leaf: string): void => handoffScopes.revoke(leaf)
