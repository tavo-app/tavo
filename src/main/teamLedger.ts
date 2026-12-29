// 团队消息账本（`<项目>/.plans/messages.jsonl`）：上下游协议的唯一落盘处（协作面板 P2，计划 T20）。
//
// · **只经主进程写**，全部同步读写 —— 主进程单线程，同步追加天然串行，不会两条消息交错成半行
// · 一行一个信封（shared/teamProtocol.ts）；按 id 去重，重发不会执行两次；读取时坏行跳过
// · 内存里按项目缓存「重建出来的任务状态」，第一次用到时从文件 replay —— app 重启、
//   编排者上下文被压缩后，状态都还在
// · 非法转移（没交付就验收、结束了还发进度）**不落账**，原因回给发消息的一方，让它改了再发
//
// 投递（把交付送进上级会话）不在这里：这里只记账、算状态，并通知订阅者（session.ts 的收件箱）。

import fs from 'node:fs'
import path from 'node:path'
import { directionOk, isNewAssignment, newTask, nextTaskState, parseEnvelope, parsePayload, type TeamEnvelope, type TeamMsgType, type TeamTask } from '../shared/teamProtocol.ts'

interface ProjectLedger {
  file: string
  tasks: Map<string, TeamTask>
  seen: Set<string>
  /** 最近的消息，按任务留最后几条（详情里的「最近消息」） */
  recent: Map<string, TeamEnvelope[]>
}

const RECENT_PER_TASK = 10
const ledgers = new Map<string, ProjectLedger>()
type Listener = (projectPath: string, env: TeamEnvelope, task: TeamTask) => void
const listeners = new Set<Listener>()

export function ledgerFileOf(projectPath: string): string {
  return path.join(projectPath, '.plans', 'messages.jsonl')
}

/** prev = 落这条之前的任务。会话号重启后会被新成员用上（isNewAssignment）：那时旧成员的消息不能留在新成员的「最近消息」里 */
function remember(l: ProjectLedger, env: TeamEnvelope, prev: TeamTask): void {
  const list = isNewAssignment(prev, env) ? [] : l.recent.get(env.task) ?? []
  list.push(env)
  if (list.length > RECENT_PER_TASK) list.shift()
  l.recent.set(env.task, list)
}

function load(projectPath: string): ProjectLedger {
  const key = path.resolve(projectPath)
  const hit = ledgers.get(key)
  if (hit) return hit
  const l: ProjectLedger = { file: ledgerFileOf(key), tasks: new Map(), seen: new Set(), recent: new Map() }
  let raw = ''
  try { raw = fs.readFileSync(l.file, 'utf8') } catch { /* 还没有账本 */ }
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    let env: TeamEnvelope | null = null
    try { env = parseEnvelope(JSON.parse(line)) } catch { env = null }
    if (!env || l.seen.has(env.id)) continue
    l.seen.add(env.id)
    const prev = l.tasks.get(env.task) ?? newTask(env.task, env.parent, env.ts)
    l.tasks.set(env.task, nextTaskState(prev, env).task)
    remember(l, env, prev)
  }
  ledgers.set(key, l)
  return l
}

export interface TeamMessageDraft {
  /** 不给就由宿主生成；同一个 id 再发会被当成重发（去重） */
  id?: string
  task: string
  parent: string
  from: string
  to: string
  type: TeamMsgType
  payload: unknown
}

export type PostResult = { ok: true; env: TeamEnvelope; task: TeamTask; duplicate?: boolean } | { ok: false; error: string }

let counter = 0

/** 记一条消息：校验 → 算状态 → 追加一行 → 通知订阅者。**失败不落账** */
export function postTeamMessage(projectPath: string, d: TeamMessageDraft, now = Date.now()): PostResult {
  const l = load(projectPath)
  if (d.id && l.seen.has(d.id)) {
    const task = l.tasks.get(d.task)
    const env = l.recent.get(d.task)?.find((e) => e.id === d.id)
    if (task && env) return { ok: true, env, task, duplicate: true }
  }
  if (!directionOk(d)) return { ok: false, error: '消息只能在上下级之间直接传：下行由上级发给成员，上行由成员发给上级' }
  const p = parsePayload(d.type, d.payload)
  if (!p.ok) return p
  const prev = l.tasks.get(d.task) ?? newTask(d.task, d.parent, now)
  const env: TeamEnvelope = {
    id: d.id ?? `tm-${now.toString(36)}-${(++counter).toString(36)}`,
    task: d.task, parent: d.parent, from: d.from, to: d.to, type: d.type,
    seq: prev.lastSeq + 1, ts: now, payload: p.payload
  }
  const next = nextTaskState(prev, env)
  if (next.error) return { ok: false, error: next.error }
  try {
    fs.mkdirSync(path.dirname(l.file), { recursive: true })
    fs.appendFileSync(l.file, `${JSON.stringify(env)}\n`)
  } catch (e) {
    // 落不了盘照样更新内存：协作照常进行，只是重启后这条状态丢了。记日志，不挡路
    console.error('[team] 消息账本写入失败', e)
  }
  l.seen.add(env.id)
  l.tasks.set(env.task, next.task)
  remember(l, env, prev)
  for (const fn of listeners) {
    try { fn(path.resolve(projectPath), env, next.task) } catch (e) { console.error('[team] 账本订阅者出错', e) }
  }
  return { ok: true, env, task: next.task }
}

export function teamTaskOf(projectPath: string, task: string): TeamTask | undefined {
  return load(projectPath).tasks.get(task)
}

export function teamTasksOf(projectPath: string): TeamTask[] {
  return [...load(projectPath).tasks.values()]
}

export function recentTeamMessages(projectPath: string, task: string): TeamEnvelope[] {
  return [...(load(projectPath).recent.get(task) ?? [])]
}

/** 这个项目账本里最近的 N 条（编排日志与泳道，P3 T33）。读文件尾，坏行跳过；只读 */
export function ledgerTail(projectPath: string, limit = 200): TeamEnvelope[] {
  let raw = ''
  try { raw = fs.readFileSync(ledgerFileOf(path.resolve(projectPath)), 'utf8') } catch { return [] }
  const lines = raw.split('\n').filter((l) => l.trim())
  const out: TeamEnvelope[] = []
  for (const line of lines.slice(-Math.max(1, Math.min(limit, 1000)))) {
    try { const env = parseEnvelope(JSON.parse(line)); if (env) out.push(env) } catch { /* 坏行跳过 */ }
  }
  return out
}

export function onTeamMessage(fn: Listener): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** 测试用：丢掉内存缓存，下次从文件重建 */
export function _resetLedgerCache(): void {
  ledgers.clear()
}
