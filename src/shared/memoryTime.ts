// 统一记忆第二期 · 时间路：把问句里的「昨天 / 上周三 / 12月5号 / last week / Dec 5」解析成一段日期窗口（含首尾两天）。
// e5 与 Mnemopi 自带的时间解析都只懂英文，中文说法得自己认。纯函数、零依赖，按 `now` 所在的**本地日历**算。
//
// 口径（测试钉着，改了要同时改测试与 turnMemory 的融合）：
//  · 一周从**周一**开始：本周 = 本周一 … 今天；上周 = 上周一 … 上周日；周日当天仍属于这一周。
//  · 「上周三」「last Wednesday」= 上一个（周一起算的）自然周里的周三——两种说法同一口径。
//  · 「本周三」若还没到 → null；光说「周三」「on Wednesday」= 最近一个已经过去（或就是今天）的周三。
//  · 没写年份的日期（「12月5号」「12-05」「Dec 5」）= 最近一个已经过去（或就是今天）的那天：今年那天还没到，就是去年。
//  · 将来的说法（明天 / 下周 / 下个月 / tomorrow / next …）、写了年份但还没到的日期 → null（记忆只存过去的事）。
//  · 不乱认：普通数字、数量范围、版本号、文件名里的数字都不当日期。

export interface MemoryTimeRange { from: string; to: string }

// —— 回忆说法（时间路的开关，最终复审裁定 I1；复审 N1 收窄）——
// 「今天 / 这周 / 本月 / Monday」在日常话里随口就带（「今天帮我修登录」「today, fix the login bug」），不等于要查那段时间的经历。
// 只有问句里同时带了下面这些「在问过去发生了什么」的说法，turnMemory 才**多加**一路时间路（窗口里最重要的经历）；
// 时间路只加不筛：关键词 / 向量找到的经历从不按窗口筛（筛了会把上周那条对的丢掉）。回忆说法只认这一处，改了要同时改 memoryTime.test.ts 与 turnMemory.test.ts。
// 宁可少认：认错一次 = 往这一轮塞两条那段时间里不相干的经历。
//  · 中文：说过 / 做过 / 聊过 / 讨论过 / 讨论的 / 提过 / 谈过 / 上次 / 那次 / 那件事 / 还记得 / 记得…吗 /
//    干了 / 做了 / 发生了 / 改了 + 什么 / 啥 / 哪些 / 决定了什么。
//    不认：「记得 + 要做的事」（「今天记得提醒我发版」是嘱咐）、「之前」（「发版之前」「today 之前的 bug」「之前的方案今天还能用吗」都不是在问那天的事；
//    「我们之前说过」靠「说过」认）。
//  · 英文：what did / did we / did I / did you say|mention|do|tell / said / talked / discussed / mentioned / do you remember / remember when /
//    recall / last time / what happened / was decided（整词）。不认：光秃秃的 did（「did the build pass today?」「did you see the error?」）、
//    「remember to …」（嘱咐）。
const RECALL_CUE_ZH = /说过|做过|聊过|讨论过|讨论的|提过|谈过|上次|那次|那件事|还记得|记得[^。！？!?\n]*[吗么]|(?:干|做|发生|改)了(?:什么|啥|哪些)|决定了(?:什么|啥)/u
const RECALL_CUE_EN = /\b(?:what did|did (?:we|i)|did you (?:say|mention|do|tell)|said|talked|discussed|mentioned|do you remember|remember when|recall|last time|what happened|was decided)\b/i
/** 问句是不是在回忆过去（时间路的开关，见上） */
export function hasRecallCue(text: string): boolean {
  const s = String(text ?? '')
  return RECALL_CUE_ZH.test(s) || RECALL_CUE_EN.test(s)
}

const pad = (n: number): string => String(n).padStart(2, '0')
const iso = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const day = (y: number, m: number, d: number): Date => new Date(y, m, d)
const addDays = (d: Date, n: number): Date => day(d.getFullYear(), d.getMonth(), d.getDate() + n)
/** 周一 = 0 … 周日 = 6 */
const mondayIndex = (d: Date): number => (d.getDay() + 6) % 7
const weekStart = (d: Date): Date => addDays(d, -mondayIndex(d))
const range = (from: Date, to: Date = from): MemoryTimeRange => ({ from: iso(from), to: iso(to) })

