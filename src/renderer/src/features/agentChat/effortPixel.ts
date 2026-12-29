
/** 一格 = 2 CSS px，和像素团子 48px 那档同颗粒 */
export const CELL = 2
/** 轨道高 28px = 14 格，中线在第 7 行 */
export const TRACK_H = 28
const MID = 7
/** 两端各留 6 格：放得下罩子前沿和冲过头的那一两格 */
export const PAD = 6
/** 原生 range 的透明拇指宽度：让值 0 / 100 正好落在第一 / 最后一个档位格的中心 */
export const INPUT_THUMB_W = (2 * PAD + 1) * CELL
/** 冲刺每帧、常驻微动每格的间隔（低频定时器切帧，同像素团子，不用 CSS 无限动画） */
export const FRAME_MS = 45
export const IDLE_MS = 120
/** 强度达到总档数的这个比例才有罩子（5 档时从 medium 起） */
export const HOOD_FROM = 0.4

// 中号：液团圆头半径 / 实心圆头直径 / 尾巴半高 / 脖子圆滑度（单位：格）
const R = 4.5
const THUMB = 5
const TAIL = 1.2
const NECK = 4

export type Cell = readonly [x: number, y: number]
export type StopTone = 'core' | 'hood' | 'off'

/** 冲刺中的一帧：cx 圆头所在格；stretch 液团往后多拉的格数；hoodShift 罩子前沿偏移（负 = 圆头冲出了罩子）；squash 撞墙压扁量 */
export interface EffortFrame { cx: number; stretch?: number; hoodShift?: number; squash?: number }

export interface EffortScene { cols: number; core: Cell[]; hood: Cell[]; stops: { x: number; tone: StopTone; cells: Cell[] }[]; thumb: Cell[] }

export function trackCols(widthPx: number): number {
  return Math.max(2 * PAD + 2, Math.floor((Number.isFinite(widthPx) ? widthPx : 0) / CELL))
}

function lastCell(cols: number): number { return cols - 1 - PAD }

export function stopCell(i: number, levels: number, cols: number): number {
  return Math.round(PAD + i * (lastCell(cols) - PAD) / Math.max(1, levels))
}

export function percentCell(percent: number, cols: number): number {
  const p = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0
  return Math.round(PAD + p / 100 * (lastCell(cols) - PAD))
}

export function hasHood(shown: number, levels: number): boolean {
  return levels > 0 && shown / levels >= HOOD_FROM - 1e-9
}

/** 常驻微动该不该跑：量到宽度、没在拖也没在冲、这一档有罩子，且本机档位允许（低档关，2026-10-20 档位 P4）。
 *  页面隐藏 / 失焦 / 减弱动态效果由 EffortSlider 的 effect 另外盯着 */
export function idleMotionOn(o: { levels: number; width: number; dragging: boolean; framing: boolean; shown: number; allowed: boolean }): boolean {
  return o.allowed && o.levels > 0 && o.width > 0 && !o.dragging && !o.framing && hasHood(o.shown, o.levels)
}

/** 像素圆盘：以中心格为原点的偏移。3 格时是十字（档位点），其余按格中心到圆心的距离取 */
export function pixelDisc(d: number): Cell[] {
  if (d <= 1) return [[0, 0]]
  if (d === 3) return [[0, -1], [-1, 0], [0, 0], [1, 0], [0, 1]]
  const r = d / 2, h = (d - 1) / 2, out: Cell[] = []
  for (let y = 0; y < d; y++) for (let x = 0; x < d; x++) {
    const dx = x + 0.5 - r, dy = y + 0.5 - r
    if (dx * dx + dy * dy <= r * r) out.push([x - h, y - h])
  }
  return out
}

interface Blob { hc: number; rx: number; ry: number; r: number; k: number }

/** 椭圆圆头 + 从第 0 档拉过来的胶囊尾巴，平滑并集（smin）后的有向距离；≤ 0 就是液团里面 */
function blobDistance(x: number, y: number, b: Blob): number {
  const dy = y - MID, m = Math.min(b.rx, b.ry)
  const head = (Math.hypot((x - b.hc) / b.rx, dy / b.ry) - 1) * m
  const sx = x < PAD ? x - PAD : x > b.hc ? x - b.hc : 0
  const tail = Math.hypot(sx, dy) - b.r
  const h = Math.max(b.k - Math.abs(head - tail), 0) / b.k
  return Math.min(head, tail) - h * h * b.k / 4
}

/** 核：档越高往后拉长一点；前沿始终钉在 cx + R，撞墙压扁时横向缩、纵向鼓 */
function coreBlob(cx: number, e: number, f: EffortFrame): Blob {
  const sq = f.squash ?? 0, rx = R + e + (f.stretch ?? 0) - sq
  return { hc: cx + R - rx, rx, ry: R + sq * 0.8, r: TAIL, k: NECK }
}

