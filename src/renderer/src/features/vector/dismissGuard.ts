type Guard = (remove: () => void) => void
const guards = new Map<string, { frameId: string; guard: Guard }>()
// Node IDs are global; a presentation slot may move before React renders its new Frame.

export function holdVectorDismiss(frameId: string, nodeId: string, guard: Guard) {
  const id = nodeId
  const entry = { frameId, guard }
  guards.set(id, entry)
  return () => { if (guards.get(id) === entry) guards.delete(id) }
}

export function interceptVectorDismiss(frameId: string, nodeId: string, remove: () => void): boolean {
  const guard = guards.get(nodeId)
  if (!guard || guard.frameId !== frameId) return false
  guard.guard(remove)
  return true
}

export function relocateVectorDismiss(nodeId:string,frameId:string) {
  const entry=guards.get(nodeId)
  if(entry)entry.frameId=frameId
}

/** The editor releases its guard and resumes only after successful save/close or explicit discard.
 * Retrying the store action rechecks the live descendant set and the next open editor. */
export function interceptVectorFramesDismiss(frameIds: ReadonlySet<string>, remove: () => void): boolean {
  for (const entry of guards.values()) {
    if (!frameIds.has(entry.frameId)) continue
    entry.guard(remove)
    return true
  }
  return false
}

type Frame = { nodes: readonly { id: string; component?: { type: string } }[] }
/** A just-saved revision must survive undoing the immediately following deletion. */
export function didRemoveVectorNode(before: readonly Frame[], after: readonly Frame[]): boolean {
  if (before === after) return false
  const live = new Set(after.flatMap(f => f.nodes.filter(n => n.component?.type === 'vector-poc').map(n => n.id)))
  return before.some(f => f.nodes.some(n => n.component?.type === 'vector-poc' && !live.has(n.id)))
}
