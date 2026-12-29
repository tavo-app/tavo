// 画布模块里**自带缩放 / 滚动算法**的内容用它收滚轮：事件到此为止，画板一下都收不到。
//
// 为什么不能写 JSX 的 onWheel + e.stopPropagation()：React 的监听挂在根节点上，
// 画板的监听是 .canvas-viewport 上的原生监听 —— 冒泡先到画板、后到 React，
// 于是 React 里的 stopPropagation 永远晚一步（图片模块 2026-11-23 的事故：图片放大的同时画板也在缩 / 平移）。
// 而且 React 的 wheel 是 passive 的，preventDefault 也不生效。两件事都只能靠挂在自己元素上的原生监听。
import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'

/** @param enabled false 时整个不挂，滚轮照常归画板（未选中的模块） */
export function useOwnedWheel(ref: RefObject<HTMLElement | null>, enabled: boolean, onWheel: (e: WheelEvent) => void): void {
  const handler = useRef(onWheel)
  handler.current = onWheel
  useEffect(() => {
    const el = ref.current
    if (!el || !enabled) return
    const on = (e: WheelEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      handler.current(e)
    }
    el.addEventListener('wheel', on, { passive: false })
    return () => el.removeEventListener('wheel', on)
  }, [ref, enabled])
}
