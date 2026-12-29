// 单次运行的生命周期：谁在跑、什么时候算完成 / 失败 / 超时、结果怎么落盘。零 electron / fs（全部注入）。
//
// 一次运行 = 一段**新**会话（不接着上次聊）。主进程只看会话事件旁路，不依赖会话挂在哪个画布节点上
// （方案评审里「保留的分歧」：给以后纯后台会话留替换位）。
//
// 「完成」的判据（都是踩过坑才定的，别改松）：
//   · 必须收到一条**非中断**的 turn.done，且当时没有后台任务还在跑（03b 2026-09-28：一轮结束但后台还在跑，
//     不能算完成）。有后台任务就继续等，一直等到 maxMinutes 超时为止。
//   · 合成的结束事件（interrupted:true）按 03b 的规矩不算成功，记为 interrupted，计入熔断，**不自动重试**
//     （重试会重复花钱）。
//   · 致命错误（error.fatal）→ fail；渲染层重载杀掉会话 → interrupted。
//   · 最终回答 = 本轮最后一条 text.done 的文本；没有就写「没有文本回答」，结果文件照样产出。

import type { ChatEvent } from '../../shared/agentChat.ts'
import type { FireRequest, ScheduleTask } from '../../shared/schedule.ts'
import type { Outcome } from './plan.ts'
import { boundsFor } from './bounds.ts'

export interface RunInfo {
  runId: string
  taskId: string
  slotKey: string
  slot: number
  trigger: 'scheduled' | 'catchup' | 'manual'
  startedAt: number
  deadline: number
  sessionId?: string
  dir: string
  /** 最近一条非空 text.done 的全文 */
  lastText: string
  usage?: { inputTokens: number; outputTokens: number; cachedInputTokens?: number }
  costUsd?: number
  backgroundTasks: number
  /** fire 还没被渲染层接走（渲染层没就绪）时为 true；超过 fireTimeoutMs 记「已跳过」 */
  awaitingFire: boolean
  fireAt: number
  /** 会话第一次有动静的时刻。**没有它就是还在排队等资源**——这段等待不算运行时长，也不算失败 */
  firstEventAt?: number
}

export interface Finished {
  run: RunInfo
  outcome: Outcome | 'not-started'
  /** outcome 为 'not-started' 时是哪一类：渲染层没就绪 / 资源紧张等不到名额 */
  skip?: 'not-ready' | 'resource'
  text: string
  reason?: string
  endedAt: number
}

export interface RunnerDeps {
  now(): number
  /** 任务目录（会话的 cwd，也是「只改任务文件夹」档能写的地方） */
  taskDir(task: ScheduleTask): string
  /** 创建并返回本次运行的目录（任务目录/runs/<时间戳>/）。失败抛错 */
  makeRunDir(task: ScheduleTask, startedAt: number): string
  writeFile(path: string, text: string): void
  /** 通知渲染层开会话。返回 false = 渲染层暂时不可用（会排队重发） */
  fire(req: FireRequest): boolean
  stopSession(sessionId: string): void
  onFinished(f: Finished): void
}

export type { FireRequest }
export const FIRE_TIMEOUT_MS = 5 * 60_000
/** 会话已经要求启动、却一直排在资源准入队列里（CPU / 内存 ≥ 80% 时定时运行让路）：等这么久还没起来就记「资源紧张，已跳过」，不算失败 */
export const RESOURCE_WAIT_MS = 10 * 60_000
export const MAX_RESULT_CHARS = 200_000

export class RunTracker {
  private runs = new Map<string, RunInfo>()
  private reqs = new Map<string, FireRequest>()
  private deps: RunnerDeps
  constructor(deps: RunnerDeps) {
    this.deps = deps
  }

  active(): RunInfo[] { return [...this.runs.values()] }
  runningTaskIds(): Set<string> { return new Set([...this.runs.values()].map((r) => r.taskId)) }
  byRunId(id: string): RunInfo | undefined { return this.runs.get(id) }
  bySession(sessionId: string): RunInfo | undefined { return [...this.runs.values()].find((r) => r.sessionId === sessionId) }

