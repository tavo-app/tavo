// 星期 / 月份的本地化名字在这里按语言取（纯格式化，与 shared/schedule.ts 的 describeWhen 同一做法，不进 migrated 名单）
// 定时任务界面的文案拼装（纯函数，零 React）：一句话摘要里的时刻与运行记录里的时间。
// 全部按**任务自己的时区**算「今天 / 明天」（任务写死了时区，不随出差漂移），文案走词典，不在这里写死语言。
import { describeWhen, nextFires, wallOf, type TaskView } from '../../../../shared/schedule.ts'
import type { I18nKey } from '../../../../shared/i18n/index.ts'

export type Lang = 'zh' | 'en'
export interface Msg { key: I18nKey; params?: Record<string, string | number> }

const p2 = (n: number): string => String(n).padStart(2, '0')
const ZH_W = ['日', '一', '二', '三', '四', '五', '六']
const EN_W = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const EN_M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function timeText(ms: number, tz: string): string {
  const w = wallOf(ms, tz)
  return `${p2(w.h)}:${p2(w.mi)}`
}

/** 「10月9日 周五」/「Oct 9 Fri」 */
export function dateText(ms: number, tz: string, lang: Lang): string {
  const w = wallOf(ms, tz)
  return lang === 'zh' ? `${w.mo}月${w.d}日 周${ZH_W[w.dow]}` : `${EN_M[w.mo - 1]} ${w.d} ${EN_W[w.dow]}`
}

/** 相对 now 的第几天（任务时区下的日历日差：0 今天、1 明天、-1 昨天） */
function dayDiff(ms: number, now: number, tz: string): number {
  const a = wallOf(ms, tz), b = wallOf(now, tz)
  return Math.round((Date.UTC(a.y, a.mo - 1, a.d) - Date.UTC(b.y, b.mo - 1, b.d)) / 86_400_000)
}

/** 一句话里的时刻：「今天 09:00」「明天 09:00」「10月16日 周五 17:00」（按任务时区算日历日） */
export function soonMsg(ms: number, now: number, tz: string, lang: Lang): Msg {
  const time = timeText(ms, tz)
  const d = dayDiff(ms, now, tz)
  if (d === 0) return { key: 'schedule.when.today', params: { time } }
  if (d === 1) return { key: 'schedule.when.tomorrow', params: { time } }
  return { key: 'schedule.when.date', params: { date: dateText(ms, tz, lang), time } }
}

/** 卡片一句话的开头：「工作日 09:00 · 首次 / 下次 明天 09:00」；没有下一次（停用 / 已过点）只说规则。
 *  （助理提醒卡不用这句，它把时间拆成「标签 · 值」几行，见 features/assistant/reminderFacts.ts） */
export function summaryLead(task: TaskView, now: number, lang: Lang, tr: (key: I18nKey, params?: Msg['params']) => string): string[] {
  const at = task.state === 'active' && task.nextAt !== null ? task.nextAt : task.state === 'draft' ? nextFires(task, now, 1)[0] : undefined
  const am = at !== undefined ? soonMsg(at, now, task.tz, lang) : null
  const first = am ? tr(task.state === 'draft' ? 'schedule.sum.first' : 'schedule.sum.next', { at: tr(am.key, am.params) }) : ''
  return [describeWhen(task.when, lang), first].filter(Boolean)
}

/** 「今天 09:00」「昨天 21:00」「10月7日 周三 09:00」——返回已经拼好的字符串所需的消息 */
export function whenMsg(ms: number, now: number, tz: string, lang: Lang): Msg {
  const time = timeText(ms, tz)
  const d = dayDiff(ms, now, tz)
  if (d === 0) return { key: 'schedule.when.today', params: { time } }
  if (d === -1) return { key: 'schedule.when.yesterday', params: { time } }
  return { key: 'schedule.when.date', params: { date: dateText(ms, tz, lang), time } }
}

const SKIP_KEY: Record<string, I18nKey> = {
  resource: 'schedule.last.skip.resource',
  quota: 'schedule.last.skip.quota',
  'still-running': 'schedule.last.skip.stillRunning',
  'daily-cap': 'schedule.last.skip.dailyCap',
  'global-cap': 'schedule.last.skip.globalCap',
  'not-ready': 'schedule.last.skip.notReady'
}
const RAN_KEY: Record<string, I18nKey> = {
  ok: 'schedule.last.ok',
  fail: 'schedule.last.fail',
  timeout: 'schedule.last.timeout',
  interrupted: 'schedule.last.interrupted'
}

/** 「上次：成功 · 今天 09:00」。`when` 参数由调用方用 whenMsg 翻成字符串后传入（词典里嵌套不了第二层消息） */
export function lastMsg(last: TaskView['last'], when: string): Msg {
  if (!last) return { key: 'schedule.last.none' }
  const key = last.kind === 'skipped' ? SKIP_KEY[last.reason ?? ''] : RAN_KEY[last.outcome ?? '']
  return key ? { key, params: { when } } : { key: 'schedule.last.none' }
}

/** 一次运行的耗时：`42 秒` / `3 分 05 秒` */
export function durationMsg(ms: number): Msg {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? { key: 'schedule.runs.duration', params: { s } } : { key: 'schedule.runs.durationMin', params: { m: Math.floor(s / 60), s: p2(s % 60) } }
}

/** 状态徽标：运行中优先于「已启用」；其余按任务状态 */
export function stateBadge(t: Pick<TaskView, 'state' | 'running'>): { key: I18nKey; tone: 'run' | 'ok' | 'hollow' | 'danger' | 'caution' } {
  if (t.running) return { key: 'schedule.state.running', tone: 'run' }
  switch (t.state) {
    case 'active': return { key: 'schedule.state.active', tone: 'ok' }
    case 'paused': return { key: 'schedule.state.paused', tone: 'caution' }
    case 'broken': return { key: 'schedule.state.broken', tone: 'danger' }
    default: return { key: 'schedule.state.draft', tone: 'hollow' }
  }
}
