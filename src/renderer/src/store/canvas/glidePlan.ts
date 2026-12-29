
export interface GlideVp {
  x: number
  y: number
  scale: number
}

export interface GlideSize {
  w: number
  h: number
}

/** 世界坐标矩形（左上 / 右下）。 */
export interface WorldRect {
  x1: number
  y1: number
  x2: number
  y2: number
}

/** 世界坐标线段：镜头中心从起点走到终点的路径（给「放出哪些面板」排优先级用）。 */
export interface WorldSegment {
  x1: number
  y1: number
  x2: number
  y2: number
}

/** 交互稿里那条曲线：起步快、收尾长。 */
export const GLIDE_EASE = 'cubic-bezier(.32,.72,0,1)'
/** 近距离滑行时长。 */
export const GLIDE_MS = 450
/** 「淡出 → 瞬移 → 淡入」总时长（用户要求 ≤ 0.4s）。 */
export const FADE_MS = 360
/** 前多少比例用来淡出（镜头不动），之后瞬移到终点再淡入。 */
export const FADE_OUT_PART = 0.4
/** 起止中心相距不超过多少「屏」算近距离（按两端里更大的那一屏量）。 */
export const NEAR_SCREENS = 1.25
/**
 * 滑行期间最多额外放出多少个视口外的面板（终端 / AI 对话），按离镜头路径由近到远挑。
 * 实测（docs/verification/camera-glide/README.md「内存」一节）：0.6 倍近距离滑行 0 个、远距离淡入淡出 2–3 个、
 * 强制在 0.3 倍滑行 4–5 个，32 / 64 个 Frame 一样（只跟一屏装多少有关，不随画布规模涨）。
 * 上限压到 2 时视口里会出现空框（每次滑行约 9 帧缺 1 个面板），8 留了余量、实测从没顶到。
 */
export const GLIDE_EXTRA_CAP = 8

export type GlidePlan =
  | { kind: 'glide'; from: GlideVp; to: GlideVp; ms: number; cull: WorldRect[]; path: WorldSegment }
  | {
      kind: 'fade'
      from: GlideVp
      to: GlideVp
      ms: number
      /** 淡出段占总时长的比例 */
      split: number
      cull: WorldRect[]
      path: WorldSegment
    }

/** 这个镜头下视口能看到的世界区域。 */
export function viewRect(vp: GlideVp, view: GlideSize): WorldRect {
  return {
    x1: -vp.x / vp.scale,
    y1: -vp.y / vp.scale,
    x2: (view.w - vp.x) / vp.scale,
    y2: (view.h - vp.y) / vp.scale
  }
}

function grow(r: WorldRect, d: number): WorldRect {
  return { x1: r.x1 - d, y1: r.y1 - d, x2: r.x2 + d, y2: r.y2 + d }
}

function union(a: WorldRect, b: WorldRect): WorldRect {
  return { x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1), x2: Math.max(a.x2, b.x2), y2: Math.max(a.y2, b.y2) }
}

const ok = (v: GlideVp): boolean =>
  Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.scale) && v.scale > 0

export interface GlideOptions {
  /** 缩放比（大 / 小）超过它就不做缩放补间，改走淡出淡入（缩放补间会让合成器边动边重新光栅化）。默认不限 */
  maxZoomGlide?: number
  /** 缩放比超过它就干脆不动画（瞬移）：跨度大时起止两屏的内容要同时光栅化，淡入淡出也会撑爆光栅预算。默认不限 */
  maxZoomAnimate?: number
  /** 两端里较小的缩放低于它就不动画（瞬移）：缩得很小时一屏装着十几二十个节点，滑行边走边露出新内容、
   *  淡入淡出要起止两屏同时在场，光栅超限警告都是瞬移的 15–28 倍。默认不限 */
  minAnimateScale?: number
}

/**
 * 从 from 到 to 该怎么动。返回 null = 不动画（几乎没动 / 数值不可信 / 视口尺寸为 0 / 缩放跨度超限）。
 * @param marginPx 滑行期间额外放出区域的余量（屏幕像素），换成世界坐标后撑大裁剪区。
 */
