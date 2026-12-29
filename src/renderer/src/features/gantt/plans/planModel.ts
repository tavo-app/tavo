// 日程的纯计算：状态、对齐、拖动、分层、和记录对照、文字。零 React / DOM，node --test 直接测（planModel.test.ts）。
//
// 时间一律按**本地日历**走（startOfDay / addDays），不拿 24 小时当一天：夏令时那两天一天是 23 / 25 小时，
// 按毫秒加减的话全天日程会漂成 23:00 或 01:00。
import type { GanttPlan } from '../../../../../shared/ganttPlan.ts'
import type { GanttTask } from '../../../../../shared/types.ts'
import { taskDisplayEnd } from '../taskVisibility.ts'
import { DAY_MS, HOUR_MS, addDay0, addDays, dayLabel, offChart, startOfDay } from './timeAxis.ts'

const MIN_MS = 60_000

export type PlanState = 'todo' | 'doing' | 'done' | 'late'
export type DragMode = 'move' | 'start' | 'end'
export interface Range {
  startAt: number
  endAt: number
}
export type NewRange = Range & { allDay?: true }

/** 只有「完成」是用户打的勾，其余三态按时间算、不落盘 */
export function planState(p: Pick<GanttPlan, 'startAt' | 'endAt' | 'doneAt'>, now: number): PlanState {
  if (p.doneAt !== undefined) return 'done'
  if (now < p.startAt) return 'todo'
  return now <= p.endAt ? 'doing' : 'late'
}

// ── 对齐 ─────────────────────────────────────────────

/** 拖动对齐的步长：看得越细，步长越小 */
export function snapMs(span: number): number {
  if (span <= 6 * HOUR_MS) return 5 * MIN_MS
  if (span <= DAY_MS) return 15 * MIN_MS
  if (span <= 3 * DAY_MS) return 30 * MIN_MS
  return DAY_MS
}

export function snapTime(t: number, step: number): number {
  const d = startOfDay(t)
  if (step >= DAY_MS) {
    const next = addDay0(d, 1)
    return t - d < next - t ? d : next
  }
  return d + Math.round((t - d) / step) * step
}

/** 有时刻的日程最短多长：一个步长，不足 15 分钟按 15 分钟 */
export const minDuration = (span: number): number => Math.max(snapMs(span), 15 * MIN_MS)

const byDay = (p: { allDay?: true }, span: number): boolean => p.allDay === true || snapMs(span) >= DAY_MS

/** 这一条在这个跨度下一步走多少 */
export const stepOf = (p: { allDay?: true }, span: number): number => (byDay(p, span) ? DAY_MS : snapMs(span))

/** 编辑里挑时间的步长（和分钟那一列一致） */
export const PICK_STEP_MS = 5 * MIN_MS

// ── 拖动 ─────────────────────────────────────────────

/** 按住拖了 deltaMs 之后的起止。移动保持时长；拖一端只动那一端；永远 endAt > startAt。 */
export function dragPlan(p: GanttPlan, mode: DragMode, deltaMs: number, span: number): Range {
  const daily = byDay(p, span)
  const step = stepOf(p, span)
  if (mode === 'move') {
    if (daily) {
      const n = Math.round(deltaMs / DAY_MS)
      // 全天：起止都按日历走（始终是零点）。有时刻：钟点不变、时长不变
      if (p.allDay) return { startAt: addDay0(p.startAt, n), endAt: addDay0(p.endAt, n) }
      const startAt = addDays(p.startAt, n)
      return { startAt, endAt: startAt + (p.endAt - p.startAt) }
    }
    const startAt = snapTime(p.startAt + deltaMs, step)
    return { startAt, endAt: startAt + (p.endAt - p.startAt) }
  }
  if (mode === 'start') {
    const want = snapTime(p.startAt + deltaMs, step)
    if (p.allDay) return { startAt: Math.min(want, addDay0(p.endAt, -1)), endAt: p.endAt }
    // 2 周视图里拖有时刻的日程：落点是零点，拖过头就保持原样（夹到某个零点反而会跳到意料之外的一天）
    if (daily) return { startAt: want < p.endAt ? want : p.startAt, endAt: p.endAt }
    return { startAt: Math.min(want, p.endAt - minDuration(span)), endAt: p.endAt }
  }
  const want = snapTime(p.endAt + deltaMs, step)
  if (p.allDay) return { startAt: p.startAt, endAt: Math.max(want, addDay0(p.startAt, 1)) }
  if (daily) return { startAt: p.startAt, endAt: want > p.startAt ? want : p.endAt }
  return { startAt: p.startAt, endAt: Math.max(want, p.startAt + minDuration(span)) }
}

