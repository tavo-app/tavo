import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { effortIndex, knownEffort } from './effortPosition'
import { effortLabel } from './effortLabel'
import {
  CELL, FRAME_MS, IDLE_MS, INPUT_THUMB_W, TRACK_H, cellsPath, commitFrames, effortScene, idleMotionOn, percentCell, trackCols,
  type EffortFrame, type StopTone,
} from './effortPixel.ts'
import { useT } from '../../i18n.ts'
import { usePerfTier } from '../../perfTierLive'
import { canvasMoving } from '../canvas/canvasMotion'

const reducedMotion = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
const STOP_TONES: StopTone[] = ['off', 'hood', 'core']

/**
 * 离散刻度映射能力目录；第 0 档始终表示不覆盖 CLI 默认值。
 *
 * 看得见的部分是一张像素 SVG（几何全在 effortPixel.ts）；原生 range 整个透明地盖在上面，
 * 键盘、读屏、拖动、提交仍然全靠它 —— 别为了画法把它换成自绘的 div。
 * 动效只有两种，都是低频定时器切帧（同像素团子，不用 CSS 无限动画）：
 *   · 落位 / 升档冲刺：松手或按键后 2 + 6 帧，降档只位移不冲
 *   · 常驻微动：有罩子的档位、没在拖也没在冲时，罩子尾巴的网点每 120ms 往后挪一格；
 *     页面隐藏或窗口失焦就停（主窗口 backgroundThrottling 关着，document.hidden 靠不住），弹层一关组件卸载也就停了
 * 系统「减弱动态效果」时两种都不播，只画静止姿态（微动还监听它的变化，开着弹层时切换也当场生效）。
 */
