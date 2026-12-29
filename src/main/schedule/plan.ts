// 到点判定：纯函数，时钟由外部传入（不碰 electron / fs / 定时器），所以能拿假时钟加速跑 24 小时。
//
// 规则来自方案决策 2A / 并发 / 限额 / 熔断（docs/reports/2026-10-07-定时任务方案.html）：
//   · 只看启用之后、最近 48 小时内的运行时刻；每个任务**至多补最近一次**，更早的错过一律记「已错过」。
//   · 准点容忍 onTimeMs（5 分钟，覆盖主进程排队与 tick 抖动）；超过则算补跑，补跑要在窗口内
//     （默认 12 小时；once 类 24 小时），且任务的 catchUp 不是 skip，否则记「已错过」。
//   · 同一任务上一次还在跑 → 这个时刻直接跳过（不排队、不叠加）。
//   · 单任务日上限 / 全局日上限 / CLI 额度不足 → 跳过并记原因。
//   · 并发上限：超出的先 deferred（不写台账，下一次 tick 再来，所以不会因此永久丢失）。
//   · 连续失败 ≥ failStop → 任务进入 broken，不再产生运行。
// 台账按 slotKey 去重：同一个时刻只会被处理一次，时钟回拨也不会重复执行。

import { nextFires, slotKey, type ScheduleTask } from '../../shared/schedule.ts'

export type Outcome = 'ok' | 'fail' | 'timeout' | 'interrupted'
export type SkipReason = 'missed' | 'still-running' | 'daily-cap' | 'global-cap' | 'quota' | 'resource' | 'not-ready'

export interface LedgerEntry {
  at: number // 处理这个时刻的墙钟时间
  kind: 'ran' | 'skipped'
  outcome?: Outcome // kind==='ran' 且已结束
  reason?: SkipReason // kind==='skipped'
}
export interface ScheduleLedger {
  done: Record<string, LedgerEntry>
  failStreak: Record<string, number>
}
export const emptyLedger = (): ScheduleLedger => ({ done: {}, failStreak: {} })

export interface PlanOpts {
  maxConcurrent: number
  globalDailyCap: number
  onTimeMs: number
  catchUpMs: number
  onceCatchUpMs: number
  lookbackMs: number
  catchUpGapMs: number
}
export const DEFAULT_PLAN_OPTS: PlanOpts = {
  maxConcurrent: 2,
  globalDailyCap: 60,
  onTimeMs: 5 * 60_000,
  catchUpMs: 12 * 3600_000,
  onceCatchUpMs: 24 * 3600_000,
  lookbackMs: 48 * 3600_000,
  catchUpGapMs: 30_000
}

export interface PlanInput {
  tasks: readonly ScheduleTask[]
  ledger: ScheduleLedger
  now: number
  /** 正在运行的任务 id */
  running: ReadonlySet<string>
  /** 任务 id → 今天已运行次数；全局今天已运行次数 */
  runsToday: Readonly<Record<string, number>>
  globalRunsToday: number
  /** 额度不足的 CLI（本次直接跳过） */
  quotaBlocked?: ReadonlySet<string>
  /** 资源紧张时（CPU / 内存 ≥ 80%）定时运行让路 */
  resourceBusy?: boolean
  opts?: Partial<PlanOpts>
}

export interface DueRun {
  taskId: string
  slot: number
  key: string
  kind: 'scheduled' | 'catchup'
  /** 补跑之间错开（30 秒），准点的为 0 */
  delayMs: number
}
export interface Skip { taskId: string; slot: number; key: string; reason: SkipReason }
export interface Plan {
  due: DueRun[]
  skipped: Skip[]
  /** 并发满了暂时放不下的：不写台账，下一次 tick 再来 */
  deferred: { taskId: string; slot: number; key: string }[]
  /** 连续失败达到熔断线、应当置为 broken 的任务 */
  broke: string[]
  /** 下一次需要醒来的时刻（最近的将来运行时刻；有 deferred 时是 now+15s）；没有就是 null */
  wakeAt: number | null
}

