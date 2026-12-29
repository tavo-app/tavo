// 插件操作队列的列表变换（P2，spec 7.4）。主进程 IPC handler 是同步的，同一会话的操作天然串行；这里只负责「列表怎么变、rev 怎么走」。
// rev 只在列表真的变了时 +1：渲染层只认更大的 rev（相同 rev = 相同内容），乱序到达的旧回包被丢弃。
export interface PluginListState { pluginIds: readonly string[]; rev: number }

export function attachIds(s: PluginListState, ids: readonly string[]): { pluginIds: string[]; rev: number; added: string[] } {
  const next = [...s.pluginIds]
  const added: string[] = []
  for (const id of ids) if (!next.includes(id)) { next.push(id); added.push(id) }
  return { pluginIds: next, rev: added.length ? s.rev + 1 : s.rev, added }
}

export function detachId(s: PluginListState, id: string): { pluginIds: string[]; rev: number; removed: boolean } {
  if (!s.pluginIds.includes(id)) return { pluginIds: [...s.pluginIds], rev: s.rev, removed: false }
  return { pluginIds: s.pluginIds.filter((x) => x !== id), rev: s.rev + 1, removed: true }
}
