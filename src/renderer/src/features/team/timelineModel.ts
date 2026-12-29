// 编排日志与泳道的数据（协作面板 P3 T33）。纯函数，node --test 直接跑。
//
// 都从消息账本推：日志 = 这棵树里的消息按时间倒序；泳道 = 每个成员一条，按任务状态分段（重放状态机）。
// 账本只记协议消息，进程层的事（排队、回收）不在里面 —— 泳道画的是「活走到哪了」，不是进程活没活着。

import { newTask, nextTaskState, TEAM_USER, type TeamEnvelope, type TeamTaskState } from '../../../../shared/teamProtocol.ts'

export interface LogRow { id: string; ts: number; from: string; to: string; type: TeamEnvelope['type']; text?: string }
export interface LaneSeg { from: number; to: number; state: TeamTaskState }
export interface Lane { id: string; label: string; segs: LaneSeg[] }

/** 这棵树里的消息（task 是树上的成员），最新的在前 */
export function logRows(env: readonly TeamEnvelope[], members: readonly { id: string; role?: string }[], leadId?: string, leadLabel = 'lead', userLabel = 'you'): LogRow[] {
  const ids = new Set(members.map((m) => m.id))
  return env
    .filter((e) => ids.has(e.task))
    .map((e) => {
      // 派他们的会话中途换过（项目 Bot 重开后接手）：前半程记的是旧会话号，也是同一位上级
      const name = (id: string): string => (id === TEAM_USER ? userLabel : id === leadId ? leadLabel : members.find((m) => m.id === id)?.role ?? (id === e.parent ? leadLabel : id))
      const p = e.payload as Record<string, unknown>
      const text = [p.summary, p.question, p.reason, p.change, p.note, p.task].find((x) => typeof x === 'string') as string | undefined
      return { id: e.id, ts: e.ts, from: name(e.from), to: name(e.to), type: e.type, ...(text ? { text } : {}) }
    })
    .sort((a, b) => b.ts - a.ts)
}

const TERMINAL: readonly TeamTaskState[] = ['accepted', 'failed', 'cancelled']

/** 每个成员一条泳道：从第一条消息起按状态分段，最后一段延到 now（结束状态停在它那一刻） */
export function lanes(env: readonly TeamEnvelope[], members: readonly { id: string; role?: string }[], now: number): Lane[] {
  return members.map((m) => {
    const mine = env.filter((e) => e.task === m.id).sort((a, b) => a.ts - b.ts)
    const segs: LaneSeg[] = []
    let t = newTask(m.id, mine[0]?.parent ?? '', mine[0]?.ts ?? now)
    for (const e of mine) {
      const next = nextTaskState(t, e).task
      if (next.state !== t.state || !segs.length) {
        const last = segs[segs.length - 1]
        if (last) last.to = e.ts
        segs.push({ from: e.ts, to: e.ts, state: next.state })
      }
      t = next
    }
    const last = segs[segs.length - 1]
    if (last && !TERMINAL.includes(last.state)) last.to = Math.max(last.to, now)
    return { id: m.id, label: m.role ?? m.id, segs }
  })
}

/** 泳道的时间范围：所有段的最早到最晚（至少 1 秒，免得除以零） */
export function laneSpan(ls: readonly Lane[], now: number): { from: number; to: number } {
  const all = ls.flatMap((l) => l.segs)
  if (!all.length) return { from: now - 1000, to: now }
  const from = Math.min(...all.map((s) => s.from))
  const to = Math.max(...all.map((s) => s.to), from + 1000)
  return { from, to }
}
