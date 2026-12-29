// 编排模板的「岗位先后」小示意图的布局（选项瓷片第 3 期 a，2026-11-21；契约 docs/architecture/15e-选项瓷片契约.md）。
// 模板选择器的预览槽里画的就是它：一个岗位一个小方块，谁等谁用一条线连起来，从左到右按「第几批开工」排列
// —— 下拉里只有一串岗位名，看不出「两个架构师同时开工、文案策划等它俩」这种先后，这张图补的就是这一点。
// 纯函数，零 DOM、零 React，node --test 直接跑；画图在 TemplateFlowSketch.tsx，只认这里算出来的坐标。

export interface FlowAgent { role: string; after?: readonly string[] }
export interface FlowNode { role: string; level: number; x: number; y: number; w: number; h: number }
export interface FlowEdge { from: string; to: string; x1: number; y1: number; x2: number; y2: number }
export interface FlowLayout { width: number; height: number; levels: number; nodes: FlowNode[]; edges: FlowEdge[] }

/** 瓷片里的画布尺寸（viewBox）。高与预览槽的高 `--pick-preview-h`（77）一致；宽取三列时的槽宽，别的宽度由 SVG 等比缩放、居中 */
export const FLOW_W = 132
export const FLOW_H = 77
/** 行式单选（总数 > 6）的行头里的画布：按它自己的尺寸重新算坐标，不是把上面那张大图缩小——缩到 0.31 倍时 6 人并行的方块只剩约 2px 高、
 *  连线不到 1px，糊成一片灰（评审抓到过）。尺寸 = 控件高 `--ctl-h-lg`（34）的 2.5 倍 × 1.1 倍，team.css 的 `.tm-flow--row` 用同一个算式，接线测试按令牌核 */
export const FLOW_ROW_W = 85
export const FLOW_ROW_H = 37
// 内边距与方块的下限都跟着画布走：132 × 77 时正好是 14 / 10 与 8 × 6（瓷片里的几何和最初一样，测试钉着数），小画布同比例缩小
const PAD_X = 14
const PAD_Y = 10

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

/** 每个岗位在第几批开工：没有前置的是 0，否则是它所有前置里最晚那批 + 1。前置指向模板里没有的岗位 / 指向自己都忽略。
 *  自建模板在读盘时已经清洗过（成环的整个丢掉），这里的环检测只为了不死循环，遇到环按 0 批算。 */
export function flowLevels(agents: readonly FlowAgent[]): Map<string, number> {
  const known = new Set(agents.map((a) => a.role))
  const deps = new Map(agents.map((a) => [a.role, (a.after ?? []).filter((r) => r !== a.role && known.has(r))]))
  const memo = new Map<string, number>()
  const walking = new Set<string>()
  const level = (role: string): number => {
    const cached = memo.get(role)
    if (cached !== undefined) return cached
    if (walking.has(role)) return 0
    walking.add(role)
    let lv = 0
    for (const d of deps.get(role) ?? []) lv = Math.max(lv, level(d) + 1)
    walking.delete(role)
    memo.set(role, lv)
    return lv
  }
  for (const a of agents) level(a.role)
  return memo
}

/** 算每个小方块与每条连线的坐标。岗位越多方块越小，同一批里的方块在竖直方向上居中等距；所有方块都落在内边距以内。 */
export function flowLayout(agents: readonly FlowAgent[], width = FLOW_W, height = FLOW_H): FlowLayout {
  if (!agents.length) return { width, height, levels: 0, nodes: [], edges: [] }
  const lv = flowLevels(agents)
  const levels = Math.max(...lv.values()) + 1
  const byLevel: string[][] = Array.from({ length: levels }, () => [])
  for (const a of agents) byLevel[lv.get(a.role) ?? 0].push(a.role)
  const widest = Math.max(...byLevel.map((l) => l.length))
  const padX = Math.min(PAD_X, width * 0.11)
  const padY = Math.min(PAD_Y, height * 0.13)
  const minW = Math.max(3, Math.floor(width / 16))
  const minH = Math.max(2, Math.floor(height / 12))
  const w = clamp(Math.floor((width - 2 * padX) / (levels * 1.8)), minW, 28)
  const h = clamp(Math.floor((height - 2 * padY) / (widest * 1.7)), minH, 14)
  const colStep = levels > 1 ? (width - 2 * padX - w) / (levels - 1) : 0
  const rowStep = widest > 1 ? Math.min(h + 8, (height - 2 * padY - h) / (widest - 1)) : 0
  const nodes: FlowNode[] = []
  byLevel.forEach((roles, i) => {
    const cx = levels > 1 ? padX + w / 2 + i * colStep : width / 2
    roles.forEach((role, j) => {
      const cy = height / 2 + (j - (roles.length - 1) / 2) * rowStep
      nodes.push({ role, level: i, x: cx - w / 2, y: cy - h / 2, w, h })
    })
  })
  const at = new Map(nodes.map((n) => [n.role, n]))
  const edges: FlowEdge[] = []
  for (const a of agents) {
    for (const d of a.after ?? []) {
      const from = at.get(d)
      const to = at.get(a.role)
      if (!from || !to || from === to) continue
      edges.push({ from: d, to: a.role, x1: from.x + from.w, y1: from.y + from.h / 2, x2: to.x, y2: to.y + to.h / 2 })
    }
  }
  return { width, height, levels, nodes, edges }
}
