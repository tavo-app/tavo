// 团队任务的截止时间（Task.due）：解析 / 换算成时刻 / 显示。纯函数、零依赖，房主（主进程，校验与导出）与界面（选择器、列表、详情、预填）共用。
// 两种合法写法（validDue 严格校验，任务体写入严格、读取宽松）：
//  ① 'YYYY-MM-DDTHH:mmZ' —— 绝对时刻（UTC、秒恒为 00），新版截止时间选择器写这种；
//  ② 'YYYY-MM-DD'        —— 旧版纯日期，视为该日**本地** 23:59:59.999 截止（向下兼容旧任务与旧房主；旧房主只收这一种）。
// tz：IANA 时区名，只给测试注入（固定时区、DST 边界）；不传 = 运行环境的本地时区。显示一律按本地时区。

export type DueParsed =
  | { kind: 'date'; y: number; mo: number; d: number }
  | { kind: 'time'; ms: number }

/** 最长合法写法 'YYYY-MM-DDTHH:mmZ' 的长度；更长的直接拒（不进正则；与正则的 $ 互为兜底） */
export const DUE_MAX_LEN = 17
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})Z$/

/** 真实的日历日期（拒 2-30、13 月、两位数年份被 Date.UTC 当成 19xx 的情形） */
function realDate(y: number, mo: number, d: number): boolean {
  const t = new Date(Date.UTC(y, mo - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d
}

/** 严格解析：只认上面两种写法；空白 / 秒 / 偏移量 / 小写 z / 超长 / 非字符串一律 null */
export function parseDue(s: unknown): DueParsed | null {
  if (typeof s !== 'string' || s.length > DUE_MAX_LEN) return null
  const dm = DATE_RE.exec(s)
  if (dm) {
    const [y, mo, d] = [Number(dm[1]), Number(dm[2]), Number(dm[3])]
    return realDate(y, mo, d) ? { kind: 'date', y, mo, d } : null
  }
  const tm = TIME_RE.exec(s)
  if (!tm) return null
  const [y, mo, d, h, mi] = [Number(tm[1]), Number(tm[2]), Number(tm[3]), Number(tm[4]), Number(tm[5])]
  if (h > 23 || mi > 59 || !realDate(y, mo, d)) return null
  return { kind: 'time', ms: Date.UTC(y, mo - 1, d, h, mi) }
}

export const isTimedDue = (s: unknown): boolean => parseDue(s)?.kind === 'time'

const pad = (n: number, w = 2): string => String(n).padStart(w, '0')

/** 时刻 → 存储写法 'YYYY-MM-DDTHH:mmZ'（秒与毫秒舍去） */
export function dueOfInstant(ms: number): string {
  const t = new Date(ms)
  return `${pad(t.getUTCFullYear(), 4)}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}T${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}Z`
}
/** 本地日历日期 → 旧写法 'YYYY-MM-DD'（旧房主只收这种） */
export const dueOfDate = (y: number, mo: number, d: number): string => `${pad(y, 4)}-${pad(mo)}-${pad(d)}`

// ── 时区换算（Intl，按时区缓存格式器） ──
export interface Wall { y: number; mo: number; d: number; h: number; mi: number; s: number }
const fmtCache = new Map<string, Intl.DateTimeFormat>()
function fmtOf(tz: string | undefined): Intl.DateTimeFormat {
  const key = tz ?? ''
  let f = fmtCache.get(key)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' })
    fmtCache.set(key, f)
  }
  return f
}
/** 某时刻在 tz 里的墙上时间 */
export function wallOf(ms: number, tz?: string): Wall {
  const o: Record<string, number> = {}
  for (const p of fmtOf(tz).formatToParts(new Date(ms))) if (p.type !== 'literal') o[p.type] = Number(p.value)
  return { y: o.year, mo: o.month, d: o.day, h: o.hour, mi: o.minute, s: o.second }
}
/** tz 在某时刻相对 UTC 的偏移（毫秒，东正西负） */
export function offsetAt(ms: number, tz?: string): number {
  const w = wallOf(ms, tz)
  return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - Math.floor(ms / 1000) * 1000
}
/** tz 里的墙上时间 → 时刻。夏令时「跳过」的那一小时按跳前的偏移算（2:30 → 3:30），「重复」的那一小时取先出现的一次 */
export function instantOfWall(y: number, mo: number, d: number, h: number, mi: number, tz?: string, s = 0, msPart = 0): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s, msPart)
  // 前后各一天的偏移是两个候选（一天内不会切换两次）；能还原出同一墙上时间的才算数，两个都算数（重复的一小时）取早的
  const before = offsetAt(guess - 86_400_000, tz)
  const after = offsetAt(guess + 86_400_000, tz)
  const ok = [guess - before, guess - after].filter((c, i) => offsetAt(c, tz) === (i === 0 ? before : after))
  return ok.length ? Math.min(...ok) : guess - before
}
/** 时刻所在的本地日序号（天数，跨月 / 跨年 / DST 都精确相减） */
export function localDayNumber(ms: number, tz?: string): number {
  const w = wallOf(ms, tz)
  return Date.UTC(w.y, w.mo - 1, w.d) / 86_400_000
}

