import { crewLane } from '../../../../shared/crewTimeline.ts'
import { crewStatus, type ShelfBatch } from '../../../../shared/shelfCrew.ts'
import type { Turn } from './reduce.ts'

/** 这几批里还有没有人在干，或者排着队等开工。「等上级回话」要会话还在才算：关过一次应用，那条会话就没了，不能一直挂着 */
export const crewGoing = (batches: readonly ShelfBatch[]): boolean =>
  batches.some((b) => b.roles.some((r) => { const s = crewStatus(r); return s === 'running' || s === 'asking' || s === 'queued' || (s === 'waiting' && !!r.live) }))

export function crewPlacement(turns: readonly Turn[], batches: readonly ShelfBatch[]): Map<number, ShelfBatch[]> {
  const out = new Map<number, ShelfBatch[]>()
  for (const b of [...batches].sort((a, c) => a.at - c.at)) {
    let at = turns.findIndex((t) => t.dispatches?.some((d) => d.id === b.id))
    if (at < 0) for (let i = turns.length - 1; i >= 0 && at < 0; i--) if (turns[i].execs.some((e) => e.at !== undefined && e.at <= b.at)) at = i
    if (at >= 0) out.set(at, [...(out.get(at) ?? []), b])
  }
  return out
}

export interface CrewSpot {
  /** 第一批的 id：从底下停到正文里时还是同一块（React key），收起的过渡才接得上 */
  key: string
  batches: ShelfBatch[]
  /** 还有人在干 = 固定在最底下 */
  live: boolean
  /** 收工后画在第几轮后面 */
  after?: number
  /** 最后一批派在第几轮；对不上就没有 */
  from?: number
}
/** 最后一位收工的时刻；没有记录就没有 */
function endOf(b: ShelfBatch): number | undefined {
  const ends = b.roles.flatMap((r) => crewLane(b, r, undefined, b.at).to ?? r.spans?.at(-1)?.at ?? [])
  return ends.length ? Math.max(...ends) : undefined
}
export function crewSpots(turns: readonly Turn[], batches: readonly ShelfBatch[], placed: ReadonlyMap<number, readonly ShelfBatch[]> = crewPlacement(turns, batches)): CrewSpot[] {
  const from = new Map([...placed].flatMap(([i, list]) => list.map((b) => [b.id, i] as const)))
  const groups: { batches: ShelfBatch[]; end: number; live: boolean }[] = []
  for (const b of [...batches].sort((a, c) => a.at - c.at)) {
    const live = crewGoing([b]), end = live ? Infinity : endOf(b) ?? b.at, last = groups[groups.length - 1]
    if (last && b.at <= last.end) { last.batches.push(b); last.end = Math.max(last.end, end); last.live ||= live }
    else groups.push({ batches: [b], end, live })
  }
  return groups.flatMap((g): CrewSpot[] => {
    const hosts = g.batches.flatMap((b) => from.get(b.id) ?? []), host = hosts.length ? Math.max(...hosts) : undefined
    const spot = { key: g.batches[0].id, batches: g.batches, live: g.live, ...(host === undefined ? {} : { from: host }) }
    if (g.live) return [spot]
    if (host === undefined) return []
    let after = host
    for (let i = host + 1; i < turns.length; i++) {
      const at = turns[i].at ?? turns[i].execs[0]?.at
      if (at === undefined) continue
      if (at > g.end) break
      after = i
    }
    return [{ ...spot, after }]
  })
}
/** 一次回答：上一条用户消息之后到下一条用户消息之前 */
export function replyRange(turns: readonly { role: string }[], i: number): { start: number; end: number } {
  let start = i, end = i
  while (start > 0 && turns[start - 1].role !== 'user') start--
  while (end + 1 < turns.length && turns[end + 1].role !== 'user') end++
  return { start, end }
}
