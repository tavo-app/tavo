import { useRef, type RefObject } from 'react'
import { useOnElement } from '../../../ui/effects'
import { DUR_MED_MS } from '../../../ui/motion/durations.ts'

const INLINE = ['height', 'margin-top', 'max-height']

export function useFitPanel(ref: RefObject<HTMLElement>, key: string): void {
  const last = useRef<{ h: number; top: number } | null>(null)
  const dropOf = (el: HTMLElement): number => parseFloat(getComputedStyle(el).marginTop) || 0
  useOnElement(ref, (el) => {
    const from = last.current
    const settle = (): void => {
      el.removeAttribute('data-sizing')
      for (const p of INLINE) el.style.removeProperty(p)
    }
    settle()
    el.style.removeProperty('--fr-fit')
    const h = el.offsetHeight
    el.style.setProperty('--fr-fit', `${h}px`)
    if (!from || Math.abs(from.h - h) < 1) return
    const top = dropOf(el)
    const put = (at: { h: number; top: number }): void => { el.style.height = `${at.h}px`; el.style.marginTop = `${at.top}px` }
    el.style.maxHeight = 'none'
    put(from)
    void el.offsetHeight
    el.setAttribute('data-sizing', '')
    put({ h, top })
    const timer = window.setTimeout(settle, DUR_MED_MS + 60)
    return () => window.clearTimeout(timer)
  }, { key })
  // 换步的那次提交里旧内容已经没了，量不到旧高，所以平时就记着
  useOnElement(ref, (el) => {
    const seen = new ResizeObserver(() => { last.current = { h: el.offsetHeight, top: dropOf(el) } })
    seen.observe(el)
    return () => seen.disconnect()
  }, { afterPaint: true })
}
