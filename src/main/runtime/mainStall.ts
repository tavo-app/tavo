// 主进程真正停住了多久（2026-12-22）。`ipc-slow.log` 原来只记「一次调用从进来到回话」，等 CLI 回话 2 秒和把主进程堵住 2 秒长得一样。
//
// 量法：有 IPC 活动时开一个 50ms 的计时器，它晚到多少，主进程就停了多少；同时记下每次调用自己同步跑了多久，用来指认是谁。
// 没有 IPC 活动 10 秒后计时器停掉：空闲时不为它反复唤醒 CPU（代价：完全空闲时的停顿不记）。
// 零 electron，时钟与计时器可注入。
export interface Stall {
  ms: number
  /** 停住期间整个进程（含各线程）用掉的 CPU。远小于 ms = 在等磁盘 / 子进程，或系统没让它跑 */
  cpuMs: number
  /** 停住时自己在同步跑的通道，久的在前 */
  by: string[]
  /** 没有哪个通道在同步跑时：当时还没回话的通道（停顿可能出在它们 await 之后的那一段） */
  open: string[]
}
export interface StallWatchDeps {
  onStall(s: Stall): void
  now?(): number
  cpu?(): number
  every?(f: () => void, ms: number): () => void
}
export interface StallCall {
  /** 处理函数把控制权交回来了（同步那段到此为止） */
  returned(): void
  /** 有结果了。`syncMs` 自己同步跑的；`stalledMs` 这次调用期间主进程一共停了多久（含别人造成的） */
  done(): { syncMs: number; stalledMs: number }
}

const TICK_MS = 50
/** 停这么久才记一条，和慢调用同一个线 */
const STALL_MS = 100
const LINGER_MS = 10_000
/** 停得比这久又几乎没用 CPU、也没有通道在跑：是合盖睡眠，不是我们堵的 */
const SLEEP_MS = 5000

const realEvery = (f: () => void, ms: number): (() => void) => {
  const t = setInterval(f, ms)
  t.unref()
  return () => clearInterval(t)
}
const realCpu = (): number => { const c = process.cpuUsage(); return (c.user + c.system) / 1000 }

export function createStallWatch(deps: StallWatchDeps) {
  const now = deps.now ?? (() => performance.now()), cpu = deps.cpu ?? realCpu, every = deps.every ?? realEvery
  const open = new Set<{ ch: string }>()
  let stop: (() => void) | null = null
  let last = 0, lastCpu = 0, active = 0
  /** 已经量完的停顿（只留还有调用用得上的） */
  let past: { from: number; to: number }[] = []
  /** 上次计时器响过之后，各通道同步跑的那几段 */
  let runs: { ch: string; ms: number }[] = []

  /** 从上次计时器响到此刻，超出正常间隔的部分 */
  const late = (t: number): { from: number; to: number } | null => (t - last > TICK_MS * 2 ? { from: last + TICK_MS, to: t } : null)

  function tick(): void {
    const t = now(), c = cpu(), gap = late(t)
    if (gap) {
      past.push(gap)
      const ms = t - last - TICK_MS, cpuMs = c - lastCpu
      const by = runs.filter((r) => r.ms >= TICK_MS / 2).sort((a, b) => b.ms - a.ms).map((r) => r.ch)
      const asleep = ms > SLEEP_MS && cpuMs < ms / 10 && !by.length
      if (ms >= STALL_MS && !asleep) deps.onStall({ ms, cpuMs, by: [...new Set(by)], open: by.length ? [] : [...new Set([...open].map((o) => o.ch))] })
    }
    last = t
    lastCpu = c
    runs = []
    if (!open.size) past = []
    if (t - active > LINGER_MS) { stop?.(); stop = null; past = [] }
  }

  return {
    enter(ch: string): StallCall {
      const from = now(), me = { ch }
      active = from
      open.add(me)
      if (!stop) { last = from; lastCpu = cpu(); runs = []; stop = every(tick, TICK_MS) }
      let syncMs = -1
      const returned = (): void => {
        if (syncMs >= 0) return
        syncMs = now() - from
        runs.push({ ch, ms: syncMs })
      }
      return {
        returned,
        done() {
          returned()
          const to = now(), tail = late(to)
          active = to
          open.delete(me)
          // 自己把计时器堵住的那段，此刻计时器还没来得及响，要当场算进来
          const stalledMs = [...past, ...(tail ? [tail] : [])].reduce((sum, g) => sum + Math.max(0, Math.min(g.to, to) - Math.max(g.from, from)), 0)
          return { syncMs, stalledMs: Math.max(stalledMs, syncMs) }
        }
      }
    }
  }
}
