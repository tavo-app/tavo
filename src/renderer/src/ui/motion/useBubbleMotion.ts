// 悬在岛下面那个气泡的动作：弹出来、收回去、宽高变了过渡过去。拖放的语音气泡（DropBubble）和操作电脑的小条（deskbar）共用。
import { useLayoutEffect, useRef } from 'react'

const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'
const still = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches

export function useBubbleMotion(ref: React.RefObject<HTMLDivElement | null>, { from, leaving, onSize }: {
  /** 从页面里哪一格弹出来；null = 从岛的下沿 */
  from: DOMRect | null
  leaving: 'up' | 'fade' | null
  onSize: (h: number) => void
}): void {
  // 弹出来：从选中的那一格飞到岛下面
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || still()) return
    const t = el.getBoundingClientRect()
    const at = from ? `translate(${from.x + from.width / 2 - t.x - t.width / 2}px, ${from.y + from.height / 2 - t.y - t.height / 2}px) scale(0.45, 0.8)` : 'translateY(-10px) scale(0.94)'
    el.animate([{ transform: `translateX(-50%) ${at}`, opacity: 0 }, { opacity: 1, offset: 0.35 }, { transform: 'translateX(-50%)', opacity: 1 }], { duration: 380, easing: 'cubic-bezier(0.3, 1.25, 0.5, 1)' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !leaving) return
    const up = leaving === 'up'
    el.animate([{ transform: 'translateX(-50%)', opacity: 1 }, { transform: `translateX(-50%) translateY(${up ? -34 : -8}px) scale(${up ? 0.5 : 0.96})`, opacity: 0 }],
      { duration: still() ? 0 : up ? 240 : 140, easing: 'cubic-bezier(0.4, 0, 0.6, 1)', fill: 'forwards' })
  }, [leaving])

  // 字多一行、换成回执：气泡的宽高过渡过去，不硬切
  const size = useRef<{ w: number; h: number } | null>(null)
  const sizing = useRef<Animation | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || leaving) return
    // 只认还在播的：播完的再 play() 会从头重放，气泡跳回旧高度，按钮从鼠标底下挪走（2026-12-21 点「停止」点空查出来的）
    const running = sizing.current?.playState === 'running' ? sizing.current : null
    const shown = running ? { w: el.offsetWidth, h: el.offsetHeight } : size.current
    running?.pause()
    // 自然尺寸要在没有过渡压着的时候量
    const at = running?.currentTime ?? null
    running?.cancel()
    const next = { w: el.offsetWidth, h: el.offsetHeight }
    const same = size.current && size.current.w === next.w && size.current.h === next.h
    if (same && running && at !== null) { running.currentTime = at; running.play(); return }
    size.current = next
    onSize(next.h)
    if (same || !shown || still()) { sizing.current = null; return }
    sizing.current = el.animate([{ width: `${shown.w}px`, height: `${shown.h}px` }, { width: `${next.w}px`, height: `${next.h}px` }], { duration: 240, easing: EASE })
  })
}