export function planGlide(from: GlideVp, to: GlideVp, view: GlideSize, marginPx = 0, opts: GlideOptions = {}): GlidePlan | null {
  if (!ok(from) || !ok(to) || !(view.w > 0 && view.h > 0)) return null
  if (Math.abs(from.x - to.x) < 0.5 && Math.abs(from.y - to.y) < 0.5 && Math.abs(from.scale - to.scale) < 1e-4) return null
  const rf = viewRect(from, view)
  const rt = viewRect(to, view)
  // 「一屏」按两端里更大的那一屏（缩得更小的那端）量
  const minScale = Math.min(from.scale, to.scale)
  const screenW = view.w / minScale
  const screenH = view.h / minScale
  const cf = { x: (rf.x1 + rf.x2) / 2, y: (rf.y1 + rf.y2) / 2 }
  const ct = { x: (rt.x1 + rt.x2) / 2, y: (rt.y1 + rt.y2) / 2 }
  const path: WorldSegment = { x1: cf.x, y1: cf.y, x2: ct.x, y2: ct.y }
  const travel = Math.max(Math.abs(ct.x - cf.x) / screenW, Math.abs(ct.y - cf.y) / screenH)
  const zoom = Math.max(from.scale / to.scale, to.scale / from.scale)
  if (zoom > (opts.maxZoomAnimate ?? Infinity)) return null
  if (minScale < (opts.minAnimateScale ?? 0)) return null
  if (travel <= NEAR_SCREENS && zoom <= (opts.maxZoomGlide ?? Infinity)) {
    return { kind: 'glide', from, to, ms: GLIDE_MS, cull: [grow(union(rf, rt), marginPx / minScale)], path }
  }
  // 远距离 / 缩放跨度在 1.05–2 倍：淡出 → 瞬移 → 淡入。
  // 淡出那段画面还停在起点，起点那屏的面板要留着；终点那屏本来就在终值的裁剪区里。
  return { kind: 'fade', from, to, ms: FADE_MS, split: FADE_OUT_PART, cull: [grow(rf, marginPx / from.scale)], path }
}

/** 点到线段的距离（世界坐标）。 */
function distToSegment(px: number, py: number, s: WorldSegment): number {
  const dx = s.x2 - s.x1
  const dy = s.y2 - s.y1
  const len2 = dx * dx + dy * dy
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / len2)) : 0
  return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy))
}

/**
 * 滑行期间额外放出哪些面板：候选（视口外、但在滑行裁剪区里）按「中心离镜头路径的距离」由近到远，取前 cap 个。
 * 返回被选中的 id。cap ≤ 0 = 一个不放。
 */
export function pickGlideExtras(
  cands: readonly { id: string; x: number; y: number; w: number; h: number }[],
  path: WorldSegment,
  cap: number
): Set<string> {
  if (cap <= 0 || !cands.length) return new Set()
  if (cands.length <= cap) return new Set(cands.map((c) => c.id))
  const ranked = cands
    .map((c) => ({ id: c.id, d: distToSegment(c.x + c.w / 2, c.y + c.h / 2, path) }))
    .sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : 1))
  return new Set(ranked.slice(0, cap).map((c) => c.id))
}

/** 画布世界 / 标记层的 transform（与 CanvasStage 行内样式同一写法）。 */
export function vpTransform(vp: GlideVp): string {
  return `translate(${vp.x}px, ${vp.y}px) scale(${vp.scale})`
}

/**
 * 活内容层的 FLIP 变换：面板已按 `to` 排好（屏幕坐标 s = to.x + w·to.scale），
 * 要让它看起来在 `at` 镜头下 —— s' = at.x + w·at.scale = r·s + t，r = at.scale/to.scale。
 * 要求活内容层的 transform-origin 是 0 0（canvas.css 的 .pane-layer.canvas-mode）。
 */
export function flipTransform(at: GlideVp, to: GlideVp): string {
  const r = at.scale / to.scale
  return `translate(${at.x - r * to.x}px, ${at.y - r * to.y}px) scale(${r})`
}

/** 恒等变换，写成与上面同构的函数列表，保证逐函数线性插值。 */
export const IDENTITY = 'translate(0px, 0px) scale(1)'

/** 从 getComputedStyle(...).transform 读回当前镜头（只认 2D 等比 matrix）。 */
export function vpFromMatrix(css: string | null | undefined): GlideVp | null {
  if (!css) return null
  const m = /^matrix\(([^)]+)\)$/.exec(css.trim())
  if (!m) return null
  const [a, b, c, d, e, f] = m[1].split(',').map((s) => Number(s.trim()))
  if (![a, b, c, d, e, f].every(Number.isFinite) || a <= 0) return null
  if (Math.abs(b) > 1e-6 || Math.abs(c) > 1e-6 || Math.abs(a - d) > 1e-6 * Math.max(1, a)) return null
  return { x: e, y: f, scale: a }
}

/** 世界坐标盒子是否碰到任一矩形。 */
export function intersectsAny(rects: readonly WorldRect[], box: { x: number; y: number; w: number; h: number }): boolean {
  for (const r of rects) {
    if (box.x + box.w >= r.x1 && box.x <= r.x2 && box.y + box.h >= r.y1 && box.y <= r.y2) return true
  }
  return false
}

/** 两镜头线性插值（与 CSS 对 translate/scale 逐函数插值一致）。e 是缓动后的进度。 */
export function lerpVp(a: GlideVp, b: GlideVp, e: number): GlideVp {
  return { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, scale: a.scale + (b.scale - a.scale) * e }
}
