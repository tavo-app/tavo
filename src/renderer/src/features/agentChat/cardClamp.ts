import { useLayoutEffect, useState, type RefObject } from 'react'

export const CLAMP_ROWS = 4

export interface ClampState { maxHeight: number | undefined; more: number }

/** 各项底边（相对集合区内容顶部，与滚动位置无关）+ 集合区下内边距 → 裁切高度与多出的项数。不超过 4 项、或量不到尺寸时不裁。 */
export function clampState(itemBottoms: readonly number[], paddingBottom: number): ClampState {
  if (itemBottoms.length <= CLAMP_ROWS) return { maxHeight: undefined, more: 0 }
  const edge = itemBottoms[CLAMP_ROWS - 1]
  if (!(edge > 0)) return { maxHeight: undefined, more: 0 }
  return { maxHeight: Math.ceil(edge + paddingBottom), more: itemBottoms.length - CLAMP_ROWS }
}

/** 滚到底了没（留 1px 容差：缩放下 scrollTop 是小数）。没有可滚的余量也算到底 */
export function atEnd(scrollTop: number, clientHeight: number, scrollHeight: number): boolean {
  return scrollTop + clientHeight >= scrollHeight - 1
}

/** 量集合区里 `selector` 匹配的各项；尺寸变化（窗口缩放、字号档切换、「其他」输入框展开）时重量。 */
export function useCardClamp(ref: RefObject<HTMLElement | null>, selector: string, count: number): ClampState {
  const [state, setState] = useState<ClampState>({ maxHeight: undefined, more: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = (): void => {
      const box = el.getBoundingClientRect()
      const top = box.top - el.scrollTop
      const bottoms = [...el.querySelectorAll<HTMLElement>(selector)].map((item) => item.getBoundingClientRect().bottom - top)
      const next = clampState(bottoms, parseFloat(getComputedStyle(el).paddingBottom) || 0)
      setState((cur) => (cur.maxHeight === next.maxHeight && cur.more === next.more ? cur : next))
    }
    // 滚到底了：直接写 DOM 属性（不触发重渲染），底部渐隐蒙层靠它撤掉（chatCardV2.css）
    const edge = (): void => { el.toggleAttribute('data-end', atEnd(el.scrollTop, el.clientHeight, el.scrollHeight)) }
    measure()
    edge()
    const ro = new ResizeObserver(() => { measure(); edge() })
    ro.observe(el)
    for (const item of el.querySelectorAll<HTMLElement>(selector)) ro.observe(item)
    el.addEventListener('scroll', edge, { passive: true })
    return () => { ro.disconnect(); el.removeEventListener('scroll', edge) }
  }, [ref, selector, count])
  return state
}
