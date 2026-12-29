// 任务详情「轮到我处理」的纯逻辑（2026-11-03，设计说明 docs/superpowers/specs/2026-11-03-团队任务-时间线改版-design.md §8）：
// 哪些条目 / 哪一步轮到我、时间线末尾的「下一步」节点、汇总条的计数与上一个 / 下一个循环。零 react / DOM，node --test 直接测。
// 口径全部来自 shared/roomTasks（taskPerms / canConfirmEntry / alive / isTerminal）与 taskDetailModel.openAskIds，这里只排顺序、不另写权限。
// 与 tasksModel.needsMe（窗口卡徽标 / 列表行「轮到你」）的关系：needsMe ⇔ 有 start / redeliver / accept / reply 之一；
// deliver（进行中、没被退回）也算轮到我，但不进 needsMe——窗口卡不在你干活时一直催（turnModel.test.ts 钉住这条映射）。
import { alive, canConfirmEntry, isTerminal, taskPerms, type Task, type TaskEntry, type TaskMe } from '../../../../../shared/roomTasks.ts'
import { openAskIds, timelineOf } from './taskDetailModel.ts'

export type StepAction = 'start' | 'deliver' | 'redeliver' | 'accept'
export type TurnKind = 'confirm' | 'reply' | StepAction
/** 一件轮到我的事：条目类（确认 / 回复）带 entryId；流程类（开始 / 交付 / 再交付 / 验收）落在时间线末尾的下一步节点 */
export interface TurnItem { kind: TurnKind; entryId?: string }
/** 时间线末尾的下一步：终态 = 静态终点；否则「谁 · 做什么」 */
export type NextStep = { kind: 'terminal'; state: 'done' | 'closed' } | { kind: 'step'; who: string; action: StepAction }

/** 汇总条 / 跳转目标里代表「下一步节点」的记号（条目 id 都是数字串，不会撞） */
export const NEXT = 'next'

/** 进行中的任务是不是刚被退回（最后一条 start / reject / deliver 是 reject）——与 tasksModel.needsMe 同一个判据 */
export function wasRejected(t: Pick<Task, 'entries'>): boolean {
  const last = [...t.entries].reverse().find((e) => e.kind === 'start' || e.kind === 'reject' || e.kind === 'deliver')
  return last?.kind === 'reject'
}

/** 下一步：待开始 → 接活人开始；进行中 → 接活人交付（被退回过 = 再交付）；待验收 → 派活人验收；终态 → 终点 */
export function nextStepOf(t: Pick<Task, 'state' | 'assignee' | 'assigner' | 'entries'>): NextStep {
  if (t.state === 'done' || t.state === 'closed') return { kind: 'terminal', state: t.state }
  if (t.state === 'todo') return { kind: 'step', who: t.assignee, action: 'start' }
  if (t.state === 'doing') return { kind: 'step', who: t.assignee, action: wasRejected(t) ? 'redeliver' : 'deliver' }
  return { kind: 'step', who: t.assigner, action: 'accept' }
}

/** 下一步是不是我的：是我且我有对应权限（taskPerms 同源：start / deliver / accept） */
export function stepIsMine(t: Task, me: TaskMe, s: NextStep = nextStepOf(t)): s is Extract<NextStep, { kind: 'step' }> {
  if (s.kind !== 'step' || s.who !== me.id) return false
  const p = taskPerms(t, me)
  return s.action === 'start' ? p.start : s.action === 'accept' ? p.accept : p.deliver
}

/** 轮到我的事，按时间线顺序：条目类（每条评论先回复、再确认）在前，流程类在最后。终态为空。
 *  caps2a = 房主支持 2a（确认条只在那时出现）；回复只给派活人（接活人的提问还没人回） */
export function pendingForMeItems(t: Task, me: TaskMe, caps2a: boolean): TurnItem[] {
  if (isTerminal(t.state)) return []
  const out: TurnItem[] = []
  const asks = me.id === t.assigner ? openAskIds(t) : new Set<string>()
  for (const e of timelineOf(t)) {
    if (!alive(e)) continue
    if (asks.has(e.id)) out.push({ kind: 'reply', entryId: e.id })
    if (caps2a && canConfirmEntry(t, e, me)) out.push({ kind: 'confirm', entryId: e.id })
  }
  const s = nextStepOf(t)
  if (stepIsMine(t, me, s)) out.push({ kind: s.action })
  return out
}

