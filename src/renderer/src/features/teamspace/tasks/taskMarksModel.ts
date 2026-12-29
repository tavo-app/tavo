// 任务标记的唯一口径（团队任务 UI b1，demo 1b / 1t）：列表行 / 详情头 / 窗口卡 / 时间线显示哪几个 Tag、什么顺序、挂哪个验收钩子。
// 组件只翻译与渲染（TaskMarks.tsx）。钩子名与旧界面逐字一致（盘点 §6.2，verify-team-* 脚本按它们取元素），别改名。
// 层级 / 色相按 15 号图纸：进行中蓝 run、待验收橙 orange、已完成绿 ok；「轮到你」是唯一 decision（实心）。
import { awaitingReply, isTerminal, type Task, type TaskState, type TaskEntry } from '../../../../../shared/roomTasks.ts'
import { formatDue } from '../../../../../shared/taskDue.ts'
import type { I18nKey, Params } from '../../../../../shared/i18n/index.ts'
import type { TagGlyph, TagTier, TagTone } from '../../../ui/tagModel.ts'
import { CLOSE_REASON_KEYS, dueHint, dueHintText, type TaskMember, type TaskWindow } from './tasksModel.ts'
import { wasRejected } from './turnModel.ts'

export type MarkKind =
  | 'todo' | 'doing' | 'review' | 'done' | 'rejected' | 'cancelled' | 'declined' | 'abandoned'
  | 'agentSource' | 'batch' | 'turn' | 'ask' | 'round' | 'dueOk' | 'dueSoon' | 'dueOver' | 'owner' | 'assigner' | 'assignee' | 'reviewN'

export const MARK_SPEC: Readonly<Record<MarkKind, { tier: TagTier; tone: TagTone; glyph: TagGlyph }>> = {
  agentSource: { tier: 'progress', tone: 'neutral', glyph: 'loop' },
  batch: { tier: 'progress', tone: 'neutral', glyph: 'ring0' },
  todo: { tier: 'progress', tone: 'neutral', glyph: 'ring0' },
  doing: { tier: 'progress', tone: 'run', glyph: 'ring50' },
  review: { tier: 'attention', tone: 'orange', glyph: 'ring75' },
  done: { tier: 'terminal', tone: 'ok', glyph: 'check' },
  rejected: { tier: 'attention', tone: 'orange', glyph: 'back' },
  cancelled: { tier: 'terminal', tone: 'muted', glyph: 'slash' },
  declined: { tier: 'terminal', tone: 'muted', glyph: 'x' },
  abandoned: { tier: 'terminal', tone: 'muted', glyph: 'stop' },
  turn: { tier: 'decision', tone: 'accent', glyph: 'arrow' },
  ask: { tier: 'attention', tone: 'warn', glyph: 'reply' },
  round: { tier: 'progress', tone: 'neutral', glyph: 'loop' },
  dueOk: { tier: 'progress', tone: 'neutral', glyph: 'clock' },
  dueSoon: { tier: 'attention', tone: 'warn', glyph: 'hourglass' },
  dueOver: { tier: 'attention', tone: 'danger', glyph: 'clockAlert' },
  owner: { tier: 'identity', tone: 'neutral', glyph: 'crown' },
  assigner: { tier: 'identity', tone: 'neutral', glyph: 'send' },
  assignee: { tier: 'identity', tone: 'neutral', glyph: 'user' },
  reviewN: { tier: 'attention', tone: 'orange', glyph: 'ring75' }
}

export interface Mark {
  kind: MarkKind
  label: { key: I18nKey; params?: Params }
  /** 悬停全文（截止的绝对时刻） */
  title?: { key: I18nKey; params?: Params }
  /** 验收钩子（data-*），原样透传到 Tag 根元素 */
  hook: Readonly<Record<string, string>>
  /** 钩子类（verify 脚本 / 拖动判定按类名取元素） */
  className?: string
}

export const STATE_KEY: Readonly<Record<TaskState, I18nKey>> = {
  todo: 'teamTasks.state.todo', doing: 'teamTasks.state.doing', review: 'teamTasks.state.review', done: 'teamTasks.state.done', closed: 'teamTasks.state.closed'
}

/** 状态标记：被退回后的进行中 = rejected；关闭按原因（成员离开 / 房间关闭 归到 cancelled 的形状，文字仍写原因） */
export function stateMarkOf(t: Pick<Task, 'state' | 'closeReason' | 'entries'>): MarkKind {
  if (t.state === 'closed') return t.closeReason === 'declined' ? 'declined' : t.closeReason === 'abandoned' ? 'abandoned' : 'cancelled'
  if (t.state === 'doing' && wasRejected(t)) return 'rejected'
  return t.state
}
/** 只有状态（窗口卡「下一条」只带 state）时的 glyph 与色 */
export function stateGlyphOf(s: TaskState): { glyph: TagGlyph; tone: TagTone } {
  const k: MarkKind = s === 'closed' ? 'cancelled' : s
  return { glyph: MARK_SPEC[k].glyph, tone: MARK_SPEC[k].tone }
}