/** 合法日期才返回（2 月 30 号 → null） */
function validDate(y: number, m: number, d: number): Date | null {
  if (m < 0 || m > 11 || d < 1 || d > 31) return null
  const out = day(y, m, d)
  return out.getFullYear() === y && out.getMonth() === m && out.getDate() === d ? out : null
}

/** 没写年份：今年那天没到就用去年 */
function pastMonthDay(today: Date, m: number, d: number): Date | null {
  const thisYear = validDate(today.getFullYear(), m, d)
  if (thisYear && thisYear <= today) return thisYear
  return validDate(today.getFullYear() - 1, m, d)
}

const ZH_WEEKDAY: Record<string, number> = { 一: 0, 二: 1, 三: 2, 四: 3, 五: 4, 六: 5, 日: 6, 天: 6 }
const EN_WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
const EN_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const EN_MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?'
const EN_WEEKDAY = '(monday|tuesday|wednesday|thursday|friday|saturday|sunday)'
const ZH_DIGIT: Record<string, number> = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
/** 一 … 九十九（十 / 十五 / 二十 / 二十三）；阿拉伯数字原样 */
function zhNumber(s: string): number {
  if (/^\d+$/.test(s)) return +s
  const i = s.indexOf('十')
  if (i < 0) return ZH_DIGIT[s] ?? NaN
  const tens = i === 0 ? 1 : ZH_DIGIT[s.slice(0, i)] ?? NaN
  const units = i === s.length - 1 ? 0 : ZH_DIGIT[s.slice(i + 1)] ?? NaN
  return tens * 10 + units
}
const monthOf = (s: string): number => EN_MONTHS.indexOf(s.slice(0, 3).toLowerCase())

/** 数字两边不能紧挨着数字 / 字母 / 点 / 连字符 / 斜杠 / 下划线（文件名、版本号、范围里的数字不算） */
const L = '(?<![\\w.\\-/])'
const R = '(?![\\w.\\-/])'
/** 「10-20 个文件」这类数量范围 */
const COUNT_AFTER = /^\s*(?:个|次|行|条|分|秒|小时|天|处|遍|张|页|步|份|项|章|节|篇|块|人|字|元|岁|周|年|%|px|ms|kb|mb|gb|items?\b|files?\b|lines?\b|times?\b|pages?\b|steps?\b)/i

const future = (d: Date | null, today: Date): Date | null => (d && d <= today ? d : null)
/** 跟在「周一 / 周日 / 周天」后面就说明那个字属于别的词：一直、一起、一样、一般、一定、一共、一切、一些、一致、一律、一概（「一下」不算：「上周一下午」就是周一）；日志、日常、日程、日期、日报、日历、日记；天气、天内 */
const WEEKDAY_COMPOUND = '直起样般定共切些致律概志常程期报历记气内'

