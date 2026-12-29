import { useLayoutEffect, type RefObject } from 'react'

export const RUNNING_VISIBLE_MAX = 3

/** 给定各行相对滚动区顶部的上下沿（按显示顺序），求「刚好露出前 max 行」的高度：切在第 max 行底部，
 * 不加列表底部内边距（加了第 max+1 行会露出一条边，看着像没对齐）；取整也不越过下一行的顶。行数不超过 max 时不限高（null）。 */
export function runningCapHeight(rows: readonly { top: number; bottom: number }[], max = RUNNING_VISIBLE_MAX): number | null {
  if (rows.length <= max) return null
  return Math.min(Math.ceil(rows[max - 1].bottom), Math.floor(rows[max].top))
}

/** 量 box 里 `.session-item` 行，把 box 的 max-height 设成露出前 RUNNING_VISIBLE_MAX 行；行数变化与尺寸变化（字号、缩放）都会重量。 */
export function useRunningCap(box: RefObject<HTMLElement | null>, rowCount: number): void {
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => {
      const base = el.getBoundingClientRect().top - el.scrollTop
      const rows = [...el.querySelectorAll<HTMLElement>('.session-item')].map((r) => {
        const b = r.getBoundingClientRect()
        return { top: b.top - base, bottom: b.bottom - base }
      })
      const h = runningCapHeight(rows)
      el.style.maxHeight = h === null ? '' : `${h}px`
    }
    measure()
    const ro = new ResizeObserver(measure)
    const list = el.querySelector('.session-list')
    if (list) ro.observe(list)
    return () => ro.disconnect()
  }, [box, rowCount])
}
