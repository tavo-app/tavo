// This decides presentation only. Starting a Bot goes through showBotEntry / the project-scoped IPC again.
type Frame = { id: string; projectId: string | null; parentId?: string | null; nodes: unknown[] }
export function projectStartTarget<P extends { id: string }>(
  frames: Frame[],
  projects: P[],
  tabs: { projectId: string | null }[],
  activeId: string | null,
  target: { frameId?: string; splitId?: string | null }
): P | undefined {
  const hasWork = (f: Frame) => f.nodes.length > 0 || frames.some((child) => child.parentId === f.id)
  if (target.frameId) {
    const f = frames.find((x) => x.id === target.frameId)
    if (!f || f.parentId || !f.projectId || hasWork(f)) return undefined
    return projects.find((p) => p.id === f.projectId)
  }
  const id = target.splitId
  if (
    !id ||
    id !== activeId ||
    tabs.some((t) => t.projectId === id) ||
    frames.some((f) => !f.parentId && f.projectId === id && hasWork(f))
  )
    return undefined
  return projects.find((p) => p.id === id)
}
