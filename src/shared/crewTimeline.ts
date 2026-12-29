// 协作时间线的数据：派活、每位成员的起止与每一步、交付。纯函数，界面只管画。
//   · 起止、等上级、交付 = 协作账本重放出来的（CrewReceipt.spans），重启后还在；
//   · 每一步 = 主进程记的过程（main/agentChat/crewTrace.ts）；
//   · 两边都按「批次 + 角色」对，同一批里不会重名，跨批重名也不会串。
import type { ShelfBatch, ShelfRole } from './shelfCrew'
import type { TeamTaskState } from './teamProtocol'
import { waitedMs, type TraceStep, type WaitSpan } from './execTrace.ts'

/** 任务状态变成 state 的时刻 */
export interface CrewSpan { state: TeamTaskState; at: number }
export interface CrewTraceRef { batchId: string; role: string; sid?: string }
export interface CrewTrace { steps: TraceStep[]; waits: WaitSpan[] }
export interface CrewLane {
  key: string
  role: ShelfRole
  /** 开工 / 收工的时刻。没有 from = 还没开工（或没有记录）；没有 to = 还在干 */
  from?: number
  to?: number
  /** 用时（不含等用户、等上级、等返工），毫秒；算不出就没有 */
  used?: number
  waited: number
  steps: TraceStep[]
  waits: WaitSpan[]
}
const OPEN = new Set<TeamTaskState>(['assigned', 'running', 'waiting', 'escalated'])
export const laneRef = (batch: ShelfBatch, r: ShelfRole): CrewTraceRef => ({ batchId: r.batchId ?? batch.id, role: r.role, ...(r.live ? { sid: r.live.id } : {}) })
export const laneKey = (r: CrewTraceRef): string => JSON.stringify([r.batchId, r.role])

/** 一位成员的一条线。`now` = 此刻 */
export function crewLane(batch: ShelfBatch, r: ShelfRole, trace: CrewTrace | undefined, now: number): CrewLane {
  const key = laneKey(laneRef(batch, r)), spans = r.spans ?? [], steps = trace?.steps ?? [], waits = trace?.waits ?? []
  const starts = [spans[0]?.at, steps[0]?.at].filter((x): x is number => x !== undefined)
  if (!starts.length) return { key, role: r, waited: 0, steps, waits }
  const from = Math.min(...starts)
  const last = spans[spans.length - 1]
  // 会话还在忙就是还在干；账本说完了 = 那一刻收工；会话没了又没有结果 = 停在最后一步
  const busy = !!r.live && (!!r.live.busy || !!r.live.waking || !!r.live.attention)
  const settled = last && !OPEN.has(last.state)
  const lastStep = steps.reduce((m, s) => Math.max(m, s.end ?? s.at), 0)
  const firstDone = settled ? spans.slice(lastOpen(spans) + 1)[0]?.at : undefined
  const to = settled ? Math.max(from, firstDone ?? last.at) : busy || (r.live && last) ? undefined : Math.max(from, lastStep, last?.at ?? 0)
  const until = to ?? Math.max(from, now)
  // 停着的几种：等用户点审批、等上级回话 / 上浮给用户、交了等验收又被退回的空档
  const idle: WaitSpan[] = [...waits]
  spans.forEach((s, i) => {
    if (s.state === 'waiting' || s.state === 'escalated' || s.state === 'delivered' || s.state === 'accepted' || s.state === 'failed') idle.push({ id: 'span' + i, at: s.at, end: spans[i + 1]?.at ?? until })
  })
  return { key, role: r, from, ...(to === undefined ? {} : { to }), used: until - from - waitedMs(idle, from, until), waited: waitedMs(waits, from, until), steps, waits }
}
function lastOpen(spans: readonly CrewSpan[]): number {
  for (let i = spans.length - 1; i >= 0; i--) if (OPEN.has(spans[i].state)) return i
  return -1
}
/** 这一步此刻在干什么：最后一步还没回来就是它；都回来了 = 在想 */
export const currentStep = (steps: readonly TraceStep[]): TraceStep | undefined => {
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i].state === 'running') return steps[i]
  return undefined
}
/** 整支队伍的起止：从派出那一刻到最后一位收工（还有人在干就到此刻） */
export function crewSpan(batch: ShelfBatch, lanes: readonly CrewLane[], now: number): { from: number; to: number; live: boolean } {
  const live = lanes.some((l) => l.from !== undefined && l.to === undefined)
  const ends = lanes.flatMap((l) => (l.to !== undefined ? [l.to] : []))
  return { from: batch.at, to: Math.max(batch.at, live ? now : 0, ...ends), live }
}
/** 往后找几步算重试。命令的名字是截短的（execAction），隔远了同名的多半是另一条：2026-12-24 拿真记录量过，隔 56、96 步的都不是重试 */
export const RETRY_REACH = 10
export interface FoldedStep { step: TraceStep; /** 前面同一件事失败过，这一步是重做 */ retry?: true }
const sameDeed = (a: TraceStep, b: TraceStep): boolean => !!a.target && a.act === b.act && a.target === b.target && a.more === b.more && !a.inner === !b.inner
/** 失败后又做同一件事的，并成后来那一步。各家 agent 都不报「这是重试」，只能这样认；没再做的失败照原样留着 */
export function foldRetries(steps: readonly TraceStep[]): FoldedStep[] {
  const redone = new Set<TraceStep>(), out: FoldedStep[] = []
  steps.forEach((s, i) => {
    const next = s.state === 'failed' ? steps.slice(i + 1, i + 1 + RETRY_REACH).find((x) => sameDeed(s, x)) : undefined
    if (next) redone.add(next)
    else out.push({ step: s, ...(redone.has(s) ? { retry: true as const } : {}) })
  })
  return out
}
