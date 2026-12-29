// 远程 AI 子任务卡的数据（云执行机器库第二期 Task 8）：整个窗口一份任务缓存 + 一路 cloudTasks:changed 订阅（同 useCloudMachineViews），
// 有卡在才拉、没卡就退订——对话里可能有很多张子任务卡，不能每张各拉一次。
// 下面的纯函数（卡片四态的模型、计时文案）不碰 window，可单测；卡片本身只管画（RemoteTaskCard.tsx）。
//
// 几条定下的：
//   · 账本（window.api.cloudTasks）是准的，工具回执（remoteTaskOf）只在账本还没读到 / 已经没有这条时兜底标题与 CLI。
//   · 每种状态最多一个主按钮（15a「带操作的卡片」）；失败 / 已停止 = 一句人话原因 + 一个有用的按钮（15a「失败提示写什么」）。
//   · 拉回、丢弃只在用户点了才做；这里只决定按钮出不出，动作在卡片里。
//   · 「丢弃」在完成 / 已拉回 / 失败 / 已停止（含超时）都给，作 ghost 次要按钮（点了仍弹应用内危险确认）：
//     远端每个任务一棵工作树 + 一条分支，只在完成时给的话，拉回过的、失败的、停下的会在那台机器上越攒越多（final-fix 3）。
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { RemoteCli, RemoteTask, RemoteTaskError } from '../../../../shared/cloudTasks.ts'
import type { I18nKey, T } from '../../../../shared/i18n/index.ts'
import type { RemoteTaskRef } from './remoteTaskOf.ts'
import { isRunningRemoteTask } from './remoteRunning.ts'

/** unreadable = 本机账本读坏了 / 读不到（不是「没有这条」） */
export type RemoteTaskPhase = 'running' | 'completed' | 'failed' | 'cancelled' | 'pulled' | 'discarded' | 'missing' | 'unreadable'
/** stop 停止 · pull 拉回本机 · diff 查看 diff · settings 管理机器 · limit 调整时长上限（也是去机器设置）· log 完整日志 · retry 重读账本 */
export type RemoteTaskPrimary = 'stop' | 'pull' | 'diff' | 'settings' | 'limit' | 'log' | 'retry'
export type RemoteTaskSecondary = 'discard' | 'diff'

export interface RemoteTaskCardModel {
  taskId: string
  phase: RemoteTaskPhase
  title: string
  cli?: RemoteCli
  machine: string
  branch: string
  startedAt?: number
  endedAt?: number
  /** 输出尾巴最后 3 行（运行中显示） */
  tail: string[]
  summary: string
  files: string[]
  /** 失败 / 已停止 / 已拉回 / 已丢弃 / 找不到时的一句话（词条键） */
  reasonKey?: I18nKey
  primary: RemoteTaskPrimary | null
  secondary: RemoteTaskSecondary[]
  /** 内容区出「完整日志」链接（主按钮已经是日志时不重复） */
  logLink: boolean
}

export const TAIL_LINES = 3

/** abandoned（删机器时放弃）：机器已经没了，日志 / 设置都用不上，不给主按钮，只留「丢弃」清本机这条。 */
const ERROR_FIX: Record<RemoteTaskError, RemoteTaskPrimary | null> = {
  'cli-missing': 'settings', 'cli-signed-out': 'settings', capacity: 'settings', timeout: 'limit',
  'cli-failed': 'log', interrupted: 'log', 'branch-exists': 'log', abandoned: null,
}

/** 这张卡眼里的账本：ok = 有这条，或这张卡挂上之后读到的全部任务里确实没有；loading = 还没有那样一次读；
 *  corrupt = 主进程账本读坏了（list 回 corrupt:true）；error = 读不到（接口不在 / list 失败）。 */
export type LedgerState = 'loading' | 'ok' | 'corrupt' | 'error'

