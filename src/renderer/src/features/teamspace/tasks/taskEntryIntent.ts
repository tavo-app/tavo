// 本机一次性「在详情定位某条评论」意图，不写任务、不含正文，支持详情已挂载时的再次定位。
export function createTaskEntryIntent(): {
  request(spaceId: string, taskId: string, entryId: string, now: number): void
  take(spaceId: string, taskId: string, now: number): string | null
  subscribe(cb: () => void): () => void
  version(): number
} {
  let current: { spaceId: string; taskId: string; entryId: string; at: number } | null = null
  let rev = 0
  const listeners = new Set<() => void>()
  return {
    request(spaceId, taskId, entryId, now) { current = { spaceId, taskId, entryId, at: now }; rev++; for (const cb of listeners) cb() },
    take(spaceId, taskId, now) {
      const c = current
      if (!c) return null
      if (now - c.at > 3000) { current = null; return null }
      if (c.spaceId !== spaceId || c.taskId !== taskId) return null
      current = null; return c.entryId
    },
    subscribe(cb) { listeners.add(cb); return () => { listeners.delete(cb) } },
    version: () => rev
  }
}
export const taskEntryIntent = createTaskEntryIntent()
