// 定时任务的权威状态与纯变换（零 electron / fs）。落盘见 store.ts。
//
// 「谁能改什么」是这里的安全重点：
//   · AI（schedule_* 工具）只能走 addDraft / updateTask，结果永远是 draft（敏感字段变了也退回 draft）；
//   · 启用 / 暂停 / 恢复 / 删除只由人在界面里触发，调用方是主进程的 IPC，不是工具；
//   · defHash 覆盖「任务字段 + 提示词」，外部改了镜像文件（task.json / prompt.md）hash 对不上就暂停待确认。

import crypto from 'node:crypto'
import { validateTask, type ScheduleTask } from '../../shared/schedule.ts'
import { emptyLedger, resetFailStreak, type LedgerEntry, type ScheduleLedger } from './plan.ts'

export interface ScheduleStateFile {
  version: 1
  tasks: ScheduleTask[]
  ledger: ScheduleLedger
}
export const emptyState = (): ScheduleStateFile => ({ version: 1, tasks: [], ledger: emptyLedger() })

/** 改了这些字段，已启用的任务必须退回 draft，等人重新确认 */
const SENSITIVE: (keyof ScheduleTask)[] = ['when', 'tz', 'cli', 'model', 'effort', 'perm', 'network', 'limits', 'prompt', 'catchUp']

export function hashOf(task: ScheduleTask): string {
  const { id, name, when, tz, catchUp, cli, model, effort, perm, network, limits, notify, prompt } = task
  return 'sha256:' + crypto.createHash('sha256').update(JSON.stringify({ id, name, when, tz, catchUp, cli, model, effort, perm, network, limits, notify, prompt })).digest('hex')
}

const find = (s: ScheduleStateFile, id: string): ScheduleTask | undefined => s.tasks.find((t) => t.id === id)
const replace = (s: ScheduleStateFile, t: ScheduleTask): ScheduleStateFile => ({ ...s, tasks: s.tasks.map((x) => (x.id === t.id ? t : x)) })

/** AI 建草稿：只收 validateTask 产出的 draft；id 冲突直接拒绝 */
export function addDraft(s: ScheduleStateFile, task: ScheduleTask): ScheduleStateFile {
  if (task.state !== 'draft') throw new Error('只能新增 draft')
  if (find(s, task.id)) throw new Error('任务 id 已存在')
  if (s.tasks.length >= 200) throw new Error('任务数量已达上限（200）')
  return { ...s, tasks: [...s.tasks, task] }
}

export type StateResult = { ok: true; state: ScheduleStateFile; task: ScheduleTask } | { ok: false; error: string }

/** 人点「启用」：draft / paused / broken → active；记 enabledAt（启用之前的时刻不补）；interval 在此钉死 anchor */
export function enableTask(s: ScheduleStateFile, id: string, now: number): StateResult {
  const t = find(s, id)
  if (!t) return { ok: false, error: '找不到任务' }
  if (t.state === 'active') return { ok: true, state: s, task: t }
  const when = t.when.kind === 'interval' && t.when.anchor === undefined ? { ...t.when, anchor: now } : t.when
  const next: ScheduleTask = { ...t, when, state: 'active', enabledAt: now }
  const ledger = t.state === 'broken' ? resetFailStreak(s.ledger, id) : s.ledger
  return { ok: true, state: { ...replace(s, next), ledger }, task: next }
}

/** 人点「助手简报」开关：只改这一个标记，不改状态、不影响 hash（它不进镜像、不算敏感字段）。只由主进程 IPC 调，工具面没有 */
export function setBrief(s: ScheduleStateFile, id: string, on: boolean): StateResult {
  const t = find(s, id)
  if (!t) return { ok: false, error: '找不到任务' } // i18n-allow: 内部错误，调用方走词典
  const { brief: _old, ...rest } = t
  void _old
  const next: ScheduleTask = on ? { ...rest, brief: true } : rest
  return { ok: true, state: replace(s, next), task: next }
}

export function pauseTask(s: ScheduleStateFile, id: string): StateResult {
  const t = find(s, id)
  if (!t) return { ok: false, error: '找不到任务' }
  if (t.state !== 'active') return { ok: true, state: s, task: t }
  const next: ScheduleTask = { ...t, state: 'paused' }
  return { ok: true, state: replace(s, next), task: next }
}

/** 熔断：连续失败达到线 → broken（主进程在 planTick 返回 broke 后调） */
export function markBroken(s: ScheduleStateFile, id: string): ScheduleStateFile {
  const t = find(s, id)
  return t && t.state === 'active' ? replace(s, { ...t, state: 'broken' }) : s
}

