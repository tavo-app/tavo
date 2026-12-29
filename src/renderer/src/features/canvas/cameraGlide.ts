
import {
  planGlide,
  vpTransform,
  flipTransform,
  IDENTITY,
  lerpVp,
  vpFromMatrix,
  GLIDE_EASE,
  GLIDE_EXTRA_CAP,
  type GlideOptions,
  type GlidePlan,
  type GlideVp,
  type WorldRect,
  type WorldSegment
} from '../../store/canvas/glidePlan'
import { dotGridLevel, dotGridStyle } from './dotGrid'
import { holdCanvasMotion } from './canvasMotion'

const FLAG = 'eas.cameraGlide'
const GRID_FLAG = 'eas.cameraGlide.grid'
const ZOOM_FLAG = 'eas.cameraGlide.zoomGlide'
const CAP_FLAG = 'eas.cameraGlide.cap'
/**
 * 两端缩放都不低于它才动画（见 glidePlan 的 minAnimateScale）。实测每 6 次近距离滑行比瞬移多出的合成器丢帧：
 * 0.6 倍 ≈ 0（4 轮 -3 ~ +10，噪声内）、0.55 倍 +24、0.45 倍 +21 ~ +36（一屏里的节点越多越重）；
 * 0.3 倍下滑行的光栅超限警告是瞬移的 15–28 倍。门槛取「滑行不增加丢帧」的最低实测点 0.6，再往下宁可瞬移。
 */
const MIN_ANIMATE_SCALE = 0.6
/**
 * 滑行期间额外放出区域的余量（屏幕像素）。比 PaneLayer 的 VIEW_MARGIN（600，给手动平移预热用）小得多：
 * 程序化滑行的轨迹是已知的直线，起止两屏的包围盒本身就盖住了整条轨迹，余量只防取整误差。
 */
const CULL_MARGIN_PX = 120
/** 画布刚挂载的这段时间不滑：刚从别的视图切过来，没有「从哪滑过来」可言。 */
const MOUNT_GRACE_MS = 250

type Sink = (vp: GlideVp) => void
let sink: Sink | null = null
/** store 注册「把镜头写成某值（不滑）」的入口；打断时用它把当前看到的位置写回去。 */
export function setGlideSink(fn: Sink): void {
  sink = fn
}

interface Active {
  id: number
  plan: GlidePlan
  anims: Animation[]
  timer: number
  /** 滑行期间画布保持「移动中」冻结（canvasMotion.ts） */
  release: () => void
}
let active: Active | null = null
let seq = 0

// ── 活内容层的额外放出区域（PaneLayer 用 useSyncExternalStore 订阅）──────────
// 不放进 zustand：它只在滑行开始 / 结束各变一次，放进 store 就多一份持久化与撤销要考虑。
export interface GlideCull {
  rects: readonly WorldRect[]
  /** 镜头中心的路径；超过上限时按离它的距离挑 */
  path: WorldSegment
  /** 最多额外放出几个面板 */
  cap: number
}
let cull: GlideCull | null = null
const subs = new Set<() => void>()
function publishCull(next: GlideCull | null): void {
  if (cull === next) return
  cull = next
  subs.forEach((f) => f())
}
export function subscribeGlideCull(cb: () => void): () => void {
  subs.add(cb)
  return () => {
    subs.delete(cb)
  }
}
export function getGlideCull(): GlideCull | null {
  return cull
}

let mountedAt = 0
/** CanvasStage 挂载时调一次。 */
export function noteCanvasMounted(): void {
  mountedAt = performance.now()
}

const readFlag = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** 默认开；'0' 是应急关闭。系统「减少动态效果」时一律不滑。 */
export function glideEnabled(): boolean {
  if (readFlag(FLAG) === '0') return false
  try {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  } catch {
    /* 没有 matchMedia 就按没开减少动态处理 */
  }
  return true
}

/**
 * 策略：缩放 > 2 倍或任一端缩放 < 0.6 → 瞬移；缩放 ≤ 1.05 倍且近距离 → 滑；其余（远距离、缩放 1.05–2 倍）→ 淡出淡入。
 * 对照开关打开时不设任何限制（任何情况都补间）。
 */
