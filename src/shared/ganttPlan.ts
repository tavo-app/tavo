// 甘特图的人工日程（2026-11-25）：用户自己建的「打算做的事」，和自动记下来的 GanttTask 是两份数据、两个文件。
// 叫「日程 / Plan」，**不是**「定时任务」（shared/schedule.ts 的 ScheduleTask 到点会自动让 AI 干活；日程什么都不触发）。
//
// 为什么不塞进 gantt.json：那份文件有 7 天保留期、会被「清空这段 / 清空全部」整段删，还被手机「刚完成」读。
// 日程是用户亲手写的，永不自动删、永不被清空波及（main/tracking/ganttPlanStore.ts）。

export interface GanttPlan {
  id: string
  projectId: string
  /** 项目文件夹快照：项目被移除又重新添加后 id 会变，靠它接回来（features/gantt/plans/planModel.ts resolveProject） */
  projectPath: string
  title: string
  note?: string
  startAt: number
  /** 不含。全天日程 = 最后一天的**次日**本地零点 */
  endAt: number
  /** 起止是本地零点，界面只显示日期 */
  allDay?: true
  /** 全天日程的首日与末日（含），'YYYY-MM-DD'。**起止毫秒由它现算**：人换了时区，「25 号全天」还是 25 号，
   *  只存毫秒的话会变成 24 号 23 点到 25 号 23 点。
   *  **只由界面算**（withDays 写、revivePlan 读），主进程只校验格式原样存：开着应用换时区，渲染进程的 Date 跟着变，
   *  主进程的不一定跟着变 —— 两边各算一遍，一天的全天会被存成两天，每拖一次再多一天 */
  days?: [string, string]
  /** 用户打勾的时刻；没有 = 没完成。未开始 / 进行中 / 已过期都按时间现算，不落盘 */
  doneAt?: number
  createdAt: number
  updatedAt: number
}

export interface PlanList {
  plans: GanttPlan[]
  /** 整份文件读不懂，已改名留底（值 = 留底文件名）。只在发现的那一次带 */
  recovered?: string
  /** 读不懂、没画出来的条数（下一次写之前会复制一份原文件留底） */
  dropped?: number
  /** 文件是更新版本的应用写的：只许看 */
  newer?: true
}

/** 写日程的结果：成功回全表（渲染层直接 setState），失败给原因（界面据此说人话）。
 *  newer = 文件是更新版本的应用写的，这一版改了会把不认识的字段抹掉 */
export type PlanWriteResult =
  | { ok: true; plans: GanttPlan[]; recovered?: string }
  | { ok: false; reason: 'invalid' | 'full' | 'io' | 'newer' }

/** 日程永不自动删，所以上限给得很宽（2 万条约 5MB）：它只是防失控，不是配额 */
export const PLAN_LIMITS = { title: 120, note: 2000, count: 20000 } as const
/** 文件格式版本。改了字段含义才加；旧版应用见到更大的版本号只读不写 */
export const PLAN_FILE_VERSION = 1

/** Date 能表示的最大毫秒数；超出后 Intl / toISOString 会抛 RangeError */
const MAX_TIME = 8.64e15
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MAX_TIME
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200
const two = (n: number): string => String(n).padStart(2, '0')

/** 这个瞬间在本地是哪一天 */
export function ymd(t: number): string {
  const d = new Date(t)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

/** 'YYYY-MM-DD' 而且真有这一天。不看本地时区（主进程也用） */
function isYmd(s: unknown): s is string {
  const m = typeof s === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(s) : null
  if (!m) return false
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]
}

function dayStart(s: string, plus = 0): number | null {
  if (!isYmd(s)) return null
  const [y, mo, d] = s.split('-').map(Number)
  return new Date(y, mo - 1, d + plus).getTime()
}

/** 首日到末日（含）的本地起止；日期不合法或倒着 → null */
export function dayRange(first: string, last: string): { startAt: number; endAt: number } | null {
  const startAt = dayStart(first)
  const endAt = dayStart(last, 1)
  return startAt === null || endAt === null || endAt <= startAt ? null : { startAt, endAt }
}

/** 逐字段校验并裁剪：必填的缺一个就整条不要（半条日程跑进界面最难查），可选的不合法只丢那个字段。
 *  **不碰时区**：全天的 days 只认格式、原样留着（理由见 GanttPlan.days）。 */
export function sanitizePlan(raw: unknown): GanttPlan | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  if (!isId(o.id) || !isId(o.projectId) || typeof o.projectPath !== 'string') return null
  if (typeof o.title !== 'string') return null
  const title = o.title.trim().slice(0, PLAN_LIMITS.title)
  if (!title) return null
  if (!isTime(o.startAt) || !isTime(o.endAt) || o.endAt <= o.startAt) return null
  const note = typeof o.note === 'string' ? o.note.trim().slice(0, PLAN_LIMITS.note) : ''
  const [a, b] = Array.isArray(o.days) && o.days.length === 2 ? (o.days as unknown[]) : []
  const days = isYmd(a) && isYmd(b) && a <= b ? { days: [a, b] as [string, string] } : {}
  return {
    id: o.id,
    projectId: o.projectId,
    projectPath: o.projectPath,
    title,
    ...(note ? { note } : {}),
    startAt: o.startAt,
    endAt: o.endAt,
    ...(o.allDay === true ? { allDay: true as const, ...days } : {}),
    ...(isTime(o.doneAt) ? { doneAt: o.doneAt } : {}),
    createdAt: isTime(o.createdAt) ? o.createdAt : 0,
    updatedAt: isTime(o.updatedAt) ? o.updatedAt : 0
  }
}

/** 界面写之前：全天的起止归到本地零点，顺带算出 days（不采信原来的：界面改了起止、days 还是旧的） */
export function withDays(p: GanttPlan): GanttPlan {
  const { days: _old, ...rest } = p
  if (!p.allDay) return rest
  const days: [string, string] = [ymd(p.startAt), ymd(p.endAt - 1)]
  const range = dayRange(days[0], days[1])
  return range ? { ...rest, ...range, days } : rest
}

/** 界面读到之后：全天的起止按 days 在**现在的**时区里现算。没变就还是原来那个对象 */
export function revivePlan(p: GanttPlan): GanttPlan {
  const range = p.allDay && p.days ? dayRange(p.days[0], p.days[1]) : null
  return range && (range.startAt !== p.startAt || range.endAt !== p.endAt) ? { ...p, ...range } : p
}

/** 过校验会裁掉内容的（手改出来的超长标题 / 备注）：写回之前要先留底 */
export function clipped(raw: unknown): boolean {
  const o = raw as Record<string, unknown> | null
  const over = (v: unknown, max: number): boolean => typeof v === 'string' && v.trim().length > max
  return !!o && typeof o === 'object' && (over(o.title, PLAN_LIMITS.title) || over(o.note, PLAN_LIMITS.note))
}
