import type { SessionBrief } from '../../../../shared/agentChat'

export function watchUnwatched(
  sid: string,
  read: () => readonly SessionBrief[] | null,
  subscribe: (fn: () => void) => () => void,
  on: { raise(): void; drop(): void }
): () => void {
  let raised = false
  const check = (): void => {
    const list = read()
    if (!list) return // 还没拿到第一份快照：什么都不判
    const now = list.some((b) => b.id === sid && b.unwatched === true)
    if (now && !raised) on.raise()
    else if (!now && raised) on.drop()
    raised = now
  }
  const off = subscribe(check)
  check()
  return off
}
