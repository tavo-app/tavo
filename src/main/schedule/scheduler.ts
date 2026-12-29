// 调度引擎：把 planTick（该不该跑）、RunTracker（怎么跑完）、store（记在哪）串起来。
// 零 electron：时钟、定时器、起会话、停会话、写文件全部注入，所以整条链路能用假依赖在单测里跑通。
//
// 计时：只用一个定时器，`setTimeout(min(最近到期 − now, 60s))`，每次醒来重算；目标精度 ±1 分钟，不追求秒级。
// 睡眠 / 唤醒 / 解锁屏：由 main 接线调 `wake()`，立即重算（睡眠期间错过的按补跑规则处理，见 plan.ts）。
//
// 状态写盘：每次台账或任务状态有变化就写一次（原子写）。写盘失败不影响本次运行，但会在下一次 tick 重试；
// **读盘失败（损坏）→ 引擎不启动**，不带着可疑数据去调度（见 store.ts）。

import type { ChatEvent } from '../../shared/agentChat.ts'
import { slotKey, type ScheduleTask } from '../../shared/schedule.ts'
import { applySkips, markFired, planTick, pruneLedger, recordOutcome, runsSince, type Outcome, type PlanOpts } from './plan.ts'
import { enableTask, markBroken, pauseTask, setBrief, type ScheduleStateFile } from './state.ts'
import { RunTracker, type Finished, type FireRequest, type RunInfo, type RunnerDeps } from './runner.ts'

export interface EngineDeps extends Omit<RunnerDeps, 'onFinished'> {
  store: { read(): ScheduleStateFile; write(s: ScheduleStateFile): void }
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(handle: unknown): void
  /** 本地「今天」零点（毫秒），用来数今日运行次数 */
  dayStart(now: number): number
  quotaBlocked?(): ReadonlySet<string>
  resourceBusy?(): boolean
  /** 总开关；关闭时不调度、不触发 */
  enabled?(): boolean
  /** 给界面 / 系统通知用的事件（P3 接线）；这里只负责发 */
  emit?(ev: EngineEvent): void
  planOpts?: Partial<PlanOpts>
}

export type EngineEvent =
  | {
      kind: 'run.finished'; taskId: string; runId: string; outcome: Finished['outcome']; reason?: string; resultPath?: string
      /** 汇报副本（assistant/scheduleReports.ts）要用：这次运行的目录、开始 / 结束时间、触发方式 */
      runDir: string; startedAt: number; endedAt: number; trigger: RunInfo['trigger']
    }
  | { kind: 'task.broken'; taskId: string }
  | { kind: 'state.changed' }

export const MAX_SLEEP_MS = 60_000

export class ScheduleEngine {
  private state: ScheduleStateFile
  private timer: unknown = null
  private runner: RunTracker
  private started = false
  private lastWriteFailed = false

  private deps: EngineDeps

  constructor(deps: EngineDeps) {
    this.deps = deps
    this.state = deps.store.read() // 损坏会抛：由调用方决定怎么提示用户，引擎本身不启动
    this.runner = new RunTracker({ ...deps, onFinished: (f) => this.onFinished(f) })
  }

  snapshot(): ScheduleStateFile { return this.state }
  active(): RunInfo[] { return this.runner.active() }
  getTask(id: string): ScheduleTask | undefined { return this.state.tasks.find((t) => t.id === id) }

  start(): void {
    if (this.started) return
    this.started = true
    this.tick()
  }

  stop(): void {
    this.started = false
    if (this.timer !== null) { this.deps.clearTimer(this.timer); this.timer = null }
  }

  /** 睡眠唤醒 / 解锁屏 / 时钟被改：立即重算 */
  wake(): void {
    if (this.started) this.tick()
  }

  tick(): void {
    if (this.timer !== null) { this.deps.clearTimer(this.timer); this.timer = null }
    const now = this.deps.now()
    let changed = false
    this.runner.sweep((id) => this.getTask(id))
    if (this.deps.enabled && !this.deps.enabled()) { this.arm(null, now); return }

    const day = this.deps.dayStart(now)
    const runs = runsSince(this.state.ledger, day)
    const plan = planTick({
      tasks: this.state.tasks, ledger: this.state.ledger, now, running: this.runner.runningTaskIds(),
      runsToday: runs.byTask, globalRunsToday: runs.total,
      quotaBlocked: this.deps.quotaBlocked?.(), resourceBusy: this.deps.resourceBusy?.(), opts: this.deps.planOpts
    })

    for (const id of plan.broke) {
      this.state = markBroken(this.state, id)
      this.deps.emit?.({ kind: 'task.broken', taskId: id })
      changed = true
    }
    if (plan.skipped.length) { this.state = { ...this.state, ledger: applySkips(this.state.ledger, plan.skipped, now) }; changed = true }
    for (const d of plan.due) {
      // 先记账再起：去重在这里生效，起不来也不会下一分钟又来一次
      this.state = { ...this.state, ledger: markFired(this.state.ledger, d.key, now + d.delayMs) }
      changed = true
      const launch = (): void => { this.launch(d.taskId, d.slot, d.key, d.kind) }
      if (d.delayMs > 0) this.deps.setTimer(launch, d.delayMs)
      else launch()
    }
    const pruned = pruneLedger(this.state.ledger, now)
    if (Object.keys(pruned.done).length !== Object.keys(this.state.ledger.done).length) { this.state = { ...this.state, ledger: pruned }; changed = true }
    if (changed || this.lastWriteFailed) this.persist()
    this.arm(plan.wakeAt, now)
  }

