import { taskTimelineOf as timelineOf } from '../../../../../shared/roomTasksV3.ts'
// 任务详情的纯逻辑：动作栏按钮表、成果块显示规则、时间线排序与占位、评论发送快捷键。零 react / DOM，node --test 直接测。
// 权限本身仍只来自 shared/roomTasks.ts 的 taskPerms；这里只决定「按什么顺序、哪些摆出来」。
import { isCommitEnter, type EnterKeyLike } from '../../../ui/imeEnter.ts'
import { checkComment } from './taskFormModel.ts'
import { askSettled, fnv1a32, isResolved, isTerminal, type Task, type TaskAnchor, type TaskEntry, type TaskPerms } from '../../../../../shared/roomTasks.ts'
import type { AnchorPick } from './taskAnchorModel.ts'

export type DetailAct = 'start' | 'decline' | 'deliver' | 'abandon' | 'review' | 'cancel'
const MAIN_ORDER: readonly DetailAct[] = ['start', 'decline', 'deliver', 'abandon', 'review']

export function detailActions(perms: Pick<TaskPerms, 'start' | 'decline' | 'deliver' | 'abandon' | 'accept' | 'cancel'> & Partial<Pick<TaskPerms, 'reject'>>): { main: DetailAct[]; cancel: boolean } {
  const has = (a: DetailAct): boolean => (a === 'review' ? perms.accept : a === 'cancel' ? perms.cancel : perms[a])
  return { main: MAIN_ORDER.filter(has), cancel: perms.cancel }
}
// 「去验收」按钮本体见 GoReview（显示与否 = goReviewModel.canGoReview：taskPerms.accept + 有交付）

const CLOSE_KINDS: ReadonlyArray<TaskEntry['kind']> = ['cancel', 'decline', 'abandon', 'auto-close']
// 与时间线同一种排序假设（timelineOf），取「最后一条」不依赖 entries 的原始数组序
const lastOfKind = (t: Pick<Task, 'entries'>, kinds: ReadonlyArray<TaskEntry['kind']>): TaskEntry | undefined =>
  timelineOf(t).reverse().find((e) => kinds.includes(e.kind))
export const acceptEntryOf = (t: Pick<Task, 'entries'>): TaskEntry | undefined => lastOfKind(t, ['accept'])
export const closeEntryOf = (t: Pick<Task, 'entries'>): TaskEntry | undefined => lastOfKind(t, CLOSE_KINDS)

/** 顶部只剩关闭记录（已关闭且有关闭回执 → closed）；交付在时间线（当前一轮那条交付条目）与验收弹窗里 */
export function resultMode(t: Pick<Task, 'state' | 'entries'>): 'closed' | null {
  return t.state === 'closed' && closeEntryOf(t) ? 'closed' : null
}

/** 时间线按条目序号（单调递增的字符串）排，序号相同或不是数字时按时间 */
export { taskTimelineOf as timelineOf } from '../../../../../shared/roomTasksV3.ts'

/** 条目锚「时间线第 n 条」的 n：按时间线顺序的 1 起位置（entry 是账本 seq，不是位置）；找不到 → 0 */
export const entryNo = (t: Pick<Task, 'entries'>, id: string): number => timelineOf(t).findIndex((e) => e.id === id) + 1

/** 评论被撤回 / 房主撤回后显示占位，不显示原文 */
export const deadKeyOf = (e: Pick<TaskEntry, 'withdrawn' | 'redacted'>): 'teamTasks.tl.redacted' | 'teamTasks.tl.withdrawn' | null =>
  e.redacted ? 'teamTasks.tl.redacted' : e.withdrawn ? 'teamTasks.tl.withdrawn' : null

/** ⌘/Ctrl + 回车发送评论；输入法组字中的回车不算 */
export const isSendChord = (e: EnterKeyLike & { metaKey?: boolean; ctrlKey?: boolean }): boolean => isCommitEnter(e) && !!(e.metaKey || e.ctrlKey)

/** 评论草稿（内存）：文字 + 是否标成提问 + 2a 锚点（null / 缺省 = 整体） */
export interface CommentDraft { text: string; ask: boolean; anchor?: AnchorPick | null }

/** 页签的方向键（roving tabindex）：左右循环、Home / End；其它键返回 null */
export function nextTabIndex(count: number, cur: number, key: string): number | null {
  if (count <= 0) return null
  if (key === 'ArrowRight') return (cur + 1) % count
  if (key === 'ArrowLeft') return (cur - 1 + count) % count
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return null
}

/** 编辑评论的保存状态：没改 / 空 / 超长 / 可保存（与发送口径一致：checkComment） */
export function editState(original: string, draft: string): 'unchanged' | 'empty' | 'too-long' | 'ok' {
  const p = checkComment(draft)
  if (p === 'empty') return 'empty'
  if (p) return 'too-long'
  return draft.trim() === original.trim() ? 'unchanged' : 'ok'
}

/** 多个并行动作的错误里取第一个（开始 / 验收 / 撤回内容各自的 error，按这个顺序） */
export const firstError = <T,>(...errs: Array<T | null | undefined>): T | null => errs.find((x) => x != null) ?? null

/** 仍在「等回复」的提问评论 id：只收最后一条派活人评论之后、接活人的 ask 评论（撤回 / redact 的不算）；终态为空。
 *  2a（C4）：已解决的、派活人已确认的提问也不算（askSettled）。
 *  与 shared/roomTasks.awaitingReply 同口径（同样按 entries 原数组序遍历），所以「有 ask 标签」⇔ awaitingReply(task) */
