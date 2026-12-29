// 协作关系图画真成员：摆位、连线、来往（纯函数，界面在 CrewGraphDialog.tsx）。
// 数据就是协作页签那一份（shared/shelfCrew.ts 的 ShelfBatch），不另记账：
//   · 一行 = 一拨能同时干的人，等谁就排在谁下面；成员自己派的人排在它右边；
//   · 虚线 = 谁派的，线上写最近一次来往；实线 = 等谁交付收下后才开工。
import { crewStatus, type CrewTalk, type ShelfBatch, type ShelfRole } from '../../../../shared/shelfCrew.ts'

export interface GraphPoint { x: number; y: number }
export interface CrewNode { index: number; role: ShelfRole; row: number; col: number; x: number; y: number }
/** from = -1 是 Bot */
export interface OwnerEdge { from: number; to: number; path: string; label: GraphPoint; last?: CrewTalk }
export interface DepEdge {
  from: number
  to: number
  points: GraphPoint[]
  label: GraphPoint
  /** 这位一共等几个人；线上的字只写在第一条上 */
  of: number
  first: boolean
  state: 'waiting' | 'started' | 'dropped'
}
export interface CrewGraph { width: number; height: number; nodeWidth: number; nodeHeight: number; nodes: CrewNode[]; owners: OwnerEdge[]; deps: DepEdge[] }

/** 线上那几个字最宽占多少（crewGraph.css 的 .wf-say），画布要给它留地方 */
const SAY = 116
const RAIL = 18, LEFT = 40, GAP = 36, TOP = 108, HEIGHT = 78, STEP = HEIGHT + 72

/** 第几行：等的人都在上面。名单外的、等自己的、互相等的不算 */
function rowsOf(roles: readonly ShelfRole[], needs: readonly number[][]): number[] {
  const row = roles.map(() => 0)
  // 每轮至少定下一行；互相等的到了上限就停在那儿
  for (let pass = 0; pass < roles.length; pass++) {
    let moved = false
    roles.forEach((_, i) => {
      const at = Math.min(roles.length - 1, needs[i].reduce((n, j) => Math.max(n, row[j] + 1), 0))
      if (at > row[i]) { row[i] = at; moved = true }
    })
    if (!moved) break
  }
  // 空出来的行收掉（只有写成环时才会有）
  const used = [...new Set(row)].sort((a, b) => a - b)
  return row.map((r) => used.indexOf(r))
}