export function removeTask(s: ScheduleStateFile, id: string): { state: ScheduleStateFile; removed?: ScheduleTask } {
  const t = find(s, id)
  if (!t) return { state: s }
  const done: Record<string, LedgerEntry> = {}
  for (const [k, v] of Object.entries(s.ledger.done)) if (!k.startsWith(id + '@')) done[k] = v
  const failStreak = { ...s.ledger.failStreak }
  delete failStreak[id]
  return { state: { ...s, tasks: s.tasks.filter((x) => x.id !== id), ledger: { done, failStreak } }, removed: t }
}

/** AI 改任务：用 validateTask 校验过的新定义覆盖；敏感字段变了 → 退回 draft、清 enabledAt（要人重新启用） */
export function updateTask(s: ScheduleStateFile, id: string, validated: ScheduleTask): StateResult {
  const old = find(s, id)
  if (!old) return { ok: false, error: '找不到任务' }
  const sensitiveChanged = SENSITIVE.some((k) => JSON.stringify(old[k]) !== JSON.stringify(validated[k]))
  // brief 一律取旧值（人点的开关）：就算调用方塞进来的 validated 带了 brief 也不认（纵深防御，validateTask 本来就不产出它）
  const { brief: _ignored, ...validatedRest } = validated
  void _ignored
  const next: ScheduleTask = {
    ...validatedRest,
    id: old.id,
    createdAt: old.createdAt,
    ...(old.createdBy ? { createdBy: old.createdBy } : {}),
    // brief 是用户在界面里点的开关，AI 的更新不碰它（validated 里没有这个字段，这里把原值带过来）
    ...(old.brief === true ? { brief: true as const } : {}),
    state: sensitiveChanged ? 'draft' : old.state,
    ...(sensitiveChanged || old.enabledAt === undefined ? {} : { enabledAt: old.enabledAt })
  }
  return { ok: true, state: replace(s, next), task: next }
}

// ───────────────────────── 读盘校验 ─────────────────────────

const ID_RE = /^[a-z0-9]{4,16}$/
const STATES = new Set(['draft', 'active', 'paused', 'broken'])

/** 磁盘上的内容不可信（可能被手改）：结构不对就整体报错，由调用方决定怎么处理（不自动启用任何任务） */
export function parseState(raw: unknown): ScheduleStateFile {
  const r = raw as Partial<ScheduleStateFile> | null
  if (!r || r.version !== 1 || !Array.isArray(r.tasks) || r.tasks.length > 200) throw new Error('结构不对')
  const tasks: ScheduleTask[] = []
  for (const t of r.tasks) {
    const id = (t as ScheduleTask)?.id
    if (typeof id !== 'string' || !ID_RE.test(id) || !STATES.has((t as ScheduleTask).state)) throw new Error('任务记录不合法')
    // now=0：once 是否已过期不在读盘时判断（那是调度的事）
    const v = validateTask(t, { id, now: 0, defaultTz: (t as ScheduleTask).tz })
    if (!v.ok) throw new Error('任务记录不合法：' + v.errors.join('；'))
    const rawT = t as ScheduleTask
    const createdAt = Number.isFinite(rawT.createdAt) ? rawT.createdAt : 0
    const enabledAt = Number.isFinite(rawT.enabledAt) ? rawT.enabledAt : undefined
    const when = v.task.when.kind === 'interval' && rawT.when.kind === 'interval' && typeof rawT.when.anchor === 'number' ? { ...v.task.when, anchor: rawT.when.anchor } : v.task.when
    tasks.push({ ...v.task, when, state: rawT.state, createdAt, ...(enabledAt !== undefined ? { enabledAt } : {}), ...(rawT.createdBy ? { createdBy: rawT.createdBy } : {}), ...(rawT.brief === true ? { brief: true as const } : {}) })
  }
  const done: Record<string, LedgerEntry> = {}
  const rl = r.ledger as Partial<ScheduleLedger> | undefined
  const entries = Object.entries(rl?.done ?? {})
  if (entries.length > 20_000) throw new Error('台账过大')
  for (const [k, v] of entries) {
    if (!/^[a-z0-9]{4,16}@\d+$/.test(k) || !v || (v.kind !== 'ran' && v.kind !== 'skipped') || !Number.isFinite(v.at)) throw new Error('台账不合法')
    done[k] = v
  }
  const failStreak: Record<string, number> = {}
  for (const [k, v] of Object.entries(rl?.failStreak ?? {})) {
    if (!ID_RE.test(k) || !Number.isInteger(v) || v < 0 || v > 1000) throw new Error('台账不合法')
    failStreak[k] = v
  }
  return { version: 1, tasks, ledger: { done, failStreak } }
}
