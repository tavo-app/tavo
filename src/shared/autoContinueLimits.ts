// 持续执行：自动继续的上限（用户在设置页可调，纯逻辑，主进程 / 渲染层共用）。
// 存的是用户好理解的单位（轮 / 分钟 / 万 token / 次 / 轮）；判定用的内部单位由 toLimits 换算。
// **每一项都有硬上界**：用户可以把默认调松，但不允许调成「无限」——自动继续的底线是有刹车。
export interface LimitPrefs {
  /** 连续续跑轮数（不含用户发起的那一轮） */
  rounds: number
  /** 墙钟，分钟（从开启起算） */
  minutes: number
  /** 续跑累计「非缓存输入 + 输出」，单位：万 token */
  tokensWan: number
  /** 续跑累计请求数（近似：每轮 1 + 该轮工具调用数） */
  requests: number
  /** 连续几轮没有实际进展就暂停 */
  noProgress: number
}

export const DEFAULT_LIMIT_PREFS: LimitPrefs = { rounds: 15, minutes: 180, tokensWan: 200, requests: 400, noProgress: 2 }

export const LIMIT_RANGES: Record<keyof LimitPrefs, { min: number; max: number }> = {
  rounds: { min: 1, max: 50 },
  minutes: { min: 10, max: 480 },
  tokensWan: { min: 10, max: 1000 },
  requests: { min: 20, max: 1000 },
  noProgress: { min: 1, max: 5 }
}

export interface Limits { rounds: number; wallMs: number; tokens: number; requests: number; noProgress: number }

/** 把磁盘 / IPC 来的任何东西收成合法的一份：逐项钳到范围内，不是数字的退回该项默认，小数取整 */
export function normalizeLimitPrefs(raw: unknown): LimitPrefs {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const out = { ...DEFAULT_LIMIT_PREFS }
  for (const k of Object.keys(LIMIT_RANGES) as (keyof LimitPrefs)[]) {
    const v = r[k]
    if (typeof v !== 'number' || !Number.isFinite(v)) continue
    out[k] = Math.min(LIMIT_RANGES[k].max, Math.max(LIMIT_RANGES[k].min, Math.round(v)))
  }
  return out
}

export function toLimits(p: LimitPrefs): Limits {
  return { rounds: p.rounds, wallMs: p.minutes * 60_000, tokens: p.tokensWan * 10_000, requests: p.requests, noProgress: p.noProgress }
}