/** 键盘 ← →（resize = Shift）：一次一个步长 */
export function nudgePlan(p: GanttPlan, dir: 1 | -1, resize: boolean, span: number): Range {
  if (byDay(p, span)) {
    if (!resize) return dragPlan(p, 'move', dir * DAY_MS, span)
    const endAt = p.allDay ? addDay0(p.endAt, dir) : addDays(p.endAt, dir)
    const floor = p.allDay ? addDay0(p.startAt, 1) : p.startAt + minDuration(DAY_MS)
    return { startAt: p.startAt, endAt: endAt >= floor ? endAt : p.endAt }
  }
  const d = dir * snapMs(span)
  if (!resize) return { startAt: p.startAt + d, endAt: p.endAt + d }
  return { startAt: p.startAt, endAt: p.endAt + d - p.startAt >= minDuration(span) ? p.endAt + d : p.endAt }
}

/** 落点不许出图（7 天以前、90 天以后）：出去了就在图上看不到、删不掉。出了图就一步步退回边上，只退动过的那一端 */
export function keepOnChart(from: Range & { allDay?: true }, to: Range, now: number, step: number): Range {
  const back = (t: number, moved: boolean, dir: 1 | -1): number =>
    !moved ? t : step < DAY_MS ? t + dir * step : from.allDay ? addDay0(t, dir) : addDays(t, dir)
  let r = to
  for (let i = 0; i < 2000; i++) {
    const off = offChart(r, now)
    if (!off) return r
    const dir = off === 'old' ? 1 : -1
    r = { startAt: back(r.startAt, to.startAt !== from.startAt, dir), endAt: back(r.endAt, to.endAt !== from.endAt, dir) }
  }
  return { startAt: from.startAt, endAt: from.endAt }
}

// ── 编辑里挑起止 ──────────────────────────────────────

/** 挑开始：结束跟着走，时长（全天按天数）不变 */
export function pickStart(p: Range & { allDay?: true }, t: number): Range {
  if (!p.allDay) return { startAt: t, endAt: t + (p.endAt - p.startAt) }
  const days = Math.max(1, Math.round((p.endAt - p.startAt) / DAY_MS))
  return { startAt: startOfDay(t), endAt: addDay0(t, days) }
}

/** 挑结束：开始不动。挑到开始之前就停在最短时长（先点日期、再点钟点时中途会经过这种状态，不能把开始也带跑） */
export function pickEnd(p: Range & { allDay?: true }, t: number): Range {
  if (p.allDay) return { startAt: p.startAt, endAt: Math.max(addDay0(t, 1), addDay0(p.startAt, 1)) }
  return { startAt: p.startAt, endAt: Math.max(t, p.startAt + 15 * MIN_MS) }
}

// ── 撤销 ─────────────────────────────────────────────

const UNDO_KEYS = ['title', 'note', 'projectId', 'projectPath', 'startAt', 'endAt', 'allDay', 'doneAt'] as const

/** 撤销一次改动：只还原那次改过的字段，之后又改的别的字段留着（拖完再改标题、然后撤销拖动，标题不能跟着没） */
export function revertChange(current: GanttPlan, before: GanttPlan, after: GanttPlan): GanttPlan {
  const out: Record<string, unknown> = { ...current }
  for (const k of UNDO_KEYS) {
    if (before[k] === after[k]) continue
    if (before[k] === undefined) delete out[k]
    else out[k] = before[k]
  }
  return out as unknown as GanttPlan
}

// ── 新建 ─────────────────────────────────────────────

const defaultDuration = (span: number): number => (span <= 6 * HOUR_MS ? 30 * MIN_MS : span <= DAY_MS ? HOUR_MS : 2 * HOUR_MS)

/** 在日程行里拖出来的一段。2 周视图：碰到的那几天，全天 */
export function drawRange(a: number, b: number, span: number): NewRange {
  const lo = Math.min(a, b)
  const hi = Math.max(a, b)
  const step = snapMs(span)
  if (step >= DAY_MS) return { startAt: startOfDay(lo), endAt: addDay0(hi, 1), allDay: true }
  const startAt = snapTime(lo, step)
  return { startAt, endAt: Math.max(snapTime(hi, step), startAt + minDuration(span)) }
}