export function remoteTaskCardModel(ref: RemoteTaskRef, task: RemoteTask | undefined, ledger: LedgerState): RemoteTaskCardModel {
  const base = {
    taskId: ref.taskId,
    title: task?.title ?? ref.title ?? ref.branch.replace(/^tavo\//, ''),
    ...(task?.cli ?? ref.cli ? { cli: task?.cli ?? ref.cli } : {}),
    machine: task?.machineId ?? ref.machine,
    branch: task?.branch ?? ref.branch,
    ...(task ? { startedAt: task.startedAt } : {}),
    ...(task?.endedAt !== undefined ? { endedAt: task.endedAt } : {}),
    tail: (task?.tail ?? []).slice(-TAIL_LINES),
    summary: task?.result?.summary ?? '',
    files: task?.result?.changedFiles ?? [],
  }
  if (!task) {
    // 读不到 / 读坏了：说清楚并给「重试」，别在「正在开工」上一直转，也别说「没有记录」
    if (ledger === 'corrupt' || ledger === 'error') return { ...base, phase: 'unreadable', reasonKey: ledger === 'corrupt' ? 'cloud.task.corrupt' : 'cloud.task.readFailed', primary: 'retry', secondary: [], logLink: false }
    return ledger === 'ok'
      ? { ...base, phase: 'missing', reasonKey: 'cloud.task.missing', primary: null, secondary: [], logLink: false }
      : { ...base, phase: 'running', primary: null, secondary: [], logLink: false }
  }
  if (task.discarded) return { ...base, phase: 'discarded', reasonKey: 'cloud.task.discardedNote', primary: null, secondary: [], logLink: false }
  if (task.pulled) return { ...base, phase: 'pulled', reasonKey: 'cloud.task.pulledNote', primary: 'diff', secondary: ['discard'], logLink: true }
  if (task.state === 'starting' || task.state === 'running') return { ...base, phase: 'running', primary: 'stop', secondary: [], logLink: true }
  if (task.state === 'completed') {
    const changed = base.files.length > 0
    return { ...base, phase: 'completed', primary: changed ? 'pull' : null, secondary: changed ? ['discard', 'diff'] : ['discard'], logLink: true }
  }
  if (task.state === 'cancelled') return { ...base, phase: 'cancelled', reasonKey: 'cloud.task.cancelledNote', primary: 'log', secondary: ['discard'], logLink: false }
  const error = task.result?.error
  const primary = error ? ERROR_FIX[error] : 'log'
  return { ...base, phase: 'failed', reasonKey: `cloud.task.error.${error ?? 'unknown'}`, primary, secondary: ['discard'], logLink: primary !== 'log' && primary !== null }
}

/** 时长：不到 1 分钟写秒；不到 1 小时写分秒；再长写时分 */
export function durationText(ms: number, tr: T): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60
  if (h > 0) return tr('cloud.task.dur.hm', { h, m })
  if (m > 0) return tr('cloud.task.dur.ms', { m, s })
  return tr('cloud.task.dur.s', { s })
}

/** 状态胶囊里那一句（运行中每秒变，数字由 SwapText 滚） */
export function statusText(m: RemoteTaskCardModel, now: number, tr: T): string {
  switch (m.phase) {
    case 'running': return m.startedAt === undefined ? tr('cloud.task.status.starting') : tr('cloud.task.status.running', { dur: durationText(now - m.startedAt, tr) })
    case 'completed': return m.startedAt !== undefined && m.endedAt !== undefined ? tr('cloud.task.status.done', { dur: durationText(m.endedAt - m.startedAt, tr) }) : tr('cloud.task.status.doneBare')
    case 'failed': return tr('cloud.task.status.failed')
    case 'cancelled': return tr('cloud.task.status.cancelled')
    case 'pulled': return tr('cloud.task.status.pulled')
    case 'discarded': return tr('cloud.task.status.discarded')
    case 'missing': return tr('cloud.task.status.missing')
    case 'unreadable': return tr('cloud.task.status.unreadable')
  }
}

/** 账本推来的是**全部**任务视图：按 taskId 重建；内容没变返回原引用（不触发重渲染） */
export function upsertTasks(prev: ReadonlyMap<string, RemoteTask>, list: readonly RemoteTask[]): ReadonlyMap<string, RemoteTask> {
  const next = new Map<string, RemoteTask>()
  for (const t of list) if (t && typeof t.taskId === 'string') next.set(t.taskId, t)
  if (next.size === prev.size && [...next].every(([id, t]) => JSON.stringify(prev.get(id)) === JSON.stringify(t))) return prev
  return next
}

// ── 共享缓存 ───────────────────────────────────────────────────────
// 「没有记录」只能由**这张卡挂上之后**才开始的一次读（或一次推送，推的是全部任务视图）来判：
// 缓存可能是上一个对话留下的、也可能早于这次派活（工具回执先到、cloudTasks:changed 后到）。
// 所以每次读 / 推送都拿一个递增序号，卡挂上时记下当时的序号（since），只认序号比它大的那次结果（doneSeq）。
// 最后一张卡走了就退订并清空缓存（status 回 loading）：没人订阅时缓存不再跟着账本变，留着只会骗下一张卡。
export interface RemoteTaskSnapshot {
  tasks: ReadonlyMap<string, RemoteTask>
  /** 最近一次结果：loading 还没有 · ok 读到了 · corrupt 账本读坏 · error 读不到 */
  status: LedgerState
  /** 最近一次落定（ok / corrupt / error）的读或推送的序号 */
  doneSeq: number
}
const EMPTY: RemoteTaskSnapshot = { tasks: new Map(), status: 'loading', doneSeq: 0 }
let snap: RemoteTaskSnapshot = EMPTY
/** 已发起的读 / 推送的最大序号（单调增，跨订阅不归零） */
let readSeq = 0
let off: (() => void) | null = null
const listeners = new Set<() => void>()