  /** 人点「试跑一次」/「立即运行」：不走补跑与日上限，但仍受「同一任务不重叠」约束 */
  runNow(taskId: string): { ok: true; runId: string } | { ok: false; error: string } {
    const task = this.getTask(taskId)
    if (!task) return { ok: false, error: '找不到任务' } // i18n-allow: 内部错误，调用方走词典
    if (this.runner.runningTaskIds().has(taskId)) return { ok: false, error: '这个任务上一次还在运行' } // i18n-allow: 同上
    const now = this.deps.now()
    const key = slotKey(taskId, now)
    this.state = { ...this.state, ledger: markFired(this.state.ledger, key, now) }
    this.persist()
    const run = this.launch(taskId, now, key, 'manual')
    return run ? { ok: true, runId: run.runId } : { ok: false, error: '没能建出运行目录' } // i18n-allow: 同上
  }

  enable(id: string): ReturnType<typeof enableTask> {
    const r = enableTask(this.state, id, this.deps.now())
    if (r.ok) { this.state = r.state; this.persist(); this.tick() }
    return r
  }

  pause(id: string): ReturnType<typeof pauseTask> {
    const r = pauseTask(this.state, id)
    if (r.ok) { this.state = r.state; this.persist() }
    return r
  }

  /** 人点「助手简报」开关（IPC）。只改标记，不重算调度 */
  setBrief(id: string, on: boolean): ReturnType<typeof setBrief> {
    const r = setBrief(this.state, id, on)
    if (r.ok) { this.state = r.state; this.persist() }
    return r
  }

  /** 外部（P2 工具 / IPC）改过状态后调用：换上新状态并重算 */
  replaceState(next: ScheduleStateFile): void {
    this.state = next
    this.persist()
    if (this.started) this.tick()
  }

  attachSession(runId: string, sessionId: string): void { this.runner.attachSession(runId, sessionId) }
  onSessionEvent(runId: string, ev: ChatEvent): void { this.runner.onEvent(runId, ev, this.getTask(this.runner.byRunId(runId)?.taskId ?? '')) }
  onSessionExit(sessionId: string): void {
    const r = this.runner.bySession(sessionId)
    this.runner.onSessionExit(sessionId, r ? this.getTask(r.taskId) : undefined)
  }
  /** 删任务前先收掉它名下在跑的运行 */
  abortTask(taskId: string, reason: string): void { this.runner.abortTask(taskId, (id) => this.getTask(id), reason) }
  /** 应用退出 / 总开关关闭：收掉还在跑的 */
  abortAll(reason: string): void { this.runner.abortAll((id) => this.getTask(id), reason) }

  // ── 内部 ──

  private launch(taskId: string, slot: number, key: string, trigger: RunInfo['trigger']): RunInfo | null {
    const task = this.getTask(taskId)
    if (!task) return null
    const run = this.runner.start(task, slot, key, trigger)
    if (!run) {
      // 建不出运行目录：记一次失败，别无声吞掉
      this.state = { ...this.state, ledger: recordOutcome(this.state.ledger, taskId, key, 'fail') }
      this.persist()
    }
    return run
  }

  private onFinished(f: Finished): void {
    const { run, outcome } = f
    // 任务已经被删掉了（删除前收尾的那次运行）：不再往台账里记它，免得留下没有主人的计数
    if (!this.getTask(run.taskId)) { this.deps.emit?.({ kind: 'run.finished', taskId: run.taskId, runId: run.runId, outcome, reason: f.reason, runDir: run.dir, startedAt: run.startedAt, endedAt: f.endedAt, trigger: run.trigger }); return }
    if (outcome === 'not-started') {
      this.state = { ...this.state, ledger: applySkips(this.state.ledger, [{ taskId: run.taskId, slot: run.slot, key: run.slotKey, reason: f.skip ?? 'not-ready' }], f.endedAt) }
    } else {
      this.state = { ...this.state, ledger: recordOutcome(this.state.ledger, run.taskId, run.slotKey, outcome as Outcome) }
    }
    this.persist()
    this.deps.emit?.({ kind: 'run.finished', taskId: run.taskId, runId: run.runId, outcome, reason: f.reason, resultPath: f.text ? `${run.dir}/result.md` : undefined, runDir: run.dir, startedAt: run.startedAt, endedAt: f.endedAt, trigger: run.trigger })
    if (this.started) this.tick() // 名额释放了，deferred 的可以进来；熔断也在这里立刻生效
  }

  private persist(): void {
    try { this.deps.store.write(this.state); this.lastWriteFailed = false } catch { this.lastWriteFailed = true }
    this.deps.emit?.({ kind: 'state.changed' })
  }

  private arm(wakeAt: number | null, now: number): void {
    if (!this.started) return
    const wait = Math.max(1000, Math.min(MAX_SLEEP_MS, wakeAt === null ? MAX_SLEEP_MS : wakeAt - now))
    this.timer = this.deps.setTimer(() => this.tick(), wait)
  }
}

export type { FireRequest }