export function openAskIds(t: Pick<Task, 'entries' | 'state' | 'assignee' | 'assigner'>): Set<string> {
  const out = new Set<string>()
  if (isTerminal(t.state)) return out
  for (const e of t.entries) {
    if (e.kind !== 'comment' || e.withdrawn || e.redacted) continue
    if (e.by === t.assignee && e.ask === true) { if (!askSettled(t, e)) out.add(e.id) }
    else if (e.by === t.assigner) out.clear()
  }
  return out
}

// ── 2a：锚点失效（派生，不落盘；D-U3：失效标「已失效」并保留引文，绝不指错位置） ──
export type AnchorState = 'ok' | 'stale' | 'gone' | 'hidden'
/** 某一轮交付在本机镜像里的样子：current = 当前 delivery；old = 时间线里的旧 deliver 条目；null = 找不到 */
function roundOf(t: Pick<Task, 'delivery' | 'entries'>, r: number): { kind: 'current' | 'old'; text: string; refs: number; redacted: boolean } | null {
  if (t.delivery && t.delivery.round === r) return { kind: 'current', text: t.delivery.summary, refs: t.delivery.refs.length, redacted: t.delivery.redacted === true }
  const e = [...t.entries].reverse().find((x) => x.kind === 'deliver' && x.round === r)
  return e ? { kind: 'old', text: e.text ?? '', refs: e.refs?.length ?? 0, redacted: e.redacted === true } : null
}
/** ok：可高亮 / 可跳转；stale：被锚的文本已变（旧一轮交付 / 哈希对不上），保留引文但不在当前文本里高亮；
 *  gone：被房主撤回（或目标条目已撤回、引用越界），不显示引文；hidden：说明锚对无权看说明的人 */
export function anchorState(t: Pick<Task, 'brief' | 'briefRedacted' | 'refs' | 'delivery' | 'entries' | 'round'>, a: TaskAnchor | undefined): AnchorState {
  if (!a || a.kind === 'whole') return 'ok'
  if (a.kind === 'item') {
    if (a.target !== 'entry' && a.gone) return 'gone' // 房主在撤回说明 / 交付时给引用锚打的标（计划 1 终审口径）
    if (a.target === 'entry') {
      const e = t.entries.find((x) => x.id === a.entry)
      return !e || e.withdrawn || e.redacted ? 'gone' : 'ok'
    }
    if (a.target === 'brief-ref') {
      if (t.brief === null) return 'hidden'
      return t.briefRedacted || a.index >= t.refs.length ? 'gone' : 'ok'
    }
    const r = roundOf(t, a.round ?? -1)
    if (!r || r.redacted || a.index >= r.refs) return 'gone'
    return r.kind === 'current' && (a.round ?? 0) >= t.round ? 'ok' : 'stale' // 退回后、重新交付前：旧一轮交付已过时
  }
  if (a.gone) return 'gone'
  if (a.hidden) return 'hidden'
  if (a.field === 'brief') {
    if (t.brief === null) return 'hidden'
    if (t.briefRedacted) return 'gone'
    return fnv1a32(t.brief) === a.hash ? 'ok' : 'stale'
  }
  const r = roundOf(t, a.round ?? -1)
  if (!r || r.redacted) return 'gone'
  if (r.kind === 'old' || (a.round ?? 0) < t.round) return 'stale'
  return fnv1a32(r.text) === a.hash ? 'ok' : 'stale'
}

// ── 2a：勾选批注导入（只服务接活人；默认勾上未解决的） ──
const liveComment = (e: TaskEntry): boolean => e.kind === 'comment' && !e.withdrawn && !e.redacted
/** 进入选择模式时默认勾上的：活评论里未解决的 */
export const defaultImportPicks = (t: Task): Set<string> => new Set(t.entries.filter((e) => liveComment(e) && !isResolved(t, e)).map((e) => e.id))
/** 选择模式里能勾的：活评论（回执条目没有勾选框） */
export const importable = (e: TaskEntry): boolean => liveComment(e)
/** 勾选里此刻还能导入的 id（勾上之后被撤回 / redact / 不见了的不算）：「已选 n」与「导入」都按它，别把撤回的也数进去 */
export const livePicks = (t: Task, picks: ReadonlySet<string>): string[] => t.entries.filter((e) => importable(e) && picks.has(e.id)).map((e) => e.id)
/** 「开始并交给 / 交给我的 agent」带的批注：全部未解决的活评论，按时间线顺序 */
export const unresolvedComments = (t: Task): TaskEntry[] => timelineOf(t).filter((e) => liveComment(e) && !isResolved(t, e))
/** 导入的分组顺序：先整体，再针对说明（按偏移），再针对交付（按轮次、偏移），再针对某条 / 某个引用；组内按时间 */
export function groupForImport(t: Task, ids: ReadonlySet<string> | readonly string[]): TaskEntry[] {
  const want = new Set(ids)
  const rank = (e: TaskEntry): [number, number, number] => {
    const a = e.anchor
    if (!a || a.kind === 'whole') return [0, 0, 0]
    if (a.kind === 'text') return a.field === 'brief' ? [1, 0, a.start] : [2, a.round ?? 0, a.start]
    return [3, 0, 0]
  }
  return timelineOf(t).filter((e) => want.has(e.id) && liveComment(e))
    .map((e, i) => ({ e, i, r: rank(e) }))
    .sort((x, y) => x.r[0] - y.r[0] || x.r[1] - y.r[1] || x.r[2] - y.r[2] || x.i - y.i)
    .map((x) => x.e)
}
