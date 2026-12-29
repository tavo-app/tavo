import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { playExitGhost } from './exitGhost.ts'
import { followInPage } from './popOrigin.ts'

// 给已有的弹层一行接上「弹层动效契约」（15a）：<PopExit> 包住它即可，createPortal 到 body 的和写在页面里的都行。
//   · 退场：卸载那一刻把根元素留一份副本放大渐隐（exitGhost）。PopExit 是 portal 内容里的一个组件，随弹层一起被删除，
//     所以它的 layout 清理在真元素移出文档之前跑（和 P1 的「本体单拎成子组件」是同一个道理）。
//   · 入场：根元素自己没有私有入场动画（computed animation-name 为 none）才补 data-pop，有私有动画的不碰（P4 再清）。
//   · 铺满视口的根（自带遮罩的对话框）按 scrim 处理：整层淡出、第一个子元素（卡片）单独放大渐隐；入场同理。
//   · 铺满视口、第一个子元素却是一条顶栏的，不是遮罩，它自己就是那扇窗（设计编辑器、撑满的原生对话框，2026-12-21）：入场整块从点击处放大，
//     退场整块淡出。当成遮罩的话只有顶栏一条在动。里面换根（设计 ↔ 动效）不算新弹出来的，不重播。
//   · 写在页面里的（2026-12-21）：原点由这里报到（popOrigin.ts 只守 body），退场副本放回原来的父节点。只盖住一块区域、不铺满视口的遮罩
//     这里认不出来，要自己写：遮罩 data-pop-scrim、里面的卡片 data-pop="panel"。
// span 是 display:contents，不参与布局；包进来的内容 DOM 结构不变。
const covers = (el: HTMLElement): boolean => {
  const r = el.getBoundingClientRect()
  return r.width >= window.innerWidth * 0.9 && r.height >= window.innerHeight * 0.9
}
/** 第一个子元素贴着上、左、右三边、又没铺到底，才是顶栏。四边留缝的是遮罩里的卡片；四边都贴着的是铺满的透明层（首次启动引导的开场） */
const isWindow = (root: HTMLElement): boolean => {
  const bar = root.firstElementChild?.getBoundingClientRect(), r = root.getBoundingClientRect()
  const flush = (a: number, b: number): boolean => Math.abs(a - b) < 2
  return !!bar && covers(root) && flush(bar.top, r.top) && flush(bar.left, r.left) && flush(bar.right, r.right) && !flush(bar.bottom, r.bottom)
}
const hasOwnAnimation = (el: HTMLElement): boolean => getComputedStyle(el).animationName !== 'none'

export function PopExit({ children }: { children?: ReactNode }): JSX.Element {
  const ref = useRef<HTMLSpanElement>(null), windowed = useRef(false)
  useLayoutEffect(() => {
    const root = ref.current?.firstElementChild as HTMLElement | null
    if (!root) windowed.current = false
    if (!root || root.hasAttribute('data-pop') || root.hasAttribute('data-pop-scrim')) return
    if (isWindow(root)) {
      if (!windowed.current && !hasOwnAnimation(root)) root.setAttribute('data-pop', 'panel')
      windowed.current = true
    } else if (covers(root)) {
      if (!hasOwnAnimation(root)) root.setAttribute('data-pop-scrim', '')
      const card = root.firstElementChild as HTMLElement | null
      if (card && !card.hasAttribute('data-pop') && !hasOwnAnimation(card)) card.setAttribute('data-pop', 'panel')
    } else if (!hasOwnAnimation(root)) root.setAttribute('data-pop', '')
  })
  useLayoutEffect(() => {
    if (ref.current && ref.current.parentElement !== document.body) followInPage(ref.current)
    return () => {
      const root = ref.current?.firstElementChild as HTMLElement | null
      if (!root) return
      const parent = ref.current!.parentElement
      // 原生模态框在顶层，按视口摆，副本仍放 body
      const inside = parent === document.body || root instanceof HTMLDialogElement ? null : parent
      if (isWindow(root)) playExitGhost([root], { scrim: true, inside })
      else if (covers(root) || root.hasAttribute('data-pop-scrim')) {
        const card = root.querySelector(':scope > [data-pop]') ?? root.firstElementChild
        card?.setAttribute('data-pop-card', '')
        playExitGhost([root], { scrim: true, cardSelector: '[data-pop-card]', inside })
      } else playExitGhost([root], { inside })
    }
  }, [])
  return <span ref={ref} style={{ display: 'contents' }}>{children}</span>
}
