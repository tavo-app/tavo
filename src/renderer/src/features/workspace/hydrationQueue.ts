// 启动分批：看不见的面板把「首次加载」排队，一批批放行（2026-10-19）。
//
// 为什么：画布上所有面板启动时同一刻挂载（03b：后台只隐藏不卸载），每个对话节点挂载就读历史、
// 查登录、读执行清单，图片节点挂载就整张读图 —— 51 个对话 + 35 张图同时打到主进程。
// 压到能效核模拟弱机器时窗口出来后约 15 秒没有响应（报告：docs/reports/2026-10-19-perf-tiering-proposal.html）。
//
// 规则：
//   · now(key)：可见的 / 有活会话的，当场放行
//   · enqueue(key)：看不见的进队列；之后每 intervalMs 放行 batch 个（schedule 由调用方决定，界面里会再等一次空闲）
//   · 放行是一次性的：放行过的 key 之后再藏起来也不收回（已经读进来的东西不该丢）
//
// 纯逻辑：零 React、零 window，计时器注入，`node --test` 裸跑。
export interface HydrationQueue {
  now(key: string): void
  enqueue(key: string): void
  released(key: string): boolean
  subscribe(cb: () => void): () => void
  /** 还在排队的个数（测量 / 测试用） */
  pending(): number
  /** 已经放行的个数（测量 / 测试用：每次通知前后相减就是这一批放了几个，插队的 now() 是 1） */
  releasedCount(): number
}

export function createHydrationQueue(o: {
  /** 每批放行几个。给函数就每次放行时现取（随本机档位 2 / 3 / 4，2026-10-20 档位 P4）；小于 1 按 1 算 */
  batch: number | (() => number)
  intervalMs: number
  schedule: (fn: () => void, ms: number) => void
}): HydrationQueue {
  const done = new Set<string>()
  const queue: string[] = []
  const queued = new Set<string>()
  const listeners = new Set<() => void>()
  let ticking = false

  const notify = (): void => {
    for (const l of [...listeners]) l()
  }
  const release = (key: string): boolean => {
    if (done.has(key)) return false
    done.add(key)
    return true
  }
  const tick = (): void => {
    ticking = false
    let changed = false
    let n = 0
    const batch = Math.max(1, typeof o.batch === 'function' ? o.batch() : o.batch)
    while (queue.length && n < batch) {
      const key = queue.shift() as string
      queued.delete(key)
      // 排队期间已经被 now() 放行过的不占名额
      if (release(key)) { changed = true; n++ }
    }
    if (changed) notify()
    arm()
  }
  const arm = (): void => {
    if (ticking || !queue.length) return
    ticking = true
    o.schedule(tick, o.intervalMs)
  }

  return {
    now(key) {
      if (release(key)) notify()
    },
    enqueue(key) {
      if (done.has(key) || queued.has(key)) return
      queued.add(key)
      queue.push(key)
      arm()
    },
    released: (key) => done.has(key),
    subscribe(cb) {
      listeners.add(cb)
      return () => { listeners.delete(cb) }
    },
    pending: () => queue.length,
    releasedCount: () => done.size
  }
}