export type ProgressStepStatus = 'done' | 'current' | 'upcoming'
export interface ProgressStep { state: 'todo' | 'doing' | 'review' | 'done'; status: ProgressStepStatus }
const PROGRESS_ORDER = ['todo', 'doing', 'review', 'done'] as const
/** 任务卡底部的分段进度条：直接映射 4 态状态机，不新造百分比字段（2026-11-12 任务卡改版）；
 *  已关闭（取消 / 婉拒 / 放弃等）没有「进度」这个概念，返回 null，调用方退回显示状态 Tag */
export function progressStepsOf(state: TaskState): ProgressStep[] | null {
  if (state === 'closed') return null
  const i = PROGRESS_ORDER.indexOf(state)
  return PROGRESS_ORDER.map((s, idx): ProgressStep => ({ state: s, status: idx < i ? 'done' : idx === i ? 'current' : 'upcoming' }))
}

/** 这张卡当前这一态是从什么时候开始的：进行中 = 最近一次「开始」，待验收 = 最近一次「交付」（多轮退回取最后一次）；
 *  待开始 = 创建时刻；没有对应条目（理论上不会，防御兜底）时退回 updatedAt */
export function taskSinceAt(t: Pick<Task, 'state' | 'createdAt' | 'updatedAt' | 'endedAt' | 'entries'>): number {
  if (t.state === 'doing') return [...t.entries].reverse().find((e) => e.kind === 'start')?.at ?? t.updatedAt
  if (t.state === 'review') return [...t.entries].reverse().find((e) => e.kind === 'deliver')?.at ?? t.updatedAt
  if (t.state === 'todo') return t.createdAt
  return t.endedAt ?? t.updatedAt
}
export type DurationUnit = 'now' | 'min' | 'hour' | 'day'
/** 持续时长分桶（现在 / 分钟 / 小时 / 天）；任务很少活过这么久，不做更粗的周 / 月档 */
export function durationSince(at: number, now: number): { unit: DurationUnit; n: number } {
  const diff = Math.max(0, now - at)
  const min = Math.floor(diff / 60_000)
  if (min < 1) return { unit: 'now', n: 0 }
  if (min < 60) return { unit: 'min', n: min }
  const hr = Math.floor(min / 60)
  return hr < 24 ? { unit: 'hour', n: hr } : { unit: 'day', n: Math.floor(hr / 24) }
}
/** 窗口卡「下一条」摘要行用的词典键 + 参数：动词沿用已有状态文案（teamTasks.state.*），不新造一套 */
export function durationLabel(d: { unit: DurationUnit; n: number }): { key: I18nKey; params?: Params } {
  return d.unit === 'now' ? { key: 'teamTasks.duration.now' } : { key: `teamTasks.duration.${d.unit}` as I18nKey, params: { n: String(d.n) } }
}

function stateMark(t: Task, hook: Mark['hook'] = {}): Mark {
  const kind = stateMarkOf(t)
  const key: I18nKey = t.state === 'closed' ? CLOSE_REASON_KEYS[t.closeReason ?? 'cancelled'] : kind === 'rejected' ? 'teamTasks.mark.rejected' : STATE_KEY[t.state]
  return { kind, label: { key }, hook }
}
const roundMark = (t: Task, hook: Mark['hook'] = {}): Mark => ({ kind: 'round', label: { key: 'teamTasks.mark.round', params: { n: String(t.round) } }, hook })
const askMark = (hook: Mark['hook'], className?: string): Mark => ({ kind: 'ask', label: { key: 'teamTasks.mark.ask' }, hook, ...(className ? { className } : {}) })

function dueMark(t: Task, now: number, lang: string, tz: string | undefined, skipLater: boolean): Mark | null {
  const h = dueHint(t.due, now, tz)
  if (!h || (skipLater && h.key === 'later')) return null
  const tx = dueHintText(h, t.due, now, lang, tz)
  const kind: MarkKind = h.kind === 'overdue' ? 'dueOver' : h.kind === 'today' || h.kind === 'tomorrow' ? 'dueSoon' : 'dueOk'
  return { kind, label: { key: tx.key, params: tx.params }, title: { key: 'teamTasks.dueAt', params: { when: formatDue(t.due, now, lang, tz) ?? '' } }, hook: { 'data-tk-due': h.key } }
}

