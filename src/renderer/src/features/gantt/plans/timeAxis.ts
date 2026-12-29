// 甘特图的时间轴（2026-11-25 起可以含未来）。纯计算，零 React / DOM。
//
// **futureOn = false 时每个函数都必须和加日程之前逐值一致**（右边界 = 现在、全景 7 天、最大跨度 3 天、
// 刻度按旧算法）：一条日程都没有的人不该感觉到任何变化。timeAxis.test.ts 逐条钉着。
// futureOn = 「图层不是只看记录」且「范围里有日程，或正在新建一条」。

export const HOUR_MS = 60 * 60 * 1000
export const DAY_MS = 24 * HOUR_MS
/** 过去这一段 = 主进程 gantt.ts 的保留期（KEEP_MS），更早的记录本来就没有 */
export const PANORAMA_MS = 7 * DAY_MS
/** 有日程时全景向未来延伸的默认长度；排得更远就自动延到最后一条的次日，最远 90 天 */
export const FUTURE_MS = 14 * DAY_MS
export const FUTURE_MAX_MS = 90 * DAY_MS
export const SPAN_2W = 14 * DAY_MS
const MAX_SPAN_PAST = 3 * DAY_MS
/** 跟随现在时「现在」落在宽度的哪里（含未来时）。右边留 35% 看接下来要做的 */
export const LIVE_NOW_AT = 0.65
/** 缩放提交后偏离跟随位置多少以内仍算「跟随现在」：再大的话松手时画面会明显往回跳一下 */
const LIVE_DRIFT = 0.03

export interface Panorama {
  start: number
  end: number
}

export interface View {
  t0: number
  t1: number
  /** 夹过上限之后真正在用的跨度 */
  span: number
  /** 跟随现在 */
  live: boolean
}

export function startOfDay(t: number): number {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** 按日历加天数（夏令时那天不是 24 小时，不能加毫秒） */
export function addDays(t: number, n: number): number {
  const d = new Date(t)
  d.setDate(d.getDate() + n)
  return d.getTime()
}

/** 这一天往后第 n 天的第一刻。按天的活（全天日程、2 周视图里拖）都用它：有的时区零点切夏令时，那天从 01:00 开始，
 *  拿 addDays 从 01:00 往后加，之后每一天都会是 01:00 */
export function addDay0(t: number, n: number): number {
  const d = new Date(t)
  d.setHours(12, 0, 0, 0)
  d.setDate(d.getDate() + n)
  return startOfDay(d.getTime())
}

export const isDayStart = (t: number): boolean => t === startOfDay(t)

export const maxSpan = (futureOn: boolean): number => (futureOn ? SPAN_2W : MAX_SPAN_PAST)

/** lastEnd = 范围里最晚一条日程的结束；没有就传 null */
export function panoramaOf(now: number, futureOn: boolean, lastEnd: number | null): Panorama {
  const start = now - PANORAMA_MS
  if (!futureOn) return { start, end: now }
  const far = lastEnd === null ? -Infinity : Math.min(lastEnd + DAY_MS, now + FUTURE_MAX_MS)
  return { start, end: Math.max(now + FUTURE_MS, far) }
}

/** 这条日程在图上看得到吗：far = 远在全景之外（90 天以后），old = 比保留期还早。存得下、但画不出来，要告诉用户 */
export function offChart(r: { startAt: number; endAt: number }, now: number): 'far' | 'old' | null {
  if (r.startAt >= now + FUTURE_MAX_MS) return 'far'
  return r.endAt <= now - PANORAMA_MS ? 'old' : null
}

/** 取景窗左边缘的合法范围：不早于全景起点，右边缘不超出全景终点 */
export function clampStart(v: number, pano: Panorama, span: number): number {
  return Math.min(Math.max(v, pano.start), Math.max(pano.start, pano.end - span))
}

/** 跟随现在时的左边缘 */
export function liveStart(now: number, span: number, futureOn: boolean, pano: Panorama): number {
  return futureOn ? clampStart(now - span * LIVE_NOW_AT, pano, span) : now - span
}

/** viewStart（null = 跟随现在）换算成真正画的窗口。
 *  停在未来的视图在关掉日程图层 / 删光日程之后要回到跟随现在 —— 否则留下一整块永远空着的未来。 */
export function resolveView(o: { viewStart: number | null; span: number; now: number; futureOn: boolean; pano: Panorama }): View {
  const span = Math.min(o.span, maxSpan(o.futureOn))
  const live = o.viewStart === null || (!o.futureOn && o.viewStart + span > o.now)
  const t0 = live
    ? liveStart(o.now, span, o.futureOn, o.pano)
    : o.futureOn ? clampStart(o.viewStart as number, o.pano, span) : (o.viewStart as number)
  return { t0, t1: t0 + span, span, live }
}

/** 含未来时，缩放结果要不要继续算「跟随现在」（不含未来的判据在 GanttStage commitZoom，没动） */
export function nearLiveStart(t0: number, now: number, span: number, pano: Panorama): boolean {
  return Math.abs(t0 - liveStart(now, span, true, pano)) <= span * LIVE_DRIFT
}

/** 刻度。local = 按本地零点对齐（含未来时用，零点写日期）；false = 加日程之前的算法，原样 */
export function axisTicks(t0: number, t1: number, step: number, local: boolean): number[] {
  const out: number[] = []
  if (!local) {
    for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) out.push(t)
    return out
  }
  const stepMin = Math.round(step / 60000)
  for (let d = startOfDay(t0); d <= t1; d = addDay0(d, 1)) {
    for (let m = 0; m < 24 * 60; m += stepMin) {
      // 按墙上时间走（setHours），夏令时那天的 3 小时步长仍然落在 0 / 3 / 6 … 点
      const x = new Date(d)
      x.setHours(0, m, 0, 0)
      const t = x.getTime()
      // 只收比上一根晚的：夏令时开始那天，跳过的那一小时会映到下一小时，细步长会整段重复
      if (t >= t0 && t <= t1 && !(t <= out[out.length - 1])) out.push(t)
    }
  }
  return out
}

/** 按天的刻度隔几天写一个，免得日期叠在一起（一个日期标签约 66px） */
export function dayTickEvery(span: number, laneW: number): number {
  const pxPerDay = laneW / (span / DAY_MS)
  return Math.max(1, Math.ceil(66 / pxPerDay))
}

// 星期走 Intl（不写死文字）：「周四」/「Thu」。构造不便宜，每种语言只建一个
const WEEK = new Map<string, Intl.DateTimeFormat>()
function weekday(t: number, lang: string): string {
  let f = WEEK.get(lang)
  if (!f) WEEK.set(lang, (f = new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'zh-CN', { weekday: 'short' })))
  return f.format(t)
}

export function mmdd(t: number): string {
  const d = new Date(t)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

/** 日期 + 星期：「11/26 周四」/「Thu 11/26」 */
export function dayLabel(t: number, lang: string): string {
  return lang === 'en' ? `${weekday(t, lang)} ${mmdd(t)}` : `${mmdd(t)} ${weekday(t, lang)}`
}
