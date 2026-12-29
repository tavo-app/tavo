
export interface GraphView { x: number; y: number; k: number }
export const IDENTITY: GraphView = { x: 0, y: 0, k: 1 }
export const K_MIN = 0.4
export const K_MAX = 8
/** 按钮一步（放大 / 缩小） */
export const ZOOM_STEP = 1.25
/** 平移时图至少还要有这么多（viewBox 单位）留在可视区里，别把图拖丢 */
export const KEEP = 80

export const clampK = (k: number): number => Math.min(K_MAX, Math.max(K_MIN, k))

/** 缩到 nextK，同时让 (px, py) 下面那一点（viewBox 坐标）在屏幕上不动 */
export function zoomAt(v: GraphView, nextK: number, px: number, py: number): GraphView {
  const k = clampK(nextK)
  const r = k / v.k
  return { k, x: px - (px - v.x) * r, y: py - (py - v.y) * r }
}

/** 让图不被拖出可视区：画面 [0,w]×[0,h]，图缩放后占 [x, x+w*k]×[y, y+h*k]，至少 KEEP 留在里面 */
export function clampView(v: GraphView, w: number, h: number): GraphView {
  const keepX = Math.min(KEEP, w * v.k), keepY = Math.min(KEEP, h * v.k)
  return {
    k: v.k,
    x: Math.min(w - keepX, Math.max(keepX - w * v.k, v.x)),
    y: Math.min(h - keepY, Math.max(keepY - h * v.k, v.y))
  }
}

export const panBy = (v: GraphView, dx: number, dy: number): GraphView => ({ k: v.k, x: v.x + dx, y: v.y + dy })

/** 屏幕坐标（相对 svg 左上角、已换成 viewBox 单位）→ 图上的点 */
export const toGraph = (v: GraphView, sx: number, sy: number): { x: number; y: number } => ({ x: (sx - v.x) / v.k, y: (sy - v.y) / v.k })

/** 是不是还在初始视图（不用显示「复位」可点） */
export const isIdentity = (v: GraphView): boolean => Math.abs(v.k - 1) < 1e-3 && Math.abs(v.x) < 0.5 && Math.abs(v.y) < 0.5

/** 指针拖动超过这么远（屏幕 px）才算「拖」，之前的按下 / 抬起仍是点击（点节点下钻） */
export const DRAG_THRESHOLD = 4
