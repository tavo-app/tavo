// 镜头 → DOM 直写（2026-10-22，画布流畅度 P3）。
//
// 平移 / 缩放每帧都 setViewport。原来 `CanvasStage` 订阅 `canvas.viewport` 来写世界层 transform 和点阵背景，
// 于是**每一帧整棵画布世界（全部 Frame、全部节点组件）都走一遍 React 重渲染**——而它真正用到镜头的只有这两处样式
// 和缩放百分比。上限实验（docs/verification/canvas-perf：内容完全不画）证明低倍缩放的瓶颈在主线程，不在绘制。
//
// 现在：组件不订阅镜头，这里订阅 store、镜头对象一变就直接写 style。写法与原来的行内样式逐字相同
// （`vpTransform` / `dotGridStyle`），所以镜头滑行的 WAAPI 动画撤掉后露出的仍是同一份值（03b「镜头滑行的不变量」）。
// 不**常驻**加 will-change（03b「画布世界层不加 will-change」）；放大手势中的临时钉住见 zoomPin.ts（只放大时挂、停手即撤）。

import { useLayoutEffect, type RefObject } from 'react'
import { useStore } from '../../store'
import { dotGridStyle } from './dotGrid'
import { applyZoomPin } from './zoomPin'

type Vp = { x: number; y: number; scale: number }

export const worldTransform = (vp: Vp): string => `translate(${vp.x}px, ${vp.y}px) scale(${vp.scale})`

/** 把点阵样式写到元素上（与 `style={dotGridStyle(vp)}` 等价） */
export function applyDotGrid(el: HTMLElement, vp: Vp): void {
  const g = dotGridStyle(vp)
  el.style.backgroundSize = g.backgroundSize
  el.style.backgroundPosition = g.backgroundPosition
  el.style.setProperty('--grid-fade', g['--grid-fade'])
}

/**
 * 镜头变化时直接写 DOM，不触发组件重渲染。
 * `world` 们写 transform；`grid` 写点阵背景。挂载时先同步写一次（layout effect，首帧前）。
 */
export function useViewportDom(worlds: RefObject<HTMLElement | null>[], grid?: RefObject<HTMLElement | null>, opts?: { zoomPin?: boolean }): void {
  const write = (vp: Vp): void => {
    const t = worldTransform(vp)
    for (const r of worlds) {
      if (!r.current) continue
      // 先于 transform 写：will-change 与新倍率落在同一帧提交，Chromium 才保留旧图块而不是按新倍率重栅格
      if (opts?.zoomPin) applyZoomPin(r.current, vp.scale)
      if (r.current.style.transform !== t) r.current.style.transform = t
    }
    if (grid?.current) applyDotGrid(grid.current, vp)
  }
  // 每次组件渲染后补写一次：元素可能是这次渲染才挂上的（例如标记层切回画布视图），订阅那边不会再触发。
  // 现在组件只在非镜头原因时渲染，次数很少
  useLayoutEffect(() => write(useStore.getState().canvas.viewport))
  useLayoutEffect(() => {
    let last: Vp | null = null
    return useStore.subscribe((s) => {
      const vp = s.canvas.viewport
      if (vp === last) return
      last = vp
      write(vp)
    })
    // ref 对象本身稳定；订阅挂一次即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}

/** 节点「不是最大化」时给镜头选择器的固定返回值：模块级常量，选择器每帧返回同一个对象 = 不重渲染 */
export const IDLE_VP: Vp = Object.freeze({ x: 0, y: 0, scale: 1 })
