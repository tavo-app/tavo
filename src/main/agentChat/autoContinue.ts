// 持续执行 P2：对话级「自动继续」的纯决策（零 electron）。默认关；只有用户在这个对话里点了「自动继续」才 on；
// 重启后不保留（只在内存）。判定「该不该续」复用 P1 的 shared/continueHint；这里管上限、无进展、暂停条件。
// 设计稿 docs/plans/2026-11-05-goal-continuation-design.md 第 4/5 节；上限为手动「开」档（自动进入档本期不做）。
import { endsWithUnfinishedPromise } from '../../shared/continueHint.ts'
import { DEFAULT_LIMIT_PREFS, toLimits, type Limits } from '../../shared/autoContinueLimits.ts'

/** 默认上限（手动「开」档）；用户在设置页改的值由 session 读 prefs 后传给 decideAfterTurn */
export const LIMITS: Limits = toLimits(DEFAULT_LIMIT_PREFS)

export type PauseReason = 'rounds' | 'time' | 'tokens' | 'requests' | 'noProgress' | 'stopped' | 'failed' | 'quota' | 'owner' | 'payment'

export interface AutoContinue {
  on: boolean
  startedAt: number
  rounds: number
  tokens: number
  requests: number
  noProgress: number
  pausedReason?: PauseReason
}

export function newAutoContinue(now: number): AutoContinue {
  return { on: false, startedAt: now, rounds: 0, tokens: 0, requests: 0, noProgress: 0 }
}

/** 一轮的「非缓存输入 + 输出」token。inputIncludesCached 时输入里含缓存，要扣掉；否则（旧口径）输入本身就是非缓存的 */
export function turnTokens(u: { inputTokens: number; outputTokens: number; cachedInputTokens?: number; inputIncludesCached?: boolean }): number {
  const input = u.inputIncludesCached ? Math.max(0, u.inputTokens - (u.cachedInputTokens ?? 0)) : u.inputTokens
  return Math.max(0, input) + Math.max(0, u.outputTokens)
}

export interface TurnFacts {
  now: number
  interrupted: boolean
  pausedForCard: boolean
  failed: boolean
  /** 宿主正在杀这个会话进程（停止 / 回收） */
  killing: boolean
  /** 用户队列里排着几条（用户自己先开口就让路） */
  queueSize: number
  hasPendingCard: boolean
  owner: 'team' | 'schedule' | 'assistant' | 'bot' | undefined
  text: string
  plan: { done: number; total: number } | null
  /** 这一轮有进展：清单步骤前进 / 有文件写入或改动；只读调用不算 */
  progress: boolean
  /** 这一轮的非缓存输入 + 输出 token */
  tokens: number
  requests: number
}

export type Decision =
  | { action: 'none' }
  | { action: 'done' }
  | { action: 'continue' }
  | { action: 'pause'; reason: PauseReason }

/** 这一轮结束后：续、暂停（带原因）、还是什么都不做。调用前要先 applyTurn 把本轮用量记进去。 */
export function decideAfterTurn(s: AutoContinue, f: TurnFacts, limits: Limits = LIMITS): Decision {
  if (!s.on) return { action: 'none' }
  if (f.owner !== undefined) return { action: 'pause', reason: 'owner' }
  // 用户按停 / 被杀：以用户意图为准，暂停自动继续（要继续得再点一次）
  if (f.interrupted || f.killing) return { action: 'pause', reason: 'stopped' }
  if (f.failed) return { action: 'pause', reason: 'failed' }
  // 等一等：不关开关，条件消失后用户或下一轮自然接上
  if (f.pausedForCard || f.hasPendingCard || f.queueSize > 0) return { action: 'none' }
  const planUnfinished = !!f.plan && f.plan.total > 0 && f.plan.done < f.plan.total
  if (!endsWithUnfinishedPromise(f.text, { planUnfinished })) return { action: 'done' }
  if (s.rounds >= limits.rounds) return { action: 'pause', reason: 'rounds' }
  if (f.now - s.startedAt > limits.wallMs) return { action: 'pause', reason: 'time' }
  if (s.tokens >= limits.tokens) return { action: 'pause', reason: 'tokens' }
  if (s.requests >= limits.requests) return { action: 'pause', reason: 'requests' }
  if (s.noProgress >= limits.noProgress) return { action: 'pause', reason: 'noProgress' }
  return { action: 'continue' }
}

/** 把一轮的用量与进展记进去。`continued`：这一轮是不是自动续跑发起的（是则 rounds+1）。 */
export function applyTurn(s: AutoContinue, f: TurnFacts, continued: boolean): AutoContinue {
  return {
    ...s,
    tokens: s.tokens + Math.max(0, f.tokens),
    requests: s.requests + Math.max(0, f.requests),
    noProgress: f.progress ? 0 : s.noProgress + 1,
    rounds: s.rounds + (continued ? 1 : 0)
  }
}
