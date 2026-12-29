import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { PRESENCE_FALLBACK_MS, phaseAfterAnimationEnd, phaseAfterFallback, phaseFor, presenceView, type PresencePhase } from './presenceModel.ts'

/**
 * 让弹层「延后卸载到退场动画结束」（放大渐隐，见 ui-controls.css 的 [data-pop]）。
 *
 * 用法：
 *   const { mounted, dataState, onAnimationEnd } = usePresence(open)
 *   if (!mounted) return null
 *   return createPortal(<div data-pop data-state={dataState} onAnimationEnd={onAnimationEnd}>…</div>, document.body)
 *
 * 省资源的取舍（15a「弹层动效契约」）：
 *   · 卸载由 animationend 驱动，没有 rAF、没有逐帧 JS；
 *   · 只有一个兜底定时器，animationend 先到、或期间被重新打开，它都会随 phase 变化被清掉；
 *   · 减弱动态效果 / 页面不可见：不播退场，直接卸载。
 * 注意：退场的 140ms 里弹层在逻辑上已经关了 —— 焦点归还、点外关闭这些仍按「已关」处理，别等动画结束再做。
 */
export function usePresence(open: boolean, fallbackMs: number = PRESENCE_FALLBACK_MS): {
  mounted: boolean
  dataState: 'open' | 'closing'
  onAnimationEnd: (e: React.AnimationEvent) => void
} {
  const [phase, setPhase] = useState<PresencePhase>(open ? 'open' : 'unmounted')
  useLayoutEffect(() => {
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    setPhase((p) => phaseFor(p, { open, reduced, hidden: typeof document !== 'undefined' && document.hidden }))
  }, [open])
  useEffect(() => {
    if (phase !== 'closing') return
    const t = window.setTimeout(() => setPhase(phaseAfterFallback), fallbackMs)
    return () => window.clearTimeout(t)
  }, [phase, fallbackMs])
  const onAnimationEnd = useCallback((e: React.AnimationEvent): void => {
    setPhase((p) => phaseAfterAnimationEnd(p, e.target === e.currentTarget))
  }, [])
  return { ...presenceView(phase), onAnimationEnd }
}
