// 最大化时工作栏面板不压输入区（2026-11-30 Ruling 12，Task 4A 修补轮 1）。
//
// 输入区（`.ac-composer-stack`，空态在 AgentChatView、对话态在 ChatToolbar）挂 `useComposerClearance()` 给的回调 ref：
// 一个 ResizeObserver 盯输入区与它所在的 `.pane`，**只在它们改尺寸时**量一次「输入区顶 → pane 底」的距离
// （布局像素，走 offsetTop 链：画布缩放与最大化 FLIP 都是 transform，不影响它），经 PaneAsideContext 的
// `setComposerClear` 交给 PaneView；PaneView 再经 `asideStyle()` 把它写成槽上的 `--aside-composer`（只在最大化时）。
// conversationShelf.css 最大化时用它把面板高度收在输入区上方 8px。没有每帧 JS；工作栏（ConversationShelf）自己不量。
// 这里只管报；怎么落地归 PaneView：最新值总记在 ref 里，只有最大化时才提交成 state（这时槽上才写 --aside-composer），
// 而且在这个观察器回调里 flushSync 当场提交——普通 setState 晚一个任务，输入区长高的那一帧面板压住输入区 84px（Ruling 15，
// Task 4B 真机逐帧抓到）；没最大化时不渲染（4B 评审 I-2 / T4A-r1），进最大化那一刻用 ref 里的值作初值。
import { useCallback, useContext, useLayoutEffect, useRef } from 'react'
import { PaneAsideContext } from './PaneAsideContext.ts'

/** The bits of an element the clearance reads (structural, so the arithmetic is testable without a DOM). */
export type OffsetBox = { offsetTop: number; offsetParent: OffsetBox | null; clientTop: number; offsetHeight: number }

/**
 * Distance from the composer's top edge to the pane's bottom (border-box) edge, in layout px — the height the maximized
 * shelf panel must keep clear. Null when `pane` is not on the composer's offset chain (detached / display:none /
 * not its pane). Assumes no scrolled container between them (the composer sits at the bottom of the chat column).
 */
export function composerClearance(el: OffsetBox, pane: OffsetBox): number | null {
  let y = 0,
    e: OffsetBox = el
  while (e !== pane) {
    y += e.offsetTop
    const p = e.offsetParent
    if (!p) return null
    if (p !== pane) y += p.clientTop
    e = p
  }
  return Math.max(0, Math.round(pane.offsetHeight - pane.clientTop - y))
}

/** Callback ref for a chat's composer: reports its clearance to the pane's aside slot whenever the composer or the pane resizes. */
export function useComposerClearance(): (el: HTMLElement | null) => void {
  const { setComposerClear } = useContext(PaneAsideContext)
  const observer = useRef<ResizeObserver | null>(null)
  return useCallback(
    (el: HTMLElement | null) => {
      observer.current?.disconnect()
      observer.current = null
      const pane = el?.closest<HTMLElement>('.pane')
      if (!el || !pane) return
      // Fires once on observe and then only on a size change of either box (typing more lines, attachments, maximize /
      // restore, window resize). A leaving composer keeps the last value: the next one reports on its first observation.
      // offsetParent on the DOM is typed Element; on this chain every offset parent is an HTMLElement
      const at = el as unknown as OffsetBox,
        box = pane as unknown as OffsetBox
      observer.current = new ResizeObserver(() => {
        const v = composerClearance(at, box)
        // PaneView decides: a ref always, a same-frame commit only while maximized (see the file head)
        if (v !== null) setComposerClear(v)
      })
      observer.current.observe(el)
      observer.current.observe(pane)
    },
    [setComposerClear]
  )
}

/** The split Bot has two headings. Reserve their measured layout height above the rail as fonts/width change.
 * Only sizes trigger observation; there is no camera measurement, polling or React state update. */
export function useSplitShelfHeading<T extends HTMLElement = HTMLElement>(split:boolean) {
  const {el:aside}=useContext(PaneAsideContext)
  const ref=useRef<T>(null)
  useLayoutEffect(()=>{
    const heading=ref.current,pane=heading?.closest<HTMLElement>('.pane')
    if(!split||!aside||!heading||!pane)return
    const measure=()=>{
      const clearance=composerClearance(heading as unknown as OffsetBox,pane as unknown as OffsetBox)
      if(clearance!==null)aside.style.setProperty('--bot-shelf-head',(pane.offsetHeight-clearance+heading.offsetHeight)+'px')
    }
    const observer=new ResizeObserver(measure)
    observer.observe(heading);observer.observe(pane)
    const chrome=pane.querySelector('.pane-header')
    if(chrome)observer.observe(chrome)
    measure()
    return ()=>{observer.disconnect();aside.style.removeProperty('--bot-shelf-head')}
  },[split,aside])
  return ref
}