export function parseMemoryTime(text: string, now: Date): MemoryTimeRange | null {
  if (typeof text !== 'string' || !text.trim() || !(now instanceof Date) || Number.isNaN(now.getTime())) return null
  const today = day(now.getFullYear(), now.getMonth(), now.getDate())
  const s = text
  let m: RegExpExecArray | null

  // —— 写了年份的日期 ——
  if ((m = new RegExp(`${L}(\\d{4})\\s*年\\s*(\\d{1,2})\\s*月\\s*(\\d{1,2})\\s*[日号]?`).exec(s)) || (m = new RegExp(`${L}(\\d{4})-(\\d{1,2})-(\\d{1,2})${R}`).exec(s))) {
    const d = future(validDate(+m[1], +m[2] - 1, +m[3]), today)
    return d ? range(d) : null
  }
  if ((m = new RegExp(`\\b${EN_MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'i').exec(s))) {
    const d = future(validDate(+m[3], monthOf(m[1]), +m[2]), today)
    return d ? range(d) : null
  }

  // —— 没写年份的日期：最近一个已过去的 ——
  if ((m = new RegExp(`${L}(\\d{1,2})\\s*月\\s*(\\d{1,2})\\s*[日号]`).exec(s))) {
    const d = pastMonthDay(today, +m[1] - 1, +m[2])
    return d ? range(d) : null
  }
  if ((m = new RegExp(`${L}(\\d{2})-(\\d{2})${R}`).exec(s)) && !COUNT_AFTER.test(s.slice(m.index + m[0].length))) {
    const d = pastMonthDay(today, +m[1] - 1, +m[2])
    if (d) return range(d)
  }
  if ((m = new RegExp(`\\b${EN_MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'i').exec(s))) {
    const d = pastMonthDay(today, monthOf(m[1]), +m[2])
    return d ? range(d) : null
  }
  if ((m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${EN_MONTH}(?![a-z])`, 'i').exec(s))) {
    const d = pastMonthDay(today, monthOf(m[2]), +m[1])
    return d ? range(d) : null
  }

  // —— 相对的天 ——
  if (/大前天/.test(s)) return range(addDays(today, -3))
  if (/前天|day before yesterday/i.test(s)) return range(addDays(today, -2))
  if (/昨天|昨日|\byesterday\b/i.test(s)) return range(addDays(today, -1))
  if (/今天|今日|\btoday\b/i.test(s)) return range(today)
  if ((m = /(\d{1,3}|[一两二三四五六七八九]?十[一二三四五六七八九]?|[一两二三四五六七八九])\s*天(?:以|之)?前/.exec(s)) || (m = /\b(\d{1,3})\s+days?\s+ago\b/i.exec(s))) {
    const n = zhNumber(m[1])
    return n > 0 ? range(addDays(today, -n)) : null
  }

  // —— 周几 ——
  const thisMonday = weekStart(today)
  // 「一周一次」「两周」里的「周一」不算：前面紧挨着数量词就跳过；「上周一直 / 一起 / 一样」「上周日志 / 日常」「上周天气」里那个字是后面词的一部分，
  // 不是周几（WEEKDAY_COMPOUND），落到下面整周那条
  if ((m = new RegExp(`(?<![一二三四五六七八九十两几每\\d])(上上|上|下|本|这个?)?\\s*(?:周|星期|礼拜)([一二三四五六日天])(?![${WEEKDAY_COMPOUND}])`).exec(s))) {
    const idx = ZH_WEEKDAY[m[2]]
    if (m[1] === '下') return null
    if (m[1] === '上上') return range(addDays(thisMonday, -14 + idx))
    if (m[1] === '上') return range(addDays(thisMonday, -7 + idx))
    if (m[1]) { const d = future(addDays(thisMonday, idx), today); return d ? range(d) : null }
    const back = (mondayIndex(today) - idx + 7) % 7
    return range(addDays(today, -back))
  }
  if ((m = new RegExp(`\\b(last|this|next)\\s+${EN_WEEKDAY}\\b`, 'i').exec(s))) {
    const idx = EN_WEEKDAYS.indexOf(m[2].toLowerCase())
    const which = m[1].toLowerCase()
    if (which === 'next') return null
    if (which === 'last') return range(addDays(thisMonday, -7 + idx))
    const d = future(addDays(thisMonday, idx), today)
    return d ? range(d) : null
  }

  // —— 周 / 月 ——
  if (/上上(?:周|星期|礼拜)/.test(s)) return range(addDays(thisMonday, -14), addDays(thisMonday, -8))
  if (/上(?:个)?(?:周|星期|礼拜)|\blast\s+week\b/i.test(s)) return range(addDays(thisMonday, -7), addDays(thisMonday, -1))
  if (/(?:本|这个?)(?:周|星期|礼拜)|\bthis\s+week\b/i.test(s)) return range(thisMonday, today)
  if (/上(?:个)?月|\blast\s+month\b/i.test(s)) return range(day(today.getFullYear(), today.getMonth() - 1, 1), day(today.getFullYear(), today.getMonth(), 0))
  if (/(?:本|这个?)月|\bthis\s+month\b/i.test(s)) return range(day(today.getFullYear(), today.getMonth(), 1), today)

  // 光说周几（英文）放最后：前面的「last / this / next + 周几」已经认过
  if ((m = new RegExp(`\\b(?:on\\s+)?${EN_WEEKDAY}\\b`, 'i').exec(s))) {
    const idx = EN_WEEKDAYS.indexOf(m[1].toLowerCase())
    const back = (mondayIndex(today) - idx + 7) % 7
    return range(addDays(today, -back))
  }
  return null
}