function zoomPolicy(): GlideOptions {
  if (readFlag(ZOOM_FLAG) === '1') return {}
  return { maxZoomGlide: 1.05, maxZoomAnimate: 2, minAnimateScale: MIN_ANIMATE_SCALE }
}

function extraCap(): number {
  const v = Number(readFlag(CAP_FLAG))
  return readFlag(CAP_FLAG) !== null && Number.isFinite(v) && v >= 0 ? v : GLIDE_EXTRA_CAP
}

/** 环境允许现在滑吗（store 里的条件由调用方判：视图模式、最大化、跨空间）。 */
export function canGlideNow(): boolean {
  if (!glideEnabled()) return false
  if (document.visibilityState !== 'visible') return false
  if (!mountedAt || performance.now() - mountedAt < MOUNT_GRACE_MS) return false
  return !!document.querySelector('.canvas-viewport') && !!document.querySelector('.canvas-world')
}

export function glideActive(): boolean {
  return !!active
}

const q = (sel: string): HTMLElement | null => document.querySelector<HTMLElement>(sel)

/** 眼睛此刻看到的镜头：滑行中读画布世界的实时 transform，否则就是 store 里的值。 */
export function visualViewport(fallback: GlideVp): GlideVp {
  if (!active) return fallback
  const world = q('.canvas-world')
  return (world && vpFromMatrix(getComputedStyle(world).transform)) || fallback
}

function clear(id: number): void {
  if (!active || active.id !== id) return
  clearTimeout(active.timer)
  active.release()
  active = null
  publishCull(null)
}

/** 取消动画，画面落到 store 里的值（调用方马上会写新值）。 */
export function cancelGlide(): void {
  if (!active) return
  const a = active
  active = null
  clearTimeout(a.timer)
  for (const an of a.anims) an.cancel()
  a.release()
  publishCull(null)
}

/** 用户接管：停在当前看到的位置，并把它写回 store。 */
export function settleGlide(): void {
  if (!active) return
  const vp = visualViewport(active.plan.to)
  cancelGlide()
  sink?.(vp)
}

/** 直接跳到终点（截图前用：要拍的是稳定画面，不是半路）。 */
export function finishGlide(): void {
  if (!active) return
  const a = active
  for (const an of a.anims) {
    try {
      an.finish()
    } catch {
      an.cancel()
    }
  }
  clear(a.id)
}

type Frame = Keyframe & Record<string, string | number | null | undefined>

/** 「淡出 → 瞬移 → 淡入」四个关键帧：前 split 段停在起点并淡出，同一时刻换成终点，再淡入。 */
function fadeFrames(split: number, out: Frame, inn: Frame): Keyframe[] {
  return [
    { ...out, opacity: 1, offset: 0, easing: 'ease-in' },
    { ...out, opacity: 0, offset: split },
    { ...inn, opacity: 0, offset: split, easing: 'ease-out' },
    { ...inn, opacity: 1, offset: 1 }
  ]
}

/** 点阵背景只是换位置，不淡（它是视口的背景，没法单独淡；淡到 0 那一刻内容不在，它就是「地板」）。 */
function stepFrames(split: number, a: Frame, b: Frame): Keyframe[] {
  return [
    { ...a, offset: 0 },
    { ...a, offset: split },
    { ...b, offset: split },
    { ...b, offset: 1 }
  ]
}

/**
 * 滑行时点阵背景的关键帧。**必须用 dotGridStyle**（与 CanvasStage 行内样式同源）：动画一撤露出的就是行内样式，
 * 算法不同会一跳；以前的单值写法还会把四层叠到同一点上（细点消失、粗点变亮）。
 * 同一档里尺寸 / 位置对镜头是线性的，两帧就与世界层逐帧对齐。默认策略两端都 ≥0.6 倍，必在 0 档（0 档覆盖 0.5 倍以上）；
 * 跨档只在 zoomGlide 对照开关下出现，沿路径取 24 个采样点，换档处的偏差压在 1/24 时长内。
 */
