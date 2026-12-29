// 「项目表 / 知识库连接表写过盘了」的通知（任务 6）。零依赖：projects.ts 与 wiki/bases.ts 写盘后调 rootsChanged()，
// 关心根目录的模块（本机网页的根缓存，localPageSession.ts）订阅。订阅方抛错不影响写盘方。
const subs = new Set<() => void>()

export function onRootsChanged(fn: () => void): () => void {
  subs.add(fn)
  return () => { subs.delete(fn) }
}

export function rootsChanged(): void {
  for (const fn of subs) {
    try { fn() } catch (e) { console.error('[rootsChanged]', e) }
  }
}
