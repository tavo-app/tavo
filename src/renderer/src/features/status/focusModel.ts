import type { TermState } from './machine.ts'

/** 待审批在专注模式下没人理，超过这么久再提醒一次（D4=A） */
export const APPROVAL_REMIND_MS = 5 * 60 * 1000

export function isHeldState(state: TermState): boolean {
  return state === 'done' || state === 'approval'
}

/** 专注开着：待处理行进摞（held），其余留在列表（visible）；关着：全部 visible。pinned = 用户自己挂的待办，永不收 */
export function partitionFocus<T extends { ptyId: string; state: TermState }>(rows: readonly T[], focus: boolean, pinned: ReadonlySet<string> = new Set()): { visible: T[]; held: T[] } {
  if (!focus) return { visible: [...rows], held: [] }
  const visible: T[] = [], held: T[] = []
  for (const r of rows) (isHeldState(r.state) && !pinned.has(r.ptyId) ? held : visible).push(r)
  return { visible, held }
}

export interface HeldCounts { done: number; approval: number; total: number }
export function heldCounts(held: readonly { state: TermState }[]): HeldCounts {
  const approval = held.filter((r) => r.state === 'approval').length
  return { done: held.length - approval, approval, total: held.length }
}

/** 到点该再提醒的待审批 id：只在专注开着、等了 ≥ APPROVAL_REMIND_MS、还没提醒过时才算。since = 它第一次被看到处于待审批的时刻 */
export function dueApprovalReminders(i: { now: number; focus: boolean; since: ReadonlyMap<string, number>; reminded: ReadonlySet<string> }): string[] {
  if (!i.focus) return []
  return [...i.since].filter(([id, at]) => !i.reminded.has(id) && i.now - at >= APPROVAL_REMIND_MS).map(([id]) => id)
}

/** 距离最近一次到点还有多久（毫秒）；没有要等的返回 null */
export function nextReminderDelay(i: { now: number; since: ReadonlyMap<string, number>; reminded: ReadonlySet<string> }): number | null {
  let best: number | null = null
  for (const [id, at] of i.since) {
    if (i.reminded.has(id)) continue
    const d = Math.max(0, at + APPROVAL_REMIND_MS - i.now)
    if (best === null || d < best) best = d
  }
  return best
}