/** 某条评论上我要做的事（卡片强调用）：回复优先于确认；没有 → null */
export function entryTurnOf(items: readonly TurnItem[], e: Pick<TaskEntry, 'id'>): 'reply' | 'confirm' | null {
  const mine = items.filter((x) => x.entryId === e.id)
  return mine.some((x) => x.kind === 'reply') ? 'reply' : mine.length ? 'confirm' : null
}

/** 汇总条的芯片：按种类计数，顺序固定（回复 → 确认 → 流程那一步） */
const ORDER: readonly TurnKind[] = ['reply', 'confirm', 'start', 'deliver', 'redeliver', 'accept']
export function turnCounts(items: readonly TurnItem[]): Array<{ kind: TurnKind; n: number }> {
  return ORDER.map((kind) => ({ kind, n: items.filter((x) => x.kind === kind).length })).filter((c) => c.n > 0)
}

/** 跳转目标（去重、按时间线顺序）：条目 id，或 NEXT（下一步节点） */
export function turnTargets(items: readonly TurnItem[]): string[] {
  return [...new Set(items.map((x) => x.entryId ?? NEXT))]
}
/** 某一类的第一个目标 */
export const firstTargetOf = (items: readonly TurnItem[], kind: TurnKind): string | null => {
  const x = items.find((i) => i.kind === kind)
  return x ? x.entryId ?? NEXT : null
}

/** 上一个 / 下一个：在 n 个目标里循环；cur = -1（还没跳过）时「下一个」到 0、「上一个」到最后一个；n = 0 → -1 */
export function cycleTurn(cur: number, n: number, dir: 1 | -1): number {
  if (n <= 0) return -1
  if (cur < 0 || cur >= n) return dir === 1 ? 0 : n - 1
  return (cur + dir + n) % n
}

// ── 分两档（2026-11-03 fix2）：派活人对每条评论都要确认，确认项一多就把真正的关键决策淹没 ──
// 第一档 decide = 开始 / 交付 / 再交付 / 验收 / 回复提问：时间线里强调（待处理卡、末尾「轮到你」卡、汇总条上一个 / 下一个只在这一档里走）；
// 第二档 confirm = 确认评论：时间线里只留低调的确认条（次级按钮），全部折进汇总条的「确认 N」→ 紧凑确认列表。
export type TurnTier = 'decide' | 'confirm'
export const tierOf = (k: TurnKind): TurnTier => (k === 'confirm' ? 'confirm' : 'decide')
export const decideItems = (items: readonly TurnItem[]): TurnItem[] => items.filter((x) => tierOf(x.kind) === 'decide')
/** 待我确认的评论 id（时间线顺序、去重） */
export const confirmIdsOf = (items: readonly TurnItem[]): string[] =>
  [...new Set(items.filter((x) => x.kind === 'confirm' && x.entryId).map((x) => x.entryId as string))]

/** 汇总条：第一档按种类的芯片（逐条跳转）+ 确认合并成一个计数（展开列表）+ 上一个 / 下一个只在第一档目标里循环 */
export interface TurnBar { decide: Array<{ kind: TurnKind; n: number }>; confirm: number; targets: string[] }
export function turnBarOf(items: readonly TurnItem[]): TurnBar {
  const d = decideItems(items)
  return { decide: turnCounts(d), confirm: confirmIdsOf(items).length, targets: turnTargets(d) }
}

/** 某条评论在时间线里的强调：只有第一档（回复）强调；只差我确认 = 'confirm'（低调，只给钩子）；无关 = null */
export function entryEmphasisOf(items: readonly TurnItem[], e: Pick<TaskEntry, 'id'>): 'strong' | 'quiet' | null {
  const k = entryTurnOf(items, e)
  return k === null ? null : tierOf(k) === 'decide' ? 'strong' : 'quiet'
}

/** 末尾下一步节点的形态：terminal 终点；turn = 「轮到你」卡（流程那一步是我的）；
 *  confirm-only = 等别人 + 一行低调的「有 N 条评论等你确认」（只剩确认类待处理时）；wait = 等别人 */
export type NextMode = 'terminal' | 'turn' | 'confirm-only' | 'wait'
export function nextModeOf(t: Task, me: TaskMe, items: readonly TurnItem[]): NextMode {
  const s = nextStepOf(t)
  if (s.kind === 'terminal') return 'terminal'
  if (stepIsMine(t, me, s)) return 'turn'
  return decideItems(items).length === 0 && confirmIdsOf(items).length > 0 ? 'confirm-only' : 'wait'
}