export function crewGraph(batch: ShelfBatch): CrewGraph {
  const roles = batch.roles
  const leads = roles.map((r, i) => (r.under ? roles.findIndex((x, j) => j !== i && !x.under && x.role === r.under) : -1))
  const needs = roles.map((r, i) =>
    leads[i] >= 0 ? [] : [...new Set((r.after ?? []).map((name) => roles.findIndex((x, j) => leads[j] < 0 && x.role === name)))].filter((j) => j >= 0 && j !== i)
  )
  const row = rowsOf(roles, needs)
  leads.forEach((lead, i) => { if (lead >= 0) row[i] = row[lead] })
  // 同一行按派出的先后排，成员派的人紧跟着它
  const col: number[] = [], filled: number[] = []
  const seat = (i: number): void => { col[i] = filled[row[i]] ?? 0; filled[row[i]] = col[i] + 1 }
  roles.forEach((_, i) => {
    if (leads[i] >= 0) return
    seat(i)
    leads.forEach((lead, j) => { if (lead === i) seat(j) })
  })
  const cols = Math.max(1, ...filled.map((n) => n ?? 0)), nodeWidth = cols > 1 ? 206 : 236
  const nodes = roles.map((role, index) => ({ index, role, row: row[index], col: col[index], x: LEFT + col[index] * (nodeWidth + GAP), y: TOP + row[index] * STEP }))
  const owners = nodes.map((n): OwnerEdge => {
    const last = n.role.talk?.at(-1), lead = nodes[leads[n.index]]
    if (lead) return { from: lead.index, to: n.index, path: `M${lead.x + nodeWidth} ${lead.y + HEIGHT / 2}H${n.x}`, label: { x: n.x + 35, y: n.y - 26 }, last }
    const x = n.x + 30, y = n.y - 36
    return { from: -1, to: n.index, path: `M${RAIL} 46V${y - 8}Q${RAIL} ${y} ${RAIL + 8} ${y}H${x - 8}Q${x} ${y} ${x} ${y + 8}V${n.y}`, label: { x: x + 5, y: n.y - 26 }, last }
  })
  const deps = nodes.flatMap((n) => {
    const status = crewStatus(n.role)
    const state: DepEdge['state'] = status === 'unstarted' ? 'dropped' : n.role.pending && !n.role.live ? 'waiting' : 'started'
    return needs[n.index].map((j, i): DepEdge => {
      const s = nodes[j], x0 = s.x + nodeWidth * 0.72, y0 = s.y + HEIGHT, x = n.x + nodeWidth * 0.72, mid = y0 + 18
      const side = n.x + nodeWidth + GAP / 2
      const points = n.row - s.row > 1
        ? [{ x: x0, y: y0 }, { x: x0, y: mid }, { x: side, y: mid }, { x: side, y: n.y - 30 }, { x, y: n.y - 30 }, { x, y: n.y - 2 }]
        : [{ x: x0, y: y0 }, ...(Math.abs(x - x0) < 2 ? [] : [{ x: x0, y: mid }, { x, y: mid }]), { x, y: n.y - 2 }]
      return { from: j, to: n.index, points, label: { x: x + 6, y: n.y - 26 }, of: needs[n.index].length, first: i === 0, state }
    })
  })
  const far = Math.max(0, ...nodes.map((n) => n.x + nodeWidth), ...deps.flatMap((d) => [d.label.x + SAY, ...d.points.map((p) => p.x)]))
  return { width: far + 12, height: Math.max(0, ...nodes.map((n) => n.y)) + HEIGHT + 8, nodeWidth, nodeHeight: HEIGHT, nodes, owners, deps }
}

/** 折线画成带圆角的路径 */
export function roundPath(p: readonly GraphPoint[], r = 7): string {
  return p.map((b, i) => {
    if (!i) return `M${b.x} ${b.y}`
    const a = p[i - 1], c = p[i + 1]
    if (!c) return `L${b.x} ${b.y}`
    const toward = (q: GraphPoint): string => {
      const d = Math.hypot(q.x - b.x, q.y - b.y) || 1, k = Math.min(r, d / 2) / d
      return `${b.x + (q.x - b.x) * k} ${b.y + (q.y - b.y) * k}`
    }
    return `L${toward(a)}Q${b.x} ${b.y} ${toward(c)}`
  }).join('')
}

export type CrewTalkRow = CrewTalk & { index: number }
/** 这一批的来往，新的在前；`only` = 只看某一位的 */
export function crewTalk(batch: ShelfBatch, only?: number): CrewTalkRow[] {
  return batch.roles
    .flatMap((r, index) => (only !== undefined && only !== index ? [] : (r.talk ?? []).map((e) => ({ ...e, index }))))
    .sort((a, b) => b.n - a.n)
}

export interface CrewTally { total: number; accepted: number; say: 'asking' | 'running' | 'review' | 'done' | 'none'; n: number }
/** 入口那行小字与标题上的数 */
export function crewTally(batch: ShelfBatch): CrewTally {
  const all = batch.roles.map(crewStatus).filter((s) => s !== 'unstarted'), count = (s: string): number => all.filter((x) => x === s).length
  const total = all.length, accepted = count('accepted'), asking = count('asking'), running = count('running'), review = count('delivered')
  const [say, n]: [CrewTally['say'], number] = asking ? ['asking', asking] : running ? ['running', running] : review ? ['review', review] : total && accepted === total ? ['done', total] : ['none', 0]
  return { total, accepted, say, n }
}
