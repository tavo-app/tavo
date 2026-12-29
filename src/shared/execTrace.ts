// 执行反馈的时间账：一段工具花了多久、其中多少在等用户。规矩：
//   · 时间只在主进程的事件出口盖一次（stampEvent），界面与主进程两份归约器拿到的是同一个数；
//   · **没有就是没有**：2026-12-22 之前的对话没记过时间，返回 undefined，界面不显示，不拿别的时间顶替；
//   · 等用户 = 审批卡从摆出到答完，几张叠着的按合并后的区间算，不重复计。
import type { ChatEvent } from './agentChat'
import { execSubjects, type ExecSubject } from './execSubject.ts'
import { execAction, execTool, type ExecAct, type ExecActionInput } from './execAction.ts'

const STAMPED = new Set<ChatEvent['k']>(['exec.start', 'exec.done', 'approval.request', 'approval.resolved', 'text.delta', 'text.done', 'turn.done'])
export function stampEvent(e: ChatEvent, now: number): ChatEvent {
  return STAMPED.has(e.k) && (e as { at?: number }).at === undefined ? ({ ...e, at: now } as ChatEvent) : e
}

export interface WaitSpan { id: string; at: number; end?: number }
export interface TimedExec { state: 'running' | 'ok' | 'failed'; at?: number; end?: number }
export interface TimedTurn { execs: readonly TimedExec[]; waits?: readonly WaitSpan[]; closedAt?: number }

/** 几段等待落在 [from, to] 里的总长，重叠只算一次 */
export function waitedMs(waits: readonly WaitSpan[], from: number, to: number): number {
  const spans = waits.map((w) => [Math.max(from, w.at), Math.min(to, w.end ?? to)] as const).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0])
  let total = 0, edge = from
  for (const [a, b] of spans) {
    if (b <= edge) continue
    total += b - Math.max(a, edge)
    edge = b
  }
  return total
}

export interface SegmentTime { from: number; to: number; used: number; waited: number }
/** 一段（一行摘要）的时间。`now` = 还在进行，给此刻；不给 = 已结束。只要有一条没记过时间，整段就不报 */
export function segmentTime(turns: readonly TimedTurn[], now?: number): SegmentTime | undefined {
  const execs = turns.flatMap((t) => [...t.execs])
  if (!execs.length || execs.some((e) => e.at === undefined)) return undefined
  const from = Math.min(...execs.map((e) => e.at!))
  const ends = [...execs.map((e) => e.end), ...turns.map((t) => t.closedAt)].filter((x): x is number => x !== undefined)
  if (now === undefined && !ends.length) return undefined
  // 收口之后才回来的（放到后台的子代理）不把这一段拉长
  const to = Math.max(from, now ?? turns[turns.length - 1].closedAt ?? Math.max(...ends))
  const waited = waitedMs(turns.flatMap((t) => t.waits ?? []), from, to)
  return { from, to, used: Math.max(0, to - from - waited), waited }
}

/** 时间线上的一段：只有动作、对象和时刻，不带参数与输出 */
export interface TraceStep { id: string; act: ExecAct; target: string; more?: number; tool?: { name: string; server?: string }; state: 'running' | 'ok' | 'failed'; at: number; end?: number; inner?: true; /** 用到的技能 / 角色 / agent（只有名字） */ who?: ExecSubject[] }
export type TraceSource = ExecActionInput & TimedExec & { execId: string; roomTaskPrivate?: true; inner?: true }
/** 没记过时间的不上时间线；私密任务只留动作，不带对象 */
export function traceStep(e: TraceSource): TraceStep | null {
  if (e.at === undefined) return null
  const a = execAction(e), tool = execTool(e), who = execSubjects(e)
  return {
    id: e.execId, act: a.act, target: e.roomTaskPrivate ? '' : a.target,
    ...(a.more && !e.roomTaskPrivate ? { more: a.more } : {}),
    ...(a.act === 'mcp' && tool && !e.roomTaskPrivate ? { tool: { name: tool.name, ...(tool.server ? { server: tool.server } : {}) } } : {}),
    state: e.state, at: e.at, ...(e.end !== undefined ? { end: Math.max(e.at, e.end) } : {}), ...(e.inner ? { inner: true as const } : {}), ...(who.length ? { who } : {})
  }
}