/** 罩子：比核大一圈，档越高往后拖得越长 */
function hoodBlob(cx: number, e: number, f: EffortFrame): Blob {
  const sq = f.squash ?? 0, front = cx + R + 1 + (f.hoodShift ?? 0)
  const rx = R + 1 + e * 4 + (f.stretch ?? 0) * 1.5 - sq
  return { hc: front - rx, rx, ry: R + 1 + sq * 0.8, r: TAIL + 0.4, k: NECK + 1 }
}

/** 4×2 有序网点：罩子后段按离后沿的远近稀疏掉；phase 每加 1，网点往后挪一格（常驻微动） */
const DITHER = [[0, 0.5, 0.125, 0.625], [0.75, 0.25, 0.875, 0.375]]

export function effortScene({ cols, levels, shown, frame, phase = 0 }: {
  cols: number; levels: number; shown: number; frame: EffortFrame; phase?: number
}): EffortScene {
  const e = levels > 0 ? Math.max(0, Math.min(1, shown / levels)) : 0
  const core = coreBlob(frame.cx, e, frame)
  const hood = hasHood(shown, levels) ? hoodBlob(frame.cx, e, frame) : null
  const coreCells: Cell[] = [], hoodCells: Cell[] = []
  const x0 = Math.max(0, PAD - Math.ceil(R) - 3), x1 = Math.min(cols - 1, frame.cx + Math.ceil(R) + 4)
  for (let x = x0; x <= x1; x++) for (let y = 0; y < TRACK_H / CELL; y++) {
    if (blobDistance(x, y, core) <= 0) coreCells.push([x, y])
    else if (hood && blobDistance(x, y, hood) <= 0) {
      const t = (x - (hood.hc - hood.rx)) / (hood.rx * 1.1) // 0 = 罩子最后沿
      if (t >= 0.6 || DITHER[y % 2][(((x + phase) % 4) + 4) % 4] < t / 0.6) hoodCells.push([x, y])
    }
  }
  const inCore = new Set(coreCells.map(c => c.join())), inHood = new Set(hoodCells.map(c => c.join()))
  const cross = pixelDisc(3)
  const stops = Array.from({ length: levels + 1 }, (_, i) => {
    const x = stopCell(i, levels, cols), k = `${x},${MID}`
    const tone: StopTone = inCore.has(k) ? 'core' : inHood.has(k) ? 'hood' : 'off'
    return { x, tone, cells: cross.map(([dx, dy]) => [x + dx, MID + dy] as const) }
  })
  const thumb = pixelDisc(THUMB).map(([x, y]) => [frame.cx + x, MID + y] as const)
  return { cols, core: coreCells, hood: hoodCells, stops, thumb }
}

/**
 * 升档冲刺的 6 帧（不含前面的位移帧）：圆头冲过头再落回、液团被拉长、罩子先落后再追上裹过头；
 * 前面没地方冲（max 顶到端点）就改成撞墙压扁。力度随目标档位 e（0~1）缩放。
 */
export function burstFrames(toCx: number, e: number, cols: number): EffortFrame[] {
  const want = Math.round(1 + 2 * e), room = cols - 2 - (toCx + Math.ceil(R) + 1)
  const os = Math.max(0, Math.min(want, room)), hit = Math.min(1.5, (want - os) * 0.75), g = 0.5 + e
  const over = [os, Math.ceil(os / 2), 0, 0, 0, 0]
  const stretch = [2.5, 1.5, 0.5, 0, 0, 0], hoodShift = [-2, -1, 0, 1, 0, 0], squash = [1, 0.5, 0, 0, 0, 0]
  return over.map((o, b) => ({ cx: toCx + o, stretch: stretch[b] * g, hoodShift: Math.round(hoodShift[b] * Math.min(1, g)), squash: squash[b] * hit }))
}

/** 落位动画的全部帧：先两帧位移（像素味，不做平滑缓动），升档再接冲刺；降档 / 回默认只位移 */
export function commitFrames(fromCx: number, toCx: number, toShown: number, levels: number, rising: boolean, cols: number): EffortFrame[] {
  const frames: EffortFrame[] = [1, 2].map(k => ({ cx: Math.round(fromCx + (toCx - fromCx) * k / 3) })).filter(f => f.cx !== toCx)
  if (rising && toShown > 0 && levels > 0) frames.push(...burstFrames(toCx, toShown / levels, cols))
  return frames
}

/** 格子 → 一条 SVG 路径（同一行相邻的格合并成一段），坐标单位是 CSS px */
export function cellsPath(cells: readonly Cell[]): string {
  const rows = new Map<number, number[]>()
  for (const [x, y] of cells) { const r = rows.get(y); if (r) r.push(x); else rows.set(y, [x]) }
  let d = ''
  for (const [y, xs] of [...rows].sort((a, b) => a[0] - b[0])) {
    xs.sort((a, b) => a - b)
    for (let i = 0; i < xs.length;) {
      let j = i
      while (j + 1 < xs.length && xs[j + 1] <= xs[j] + 1) j++
      const w = (xs[j] - xs[i] + 1) * CELL
      d += `M${xs[i] * CELL} ${y * CELL}h${w}v${CELL}h-${w}z`
      i = j + 1
    }
  }
  return d
}
