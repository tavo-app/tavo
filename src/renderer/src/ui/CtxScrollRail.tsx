import { useEffect, useRef, useState } from 'react'

import { railPath, railThumb } from './ctxRail.ts'
import { settledRect } from './popOrigin.ts'

export function CtxScrollRail({
  host,
  scroller
}: {
  host: React.RefObject<HTMLElement | null>
  /** 真正在滚的那个元素，不给就是 host 自己。
   *  两栏菜单（左分类、右列表）滚的是右栏，但轨道仍要沿**整个菜单**的圆角边走 ——
   *  所以外形量 host，进度读 scroller。 */
  scroller?: React.RefObject<HTMLElement | null>
}): JSX.Element | null {
  /** 只在「菜单尺寸变了」时更新 —— 不跟着滚动走 */
  const [box, setBox] = useState<{
    x: number
    y: number
    w: number
    h: number
    r: number
    scrollable: boolean
  } | null>(null)
  const thumbRef = useRef<SVGPathElement>(null)

  useEffect(() => {
    const el = host.current
    const sc = scroller?.current ?? el
    if (!el || !sc) return

    const measure = (): void => {
      const b = settledRect(el)
      const r = parseFloat(getComputedStyle(el).borderTopRightRadius) || 0
      setBox({ x: b.left, y: b.top, w: b.right - b.left, h: b.bottom - b.top, r, scrollable: sc.scrollHeight > sc.clientHeight + 1 })
    }

    // 滑块：直接写属性，rAF 合帧。**不进 React。**
    let raf = 0
    const paint = (): void => {
      raf = 0
      const t = thumbRef.current
      if (!t) return
      const { len, at } = railThumb(sc.scrollTop, sc.scrollHeight, sc.clientHeight)
      t.setAttribute('stroke-dasharray', `${len} 1`)
      t.setAttribute('stroke-dashoffset', String(-at))
    }
    const onScroll = (): void => {
      // 已经排了一帧就别再排 —— 一帧内滚动事件可能来好几次
      if (!raf) raf = requestAnimationFrame(paint)
    }

    measure()
    onScroll()
    sc.addEventListener('scroll', onScroll, { passive: true })
    // 菜单高度会随搜索结果变（条数一变，能不能滚也跟着变）——
    // 只听 scroll 的话，搜到只剩两条时轨道还画着满长的滑块
    const ro = new ResizeObserver(() => {
      measure()
      onScroll()
    })
    ro.observe(el)
    if (sc !== el) ro.observe(sc)
    // 滚动区高度固定时（两栏菜单），换一批内容尺寸不变、ResizeObserver 不响 ——
    // 不听内容变化的话，从 33 项的分类切到 1 项的分类，轨道还画着上一批的
    const mo = sc !== el ? new MutationObserver(() => { measure(); onScroll() }) : null
    mo?.observe(sc, { childList: true, subtree: true })
    return () => {
      sc.removeEventListener('scroll', onScroll)
      ro.disconnect()
      mo?.disconnect()
      if (raf) cancelAnimationFrame(raf)
    }
  }, [host, scroller])

  // 装得下就不画：画一条静止的轨道只会让人以为它坏了
  if (!box || !box.scrollable) return null

  const d = railPath({ w: box.w, h: box.h, r: box.r })

  return (
    <svg
      className="cctx-rail"
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
      viewBox={`0 0 ${box.w} ${box.h}`}
      aria-hidden="true"
    >
      {/* 轨道：整段路径，很淡 —— 它只是告诉你「滑块会在这条线上走」 */}
      <path className="cctx-rail-track" d={d} />
      {/* 滑块：同一条路径，用 dash 只露出一段。
          `pathLength={1}` 把路径长度归一化成 1，于是 dasharray/offset 直接用
          `railThumb` 回的那两个 0–1 的数 —— 不用 `getTotalLength()`
          （那个要等 DOM 挂上才能算）。
          初值给满长：paint() 会在挂载后立刻覆盖，但中间那一帧不该是空的。 */}
      <path
        ref={thumbRef}
        className="cctx-rail-thumb"
        d={d}
        pathLength={1}
        strokeDasharray="1 1"
        strokeDashoffset="0"
      />
    </svg>
  )
}
