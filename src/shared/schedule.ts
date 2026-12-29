// 定时任务的纯逻辑：任务定义、校验、时间计算、人话描述（L3 契约层，零 electron / fs / net 依赖）。
//
// 依据：docs/reports/2026-10-07-定时任务方案.html（决策 1A–5A）、docs/superpowers/plans/2026-10-13-定时任务实施计划.md。
// 这里只管「什么时候该跑」和「这个定义合不合法」；存储、调度、起会话都在 src/main/schedule/。
//
// 几条硬约定：
//   · 一律用 IANA 时区 `tz`（创建时写死，不随出差漂移）；所有「墙上时间」都按它算，不用本机时区。
//   · 星期用 0–6，0 = 周日（同 JS 的 getDay），[1,2,3,4,5] = 工作日。
//   · 夏令时：春季不存在的墙上时间（02:30）顺延到**转换那一刻**（当天第一个有效时刻）；
//     秋季重复的墙上时间（01:30）只取**第一次**出现的那个，不跑两遍。
//   · 最小间隔 15 分钟（interval 直接拒；daily / weekly 一天最多一次，天然满足）。
//   · AI 只能产出 draft：这里没有任何把状态置 active 的校验入口，启用只在主进程的 store 里由人触发。

import type { RoleBounds } from './roleBinding.ts'
import { isKnownAgentId, UNATTENDED_AGENT_IDS, type BuiltinAgentId } from './agentIds.ts'

// 无人值守任务只认内置三家：P2b 放宽 AgentId 时这里不跟着放宽。
export type ScheduleCli = BuiltinAgentId
export type SchedulePerm = 'observe' | 'taskdir'
export type ScheduleState = 'draft' | 'active' | 'paused' | 'broken'
export type CatchUp = 'skip' | 'latest12h'
/** 提醒档：failure 只在第一次失败与恢复时亮；always 每次；daily 单次不亮、每天 18:00 汇总一条再亮；never 不亮 */
export type NotifyMode = 'failure' | 'always' | 'daily' | 'never'

export type When =
  | { kind: 'once'; at: string } // 墙上时间 'YYYY-MM-DDTHH:MM'（按任务 tz 解释）
  | { kind: 'daily'; at: string; days?: number[] } // at = 'HH:MM'；days 省略 = 每天
  | { kind: 'weekly'; at: string; days: number[] }
  | { kind: 'interval'; every: string; anchor?: number } // every = '30m' | '2h'；anchor = 起算时刻（毫秒），启用时由 store 写入

export interface TaskLimits {
  maxMinutes: number
  maxRunsPerDay: number
  failStop: number
}

export interface ScheduleTask {
  id: string
  name: string
  state: ScheduleState
  when: When
  tz: string
  catchUp: CatchUp
  cli: ScheduleCli
  model?: string
  effort?: string
  perm: SchedulePerm
  network: boolean
  limits: TaskLimits
  notify: NotifyMode
  /** 「助手简报」：每次运行结束后由 Claude haiku 写一句话（花一点额度，默认关）。**只有用户在界面里点开才会置位**——
   *  validateTask（AI 的 schedule_create / update 走它）不读这个字段，AI 替用户花额度的路是堵死的（见 state.ts 的 setBrief / updateTask） */
  brief?: boolean
  /** 每次运行发给 CLI 的提示词（权威记录里存一份，prompt.md 只是镜像） */
  prompt: string
  createdBy?: { agentSessionId?: string; cli?: string; at: number }
  createdAt: number
  /** 最近一次被启用的时刻（毫秒）；调度只看它之后的时刻，启用前错过的不补 */
  enabledAt?: number
}

/** 主进程到点发给渲染层的「开一次运行」请求（`schedule:fire`）。**权限边界由主进程算好随它下发**，渲染层只能照抄。 */
export interface FireRequest {
  runId: string
  taskId: string
  slot: number
  slotKey: string
  cli: ScheduleTask['cli']
  model?: string
  effort?: string
  prompt: string
  cwd: string
  perm: ScheduleTask['perm']
  network: boolean
  maxMinutes: number
  /** 权限档落成的能力边界。**主进程算好给渲染层，渲染层不许自己选** */
  bounds: RoleBounds
  /** 无人值守：不装审批 hook（没人点，等 5 分钟超时白占名额）。越权的操作由 bounds 在 CLI 层直接拒绝 */
  skipApprovalHook: true
}