/** 共享常量：多处直接 push / 展开它，冻结（含 label / hook）防止哪一处顺手改了它的 hook 把别处一起改掉 */
export const TURN_MARK: Readonly<Mark> = Object.freeze({ kind: 'turn', label: Object.freeze({ key: 'teamTasks.turn.chip' }), hook: Object.freeze({}), className: 'tk-turn-chip' })

/** 列表行（TaskRow）：状态 → 轮到你 → 等回复 → 截止 → 轮次；「已完成」页签（readonly）只有状态。
 *  「待你确认 n」不在行上（b1u）：轮到我的新信息改由行右侧的未读圆点表达（unreadModel.ts），计数留在详情头 / 汇总条 / 窗口卡 */
export function rowMarksOf(t: Task, c: { now: number; lang: string; readonly: boolean; needs: boolean; tz?: string }): Mark[] {
  if (c.readonly) return [stateMark(t)]
  const out: Mark[] = [stateMark(t)]
  if (c.needs) out.push({ ...TURN_MARK, hook: { 'data-tk-turn-row': '' } })
  if (awaitingReply(t)) out.push(askMark({}, 'tk-mark-ask'))
  const d = dueMark(t, c.now, c.lang, c.tz, false)
  if (d) out.push(d)
  if (t.round >= 2) out.push(roundMark(t))
  return out
}

/** 详情头：状态 → 轮次 → 等回复 → 截止（终态不报；later 档的日期本身已在 data-tk-due-at 里，不重复） */
export function headMarksOf(t: Task, c: { now: number; lang: string; tz?: string }): Mark[] {
  const out: Mark[] = [stateMark(t, { 'data-tk-state': '' })]
  if (t.round >= 2) out.push(roundMark(t, { 'data-tk-round': '' }))
  if (awaitingReply(t)) out.push(askMark({ 'data-tk-ask': '' }))
  const d = isTerminal(t.state) ? null : dueMark(t, c.now, c.lang, c.tz, true)
  if (d) out.push(d)
  return out
}

/** 时间线评论头：还在等回复的提问 → 等回复；第一档强调（回复轮到我）→ 轮到你 */
export function entryMarksOf(openAsk: boolean, strong: boolean): Mark[] {
  const out: Mark[] = []
  if (openAsk) out.push(askMark({ 'data-tk-ask-mark': '' }))
  if (strong) out.push(TURN_MARK)
  return out
}

/** 窗口卡：等回复 + 待验收 n（后者可点，类 tk-w-rev 给 TaskWindowCard 的拖动判定用） */
export function windowMarksOf(w: Pick<TaskWindow, 'ask' | 'review'>): Mark[] {
  const out: Mark[] = []
  if (w.ask > 0) out.push(askMark({ 'data-tk-win-ask': '' }))
  if (w.review > 0) out.push({ kind: 'reviewN', label: { key: 'teamTasks.window.reviewBadge', params: { n: String(w.review) } }, hook: { 'data-tk-win-review': '' }, className: 'tk-w-rev' })
  return out
}

/** 详情头名字后的身份标签：派活人（是房主时前面多一个「房主」）、接活人 */
export function identityMarksOf(t: Pick<Task, 'assigner' | 'assignee'>, members: readonly Pick<TaskMember, 'id' | 'role'>[]): { assigner: Mark[]; assignee: Mark[] } {
  const owner = (id: string): Mark[] => (members.find((m) => m.id === id)?.role === 'host' ? [{ kind: 'owner', label: { key: 'teamTasks.mark.owner' }, hook: {} }] : [])
  return {
    assigner: [...owner(t.assigner), { kind: 'assigner', label: { key: 'teamTasks.mark.assigner' }, hook: {} }],
    assignee: [...owner(t.assignee), { kind: 'assignee', label: { key: 'teamTasks.mark.assignee' }, hook: {} }]
  }
}

/** Origin, not author identity or completion. Missing via means unmarked, never human. */
export function provenanceMarksOf(e: Pick<TaskEntry, 'via' | 'batch'>): Mark[] {
  const marks: Mark[] = []
  if (e.via === 'agent') marks.push({ kind: 'agentSource', label: { key: 'teamTasks.v3.sourceAgent' }, hook: { 'data-tk-source': 'agent' } })
  if (e.batch) marks.push({ kind: 'batch', label: { key: 'teamTasks.v3.batchItem', params: { i: e.batch.i + 1, n: e.batch.n } }, hook: { 'data-tk-batch': e.batch.id } })
  return marks
}
