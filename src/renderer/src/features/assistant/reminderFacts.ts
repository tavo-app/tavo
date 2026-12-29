// 个人助理提醒卡里「时间信息」的几行（卡片视觉 v2，demo docs/prototypes/2026-10-23-assistant-cards.html）：
// 「标签 · 值」两列，放在卡内子块（--card-sub）里，取代原来用中点串成的一句。
//   一次性：时间（今天 / 明天 / 某月某日，按任务自己的时区）+ 重复「只提醒一次」；
//   每天 / 每周 / 间隔：重复（定时任务的说法）+ 首次（草稿）/ 下次（启用后）；
//   偏离安全默认（可改文件 / 联网）多一行「权限」。
// 纯函数、零 React，文案全走词典（同 features/schedule/scheduleFormat.ts 的做法）。
import { describeWhen, nextFires, parseWallDateTime, wallToMs, type TaskView } from '../../../../shared/schedule.ts'
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import { soonMsg, type Lang, type Msg } from '../schedule/scheduleFormat.ts'

export interface ReminderFact {
  key: 'time' | 'repeat' | 'first' | 'next' | 'access'
  label: string
  value: string
  /** 改时间时这一格换成哪种输入框：只有表示 when 的那一格有 */
  edit?: 'datetime-local' | 'time' | 'text'
  /** 每天 / 每周改的只是时刻：输入框前面留着规则头（「每天」「Daily at」） */
  prefix?: string
  /** 偏离安全默认的提醒（卡上只在点上染色） */
  warn?: boolean
}

type Tr = (key: I18nKey, params?: Msg['params']) => string
/** 英文的相对时间放进格子里要首字母大写（中文不受影响） */
const capFirst = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

export function reminderFacts(task: TaskView, now: number, lang: Lang, tr: Tr): ReminderFact[] {
  const next = task.state === 'active' && task.nextAt !== null ? task.nextAt : task.state === 'draft' ? nextFires(task, now, 1)[0] : undefined
  const soon = (ms: number): string => {
    const m = soonMsg(ms, now, task.tz, lang)
    return capFirst(tr(m.key, m.params))
  }
  const w = task.when
  const rows: ReminderFact[] = []
  if (w.kind === 'once') {
    // 「时间」写的是原定的那个时刻：没有下一次（已暂停 / 已停止 / 已过点）也按任务时区换算，和草稿同一种写法；原文坏了才原样写
    const p = next === undefined ? parseWallDateTime(w.at) : null
    const at = next ?? (p ? wallToMs(p.y, p.mo, p.d, p.h, p.mi, task.tz) : undefined)
    rows.push({ key: 'time', label: tr('assistant.remind.f.time'), value: at !== undefined ? soon(at) : w.at.replace('T', ' '), edit: 'datetime-local' })
    rows.push({ key: 'repeat', label: tr('assistant.remind.f.repeat'), value: tr('assistant.remind.once') })
  } else {
    const head = w.kind === 'interval' ? '' : describeWhen({ ...w, at: '' }, lang).trim()
    rows.push({ key: 'repeat', label: tr('assistant.remind.f.repeat'), value: describeWhen(w, lang), edit: w.kind === 'interval' ? 'text' : 'time', ...(head ? { prefix: head } : {}) })
    if (next !== undefined) {
      const active = task.state === 'active'
      rows.push({ key: active ? 'next' : 'first', label: tr(active ? 'assistant.remind.f.next' : 'assistant.remind.f.first'), value: soon(next) })
    }
  }
  const access = [task.perm !== 'observe' ? tr('schedule.sum.write') : '', task.network ? tr('schedule.sum.net') : ''].filter(Boolean)
  if (access.length) rows.push({ key: 'access', label: tr('assistant.remind.f.access'), value: access.join(tr('assistant.remind.accessSep')), warn: true })
  return rows
}
