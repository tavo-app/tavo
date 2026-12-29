import { useLayoutEffect, useRef, type RefObject, useEffect, useState } from 'react'
import { maximizeKeyframes, sameRect, FLIP_EASING, FLIP_MS, MAX_FLIP_ANIM_ID, type FlipRect } from './flip.ts'

/**
 * 元素的矩形一变就跑 FLIP（布局已到终态，只用 transform 把视觉倒推回起点再跑回去）。
 *
 * @param ref  要动的那个元素。它的 `left/top/width/height` 必须已经是终态。
 * @param rect 元素此刻的矩形；`null` = 这一轮不参与（比如被别人最大化盖住而 display:none，
 *             那时量出来的是 0，倒推会得到 Infinity，浏览器判整条 transform 无效）。
 */
export function useMaximizeFlip(ref: RefObject<HTMLElement | null>, rect: FlipRect | null, maximized: boolean): void {
  const last = useRef<FlipRect | null>(null)
  const lastMax = useRef(maximized)
  useLayoutEffect(() => {
    const el = ref.current
    const previousMax = lastMax.current
    lastMax.current = maximized
    // rect 为 null 时**把记忆一起清掉**：藏起来再出现，中间那段不该被当成一次跳变
    if (!el || !rect) {
      last.current = null
      return
    }
    const prev = last.current
    last.current = rect
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // 第一次挂载没有起点可倒推；几乎没变的也别动画（硬跑一遍只会闪一下）
    if (!prev || previousMax === maximized || sameRect(prev, rect)) return
    const CHEAP_MS = 20 // 120Hz 下一帧 8.3ms，20ms 已经是明显掉帧
    // Shrink keeps the old content layout during the compositor animation.
    // Reflowing rich content to its small target first causes cold glyph/image
    // rasterization at the enlarged FLIP scale (trace: ~115ms RasterDecoder).
    // Width/height stay CONSTANT, not interpolated; release to React's target
    // geometry once the transform finishes. No remount, cloned DOM or IPC capture.
    const shrinking = !maximized
    const keyframes = maximizeKeyframes(prev, rect, shrinking)
    // id：PaneView 的附属槽按它找这条 FLIP，等它真放完才淡入（paneAside.ts 的 startAsideFade）
    const anim = el.animate(keyframes,
      { duration: shrinking ? FLIP_MS.shrink : FLIP_MS.grow, easing: FLIP_EASING, id: MAX_FLIP_ANIM_ID }
    )
    anim.pause()
    anim.currentTime = 0
    let raf = 0
    let waited = 0
    let prevTs = performance.now()
    const tick = (ts: number): void => {
      const delta = ts - prevTs
      prevTs = ts
      if (delta > CHEAP_MS && waited++ < 4) {
        raf = requestAnimationFrame(tick)
        return
      }
      anim.play()
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      anim.cancel()
    }
    // 依赖逐字段列，不能只依赖 rect 对象 —— 调用方每次渲染都会新建一个对象字面量，
    // 那样每渲染一次都会重跑一遍 effect
  }, [ref, rect?.left, rect?.top, rect?.w, rect?.h, maximized])
}

/**
 * 「因为谁而藏着」—— 最大化时其它节点要 `display:none`，**但还原时要晚一点再放出来**。
 *
 * ── 为什么 ────────────────────────────────────────────────────────────────
 * 还原那一刻画布上所有被藏起来的节点同一帧全部恢复显示，2026-09-07 实测 55 个元素、
 * 一帧 50~120ms（冷启动更贵）。这笔开销落在收回动画的头上，用户看到的就是
 * 「回收动画会掉帧」。`useMaximizeFlip` 那边只能绕（等一帧不贵的再启动），
 * 绕的代价是动画晚开始 —— 眼睛看到的还是「点完先顿一下」。
 *
 * 所以这里治根：**把恢复显示推迟到收回动画放完之后**。反正它们在最大化期间本来就
 * 一直看不见，晚 260ms 出现不改变任何语义，而收回那段就没有别的活跟它抢帧了。
 *
 * ── 用法 ──────────────────────────────────────────────────────────────────
 * 调用方拿它算 `hiddenByMax`，**不要拿它算 `isMax` / 最大化的几何** —— 那两个必须
 * 用实时值，否则被还原的那个节点会晚 260ms 才开始缩，动画就没了。
 *
 * 正在被还原的那个节点自己**不会**被藏：它就是 `holder` 指的那个。
 */
export function useHidingHolder(live: MaxRef | null): MaxRef | null {
  const [holder, setHolder] = useState<MaxRef | null>(live)
  useEffect(() => {
    // 有人最大化了：**立刻**藏起其它节点，一帧都不能等（等了会看见它们压在上面）
    if (live) {
      setHolder(live)
      return
    }
    // 还原：多留一个收回动画的时长再放出来
    const t = setTimeout(() => setHolder(null), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : FLIP_MS.shrink)
    return () => clearTimeout(t)
  }, [live?.frameId, live?.nodeId])
  return live ?? holder
}

/** 最大化的那个节点的身份。跟 store 里 `maximizedNode` 同形，这里只取用得上的两个字段。 */
export interface MaxRef {
  frameId?: string
  nodeId: string
}
