const HEAD = 34 // = layout.ts 的 HEAD，Frame 头部高度
const PAD = 16 // = layout.ts 的 PAD

export interface FrameBox {
  id: string
  x: number
  y: number
  w: number
  h: number
}

/** 点到矩形的距离（在矩形内为 0） */
function distToRect(f: FrameBox, wx: number, wy: number): number {
  const dx = Math.max(f.x - wx, 0, wx - (f.x + f.w))
  const dy = Math.max(f.y - wy, 0, wy - (f.y + f.h))
  return Math.hypot(dx, dy)
}

function contains(f: FrameBox, wx: number, wy: number): boolean {
  return wx >= f.x && wx <= f.x + f.w && wy >= f.y && wy <= f.y + f.h
}

/**
 * 世界坐标的落点 → 落进哪个 Frame、以及相对该 Frame 的坐标。
 *
 * - 落点在某个 Frame 里 → 就是它；**多个命中取面积最小的**（子 Frame 套在父 Frame 里，
 *   命中子 Frame 时用户显然是要放进子 Frame）
 * - 落在空白处 → 取**离落点最近**的 Frame，坐标夹回它的内框（不能因为一次拖拽把节点
 *   甩到 Frame 外面，那样 Frame 会被撑大成一条）
 * - 一个 Frame 都没有 → null，调用方自己决定（目前是退回自由节点：没地方可放）
 */
export function dropIntoFrame(
  frames: readonly FrameBox[],
  wx: number,
  wy: number,
  size: { w: number; h: number }
): { frameId: string; x: number; y: number } | null {
  if (!frames.length) return null
  const hits = frames.filter((f) => contains(f, wx, wy))
  const target = hits.length
    ? hits.reduce((a, b) => (a.w * a.h <= b.w * b.h ? a : b))
    : frames.reduce((a, b) => (distToRect(a, wx, wy) <= distToRect(b, wx, wy) ? a : b))
  // 落点居中到光标（-90/-15 沿用项目文件树那条路的手感），再夹进内框
  const rawX = wx - target.x - 90
  const rawY = wy - target.y - 15
  const maxX = Math.max(PAD, target.w - size.w - PAD)
  const maxY = Math.max(HEAD + PAD, target.h - size.h - PAD)
  return {
    frameId: target.id,
    x: Math.min(Math.max(rawX, PAD), maxX),
    y: Math.min(Math.max(rawY, HEAD + PAD), maxY)
  }
}
