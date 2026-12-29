import { useLayoutEffect, useRef, type RefObject } from 'react'
import { textWeight } from './pluginExecLayout.ts'

type Box = Pick<HTMLElement, 'scrollWidth' | 'clientWidth' | 'scrollHeight' | 'clientHeight'>
type FitEl = Box & Pick<HTMLElement, 'textContent' | 'getAttribute' | 'setAttribute' | 'hasAttribute' | 'removeAttribute'> & { dataset: { full?: string } }

/** 内容比框大（被省略号 / 行数截断吃掉了一部分）。留 1px 余量：小数像素的取整会让刚好放下的也差 1 */
export function isClipped(el: Box): boolean {
  return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1
}

/** 被截断 → data-tip = 全文（data-full 优先，没有就取元素文字）；没被截 → 拿掉 data-tip */
export function syncFitTip(el: FitEl): void {
  const full = (el.dataset.full ?? el.textContent ?? '').trim()
  if (full && isClipped(el)) {
    if (el.getAttribute('data-tip') !== full) el.setAttribute('data-tip', full)
  } else if (el.hasAttribute('data-tip')) el.removeAttribute('data-tip')
}

/** 卡片根上挂一次：每次渲染后对一遍 data-fit 名单（querySelectorAll 不读布局），新挂上的开始量、卸掉的停止量 */
export function useFitTips(root: RefObject<HTMLElement>): void {
  const ro = useRef<ResizeObserver | null>(null)
  const seen = useRef(new Set<HTMLElement>())
  useLayoutEffect(() => {
    const box = root.current
    if (!box || typeof ResizeObserver === 'undefined') return
    if (!ro.current) ro.current = new ResizeObserver((entries) => { for (const e of entries) syncFitTip(e.target as HTMLElement) })
    const now = new Set(box.querySelectorAll<HTMLElement>('[data-fit]'))
    for (const el of seen.current) if (!now.has(el)) { ro.current.unobserve(el); seen.current.delete(el) }
    for (const el of now) if (!seen.current.has(el)) { ro.current.observe(el); seen.current.add(el) }
  })
  useLayoutEffect(() => () => { ro.current?.disconnect(); ro.current = null; seen.current.clear() }, [])
}

/** 表单里 ≤ 4 项的下拉画成一排分段按钮；选项字多了一排放不下（每格只剩几个字）就改竖排，每项占整行宽。
 *  按字重判（中日韩 2、其余 1，同 textWeight）：单项超过 12（约 6 个汉字 / 12 个字母）或合计超过 30 就竖排。 */
export const SEG_ITEM_MAX = 12
export const SEG_TOTAL_MAX = 30
export function segStacked(labels: readonly string[]): boolean {
  let total = 0
  for (const l of labels) {
    const w = textWeight(l)
    if (w > SEG_ITEM_MAX) return true
    total += w
  }
  return total > SEG_TOTAL_MAX
}

/** 输入框字数快到上限时显示「已输 / 上限」（到 80% 才出现，平时不占地方）；maxLength 让多的打不进去，计数让人知道为什么打不进去 */
export function countShown(len: number, max: number): boolean {
  return max > 0 && len >= Math.ceil(max * 0.8)
}
