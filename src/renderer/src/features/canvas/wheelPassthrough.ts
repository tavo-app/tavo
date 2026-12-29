// 画布上「浮在 canvas-viewport 之外的那些层」的滚轮穿透。
//
// 为什么需要它：活终端在 PaneLayer、用户画的标记在 CanvasShapeLayer，两者都是
// .canvas-viewport 的**兄弟**节点，滚轮落在它们上面时事件传不到画布视口去 ——
// 于是鼠标一挪到终端或标记上，画布就滚不动、缩不了。
//
// 约定（沿用 PaneView 早就定下的那条，2026-08-31 拆成两半）：
//   · **平移**：没选中就把滚轮拿去驱动画布，选中了才放行给内容
//     （终端的 scrollback、便签的长文本）。选中了横着滑仍归画布（2026-12-21，wheelAxis.ts）。
//   · **缩放**：驱动画布，不看选中 —— 见下方 onWheel 里的说明。
//   · **最大化**（2026-11-23）：画布被盖住，平移缩放都不许动它。判定在 gestureOwner.ts。
// 提成共用是因为现在有两处要它 —— 各写一份的话，以后改缩放手感就得改两个地方，
// 而漏改的那个只会表现成「有的地方缩放手感不一样」，很难联想到这里。
import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { useStore } from '../../store'

export {
  clampContent,
  CONTENT_MAX,
  CONTENT_MIN,
  SCALE_MAX,
  SCALE_MIN,
  wheelZoomFactor,
  zoomContent,
  zoomViewport
} from './zoomMath.ts'
import { zoomViewport } from './zoomMath.ts'
import { wheelOwner } from './gestureOwner.ts'
import { canvasWheeling, noteCanvasWheel, whenCanvasStops } from './canvasWheel.ts'
import { lockScroll, wheelAxis } from './wheelAxis.ts'
import { liveMaximizedNode } from '../../store/canvas/selectors'

/** 这一下不给内容。内容已经滚起来的那一次滑动浏览器不让拦（cancelable=false），硬拦只会往控制台报错 */
export function holdWheel(e: WheelEvent): void {
  if (e.cancelable) e.preventDefault()
  e.stopPropagation()
}

let taken = false
/**
 * 起手先竖了一两下、随后才认出是横滑：第一下已经放行，浏览器开始滚里面的内容，之后不让拦，还把整次滑动的事件都钉在起手那个元素上。
 * 所以锁住里面的滚动层（不锁，斜着滑时对话跟着滚走几百像素），剩下的事件在 window 上接（窗口滑出屏幕就藏起来、监听跟着卸，画板会停在半路）。
 */
function takeOver(e: WheelEvent): void {
  taken = true
  const unlock = lockScroll(e.target as Element | null)
  const rest = (next: WheelEvent): void => {
    const st = useStore.getState()
    if (next.isTrusted && !next.cancelable && st.viewMode === 'canvas' && !liveMaximizedNode(st)) driveCanvas(next)
  }
  window.addEventListener('wheel', rest, { capture: true, passive: true })
  whenCanvasStops(() => {
    taken = false
    unlock()
    window.removeEventListener('wheel', rest, { capture: true })
  })
}

/** 把这一次滚轮拿去驱动画布视口：ctrl 是以光标为锚点缩放，否则平移。CanvasStage 也用这一份。 */
export function driveCanvas(e: WheelEvent): void {
  holdWheel(e)
  noteCanvasWheel()
  if (!taken && e.isTrusted && !e.cancelable) takeOver(e)
  const cur = useStore.getState().canvas.viewport
  const setViewport = useStore.getState().setViewport
  if (e.ctrlKey) {
    const vp = document.querySelector('.canvas-viewport')?.getBoundingClientRect()
    if (!vp) return
    setViewport(zoomViewport(e, vp, cur))
  } else {
    setViewport({ x: cur.x - e.deltaX, y: cur.y - e.deltaY })
  }
}

/**
 * 在 `ref` 上挂一个 capture 阶段的滚轮监听，把「不该归内容的滚轮」交给画布。
 *
 * @param enabled     false 时整个不挂（比如不在画布模式、或看板模式 —— 看板没有可平移的画布，
 *                    挂上去会一边吃掉 scrollback 一边偷偷平移画布视口，切回画布才发现画面跑了）
 * @param shouldRelease 返回 true = 这一次放行给内容（选中了 / 最大化了），false = 拿去驱动画布。
 *                    传事件进来是因为一层里可能有多个元素（标记层），要按落点判断是哪一个。
 *                    放行的只是竖着滑；横着滑还是归画布，内容自己要用两个方向的在外框写 `data-wheel-x`（wheelAxis.ts）。
 *
 * **必须 `passive: false`**，否则 preventDefault 无效、页面照旧滚。
 */
export function useCanvasWheelPassthrough(
  ref: RefObject<HTMLElement | null>,
  enabled: boolean,
  shouldRelease: (e: WheelEvent) => boolean
): void {
  // shouldRelease 每次渲染都是新函数，放进依赖会让监听反复重挂；但它读的是
  // props/state（PaneView 那边读 maximized 与 selKey），直接排除依赖就成了陈旧闭包、
  // 读到的是挂载那一刻的旧值。所以用 ref 每次渲染刷新，监听本身只挂一次。
  const releaseRef = useRef(shouldRelease)
  releaseRef.current = shouldRelease

  useEffect(() => {
    const el = ref.current
    if (!el || !enabled) return
    const onWheel = (e: WheelEvent): void => {
      // **缩放归画布** —— ctrl+滚轮 / 触控板捏合表达的是「看远看近」，对整块画布而言，
      // 光标恰好停在哪个终端或标记上是偶然。只有平移才问 shouldRelease。
      // 判定和 CanvasStage 的 onWheel 共用 gestureOwner.ts 那一份（含「最大化时画板坐标一律不动」：
      // 以前最大化的终端 / 对话上捏合会缩到底下看不见的画板，还原后画面变了）。
      const owner = wheelOwner({
        zooming: e.ctrlKey,
        maximized: !!liveMaximizedNode(useStore.getState()),
        carrying: canvasWheeling(),
        scalable: false,
        released: () => releaseRef.current(e),
        sideways: () => wheelAxis(e, el)
      })
      if (owner === 'content') return
      if (owner === 'canvas') return driveCanvas(e)
      holdWheel(e)
    }
    el.addEventListener('wheel', onWheel, { capture: true, passive: false })
    return () => el.removeEventListener('wheel', onWheel, { capture: true })
  }, [ref, enabled])
}
