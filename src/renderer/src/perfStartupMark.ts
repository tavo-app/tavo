// 「启动到能操作」打点（2026-10-19，档位自动降档用；主进程 perfTierService.ts 的 perf:startupMark）。
//
// 能操作 = 首帧画出来之后，主线程第一次拿到 ≥ 40ms 的空闲（requestIdleCallback 的 timeRemaining）。
// 防污染的判定都在主进程（每个进程只收第一条、闲置换窗的候选窗口被准入直接拒、窗口不可见不收、> 60 秒丢弃）；
// 这里只管「什么时候算闲下来」，60 秒内一直没闲下来就不报（主进程反正会丢）。
const IDLE_MS = 40
const GIVE_UP_MS = 60_000

export function scheduleStartupMark(): void {
  if (typeof window.requestIdleCallback !== 'function') return
  const t0 = performance.now()
  const check = (deadline: IdleDeadline): void => {
    if (performance.now() - t0 > GIVE_UP_MS) return
    if (deadline.timeRemaining() >= IDLE_MS) {
      void window.api.perf.startupMark().catch(() => { /* 闲置换窗的候选窗口会被拒，正常 */ })
      return
    }
    window.requestIdleCallback(check, { timeout: 1000 })
  }
  // 两帧之后再开始等：第一帧是挂载，第二帧才真正画出来
  requestAnimationFrame(() => requestAnimationFrame(() => window.requestIdleCallback(check, { timeout: 1000 })))
}