/** 双击处新建 */
export function rangeAt(t: number, span: number): NewRange {
  const step = snapMs(span)
  const d = startOfDay(t)
  if (step >= DAY_MS) return { startAt: d, endAt: addDay0(d, 1), allDay: true }
  const startAt = d + Math.floor((t - d) / step) * step
  return { startAt, endAt: startAt + defaultDuration(span) }
}

/** 「新建日程」按钮：下一个整点；2 周视图给明天全天 */
export function defaultRange(now: number, span: number): NewRange {
  if (snapMs(span) >= DAY_MS) {
    const d = addDay0(now, 1)
    return { startAt: d, endAt: addDay0(d, 1), allDay: true }
  }
  const x = new Date(now)
  x.setMinutes(0, 0, 0)
  x.setHours(x.getHours() + 1)
  const startAt = x.getTime()
  return { startAt, endAt: startAt + defaultDuration(span) }
}

/** 切成全天：覆盖原来碰到的每一天（结束正好在零点就不多算一天） */
export function toAllDay(r: Range): Range {
  return { startAt: startOfDay(r.startAt), endAt: addDay0(r.endAt - 1, 1) }
}
/** 从全天切回有时刻：日子用现在的，钟点用切成全天之前的（没有就首日 10 点到末日 11 点） */
export function toTimed(r: Range, before?: Range): Range {
  const clock = (d: number, h: number, mi: number): number => { const x = new Date(d); x.setHours(h, mi, 0, 0); return x.getTime() }
  const a = before ? new Date(before.startAt) : null
  const b = before ? new Date(before.endAt) : null
  const startAt = clock(r.startAt, a?.getHours() ?? 10, a?.getMinutes() ?? 0)
  const endAt = clock(addDay0(r.endAt, -1), b?.getHours() ?? 11, b?.getMinutes() ?? 0)
  return { startAt, endAt: endAt > startAt ? endAt : startAt + HOUR_MS }
}

/** 没写标题就拿备注第一句顶上，别让写了一半的东西白写 */
export function titleFromNote(note: string): string {
  return note.trim().split('\n')[0].trim().slice(0, 40)
}

// ── 布局 ─────────────────────────────────────────────

export const MIN_PLAN_PX = 12
/** 条里除了标题还要放的：图标 12 + 间距 4 + 左右内边距 12 + 边框 2 */
const CHROME_PX = 30
/** 标题放不下、而条又短于这个宽度：标题改画到条外（再长的条截断一点也认得出来） */
const OUTSIDE_BELOW_PX = 120
/** 比这还窄就不给两端把手：左右各 8px 的把手会把整条占满，没法移动了 */
const TINY_PX = 24
/** 条外标题：离条 4 + 自己左右内边距 4 */
const LABEL_GAP_PX = 8
const LABEL_MAX_PX = 160
const ROW_GAP_PX = 6

/** 标题大概多宽（12px 字：全角 12、半角 6.8）。只用来分层和决定翻不翻，画的时候由 CSS 截断 */
export function labelWidth(title: string): number {
  let w = 0
  for (const ch of title) w += (ch.codePointAt(0) as number) > 255 ? 12 : 6.8
  return Math.min(Math.ceil(w), LABEL_MAX_PX)
}

export interface Placed {
  plan: GanttPlan
  /** 百分比，相对窗口 */
  left: number
  width: number
  /** 标题画在条外 */
  narrow: boolean
  /** 标题画在条左边（右边放不下） */
  flip: boolean
  /** 窄到两端放不下拖动把手（只能整条移动） */
  tiny: boolean
  /** 左 / 右伸出窗口 */
  cutL: boolean
  cutR: boolean
}

export const visiblePlans = (plans: readonly GanttPlan[], t0: number, t1: number): GanttPlan[] =>
  plans.filter((p) => p.endAt > t0 && p.startAt < t1)

