// 首启层开合 → 系统菜单「设置…」置灰（首启 A 期 F4，2026-11-26）。纯接线，依赖注入，有单测。
// 事实只有 store 的 firstRunOpen 一份；主进程那份是镜像（初值按偏好猜 = shouldShowFirstRunChoice）。
// - **挂载时不报**：新用户刚启动时 store 还是 null（偏好没读回来），这时报 false 会让菜单先解灰几十到几百毫秒、再灰回去。
//   开头交给主进程的初值；主窗口整页重新加载时主进程把镜像退回初值（index.ts 的 did-navigate：导航提交了才算，被拦下的不算），同一套规矩。
// - 之后开 / 关变了才报（choices → cli 都算开着，不重报）。
// - 闲置恢复把候选窗口提升成主窗口（idleRecovery:activate）时照当前值报一次：候选窗口挂载期间的上报会被 admission 拒掉、
//   它那时也不是主窗口，不补这一下主进程会留着旧窗口的值，菜单灰到重启。
type Mode = null | 'choices' | 'cli'

export function syncFirstRunMenu(d: {
  get: () => Mode
  subscribe: (fn: (m: Mode) => void) => () => void
  onActivate: (fn: () => void) => () => void
  report: (open: boolean) => void
}): () => void {
  let last = d.get() !== null
  const unsub = d.subscribe((m) => {
    const open = m !== null
    if (open === last) return
    last = open
    d.report(open)
  })
  const off = d.onActivate(() => {
    last = d.get() !== null
    d.report(last)
  })
  return () => {
    unsub()
    off()
  }
}
