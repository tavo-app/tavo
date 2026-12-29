// TAVO 团子：只更换绘制层；节奏由 dangoGrid.ts 决定，呼吸灯不进全屏动画。
//
// **为什么不用 CSS 动画**：仓库有一条自动检查（scripts/check-animations.mjs），起因是常驻的呼吸点
// 把 GPU 烧到 23%。团子只在少数时刻换表情，用低频定时器切帧、没有每帧循环，比任何无限 CSS 动画都省。
//
// 三道「别切」的闸门，和 ThinkingOrb 同一套：
//   · 组件卸载 → 清定时器
//   · 不可见 → 停在第 0 帧，回来再续。主窗口里「不可见」包括失焦（backgroundThrottling 关着，
//     document.hidden 可能一直是 false，见 03 号图纸）；灵动岛例外 —— 它本来就在主窗口没焦点时显示，
//     只能按自己的 visibility 停，所以由调用方传 pauseWhenBlurred={false}
//   · 系统「减弱动态效果」→ 只画第 0 帧
import { forwardRef, useEffect, useId, useMemo, useRef, useState } from 'react'
import { dangoTimeline, type DangoFrame, type DangoState } from './dangoGrid.ts'
import { rippleParts, rippleMetrics } from './dangoRipple.ts'
import './dangoRipple.css'

export type { DangoState }

export function Dango({ state, size = 24, pauseWhenBlurred = true, className }: {
  state: DangoState
  /** CSS 像素宽；所有尺寸使用同一无脚轮廓，小尺寸按档省略装饰线 */
  size?: number
  pauseWhenBlurred?: boolean
  className?: string
}): JSX.Element {
  const timeline = useMemo(() => dangoTimeline(state), [state])
  const [step, setStep] = useState(0)
  const ref = useRef<SVGSVGElement>(null)

  useEffect(() => {
    setStep(0)
    if (timeline.length < 2) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    let timer = 0
    let i = 0
    let running = false
    let onScreen = true
    const tick = (): void => {
      i = (i + 1) % timeline.length
      setStep(i)
      timer = window.setTimeout(tick, timeline[i][1])
    }
    const start = (): void => { if (running) return; running = true; timer = window.setTimeout(tick, timeline[i][1]) }
    const stop = (): void => { if (!running) return; running = false; clearTimeout(timer); i = 0; setStep(0) }
    const sync = (): void => {
      const hidden = document.hidden || !onScreen || (pauseWhenBlurred && !document.hasFocus())
      hidden ? stop() : start()
    }
    const el = ref.current
    const observer = el ? new IntersectionObserver(entries => { onScreen = entries[0]?.isIntersecting ?? false; sync() }) : null
    if (el && observer) observer.observe(el)
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('blur', sync)
    window.addEventListener('focus', sync)
    sync()
    return () => {
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('blur', sync)
      window.removeEventListener('focus', sync)
      observer?.disconnect()
      clearTimeout(timer)
    }
  }, [timeline, pauseWhenBlurred])

  return <DangoFrameArt ref={ref} state={state} size={size} frame={timeline[step]?.[0]} className={className} />
}

/** Static frame: used by both the low-frequency status clock and the assistant's existing interaction states. */
export const DangoFrameArt = forwardRef<SVGSVGElement, {
  state: DangoState; size?: number; frame?: DangoFrame; className?: string; joy?: boolean
}>(function DangoFrameArt({state, size=24, frame={}, className, joy=false}, ref) {
  const { body, face } = rippleParts(state,frame,joy)
  const { area, width, height, viewBox, rings, near, far, line } = rippleMetrics(size)
  // The island snapshots the outgoing frame. Changed geometry must not resolve its old mask in the new frame.
  const id = 'dg'+useId().replace(/[^\w-]/g,'')+'-'+state+(frame.earOn===false?'b':'a')+(frame.eyeDx??0)+(frame.closed?'c':'o')+(joy?'j':'')
  const url = (key: string): string => 'url(#'+id+'-'+key+')'
  const wave = (name: string, distance: number): JSX.Element =>
    <mask id={id+'-'+name} maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" {...area}>
      <path d={body} fill="white" stroke="white" strokeWidth={+(2*distance+line).toFixed(3)} strokeLinejoin="round" strokeLinecap="round"/>
      <path d={body} fill="black" stroke="black" strokeWidth={+(2*distance-line).toFixed(3)} strokeLinejoin="round" strokeLinecap="round"/>
    </mask>
  const cut = body+face
  return <svg ref={ref} xmlns="http://www.w3.org/2000/svg" className={className ? 'dango '+className : 'dango'}
    width={width} height={height} viewBox={viewBox} data-pose={state} data-rings={rings} aria-hidden="true" focusable="false">
    <defs>
      <radialGradient id={id+'-skin'} gradientUnits="userSpaceOnUse" cx="34.67" cy="25.07" r="63.33">
        <stop stopColor="var(--dango-hl)"/><stop offset=".46" stopColor="var(--dango-base)"/><stop offset="1" stopColor="var(--dango-sh)"/>
      </radialGradient>
      {rings===2 && wave('outer',far)}{rings>=1 && wave('inner',near)}
      {rings>0 && <>
        <clipPath id={id+'-cut'} clipPathUnits="userSpaceOnUse"><path d={cut} clipRule="evenodd" fillRule="evenodd"/></clipPath>
        <linearGradient id={id+'-turn'} x1="0" y1="0" x2=".75" y2="1"><stop stopColor="var(--dango-lip)"/><stop offset="1" stopColor="var(--dango-foot)"/></linearGradient>
        <linearGradient id={id+'-rim'} x1="0" y1="0" x2=".8" y2="1"><stop stopColor="var(--dango-edge)" stopOpacity=".74"/><stop offset=".62" stopColor="var(--dango-edge)" stopOpacity=".12"/><stop offset="1" stopColor="var(--dango-edge)" stopOpacity="0"/></linearGradient>
      </>}
    </defs>
    {rings===2 && <rect data-layer="outer" {...area} fill="var(--dango-echo)" opacity={0.5} mask={url('outer')}/>}
    {rings>=1 && <rect data-layer="inner" {...area} fill="var(--dango-echo)" mask={url('inner')}/>}
    {rings===0 ? <path data-layer="shell" d={cut} fillRule="evenodd" fill={url('skin')}/> :
      <g data-layer="shell" clipPath={url('cut')}>
        <path d={body} fill={url('turn')}/><path d={body} transform="translate(-.42 -1.60)" fill={url('skin')}/>
        <path d={body} fill="none" stroke={url('rim')} strokeWidth="1.55"/>
        {rings===2 && <path d={face} transform="translate(0 .43)" fill="var(--dango-edge)" opacity=".47"/>}
      </g>}
  </svg>
})