/** 窗口里的日程摆成若干行：画出来的范围（含条外的标题）不相压 */
export function layoutPlans(plans: readonly GanttPlan[], v: { t0: number; span: number; laneW: number }): Placed[][] {
  const W = Math.max(v.laneW, 1)
  const px = (t: number): number => ((t - v.t0) / v.span) * W
  const rows: { items: Placed[]; end: number }[] = []
  const sorted = [...plans].sort((a, b) => a.startAt - b.startAt || b.endAt - a.endAt || (a.id < b.id ? -1 : 1))
  const boxes = sorted.map((plan) => {
    const x0 = Math.max(0, px(plan.startAt))
    const x1 = Math.min(W, px(plan.endAt))
    const barW = Math.max(x1 - x0, MIN_PLAN_PX)
    const text = labelWidth(plan.title)
    const narrow = barW < OUTSIDE_BELOW_PX && text > barW - CHROME_PX
    const label = text + LABEL_GAP_PX
    const overR = x0 + barW + label > W
    const flip = narrow && overR && x0 - label >= 0
    const placed: Placed = {
      plan,
      left: (x0 / W) * 100,
      width: (Math.max(x1 - x0, 0) / W) * 100,
      narrow,
      flip,
      tiny: barW < TINY_PX,
      cutL: plan.startAt < v.t0,
      cutR: plan.endAt > v.t0 + v.span
    }
    return { placed, from: flip ? x0 - label : x0, to: narrow && !flip ? x0 + barW + label : x0 + barW }
  })
  for (const b of boxes.sort((a, c) => a.from - c.from)) {
    // 条与条首尾相接可以同行（0.5 防浮点）；只要有一方带条外标题，就留出空隙
    const row = rows.find((r) => r.end + (b.placed.narrow ? ROW_GAP_PX : 0) <= b.from + 0.5)
    const end = b.to + (b.placed.narrow ? ROW_GAP_PX : 0)
    if (row) { row.items.push(b.placed); row.end = end } else rows.push({ items: [b.placed], end })
  }
  return rows.map((r) => r.items)
}

// ── 和记录对照 ────────────────────────────────────────

/** 日程这段时间里，同一项目实际记下了几条、一共多久（并行的不重复计时）。
 *  被强杀的任务结束时间不可知：算条数、不编时长（同 taskVisibility / phases 的口径）。 */
export function actualWithin(plan: Range, projectId: string, tasks: readonly GanttTask[], now: number): { count: number; ms: number } {
  const spans: [number, number][] = []
  let count = 0
  for (const t of tasks) {
    if (t.projectId !== projectId) continue
    const end = taskDisplayEnd(t, now)
    const overlaps = end > plan.startAt && t.startAt < plan.endAt
    const point = end <= t.startAt && t.startAt >= plan.startAt && t.startAt < plan.endAt // 被强杀的：显示长度是 0
    if (!overlaps && !point) continue
    count++
    spans.push([Math.max(t.startAt, plan.startAt), Math.min(end, plan.endAt)])
  }
  spans.sort((a, b) => a[0] - b[0])
  let ms = 0
  let reach = -Infinity
  for (const [s, e] of spans) {
    const from = Math.max(s, reach)
    if (e > from) { ms += e - from; reach = e }
  }
  return { count, ms }
}

// ── 项目归属 ──────────────────────────────────────────

/** 这条日程现在归哪个项目：先认 id；id 不在了（项目移除又加回）按路径、再按项目的旧路径接回；都没有就不画（也不删） */
export function resolveProject(plan: Pick<GanttPlan, 'projectId' | 'projectPath'>, projects: readonly { id: string; path: string; pastPaths?: string[] }[]): string | null {
  if (projects.some((p) => p.id === plan.projectId)) return plan.projectId
  const path = plan.projectPath
  if (!path) return null
  return (projects.find((p) => p.path === path) ?? projects.find((p) => p.pastPaths?.includes(path)))?.id ?? null
}

// ── 文字 ─────────────────────────────────────────────

const two = (n: number): string => String(n).padStart(2, '0')
export const hhmm = (t: number): string => { const d = new Date(t); return `${two(d.getHours())}:${two(d.getMinutes())}` }

/** 起止文字（不含「全天」两个字，由界面按语言补） */
export function planRangeText(p: Range & { allDay?: true }, lang: string): string {
  const a = dayLabel(p.startAt, lang)
  if (p.allDay) {
    const last = dayLabel(addDay0(p.endAt, -1), lang)
    return last === a ? a : `${a} → ${last}`
  }
  const same = startOfDay(p.startAt) === startOfDay(p.endAt)
  return `${a} ${hhmm(p.startAt)} → ${same ? '' : dayLabel(p.endAt, lang) + ' '}${hhmm(p.endAt)}`
}

/** 时长。全天按日历天数（夏令时也是整天），有时刻的按小时 / 分钟 */
export function planDuration(p: Range & { allDay?: true }): { d: number; h: number; m: number } {
  if (p.allDay) return { d: Math.round((p.endAt - p.startAt) / DAY_MS), h: 0, m: 0 }
  const min = Math.round((p.endAt - p.startAt) / MIN_MS)
  return { d: 0, h: Math.floor(min / 60), m: min % 60 }
}