  /** 开始一次运行：建目录、写 run.json(running)、请渲染层开会话。 */
  start(task: ScheduleTask, slot: number, slotKey: string, trigger: RunInfo['trigger']): RunInfo | null {
    const now = this.deps.now()
    let dir: string
    try { dir = this.deps.makeRunDir(task, now) } catch { return null }
    const runId = `${task.id}-${slot}`
    const run: RunInfo = {
      runId, taskId: task.id, slotKey, slot, trigger, startedAt: now,
      deadline: now + task.limits.maxMinutes * 60_000, dir, lastText: '', backgroundTasks: 0,
      awaitingFire: false, fireAt: now
    }
    const req: FireRequest = {
      runId, taskId: task.id, slot, slotKey, cli: task.cli, model: task.model, effort: task.effort,
      prompt: task.prompt, cwd: this.deps.taskDir(task), perm: task.perm, network: task.network,
      maxMinutes: task.limits.maxMinutes,
      bounds: boundsFor(task.perm, task.network),
      skipApprovalHook: true
    }
    this.runs.set(runId, run)
    this.reqs.set(runId, req)
    this.writeRunJson(run, task, 'running')
    if (!this.deps.fire(req)) run.awaitingFire = true
    return run
  }

  /** 渲染层确认接走：记下会话 id */
  attachSession(runId: string, sessionId: string): void {
    const r = this.runs.get(runId)
    if (!r) return
    r.sessionId = sessionId
    r.awaitingFire = false
  }

  /** 会话事件旁路 */
  onEvent(runId: string, ev: ChatEvent, task: ScheduleTask | undefined): void {
    const r = this.runs.get(runId)
    if (!r) return
    if (r.firstEventAt === undefined) {
      // 会话第一次有动静 = 真的跑起来了：maxMinutes 从这一刻起算（排队等资源的时间不占运行额度）
      r.firstEventAt = this.deps.now()
      r.deadline = r.firstEventAt + (r.deadline - r.startedAt)
    }
    switch (ev.k) {
      case 'text.done':
        if (ev.text.trim()) r.lastText = ev.text.slice(0, MAX_RESULT_CHARS)
        break
      case 'background.tasks':
        r.backgroundTasks = ev.tasks.length
        break
      case 'turn.done': {
        r.usage = { inputTokens: ev.usage.inputTokens, outputTokens: ev.usage.outputTokens, ...(ev.usage.cachedInputTokens !== undefined ? { cachedInputTokens: ev.usage.cachedInputTokens } : {}) }
        if (typeof ev.costUsd === 'number') r.costUsd = ev.costUsd
        if (ev.interrupted) { this.finish(r, task, 'interrupted', '会话被中断'); break } // i18n-allow: 内部原因，界面另有词典
        if (r.backgroundTasks > 0) break // 后台任务还在跑：不算完成，等到超时
        this.finish(r, task, 'ok')
        break
      }
      case 'error':
        if (ev.fatal) this.finish(r, task, 'fail', ev.message)
        break
      default:
        break
    }
  }

  /** 会话进程没了。已经 finish 过的忽略；没 finish 就是被杀 / 崩溃 → interrupted */
  onSessionExit(sessionId: string, task: ScheduleTask | undefined): void {
    const r = this.bySession(sessionId)
    if (r) this.finish(r, task, 'interrupted', '会话进程退出') // i18n-allow: 内部原因
  }