/** 给界面用的任务视图（主进程从权威记录算好推过去；渲染层只读，不拿到台账原文） */
export interface TaskView {
  id: string
  name: string
  state: ScheduleState
  when: When
  tz: string
  cli: ScheduleCli
  model?: string
  perm: SchedulePerm
  network: boolean
  catchUp: CatchUp
  limits: TaskLimits
  notify: NotifyMode
  /** 助手简报开关（见 ScheduleTask.brief） */
  brief: boolean
  prompt: string
  createdAt: number
  /** 下一次运行时刻（只有 active 才有） */
  nextAt: number | null
  /** 最近一次「有结果」的事件：跑过（带结局）或被跳过（带原因，已错过不算） */
  last: { at: number; kind: 'ran' | 'skipped'; outcome?: string; reason?: string } | null
  failStreak: number
  running: boolean
}
export interface ScheduleView {
  tasks: TaskView[]
  /** 今天已运行次数 / 全局日上限 / 同时最多运行数（界面页脚显示用） */
  runsToday: number
  globalCap: number
  maxConcurrent: number
  /** 任务文件夹根（新建对话的 cwd） */
  root: string
  /** 总开关（EAS_SCHEDULE=0 或记录损坏时为 false） */
  enabled: boolean
}
/** 一次运行的历史条目（读 runs/<时间戳>/run.json 得来） */
export interface RunSummary {
  dir: string
  status: string
  startedAt: number
  endedAt?: number
  durationMs?: number
  trigger?: string
  reason?: string
  usage?: { inputTokens: number; outputTokens: number }
  costUsd?: number
  hasResult: boolean
}

export const MIN_INTERVAL_MS = 15 * 60_000
export const DEFAULT_LIMITS: TaskLimits = { maxMinutes: 20, maxRunsPerDay: 24, failStop: 3 }
/** 定时任务能用的 CLI = 无人值守名单（就是 `UNATTENDED_AGENT_IDS` 这个引用，P2b 任务 9；mcp/workbench-tools.json 里 schedule_* 的 cli 枚举也由它生成） */
export const CLI_LIST: readonly ScheduleCli[] = UNATTENDED_AGENT_IDS

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

// ───────────────────────── 时区与墙上时间 ─────────────────────────

const fmtCache = new Map<string, Intl.DateTimeFormat>()
function fmtOf(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short'
    })
    fmtCache.set(tz, f)
  }
  return f
}

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export interface Wall { y: number; mo: number; d: number; h: number; mi: number; dow: number }
const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

/** 某个绝对时刻在时区 tz 里的墙上时间 */
export function wallOf(ms: number, tz: string): Wall {
  const p: Record<string, string> = {}
  for (const part of fmtOf(tz).formatToParts(new Date(ms))) p[part.type] = part.value
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, dow: DOW[p.weekday] ?? 0 }
}

const wallKey = (w: { y: number; mo: number; d: number; h: number; mi: number }): number => Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi)

/** 时区 tz 在绝对时刻 ms 的 UTC 偏移（毫秒，东正西负，精确到分钟） */
function offsetAt(ms: number, tz: string): number {
  return wallKey(wallOf(ms, tz)) - Math.floor(ms / MIN) * MIN
}

/** 墙上时间 → 绝对时刻。重复的取最早一次；不存在的（春季跳过）取转换那一刻 */
export function wallToMs(y: number, mo: number, d: number, h: number, mi: number, tz: string): number {
  const want = Date.UTC(y, mo - 1, d, h, mi)
  const offs = new Set([offsetAt(want - DAY, tz), offsetAt(want + DAY, tz)])
  const hits: number[] = []
  for (const o of offs) {
    const cand = want - o
    if (wallKey(wallOf(cand, tz)) === want) hits.push(cand)
  }
  if (hits.length) return Math.min(...hits)
  // 落在春季的空档里：在「按转换前偏移算」和「按转换后偏移算」之间二分，找第一个墙上时间 ≥ 目标的那一分钟
  const sorted = [...offs].sort((a, b) => a - b) // 转换前后两个偏移
  let lo = want - sorted[sorted.length - 1]
  let hi = want - sorted[0]
  if (lo > hi) [lo, hi] = [hi, lo]
  while (hi - lo > MIN) {
    const mid = lo + Math.max(1, Math.floor((hi - lo) / MIN / 2)) * MIN
    if (wallKey(wallOf(mid, tz)) >= want) hi = mid
    else lo = mid
  }
  return hi
}

// ───────────────────────── 解析 ─────────────────────────

export function parseHm(at: unknown): { h: number; mi: number } | null {
  if (typeof at !== 'string') return null
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(at)
  return m ? { h: +m[1], mi: +m[2] } : null
}

