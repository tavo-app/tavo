// 把一件事交给另一段对话去做 · 渲染层的纯判断（spec 2026-12-21-dispatch-to-chat-design.md）。
// 能不能交以主进程为准（dispatch:create 会再判一次）；这里只决定界面上出不出入口、说什么、那一行摆在哪。
import type { DispatchTask } from '../../../../shared/dispatchTask.ts'
import { DISPATCH_MAX_OPEN, isOpen } from '../../../../shared/dispatchTask.ts'
import { isSwitchCli, type SwitchCli } from '../../../../shared/agentRuns.ts'
import type { AgentRole } from '../../../../shared/types'

export type DispatchPlace = 'tree' | 'same'
/** 选好了、还没发的「下一句交给谁单独做」，按对话记。只在内存：滚出视口再回来还在，重启应用就作废。place 空 = 照默认；role = 用户 @ 的角色 */
export interface DispatchPick { cli: SwitchCli; place?: DispatchPlace; role?: AgentRole }
export const dispatchPicks = new Map<string, DispatchPick>()
export const readOnlyRole = (r: Pick<AgentRole, 'caps'> | undefined): boolean => r?.caps?.write === false
/** 点名的角色用哪家：它钉的 → 它的退路 → 这段对话现在这家 */
export const roleAgent = (r: Pick<AgentRole, 'kind' | 'fallback'>, current: SwitchCli, usable: (id: SwitchCli) => boolean): SwitchCli =>
  [r.kind, r.fallback].find((k): k is SwitchCli => isSwitchCli(k) && (k === current || usable(k))) ?? current

/** 项目现在的 git 情况。null = 还在读 */
export interface DispatchRepo { ok: boolean; dirty: number }
/** 这次实际落在哪：开不出独立分支的项目只能在同一个目录；还没读到时按默认的独立分支（真开不出来主进程会拒，字留在框里）。
 *  只读的角色不改东西，就在同一个目录里看：没提交的改动它也看得到 */
export const placeOf = (picked: DispatchPlace | undefined, repo: DispatchRepo | null, readOnly = false): DispatchPlace => (readOnly || repo && !repo.ok ? 'same' : picked ?? 'tree')

/** 说明条第二行说哪句。note = 要提醒的那句；other = 一键改去哪（没有 = 改不了） */
export function placeLines(place: DispatchPlace, repo: DispatchRepo | null, readOnly = false): { where: DispatchPlace | 'look'; note?: 'dirty' | 'noRepo'; other?: DispatchPlace } {
  if (readOnly) return { where: 'look' }
  if (repo && !repo.ok) return { where: 'same', note: 'noRepo' }
  return place === 'tree' ? { where: 'tree', ...(repo?.dirty ? { note: 'dirty' as const } : {}), other: 'same' } : { where: 'same', other: 'tree' }
}

export const dispatchFull = (tasks: readonly DispatchTask[]): boolean => tasks.filter(isOpen).length >= DISPATCH_MAX_OPEN

export type DispatchShown = DispatchTask['state'] | 'asking'
/** 那一行写什么状态：对方在等用户点头（审批 / 征询卡）时说出来，不然看着像一直在做 */
export const shownState = (t: Pick<DispatchTask, 'state'>, asking: boolean): DispatchShown => (asking && t.state === 'running' ? 'asking' : t.state)

/** 每件活摆在哪条用户消息前面：交出去之后的第一条。之后还没有人说话的摆在最后（tail） */
export function placeRows(tasks: readonly DispatchTask[], userSeqs: readonly number[]): { before: ReadonlyMap<number, DispatchTask[]>; tail: DispatchTask[] } {
  const before = new Map<number, DispatchTask[]>(), tail: DispatchTask[] = []
  for (const t of [...tasks].sort((a, b) => a.at - b.at)) {
    const seq = userSeqs.find((s) => s > t.at)
    if (seq === undefined) tail.push(t)
    else before.set(seq, [...(before.get(seq) ?? []), t])
  }
  return { before, tail }
}

/** 一行里放得下的结果：去掉标记符号，只要前面一小段；全文点开那段对话看 */
export function resultLine(text: string | undefined): string {
  const s = (text ?? '').replace(/```[\s\S]*?```/g, ' ').replace(/^[#>\-*\s]+/gm, '').replace(/[`*_]{1,3}/g, '').replace(/\s+/g, ' ').trim()
  const chars = [...s]
  return chars.length > 160 ? chars.slice(0, 160).join('') + '…' : s
}