export function EffortSlider({ levels, value, onChange, defaultDescription, showCatalogId = true }: {
  levels: { id: string; label: string }[]
  value: string
  defaultDescription?: string
  showCatalogId?: boolean
  onChange: (value: string) => void
}): JSX.Element | null {
  const t = useT()
  const id = useId()
  const [drag, setDrag] = useState<number | null>(null)
  const [width, setWidth] = useState(0)
  const [frame, setFrame] = useState<EffortFrame | null>(null)
  const [phase, setPhase] = useState(0)
  const track = useRef<HTMLSpanElement>(null)
  const timer = useRef(0)
  const n = levels.length
  const index = value ? levels.findIndex(level => level.id === value) + 1 : 0
  const percent = drag ?? (n ? index / n * 100 : 0)
  const shownIndex = effortIndex(percent, n)
  // 低档不跑常驻微动（档位 P4）；落位 / 升档冲刺是点了才有的反馈，不受档位影响
  const tierAllowsIdle = usePerfTier()?.budgets.idleMotion ?? true
  const idle = idleMotionOn({ levels: n, width, dragging: drag !== null, framing: frame !== null, shown: shownIndex, allowed: tierAllowsIdle })

  useLayoutEffect(() => {
    const el = track.current
    if (!el) return
    const measure = (): void => setWidth(el.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [n > 0])
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (!idle) return
    // 「减弱动态效果」也要盯着变化：弹层开着时用户去系统里打开它，微动得当场停（真机验收抓到过只在开始时查一次）
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    let tick = 0, running = false
    // 画布镜头在动时跳过这一拍（canvasMotion.ts），不在平移中途触发重渲染
    const step = (): void => { if (!canvasMoving()) setPhase(p => (p + 1) % 4); tick = window.setTimeout(step, IDLE_MS) }
    const sync = (): void => {
      const still = document.hidden || !document.hasFocus() || !!reduce?.matches
      if (still && running) { running = false; clearTimeout(tick) }
      else if (!still && !running) { running = true; tick = window.setTimeout(step, IDLE_MS) }
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('blur', sync)
    window.addEventListener('focus', sync)
    reduce?.addEventListener('change', sync)
    return () => {
      clearTimeout(tick)
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('blur', sync)
      window.removeEventListener('focus', sync)
      reduce?.removeEventListener('change', sync)
    }
  }, [idle])

  if (!n) return null
  const cols = trackCols(width)
  const stopFrames = (): void => { clearTimeout(timer.current); setFrame(null) }
  const commit = (next: number): void => {
    const slot = effortIndex(next, n)
    const fromCx = frame?.cx ?? percentCell(percent, cols)
    stopFrames(); setDrag(null); onChange(slot ? levels[slot - 1].id : '')
    if (!width || reducedMotion()) return
    const frames = commitFrames(fromCx, percentCell(slot / n * 100, cols), slot, n, slot > index, cols)
    let i = 0
    const step = (): void => {
      if (i >= frames.length) { setFrame(null); return }
      setFrame(frames[i++]); timer.current = window.setTimeout(step, FRAME_MS)
    }
    step()
  }
  const selected = shownIndex > 0 ? levels[shownIndex - 1] : undefined
  // 常见档位名按界面语言走词典（CLI 给的 label 是写死的中文 / 英文长描述），认不出的 id 才用 CLI 的名字。
  // 穷尽 switch、不写 default：KNOWN_EFFORTS 加了一档而这里漏写，返回类型 string 会让 typecheck 报「缺少返回」
  const label = selected ? effortLabel(t, selected.id, levels) : t('chat.effort.followModel')
  const description = selected
    ? showCatalogId || !knownEffort(selected.id) ? t('chat.effort.appliesNext', { label, id: selected.id }) : t('chat.effort.appliesNextLabel', { label })
    : (defaultDescription ?? t('chat.effort.followDefault'))
  const W = cols * CELL
  const scene = width ? effortScene({ cols, levels: n, shown: shownIndex, frame: frame ?? { cx: percentCell(percent, cols) }, phase }) : null
  return <div className={`ac-effort-slider${selected ? ' pending' : ''}`} data-tip={t('chat.effort.tip', { desc: description })}>
    <span ref={track} className="ac-effort-track">
      {scene && <svg className="ac-effort-pixels" width={W} height={TRACK_H} viewBox={`0 0 ${W} ${TRACK_H}`} shapeRendering="crispEdges"
        aria-hidden="true" data-shown={shownIndex} data-hood={scene.hood.length > 0 ? '' : undefined} data-moving={frame ? '' : undefined}>
        <rect className="ac-effort-line" x={2} y={TRACK_H / 2 + 0.5} width={W - 4} height={1} />
        <rect className="ac-effort-cap" x={2} y={TRACK_H / 2 - 2.5} width={1} height={7} />
        <rect className="ac-effort-cap" x={W - 3} y={TRACK_H / 2 - 2.5} width={1} height={7} />
        <path className="ac-effort-hood" d={cellsPath(scene.hood)} />
        <path className="ac-effort-core" d={cellsPath(scene.core)} />
        {STOP_TONES.map(tone => <path key={tone} className="ac-effort-stop" data-tone={tone} d={cellsPath(scene.stops.filter(s => s.tone === tone).flatMap(s => s.cells))} />)}
        <path className="ac-effort-thumb" d={cellsPath(scene.thumb)} />
      </svg>}
      <input id={id} type="range" min={0} max={100} step={0.1} value={percent}
        style={{ width: W, '--effort-thumb-w': `${INPUT_THUMB_W}px` } as CSSProperties}
        aria-label={t('chat.effort.aria')} aria-valuetext={description}
        onPointerDown={stopFrames}
        onChange={e => { stopFrames(); setDrag(Number(e.target.value)) }}
        onPointerUp={e => commit(Number(e.currentTarget.value))}
        onPointerCancel={() => setDrag(null)}
        onBlur={e => { if (drag !== null) commit(Number(e.currentTarget.value)) }}
        onKeyDown={e => {
          const delta = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0
          if (delta || e.key === 'Home' || e.key === 'End') { e.preventDefault(); commit(e.key === 'Home' ? 0 : e.key === 'End' ? 100 : (shownIndex + delta) / n * 100) }
        }} />
    </span>
    <label htmlFor={id} className="ac-effort-value">{label}</label>
  </div>
}