export function parseWallDateTime(at: unknown): { y: number; mo: number; d: number; h: number; mi: number } | null {
  if (typeof at !== 'string') return null
  const m = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(at)
  if (!m) return null
  const y = +m[1], mo = +m[2], d = +m[3]
  const probe = new Date(Date.UTC(y, mo - 1, d))
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null // 2 月 30 日之类
  return { y, mo, d, h: +m[4], mi: +m[5] }
}

/** '30m' / '2h' → 毫秒；不合法返回 null */
export function parseEvery(every: unknown): number | null {
  if (typeof every !== 'string') return null
  const m = /^(\d{1,4})([mh])$/.exec(every)
  if (!m) return null
  const n = +m[1]
  if (n <= 0) return null
  return n * (m[2] === 'h' ? HOUR : MIN)
}

// ───────────────────────── 运行时刻 ─────────────────────────

/** 严格晚于 after 的接下来 n 个运行时刻（毫秒，升序）。daily / weekly 往后最多找 400 天 */
export function nextFires(task: Pick<ScheduleTask, 'when' | 'tz' | 'createdAt'>, after: number, n: number): number[] {
  const out: number[] = []
  const { when, tz } = task
  if (n <= 0) return out
  if (when.kind === 'once') {
    const w = parseWallDateTime(when.at)
    if (!w) return out
    const t = wallToMs(w.y, w.mo, w.d, w.h, w.mi, tz)
    if (t > after) out.push(t)
    return out
  }
  if (when.kind === 'interval') {
    const step = parseEvery(when.every)
    if (!step) return out
    const anchor = when.anchor ?? task.createdAt
    // anchor + k*step > after 的最小 k
    let k = Math.floor((after - anchor) / step) + 1
    if (k < 0) k = 0
    for (let i = 0; i < n; i++) out.push(anchor + (k + i) * step)
    return out
  }
  const hm = parseHm(when.at)
  if (!hm) return out
  const days = when.days
  const dayOk = (dow: number): boolean => !days || days.length === 0 || days.includes(dow)
  // 从 after 所在墙上日期的前一天开始（时区边界上 after 的墙上日期可能比 UTC 日期晚一天），往后扫
  const start = wallOf(after, tz)
  const base = Date.UTC(start.y, start.mo - 1, start.d) - DAY
  for (let i = 0; i < 405 && out.length < n; i++) {
    const day = new Date(base + i * DAY)
    const y = day.getUTCFullYear(), mo = day.getUTCMonth() + 1, d = day.getUTCDate()
    if (!dayOk(day.getUTCDay())) continue
    const t = wallToMs(y, mo, d, hm.h, hm.mi, tz)
    if (t > after) out.push(t)
  }
  return out
}