function settle(seq: number, status: LedgerState, list?: readonly RemoteTask[]): void {
  if (seq !== readSeq) return // 后面还有更新的读 / 推送：这份过期了
  const tasks = list ? upsertTasks(snap.tasks, Array.isArray(list) ? list : []) : snap.tasks
  snap = { tasks, status, doneSeq: seq }
  for (const l of listeners) l()
}

/** 现在发起一次读。since 给了且这张卡挂上之后已经有读在路上，就不重复发。 */
export function requestRemoteTaskRead(since?: number): void {
  if (since !== undefined && readSeq > since && snap.doneSeq < readSeq) return
  const seq = ++readSeq
  const api = typeof window === 'undefined' ? undefined : window.api?.cloudTasks
  if (!api) { settle(seq, 'error'); return }
  let p: Promise<{ tasks: RemoteTask[]; corrupt: boolean }>
  try { p = api.list() } catch { settle(seq, 'error'); return }
  void p.then(
    (r) => { if (!r || !Array.isArray(r.tasks)) settle(seq, 'error'); else settle(seq, r.corrupt ? 'corrupt' : 'ok', r.tasks) },
    () => settle(seq, 'error'),
  )
}

export function subscribeRemoteTasks(l: () => void): () => void {
  listeners.add(l)
  if (listeners.size === 1) {
    const api = typeof window === 'undefined' ? undefined : window.api?.cloudTasks
    // 推送是全部任务视图：同样是一次权威结果（账本读坏时主进程不推，状态留在 corrupt 就不会被空列表冲掉）
    off = api?.onChange((tasks) => { const seq = ++readSeq; settle(seq, snap.status === 'corrupt' && !tasks.length ? 'corrupt' : 'ok', tasks) }) ?? null
    requestRemoteTaskRead()
  }
  return () => {
    listeners.delete(l)
    if (!listeners.size) { off?.(); off = null; readSeq++; snap = { tasks: new Map(), status: 'loading', doneSeq: snap.doneSeq } }
  }
}

export const remoteTaskSnapshot = (): RemoteTaskSnapshot => snap
export const remoteTaskReadSeq = (): number => readSeq

/** 这张卡（挂上时序号 since）眼里的账本 */
export function ledgerStateFor(s: RemoteTaskSnapshot, taskId: string, since: number): LedgerState {
  if (s.tasks.has(taskId)) return 'ok'
  if (s.doneSeq <= since) return 'loading'
  return s.status
}

/** 一条子任务（账本里的）+ 这张卡眼里的账本状态；挂上时缺这条就重读一次 */
export function useRemoteTask(taskId: string): { task: RemoteTask | undefined; ledger: LedgerState } {
  const s = useSyncExternalStore(subscribeRemoteTasks, () => snap, () => EMPTY)
  const [since] = useState(() => readSeq)
  const has = s.tasks.has(taskId)
  useEffect(() => { if (!has) requestRemoteTaskRead(since) }, [taskId, has, since])
  return { task: s.tasks.get(taskId), ledger: ledgerStateFor(s, taskId, since) }
}

// ── 「运行中」列表与灵动岛（Task 9）用：全部在跑的子任务 ────────────────
// 同一份缓存、同一路订阅（不另起订阅）。派生数组按 tasks 引用缓存：upsertTasks 内容没变返回原引用，这里就也返回原数组，不触发重渲染。
const NO_TASKS: readonly RemoteTask[] = []
let runningOf: { from: ReadonlyMap<string, RemoteTask>; list: readonly RemoteTask[] } = { from: EMPTY.tasks, list: NO_TASKS }
function runningNow(): readonly RemoteTask[] {
  if (runningOf.from !== snap.tasks) {
    const list = [...snap.tasks.values()].filter(isRunningRemoteTask)
    const same = list.length === runningOf.list.length && list.every((t, i) => t === runningOf.list[i])
    runningOf = { from: snap.tasks, list: same ? runningOf.list : list.length ? list : NO_TASKS }
  }
  return runningOf.list
}
/** 全部在跑（starting / running、没丢弃）的远程子任务；行怎么排、归哪个项目见 remoteRunning.ts */
export function useRunningRemoteTasks(): readonly RemoteTask[] {
  return useSyncExternalStore(subscribeRemoteTasks, runningNow, () => NO_TASKS)
}