export function planTick(input: PlanInput): Plan {
  const o: PlanOpts = { ...DEFAULT_PLAN_OPTS, ...input.opts }
  const { now, ledger } = input
  const plan: Plan = { due: [], skipped: [], deferred: [], broke: [], wakeAt: null }
  const candidates: { task: ScheduleTask; slot: number; key: string; kind: 'scheduled' | 'catchup' }[] = []

  for (const task of input.tasks) {
    if (task.state !== 'active') continue
    if ((ledger.failStreak[task.id] ?? 0) >= task.limits.failStop) {
      plan.broke.push(task.id)
      continue
    }
    const lo = Math.max(task.enabledAt ?? task.createdAt, now - o.lookbackMs)
    // 收集 (lo, now] 内尚未处理的运行时刻（最多 400 个，防止 interval 极端配置拖慢）
    const pending: number[] = []
    let cursor = lo
    for (let guard = 0; guard < 400; guard++) {
      const next = nextFires(task, cursor, 1)[0]
      if (next === undefined || next > now) break
      cursor = next
      if (!ledger.done[slotKey(task.id, next)]) pending.push(next)
    }
    if (pending.length === 0) continue
    const latest = pending[pending.length - 1]
    for (const old of pending.slice(0, -1)) plan.skipped.push({ taskId: task.id, slot: old, key: slotKey(task.id, old), reason: 'missed' })
    const age = now - latest
    const window = task.when.kind === 'once' ? o.onceCatchUpMs : o.catchUpMs
    if (age <= o.onTimeMs) candidates.push({ task, slot: latest, key: slotKey(task.id, latest), kind: 'scheduled' })
    else if (task.catchUp === 'latest12h' && age <= window) candidates.push({ task, slot: latest, key: slotKey(task.id, latest), kind: 'catchup' })
    else plan.skipped.push({ taskId: task.id, slot: latest, key: slotKey(task.id, latest), reason: 'missed' })
  }

  // 准点的排在补跑前面，同类按时刻先后；这样并发紧张时先放准点的
  candidates.sort((a, b) => (a.kind === b.kind ? a.slot - b.slot : a.kind === 'scheduled' ? -1 : 1))
  const runsToday: Record<string, number> = { ...input.runsToday }
  let globalRuns = input.globalRunsToday
  let slots = Math.max(0, o.maxConcurrent - input.running.size)
  let catchupIdx = 0
  for (const c of candidates) {
    const skip = (reason: SkipReason): void => { plan.skipped.push({ taskId: c.task.id, slot: c.slot, key: c.key, reason }) }
    if (input.running.has(c.task.id)) { skip('still-running'); continue }
    if ((runsToday[c.task.id] ?? 0) >= c.task.limits.maxRunsPerDay) { skip('daily-cap'); continue }
    if (globalRuns >= o.globalDailyCap) { skip('global-cap'); continue }
    if (input.quotaBlocked?.has(c.task.cli)) { skip('quota'); continue }
    if (input.resourceBusy && c.kind === 'catchup') { skip('resource'); continue }
    if (slots <= 0) { plan.deferred.push({ taskId: c.task.id, slot: c.slot, key: c.key }); continue }
    slots--
    runsToday[c.task.id] = (runsToday[c.task.id] ?? 0) + 1
    globalRuns++
    plan.due.push({ taskId: c.task.id, slot: c.slot, key: c.key, kind: c.kind, delayMs: c.kind === 'catchup' ? catchupIdx++ * o.catchUpGapMs : 0 })
  }

  // 下一次醒来
  let wake: number | null = null
  for (const task of input.tasks) {
    if (task.state !== 'active') continue
    const next = nextFires(task, now, 1)[0]
    if (next !== undefined && (wake === null || next < wake)) wake = next
  }
  if (plan.deferred.length) wake = Math.min(wake ?? Infinity, now + 15_000)
  plan.wakeAt = wake
  return plan
}

// ───────────────────────── 台账的纯更新 ─────────────────────────

/** 把一次 tick 的「跳过」写进台账（已错过 / 上次还在跑 / 达上限 / 额度…），这些时刻以后不再被处理 */
export function applySkips(ledger: ScheduleLedger, skipped: readonly Skip[], now: number): ScheduleLedger {
  if (!skipped.length) return ledger
  const done = { ...ledger.done }
  for (const s of skipped) done[s.key] = { at: now, kind: 'skipped', reason: s.reason }
  return { ...ledger, done }
}

/** 一次运行被发出去时立即记账（去重在这里生效，不等结果） */
export function markFired(ledger: ScheduleLedger, key: string, now: number): ScheduleLedger {
  return { ...ledger, done: { ...ledger.done, [key]: { at: now, kind: 'ran' } } }
}

/** 一次运行结束：写结果并更新连续失败计数（ok 清零，其余 +1；interrupted 也算，防止反复被杀还一直重试花钱） */
export function recordOutcome(ledger: ScheduleLedger, taskId: string, key: string, outcome: Outcome): ScheduleLedger {
  const prev = ledger.done[key]
  const done = { ...ledger.done, [key]: { at: prev?.at ?? 0, kind: 'ran' as const, outcome } }
  const failStreak = { ...ledger.failStreak, [taskId]: outcome === 'ok' ? 0 : (ledger.failStreak[taskId] ?? 0) + 1 }
  return { done, failStreak }
}

/** 手动恢复被熔断的任务：计数清零 */
export function resetFailStreak(ledger: ScheduleLedger, taskId: string): ScheduleLedger {
  if (!ledger.failStreak[taskId]) return ledger
  const failStreak = { ...ledger.failStreak }
  delete failStreak[taskId]
  return { ...ledger, failStreak }
}

/** 台账只留最近 keepMs（默认 14 天）的条目，避免无限增长 */
export function pruneLedger(ledger: ScheduleLedger, now: number, keepMs = 14 * 24 * 3600_000): ScheduleLedger {
  const done: Record<string, LedgerEntry> = {}
  for (const [k, v] of Object.entries(ledger.done)) if (now - v.at <= keepMs) done[k] = v
  return { ...ledger, done }
}

/** 某任务今天（本地日 dayStartMs 起）已运行次数，供 planTick 的 runsToday 用 */
export function runsSince(ledger: ScheduleLedger, dayStartMs: number): { byTask: Record<string, number>; total: number } {
  const byTask: Record<string, number> = {}
  let total = 0
  for (const [k, v] of Object.entries(ledger.done)) {
    if (v.kind !== 'ran' || v.at < dayStartMs) continue
    const id = k.slice(0, k.lastIndexOf('@'))
    byTask[id] = (byTask[id] ?? 0) + 1
    total++
  }
  return { byTask, total }
}
