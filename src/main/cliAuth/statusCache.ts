// 登录状态探测的「同一个 CLI 同时只查一次」＋短缓存（2026-10-19）。
//
// 画布上每个对话节点挂载时都会问一次 `cliAuth:check`，每次都 spawn 一个 `claude auth status` /
// `codex login status`（实测单次峰值约 150MB）。启动时 51 个对话节点 = 50 个并发子进程，
// 压到能效核模拟弱机器时这批探测最长要等 5.9 秒，主进程被拖住十几秒（报告：
// docs/reports/2026-10-19-perf-tiering-proposal.html）。
//
// 规则：
//   · 同一个 key 已经有探测在跑 → 共用它，不再起新进程
//   · 结果「读到了」（keep 返回 true）才缓存 ttlMs；读不到 / 超时 / 没装不缓存，下次照常重查
//   · invalidate / fresh：作废缓存，并让之前起跑的那次探测**不许回填**（它可能早于登录完成）
//
// 零 electron、零 fs：时间可注入，`node --test` 裸跑。
export interface StatusCache<K, V> {
  /** fresh = 用户明确要求重查（点「重新检测」）：不读缓存、不搭已在跑的那次 */
  get(key: K, probe: () => Promise<V>, opts?: { fresh?: boolean }): Promise<V>
  /** 不给 key = 全部作废 */
  invalidate(key?: K): void
}

export function createStatusCache<K, V>(opts: { ttlMs: number; keep: (v: V) => boolean; now?: () => number }): StatusCache<K, V> {
  const now = opts.now ?? Date.now
  const cache = new Map<K, { at: number; value: V }>()
  const inflight = new Map<K, Promise<V>>()
  // 每次作废 +1；探测回来时代数变了就不回填
  let generation = 0

  const invalidate = (key?: K): void => {
    generation++
    if (key === undefined) {
      cache.clear()
      inflight.clear()
    } else {
      cache.delete(key)
      inflight.delete(key)
    }
  }

  return {
    invalidate,
    get(key, probe, o = {}) {
      if (o.fresh) invalidate(key)
      const hit = cache.get(key)
      if (hit && now() - hit.at < opts.ttlMs) return Promise.resolve(hit.value)
      const pending = inflight.get(key)
      if (pending) return pending
      const gen = generation
      const job = probe()
        .then((value) => {
          if (gen === generation && opts.keep(value)) cache.set(key, { at: now(), value })
          return value
        })
        .finally(() => {
          if (inflight.get(key) === job) inflight.delete(key)
        })
      inflight.set(key, job)
      return job
    }
  }
}
