// 「等一件可能很慢的事，但至多等 ms 毫秒」（终审 I3，2026-10-28）：手机点开模型菜单 / 带 params 起会话时等模型清单探测。
// 探测慢（omp 要起进程、Codex 问 app-server，上限 12–15 秒）而手机那条查询只有 5 秒超时，所以等不得。
// 超时（或 full 给 null / 抛错）用 fallback() 的结果；full 不会被取消——探测在后台继续，成功会落盘，下一次就是新的。
// 定时器无论谁赢都清掉；full 的 rejection 当 null，不留未处理的 rejection。
export async function raceWithin<T>(full: Promise<T | null>, ms: number, fallback: () => T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const slow = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms) })
  try {
    const r = await Promise.race([full.catch(() => null), slow])
    return r ?? fallback()
  } finally {
    if (timer) clearTimeout(timer)
  }
}
