// 一步用到了谁：技能、插件、角色、agent。摘要、明细、时间线、协作都按它画芯片、按它计数，别在界面里另认一遍。
// 插件要有装着的清单才认得出，归渲染层的 toolSummary.ts；这里只认从参数就看得出的三种。认不出就是空的，照旧算「工具」。
import { execAction, parseDetail, type ExecActionInput } from './execAction.ts'

export type SubjectKind = 'skill' | 'plugin' | 'role' | 'agent'
/** id：插件 id / 角色卡 id / agent 的 cli 名；没有就是空串。name：手上最好的叫法，显示名由界面再查 */
export interface ExecSubject { kind: SubjectKind; id: string; name: string }

const str = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, 80) : '')
export function execSubjects(e: ExecActionInput & { roomTaskPrivate?: true }): ExecSubject[] {
  if (e.roomTaskPrivate) return []
  const { act, target } = execAction(e)
  if (act === 'skill') return target ? [{ kind: 'skill', id: '', name: target }] : []
  if (act !== 'agent' && act !== 'assign') return []
  const d = parseDetail(e.detail ?? '')
  if (act === 'agent') {
    const name = str(d?.subagent_type) || (d?.type === 'sub_agent_activity' ? target : '')
    return name ? [{ kind: 'agent', id: '', name }] : []
  }
  const crew = (Array.isArray(d?.agents) ? d.agents : []).filter((a): a is Record<string, unknown> => !!a && typeof a === 'object')
  return distinctSubjects([
    ...crew.map((a): ExecSubject => ({ kind: 'role', id: str(a.role_id), name: str(a.role) })),
    ...crew.map((a): ExecSubject => ({ kind: 'agent', id: str(a.cli), name: str(a.cli) }))
  ].filter((s) => s.name))
}
/** 只放得下几个时先保证每一种都露面：第一轮每种各取一个，再取第二个 */
export function spreadSubjects(list: readonly ExecSubject[]): ExecSubject[] {
  const nth = new Map<SubjectKind, number>(), turn = new Map<ExecSubject, number>()
  for (const s of list) { const n = nth.get(s.kind) ?? 0; turn.set(s, n); nth.set(s.kind, n + 1) }
  return [...list].sort((a, b) => turn.get(a)! - turn.get(b)!)
}
/** 同一个只留一次，按第一次出现的顺序 */
export function distinctSubjects(list: readonly ExecSubject[]): ExecSubject[] {
  const seen = new Map<string, ExecSubject>()
  for (const s of list) { const key = `${s.kind} ${s.name}`; if (!seen.has(key)) seen.set(key, s) }
  return [...seen.values()]
}
