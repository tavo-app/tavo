// 角色头像：一个简单形状当脸 + 团子的竖眼 + 右上角的绿色耳灯，用换了色相的渐变画出体积。
// 脸形在 roleFaceShapes.ts、取色在 roleFaceShade.ts、切帧在 frameTicker.ts（都是纯逻辑、有测试），这里只管画和什么时候别动。
//
// 眼睛和灯位那圈缝是遮罩挖出来的真镂空，所以底下是什么底色就透出什么。颜色分两层：
//   · 脸的三段色按角色色算好，暗 / 亮两套都写成这个元素自己的自定义属性；
//   · 用哪一套、耳灯什么颜色，由 roleFace.css 跟着 `data-theme` 挑 —— 切主题不用重渲染。
//
// 会动的只有两件事，规矩照像素团子（dangoGrid.ts 的帧序列）：空闲时约 3.6 秒眨一次眼，在跑时灯按终端光标的节奏亮灭、
// 眼睛左右看。和团子同一套「别动」的闸门：卸载清表；隐藏 / 滚出屏幕 / 窗口失焦时停在第 0 帧；系统「减弱动态效果」只画第 0 帧
// （这一项和团子一样只在出现的那一刻读一次，开着的时候改系统设置，要等它下次出现才生效）。
//
// 同屏会有好几个头像（侧栏、工作栏「协作」页、协作看板与专家库）：在跑的灯对齐到同一个节拍一起闪，不各闪各的；
// 空闲的眼睛反过来错开，第一下各等各的，一列头像不会同一刻齐刷刷眨眼（两种走法都在 frameTicker.ts；
// 各等多久按名额号算，同时挂着的空闲头像的号始终连续）。
//
// 分成两层：RoleFaceFrame 只管「把这一帧画出来」，RoleFace 在外面管定时器。测试直接把帧喂给前者。
import { forwardRef, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react'
import { dangoTimeline, type DangoFrame } from './dangoGrid.ts'
import { createFrameTicker, createSlotPool, faceTickerOptions, latestIntersecting } from './frameTicker.ts'
import { roleFaceTones } from './roleFaceShade.ts'
import { faceEyeBoxes, faceLightBox, faceLightGap, roleFaceShape, type FaceBox, type FacePart } from './roleFaceShapes.ts'
import { ErrorBoundary } from '../ErrorBoundary'
import './roleFace.css'

/** 空闲（灯常亮，偶尔眨眼）或在跑（灯亮灭，眼睛左右看） */
export type RoleFaceState = 'idle' | 'run'

interface RoleFaceLook {
  /** 内置角色的 id；自建角色、插件岗位、没选角色不传，画团子脸 */
  face?: string
  /** 角色色（#rrggbb）。不传或认不出时用团子灰 */
  color?: string
  size?: number
  className?: string
}

const round = (v: number): number => Math.round(v * 100) / 100

function Part({ part }: { part: FacePart }): JSX.Element {
  if (part.k === 'circle') return <circle cx={part.cx} cy={part.cy} r={part.r} />
  if (part.k === 'ellipse') return <ellipse cx={part.cx} cy={part.cy} rx={part.rx} ry={part.ry} />
  if (part.k === 'rect') return <rect x={part.x} y={part.y} width={part.w} height={part.h} rx={part.r} />
  if (part.stroke === undefined) return <path d={part.d} />
  return <path d={part.d} fill={part.line ? 'none' : undefined} strokeWidth={part.stroke} strokeLinecap="round" strokeLinejoin="round" />
}

function Box({ box, fill, className }: { box: FaceBox; fill?: string; className?: string }): JSX.Element {
  return <rect className={className} x={round(box.x)} y={round(box.y)} width={round(box.w)} height={round(box.h)} rx={round(box.r)} fill={fill} />
}

/** 画出某一帧（不给帧就是第 0 帧：灯亮、眼睛睁着）。自己不带定时器 */
export const RoleFaceFrame = forwardRef<SVGSVGElement, RoleFaceLook & { frame?: DangoFrame }>(function RoleFaceFrame(
  { face, color, frame = {}, size = 18, className }, ref
) {
  const shape = useMemo(() => roleFaceShape(face), [face])
  const tones = useMemo(() => roleFaceTones(color), [color])
  const uid = 'rf-' + useId().replace(/[^A-Za-z0-9]/g, '')
  const vars = {
    '--rf-hl-d': tones.dark.hl, '--rf-base-d': tones.dark.base, '--rf-sh-d': tones.dark.sh,
    '--rf-hl-l': tones.light.hl, '--rf-base-l': tones.light.base, '--rf-sh-l': tones.light.sh
  } as CSSProperties
  return (
    <svg
      ref={ref}
      className={className ? `role-face ${className}` : 'role-face'}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      style={vars}
      data-face={shape.id}
      data-light={frame.earOn === false ? 'off' : undefined}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        {/* 光从左上来：亮面在左上，暗面在右下。用画框坐标，拼成一张脸的几块共用同一片明暗 */}
        <radialGradient id={`${uid}-body`} gradientUnits="userSpaceOnUse" cx="8" cy="6.4" r="19">
          <stop offset={0} className="rf-stop-hl" />
          <stop offset={0.46} className="rf-stop-base" />
          <stop offset={1} className="rf-stop-sh" />
        </radialGradient>
        <radialGradient id={`${uid}-light`} cx="0.34" cy="0.3" r="0.95">
          <stop offset={0} className="rf-stop-light-hl" />
          <stop offset={0.5} className="rf-stop-light" />
          <stop offset={1} className="rf-stop-light-sh" />
        </radialGradient>
        <mask id={`${uid}-holes`} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <rect width="24" height="24" fill="#fff" />
          {faceEyeBoxes(shape, frame).map((box, i) => <Box key={i} box={box} fill="#000" />)}
          <Box box={faceLightGap(shape)} fill="#000" />
        </mask>
      </defs>
      <g mask={`url(#${uid}-holes)`} fill={`url(#${uid}-body)`} stroke={`url(#${uid}-body)`} strokeWidth={0}>
        {shape.parts.map((part, i) => <Part key={i} part={part} />)}
      </g>
      <Box className="rf-light" box={faceLightBox(shape)} fill={`url(#${uid}-light)`} />
    </svg>
  )
})

/** 这个窗口里错开空闲眨眼用的名额：同时挂着的空闲头像各占一个号，卸载时还回来（号连续才错得开，见 frameTicker.ts） */
const blinkSlots = createSlotPool()

type RoleFaceProps = RoleFaceLook & {
  state?: RoleFaceState
  pauseWhenBlurred?: boolean
}

/** 头像出错时的兜底（2026-11-28 发版前修复 R2）：同尺寸、同类名的团子脸 + 团子灰（不读可能坏掉的角色色与脸），第 0 帧、不出字。
 *  用的就是「没选头像」那张现成的脸，不另画图形；布局尺寸不变，所在的行 / 芯片不跳 */
export function RoleFaceFallback({ size, className }: Pick<RoleFaceLook, 'size' | 'className'>): JSX.Element {
  return <RoleFaceFrame size={size} className={className} />
}

/** 每个头像自带一层错误边界：一张脸读到坏数据只换成团子脸，不冒泡到根级把整窗卸掉（侧栏、工作栏、协作看板、成员卡等六处自动受益） */
export function RoleFace(props: RoleFaceProps): JSX.Element {
  return (
    <ErrorBoundary label="role-face" fallback={() => <RoleFaceFallback size={props.size} className={props.className} />}>
      <LiveRoleFace {...props} />
    </ErrorBoundary>
  )
}

function LiveRoleFace({ state = 'idle', pauseWhenBlurred = true, ...look }: RoleFaceProps): JSX.Element {
  const timeline = useMemo(() => dangoTimeline(state), [state])
  const [step, setStep] = useState(0)
  const ref = useRef<SVGSVGElement>(null)

  useEffect(() => {
    setStep(0)
    if (timeline.length < 2) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    // 号在这里领、在清理里还（不在渲染时领：被丢弃的那次渲染没有清理，号就还不回来了）。在跑的对齐全局节拍，用不着号
    const slot = state === 'run' ? -1 : blinkSlots.claim()
    const ticker = createFrameTicker(timeline.map(([, ms]) => ms), setStep, {
      after: (cb, ms) => window.setTimeout(cb, ms),
      clear: id => window.clearTimeout(id)
    }, faceTickerOptions(state, slot, () => performance.now()))
    let onScreen = true
    // 主窗口里「看不见」包括失焦：backgroundThrottling 关着，document.hidden 可能一直是 false（见 Dango.tsx）
    const sync = (): void => ticker.setVisible(!(document.hidden || !onScreen || (pauseWhenBlurred && !document.hasFocus())))
    const el = ref.current
    const observer = el ? new IntersectionObserver(entries => { onScreen = latestIntersecting(entries); sync() }) : null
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
      ticker.dispose()
      if (slot >= 0) blinkSlots.release(slot)
    }
  }, [timeline, state, pauseWhenBlurred])

  return <RoleFaceFrame ref={ref} {...look} frame={timeline[step]?.[0]} />
}