/** 截止时刻（毫秒）：带时刻的照原样；纯日期 = 该日本地 23:59:59.999。非法 → null。排序 / 比较 / 截止提示都用它 */
export function dueInstant(due: unknown, tz?: string): number | null {
  const p = parseDue(due)
  if (!p) return null
  return p.kind === 'time' ? p.ms : instantOfWall(p.y, p.mo, p.d, 23, 59, tz, 59, 999)
}

const EN_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** 英文 12 小时制「2:30 PM」 */
const en12 = (h: number, mi: number): string => `${h % 12 === 0 ? 12 : h % 12}:${pad(mi)} ${h < 12 ? 'AM' : 'PM'}`

/** 界面上的截止时间（列表 / 详情 / 选择器触发钮），本地时区；与 now 同年省略年份。
 *  中文「11/05 14:30」「2027/11/05 14:30」；英文「Nov 5, 2:30 PM」「Nov 5, 2027, 2:30 PM」；纯日期只显示日期。非法 → null */
export function formatDue(due: unknown, now: number, lang: string, tz?: string): string | null {
  const p = parseDue(due)
  if (!p) return null
  const nowY = wallOf(now, tz).y
  const w = p.kind === 'time' ? wallOf(p.ms, tz) : { y: p.y, mo: p.mo, d: p.d, h: 0, mi: 0, s: 0 }
  const sameYear = w.y === nowY
  if (lang === 'en') {
    const date = `${EN_MON[w.mo - 1]} ${w.d}${sameYear ? '' : `, ${w.y}`}`
    return p.kind === 'time' ? `${date}, ${en12(w.h, w.mi)}` : date
  }
  const date = `${sameYear ? '' : `${w.y}/`}${pad(w.mo)}/${pad(w.d)}`
  return p.kind === 'time' ? `${date} ${pad(w.h)}:${pad(w.mi)}` : date
}

/** 时区缩写「UTC+8」「UTC-5」「UTC+5:45」「UTC」 */
export function utcLabel(offsetMs: number): string {
  const m = Math.round(offsetMs / 60_000)
  if (m === 0) return 'UTC'
  const a = Math.abs(m)
  return `UTC${m > 0 ? '+' : '-'}${Math.floor(a / 60)}${a % 60 ? `:${pad(a % 60)}` : ''}`
}

/** 导出 / 预填里的截止时间：完整本地时间 + 时区缩写（读的人可能在别的时区）。
 *  带时刻「2026-11-05 14:30（UTC+8）」（英文半角括号「2026-11-05 14:30 (UTC+8)」）；纯日期原样「2026-11-05」。非法 → null */
export function formatDueAbs(due: unknown, lang: string, tz?: string): string | null {
  const p = parseDue(due)
  if (!p) return null
  if (p.kind === 'date') return dueOfDate(p.y, p.mo, p.d)
  const w = wallOf(p.ms, tz)
  const zone = utcLabel(offsetAt(p.ms, tz))
  const s = `${pad(w.y, 4)}-${pad(w.mo)}-${pad(w.d)} ${pad(w.h)}:${pad(w.mi)}`
  return lang === 'en' ? `${s} (${zone})` : `${s}（${zone}）`
}

/** 排序比较：早的在前，没填 / 非法的在后（两边都没有 → 0） */
export function compareDue(a: string | undefined, b: string | undefined, tz?: string): number {
  const x = dueInstant(a, tz)
  const y = dueInstant(b, tz)
  if (x !== null && y !== null) return x - y
  return x !== null ? -1 : y !== null ? 1 : 0
}
