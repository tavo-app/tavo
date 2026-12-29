// 未读行「可见停留 2 秒 = 已读」（判据与计时的纯逻辑在 unreadModel.ts 的 dwellOk / dwellStep）。
// 可见 = 行与滚动容器 .tk-sheet-body 相交 ≥ UNREAD_VIEW_RATIO（IntersectionObserver）且 document.visibilityState==='visible'
// 且 document.hasFocus() 且行在打开着的任务面板里（.task-sheet.open，截图隐藏 .app.snapshotting 时不算）。
// 任一条件掉了计时清零重来；每行各自计时。检查用 UNREAD_TICK_MS 的间隔，只在行未读且与容器相交时跑；
// focus / blur / visibilitychange 也会立刻检查一次（失焦当场清零）。active 变 false（已读 / 不再未读）或卸载：观察器、间隔、监听全部清掉。
import { useEffect, useRef, type RefObject } from 'react'
import { UNREAD_TICK_MS, UNREAD_VIEW_RATIO, dwellOk, dwellStep } from './unreadModel.ts'

/** sig 变了（停留途中又来了新事件）计时从头算 */
export function useUnreadDwell(ref: RefObject<HTMLElement | null>, active: boolean, sig: number, onRead: () => void): void {
  const cb = useRef(onRead)
  cb.current = onRead
  useEffect(() => {
    const el = ref.current
    if (!active || !el || typeof IntersectionObserver === 'undefined') return
    let ratio = 0
    let since: number | null = null
    let timer = 0
    let done = false
    const panelShown = (): boolean => !!el.closest('.task-sheet.open') && !el.closest('.app.snapshotting')
    const stopTimer = (): void => { if (timer) { window.clearInterval(timer); timer = 0 } }
    const check = (): void => {
      if (done) return
      const r = dwellStep(since, performance.now(), dwellOk({ ratio, visible: document.visibilityState === 'visible', focused: document.hasFocus(), panel: panelShown() }))
      since = r.since
      if (r.done) { done = true; stopTimer(); cb.current() }
    }
    const io = new IntersectionObserver((es) => {
      const e = es[es.length - 1]
      ratio = e && e.isIntersecting ? e.intersectionRatio : 0
      if (ratio > 0 && !timer) timer = window.setInterval(check, UNREAD_TICK_MS)
      if (ratio === 0) stopTimer()
      check()
    }, { root: el.closest('.tk-sheet-body'), threshold: [0, UNREAD_VIEW_RATIO, 1] })
    io.observe(el)
    window.addEventListener('focus', check)
    window.addEventListener('blur', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      done = true
      io.disconnect(); stopTimer()
      window.removeEventListener('focus', check)
      window.removeEventListener('blur', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [ref, active, sig])
}