function gridFrames(from: GlideVp, to: GlideVp): Keyframe[] {
  if (dotGridLevel(from.scale).level === dotGridLevel(to.scale).level) return [dotGridStyle(from), dotGridStyle(to)]
  const n = 24
  return Array.from({ length: n + 1 }, (_, k) => ({ ...dotGridStyle(lerpVp(from, to, k / n)), offset: k / n }))
}

/**
 * store 已经把 viewport 写成 `to` 之后调用：在三层上挂动画，让画面从 `from` 过去。
 * 返回 false = 没挂（不需要 / 元素不在 / 缩放跨度超限），画面就是瞬移。
 */
export function beginGlide(from: GlideVp, to: GlideVp): boolean {
  const viewport = q('.canvas-viewport')
  const world = q('.canvas-world')
  if (!viewport || !world) return false
  const plan = planGlide(from, to, { w: viewport.clientWidth, h: viewport.clientHeight }, CULL_MARGIN_PX, zoomPolicy())
  if (!plan) return false
  const shape = q('.canvas-shape-world')
  const layer = q('.pane-layer.canvas-mode')
  const grid = readFlag(GRID_FLAG) !== '0'
  const anims: Animation[] = []
  if (plan.kind === 'glide') {
    const timing: KeyframeAnimationOptions = { duration: plan.ms, easing: GLIDE_EASE, fill: 'none' }
    const wk = [{ transform: vpTransform(from) }, { transform: vpTransform(to) }]
    anims.push(world.animate(wk, timing))
    if (shape) anims.push(shape.animate(wk, timing))
    if (layer) anims.push(layer.animate([{ transform: flipTransform(from, to) }, { transform: IDENTITY }], timing))
    if (grid) anims.push(viewport.animate(gridFrames(from, to), timing))
  } else {
    const { split, ms } = plan
    const timing: KeyframeAnimationOptions = { duration: ms, easing: 'linear', fill: 'none' }
    const wk = fadeFrames(split, { transform: vpTransform(from) }, { transform: vpTransform(to) })
    anims.push(world.animate(wk, timing))
    if (shape) anims.push(shape.animate(wk, timing))
    if (layer) anims.push(layer.animate(fadeFrames(split, { transform: flipTransform(from, to) }, { transform: IDENTITY }), timing))
    if (grid) anims.push(viewport.animate(stepFrames(split, dotGridStyle(from), dotGridStyle(to)), timing))
  }
  const id = ++seq
  active = { id, plan, anims, timer: window.setTimeout(() => finishGlide(), plan.ms + 400), release: holdCanvasMotion() }
  publishCull({ rects: plan.cull, path: plan.path, cap: extraCap() })
  Promise.all(anims.map((a) => a.finished)).then(
    () => clear(id),
    () => undefined // 被 cancel：cancelGlide 已经收尾
  )
  return true
}

// ── 打断：window 捕获阶段，比画布 / 面板自己的处理函数都早 ─────────────
// 模块加载时就挂（早于任何组件 effect），所以同一阶段里也排在它们前面。
function editable(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null
  const tag = el?.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || !!el?.isContentEditable
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  const interrupt = (): void => {
    if (active) settleGlide()
  }
  window.addEventListener('pointerdown', interrupt, true)
  window.addEventListener('wheel', interrupt, { capture: true, passive: true })
  window.addEventListener(
    'keydown',
    (e) => {
      if (active && !editable(e.target)) settleGlide()
    },
    true
  )
  // 验收钩子：只在验证实例（preload 读 EAS_VERIFY=1）里挂，正式包没有
  if ((window as unknown as { __easVerify?: boolean }).__easVerify) {
    ;(window as unknown as Record<string, unknown>).__cameraGlide = {
      active: () => (active ? { kind: active.plan.kind, ms: active.plan.ms } : null),
      cull: () => cull,
      enabled: glideEnabled,
      finish: finishGlide
    }
  }
}
