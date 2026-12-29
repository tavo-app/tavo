import type { TraceStep, WaitSpan } from './execTrace.ts'

export interface LineLane { id: string; root?: boolean; from?: number; to?: number; steps: readonly TraceStep[]; waits: readonly WaitSpan[] }
export interface LineRow { id: string; lane: number; kind: 'join' | 'step' | 'wait' | 'end'; at: number; step?: TraceStep; wait?: WaitSpan }
const RANK = { join: 0, step: 1, wait: 2, end: 3 }

/** 还没开工的线没有行；主线不写「开工」 */
export function timelineRows(lanes: readonly LineLane[]): LineRow[] {
  const rows = lanes.flatMap((l, lane): LineRow[] => {
    if (l.from === undefined || !Number.isFinite(l.from)) return []
    const own: LineRow[] = [
      ...l.steps.map((step): LineRow => ({ id: `${l.id}:s:${step.id}`, lane, kind: 'step', at: step.at, step })),
      ...l.waits.map((wait): LineRow => ({ id: `${l.id}:w:${wait.id}`, lane, kind: 'wait', at: wait.at, wait }))
    ]
    // 收工之后才开始的步骤（放到后台的）也排在收尾前面，不然线断了、点还悬在下面
    const last = own.reduce((m, r) => Math.max(m, r.at), l.from)
    return [
      ...(l.root ? [] : [{ id: `${l.id}:join`, lane, kind: 'join' as const, at: Math.min(l.from, ...own.map((r) => r.at)) }]),
      ...own,
      ...(l.to === undefined ? [] : [{ id: `${l.id}:end`, lane, kind: 'end' as const, at: Math.max(l.to, last) }])
    ]
  })
  // 主线收尾永远是最后一行
  const tail = (r: LineRow): number => (r.kind === 'end' && lanes[r.lane].root ? 1 : 0)
  return rows.sort((a, b) => tail(a) - tail(b) || a.at - b.at || RANK[a.kind] - RANK[b.kind] || a.lane - b.lane)
}
/** 每条线从第几行画到第几行；还没收尾的画到最后一行下面（= 行数）。没有行的线不画 */
export function laneSpans(rows: readonly LineRow[], lanes: readonly LineLane[]): ({ top: number; bottom: number; open: boolean } | null)[] {
  const first = lanes.map(() => -1), end = lanes.map(() => -1)
  rows.forEach((r, i) => { if (first[r.lane] < 0) first[r.lane] = i; if (r.kind === 'end') end[r.lane] = i })
  return lanes.map((l, i) => {
    if (l.from === undefined || !rows.length || (first[i] < 0 && !l.root)) return null
    return { top: l.root ? 0 : first[i], bottom: end[i] < 0 ? rows.length : end[i], open: end[i] < 0 }
  })
}