/** 绝对时刻 → 任务时区里的「YYYY-MM-DD HH:mm」（回显「接下来 3 次运行时间」用，让人一眼核对时区 / 夏令时） */
export function formatInTz(ms: number, tz: string): string {
  const w = wallOf(ms, tz)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${w.y}-${p(w.mo)}-${p(w.d)} ${p(w.h)}:${p(w.mi)}`
}

export const slotKey = (taskId: string, slotMs: number): string => `${taskId}@${slotMs}`

// ───────────────────────── 校验（给 AI 回的中文原因） ─────────────────────────
// i18n-allow: 以下错误文本是返回给 AI 的（MCP 工具回执），保持中文

export type ValidationResult = { ok: true; task: ScheduleTask } | { ok: false; errors: string[] }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function validateWhen(raw: unknown, tz: string, now: number, errors: string[]): When | null {
  if (!isObj(raw)) { errors.push('when 必须是对象，例如 {"kind":"daily","at":"09:00"}'); return null } // i18n-allow: AI 面向文本
  switch (raw.kind) {
    case 'once': {
      const w = parseWallDateTime(raw.at)
      if (!w) { errors.push('once 的 at 必须是 YYYY-MM-DDTHH:MM（任务时区的墙上时间），且是真实存在的日期'); return null } // i18n-allow: AI 面向文本
      if (wallToMs(w.y, w.mo, w.d, w.h, w.mi, tz) <= now) { errors.push('once 的时间必须在将来'); return null } // i18n-allow: AI 面向文本
      return { kind: 'once', at: raw.at as string }
    }
    case 'daily':
    case 'weekly': {
      if (!parseHm(raw.at)) { errors.push(`${raw.kind} 的 at 必须是 HH:MM（24 小时制）`); return null } // i18n-allow: AI 面向文本
      let days: number[] | undefined
      if (raw.days !== undefined) {
        if (!Array.isArray(raw.days) || raw.days.length > 7 || !raw.days.every((x) => Number.isInteger(x) && x >= 0 && x <= 6)) {
          errors.push('days 必须是 0–6 的整数数组（0=周日，1=周一 … 6=周六）'); return null // i18n-allow: AI 面向文本
        }
        days = [...new Set(raw.days as number[])].sort((a, b) => a - b)
      }
      if (raw.kind === 'weekly') {
        if (!days || days.length === 0) { errors.push('weekly 必须给 days（至少一天）'); return null } // i18n-allow: AI 面向文本
        return { kind: 'weekly', at: raw.at as string, days }
      }
      return { kind: 'daily', at: raw.at as string, ...(days && days.length < 7 ? { days } : {}) }
    }
    case 'interval': {
      const ms = parseEvery(raw.every)
      if (ms === null) { errors.push('interval 的 every 必须形如 "30m" 或 "2h"'); return null } // i18n-allow: AI 面向文本
      if (ms < MIN_INTERVAL_MS) { errors.push('interval 最短 15 分钟（每次运行都是一次完整的 AI 会话，间隔太短会白白花钱）'); return null } // i18n-allow: AI 面向文本
      if (ms > 30 * DAY) { errors.push('interval 最长 30 天'); return null } // i18n-allow: AI 面向文本
      const anchor = raw.anchor
      if (anchor !== undefined && (typeof anchor !== 'number' || !Number.isFinite(anchor))) { errors.push('anchor 必须是毫秒时间戳'); return null } // i18n-allow: AI 面向文本
      return { kind: 'interval', every: raw.every as string, ...(typeof anchor === 'number' ? { anchor } : {}) }
    }
    default:
      errors.push('when.kind 只能是 once / daily / weekly / interval（cron 暂未开放）'); return null // i18n-allow: AI 面向文本
  }
}

function intIn(v: unknown, lo: number, hi: number): number | null {
  return Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : null
}

/** 校验并规整 AI 给的任务草稿。永远只产出 state:'draft'——启用不在这里。
 *  `id` 与 `now` 由调用方（主进程）给，模型传的 id / state / enabledAt 一律忽略。 */
export function validateTask(input: unknown, ctx: { id: string; now: number; defaultTz?: string; createdBy?: ScheduleTask['createdBy'] }): ValidationResult {
  const errors: string[] = []
  if (!isObj(input)) return { ok: false, errors: ['任务必须是对象'] } // i18n-allow: AI 面向文本
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (!name || name.length > 60) errors.push('name 必填，1–60 个字符')
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : ''
  if (!prompt) errors.push('prompt 必填：每次运行发给 CLI 的完整提示词')
  else if (prompt.length > 20_000) errors.push('prompt 过长（上限 20000 字符）')
  const tz = input.tz === undefined ? ctx.defaultTz ?? 'UTC' : input.tz
  if (!isValidTimeZone(tz)) errors.push('tz 必须是 IANA 时区名，例如 Asia/Shanghai')
  const cli = input.cli
  // 声明表里的 ACP agent 单独说清（P2b 任务 9）；真不认识的照旧回今天那句（名单从 CLI_LIST 拼，今天就是 claude / codex / omp）
  if (!CLI_LIST.includes(cli as ScheduleCli)) errors.push(isKnownAgentId(cli) ? `cli「${cli}」这家第一版不能跑定时任务，只能是 ${CLI_LIST.join(' / ')}` : `cli 只能是 ${CLI_LIST.join(' / ')}`) // i18n-allow: 回给 AI 的工具结果
  const perm = input.perm === undefined ? 'observe' : input.perm
  if (perm !== 'observe' && perm !== 'taskdir') errors.push('perm 只能是 observe（只看不改）或 taskdir（只改任务文件夹）；「可改指定项目」只能由用户在界面里设置')
  const catchUp = input.catchUp === undefined ? 'latest12h' : input.catchUp
  if (catchUp !== 'skip' && catchUp !== 'latest12h') errors.push('catchUp 只能是 skip 或 latest12h')
  const notify = input.notify === undefined ? 'failure' : input.notify
  if (notify !== 'failure' && notify !== 'always' && notify !== 'daily' && notify !== 'never') errors.push('notify 只能是 failure / always / daily / never')
  if (input.network !== undefined && typeof input.network !== 'boolean') errors.push('network 必须是布尔值')
  const lim = isObj(input.limits) ? input.limits : {}
  const maxMinutes = lim.maxMinutes === undefined ? DEFAULT_LIMITS.maxMinutes : intIn(lim.maxMinutes, 1, 120)
  const maxRunsPerDay = lim.maxRunsPerDay === undefined ? DEFAULT_LIMITS.maxRunsPerDay : intIn(lim.maxRunsPerDay, 1, 24)
  const failStop = lim.failStop === undefined ? DEFAULT_LIMITS.failStop : intIn(lim.failStop, 1, 10)
  if (maxMinutes === null) errors.push('limits.maxMinutes 必须是 1–120 的整数')
  if (maxRunsPerDay === null) errors.push('limits.maxRunsPerDay 必须是 1–24 的整数')
  if (failStop === null) errors.push('limits.failStop 必须是 1–10 的整数')
  const when = isValidTimeZone(tz) ? validateWhen(input.when, tz, ctx.now, errors) : (errors.push('when 无法校验（先修正 tz）'), null)
  for (const k of ['model', 'effort'] as const) {
    if (input[k] !== undefined && (typeof input[k] !== 'string' || (input[k] as string).length > 100)) errors.push(`${k} 必须是不超过 100 字符的字符串`)
  }
  if (errors.length || !when) return { ok: false, errors }
  const task: ScheduleTask = {
    id: ctx.id,
    name,
    state: 'draft',
    when,
    tz: tz as string,
    catchUp: catchUp as CatchUp,
    cli: cli as ScheduleCli,
    ...(typeof input.model === 'string' ? { model: input.model } : {}),
    ...(typeof input.effort === 'string' ? { effort: input.effort } : {}),
    perm: perm as SchedulePerm,
    network: input.network === true,
    limits: { maxMinutes: maxMinutes as number, maxRunsPerDay: maxRunsPerDay as number, failStop: failStop as number },
    notify: notify as NotifyMode,
    prompt,
    ...(ctx.createdBy ? { createdBy: ctx.createdBy } : {}),
    createdAt: ctx.now
  }
  // 能算出至少一个将来的运行时刻才算有效（例如 weekly 的 days 全部落不到、once 刚好卡在空档）
  if (nextFires(task, ctx.now, 1).length === 0) return { ok: false, errors: ['按这个时间算不出任何将来的运行时刻，请检查 when'] } // i18n-allow: AI 面向文本
  return { ok: true, task }
}

// ───────────────────────── 人话描述（界面与确认卡用，中英都带） ─────────────────────────

export type Lang = 'zh' | 'en'
const ZH_DAY = ['日', '一', '二', '三', '四', '五', '六']
const EN_DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function daysLabel(days: number[] | undefined, lang: Lang): { kind: 'every' | 'weekdays' | 'weekends' | 'list'; text: string } {
  const set = new Set(days ?? [0, 1, 2, 3, 4, 5, 6])
  const sorted = [...set].sort((a, b) => a - b)
  const eq = (xs: number[]): boolean => sorted.length === xs.length && xs.every((x, i) => x === sorted[i])
  if (eq([0, 1, 2, 3, 4, 5, 6])) return { kind: 'every', text: '' }
  if (eq([1, 2, 3, 4, 5])) return { kind: 'weekdays', text: '' }
  if (eq([0, 6])) return { kind: 'weekends', text: '' }
  // 周一在前、周日在后，符合阅读习惯
  const order = [1, 2, 3, 4, 5, 6, 0].filter((d) => set.has(d))
  return { kind: 'list', text: lang === 'zh' ? order.map((d) => ZH_DAY[d]).join('、') : order.map((d) => EN_DAY[d]).join(', ') }
}

function everyLabel(every: string, lang: Lang): string {
  const m = /^(\d+)([mh])$/.exec(every)
  if (!m) return every
  const n = +m[1]
  if (lang === 'zh') return m[2] === 'h' ? `每 ${n} 小时` : `每 ${n} 分钟`
  return m[2] === 'h' ? `Every ${n} ${n === 1 ? 'hour' : 'hours'}` : `Every ${n} ${n === 1 ? 'minute' : 'minutes'}`
}

/** 「工作日 09:00」/ “Weekdays at 09:00”。once 显示墙上时间；interval 显示间隔 */
export function describeWhen(when: When, lang: Lang): string {
  if (when.kind === 'interval') return everyLabel(when.every, lang)
  if (when.kind === 'once') {
    const [date, time] = when.at.split('T')
    return lang === 'zh' ? `仅一次 ${date} ${time}` : `Once on ${date} at ${time}`
  }
  const dl = daysLabel(when.days, lang)
  if (lang === 'zh') {
    const head = dl.kind === 'every' ? '每天' : dl.kind === 'weekdays' ? '工作日' : dl.kind === 'weekends' ? '周末' : `每周${dl.text}`
    return `${head} ${when.at}`
  }
  const head = dl.kind === 'every' ? 'Daily' : dl.kind === 'weekdays' ? 'Weekdays' : dl.kind === 'weekends' ? 'Weekends' : dl.text
  return `${head} at ${when.at}`
}