  /** 周期调用：处理超时与「渲染层一直没接走」 */
  sweep(getTask: (id: string) => ScheduleTask | undefined): void {
    const now = this.deps.now()
    for (const r of [...this.runs.values()]) {
      const task = getTask(r.taskId)
      if (r.awaitingFire) {
        const req = this.reqs.get(r.runId)
        if (req && this.deps.fire(req)) { r.awaitingFire = false; continue }
        if (now - r.fireAt >= FIRE_TIMEOUT_MS) this.finish(r, task, 'not-started', '渲染层一直没就绪，本次已跳过', 'not-ready') // i18n-allow: 内部原因
        continue
      }
      // 已经发给渲染层、却迟迟没有会话建立（渲染层没接住 / 起会话失败且没有任何回音）：本次跳过，不计失败
      if (!r.sessionId && now - r.fireAt >= FIRE_TIMEOUT_MS) { this.finish(r, task, 'not-started', '渲染层没有开出会话，本次已跳过', 'not-ready'); continue } // i18n-allow: 内部原因
      // 会话建了、却一直没有任何动静：排在资源准入队列里。等太久就让路跳过（不计失败）；这段等待也不占运行时长
      if (r.firstEventAt === undefined) {
        if (now - r.fireAt >= RESOURCE_WAIT_MS) this.finish(r, task, 'not-started', '资源紧张，等了 10 分钟仍没起来，本次已跳过', 'resource') // i18n-allow: 内部原因
        continue
      }
      if (now >= r.deadline) this.finish(r, task, 'timeout', `超过 ${task?.limits.maxMinutes ?? '?'} 分钟`) // i18n-allow: 内部原因
    }
  }

  /** 删除任务时：把它名下还在跑的运行收掉（记 interrupted，任务已不在，台账不再记账） */
  abortTask(taskId: string, getTask: (id: string) => ScheduleTask | undefined, reason: string): void {
    for (const r of [...this.runs.values()]) if (r.taskId === taskId) this.finish(r, getTask(r.taskId), 'interrupted', reason)
  }

  /** 应用退出 / 总开关关闭：把还在跑的全部收掉，记 interrupted */
  abortAll(getTask: (id: string) => ScheduleTask | undefined, reason: string): void {
    for (const r of [...this.runs.values()]) this.finish(r, getTask(r.taskId), 'interrupted', reason)
  }

  private finish(r: RunInfo, task: ScheduleTask | undefined, outcome: Outcome | 'not-started', reason?: string, skip?: Finished['skip']): void {
    if (!this.runs.has(r.runId)) return
    this.runs.delete(r.runId)
    this.reqs.delete(r.runId)
    const endedAt = this.deps.now()
    if (r.sessionId) { try { this.deps.stopSession(r.sessionId) } catch { /* 进程可能已经没了 */ } }
    const text = r.lastText
    try {
      if (outcome !== 'not-started') {
        const body = text || (outcome === 'ok' ? '（本次运行没有文本回答）' : '') // i18n-allow: 落盘的结果文件，用户语言之外的内部占位
        if (body) this.deps.writeFile(`${r.dir.replace(/[\\/]$/, '')}/result.md`, body + '\n')
      }
      if (task) this.writeRunJson(r, task, outcome, reason, endedAt)
    } catch { /* 落盘失败不影响账务：台账与熔断照常更新 */ }
    this.deps.onFinished({ run: r, outcome, ...(skip ? { skip } : {}), text, reason, endedAt })
  }

  private writeRunJson(r: RunInfo, task: ScheduleTask, status: string, reason?: string, endedAt?: number): void {
    const json = {
      runId: r.runId, taskId: r.taskId, taskName: task.name, slot: r.slot, trigger: r.trigger, status,
      startedAt: r.startedAt, ...(endedAt ? { endedAt, durationMs: endedAt - r.startedAt } : {}),
      cli: task.cli, ...(task.model ? { model: task.model } : {}), perm: task.perm,
      ...(reason ? { reason } : {}),
      ...(r.usage ? { usage: r.usage } : {}), ...(r.costUsd !== undefined ? { costUsd: r.costUsd } : {}),
      ...(r.sessionId ? { sessionId: r.sessionId } : {})
    }
    this.deps.writeFile(`${r.dir.replace(/[\\/]$/, '')}/run.json`, JSON.stringify(json, null, 2) + '\n')
  }
}
