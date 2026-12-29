// 工作副本的「先放回来再用」关口（2026-12-28）。**零依赖**：session.ts / botWorkspace.ts 都从这里过，
// 真正的恢复由 worktreeReclaimer.ts 启动时登记进来；没登记（测试、还没起来）就等于没有这回事。
export interface WorkingCopyHost {
  /** 这个目录所在的工作副本是不是被收走了、或正在被收。**同步、便宜**：每次起会话都问 */
  missing(cwd: string): boolean
  /** 等手上的删除结束，再把它放回原位置 */
  ensure(cwd: string): Promise<{ ok: true } | { ok: false; error: string }>
}
let host: WorkingCopyHost | null = null
export const setWorkingCopyHost = (h: WorkingCopyHost | null): void => { host = h }

/** 起会话前过一道。副本在 → 原样同步返回（时序和没有这道关口时一样）；放不回来 → 不起，**绝不退回主目录写** */
export function withWorkingCopy<T>(params: unknown, go: () => T): T | Promise<T | { ok: false; error: string }> {
  const cwd = (params as { cwd?: unknown } | null)?.cwd, h = host
  if (typeof cwd !== 'string' || !h?.missing(cwd)) return go()
  return h.ensure(cwd).then((r) => (r.ok ? go() : r))
}

/** Bot 自己会按分支重建树（botWorkspace.placeConversation）；只需要等正在进行的删除结束 */
export const workingCopyReady = async (dir: string): Promise<void> => { if (host?.missing(dir)) await host.ensure(dir) }
