// A read-only projection of the existing roster and protocol log. No scan of project files,
// session control, permission changes or inference from a bare, recycled ac-N.
import * as fs from 'node:fs/promises'
import path from 'node:path'
import { parseRoster } from '../../shared/teamRoster.ts'
import {
  directionOk,
  parseEnvelope,
  newTask,
  nextTaskState,
  taskBrief,
  TEAM_USER,
  type TeamEnvelope,
  type TeamTask
} from '../../shared/teamProtocol.ts'
import {
  dispatchOf,
  validOrigin,
  type ArchivedBatch,
  type CrewReceipt,
  type CrewTalk,
  type DispatchOrigin,
  type DispatchRecord
} from '../../shared/shelfCrew.ts'

const cache = new Map<string, { stamp: string; value: Awaited<ReturnType<typeof readRecords>> }>()
async function fixed(root: string, name: string, cap: number) {
  const f = path.join(root, '.plans', name)
  try {
    const st = await fs.lstat(f)
    if (!st.isFile() || st.size > cap || (await fs.realpath(f)) !== f) return null
    return { f, stamp: [st.ino, st.size, st.mtimeMs, st.ctimeMs].join(':') }
  } catch {
    return null
  }
}
/** 一条账 → 关系图上的一次来往。接单和进度不算：成员详情里已经有进度，写进来只会把交接淹掉 */
function talkOf(m: TeamEnvelope, n: number): CrewTalk | null {
  if (m.type === 'ack' || m.type === 'progress') return null
  const p = m.payload as Record<string, unknown>
  const text = [p.summary, p.question, p.reason, p.change, p.note, p.task].find((x) => typeof x === 'string') as string | undefined
  return { type: m.type, at: m.ts, n, by: m.from === TEAM_USER ? 'user' : m.from === m.task ? 'member' : 'lead', ...(text ? { text: text.slice(0, 400) } : {}) }
}
async function readRecords(r: string | undefined, l: string | undefined) {
  const roster = parseRoster(r ? await fs.readFile(r, 'utf8') : null)
  const tasks = new Map<string, TeamTask>(),
    history = new Map<string, CrewReceipt>()
  let n = 0
  for (const line of l ? (await fs.readFile(l, 'utf8')).split('\n') : []) {
    n++
    if (!line.trim()) continue
    try {
      const m = parseEnvelope(JSON.parse(line))
      if (!m || !directionOk(m)) continue
      const previous = tasks.get(m.task)
      // ac-N can be recycled. A new, host-recorded assignment starts a new generation.
      const task = m.type === 'assign' ? newTask(m.task, m.parent, m.ts) : previous
      // 认代靠 assign 与递增的 seq，**不核上级**：Bot 的对话关掉后由下一次会话接手，后半程的账记在新上级名下（可能换过不止一次）
      if (!task || m.seq <= task.lastSeq) continue
      const next = nextTaskState(task, m)
      if (next.error) continue
      tasks.set(m.task, next.task)
      if (next.task.batchId && next.task.role) {
        const batchId = next.task.batchId,
          role = next.task.role
        const key = JSON.stringify([batchId, role]), had = m.type === 'assign' ? [] : (history.get(key)?.spans ?? [])
        const spans = had.at(-1)?.state === next.task.state ? had : [...had, { state: next.task.state, at: m.ts }].slice(-60)
        const told = m.type === 'assign' ? [] : (history.get(key)?.talk ?? []), said = talkOf(m, n)
        history.set(key, { batchId, role, ...taskBrief(next.task), spans, talk: said ? [...told, said].slice(-60) : told })
      }
    } catch {
      /* ignore a malformed/partial line */
    }
  }
  return { roster, history }
}
/** 对话记录里的那份是派的那一刻写死的，花名册才跟着走：等谁、起了没有、谁接着派的以花名册为准 */
function current(saved: ArchivedBatch | undefined, live: DispatchRecord): ArchivedBatch {
  if (!saved) return { ...live, round: 0 }
  return {
    ...saved,
    ...(live.via ? { via: live.via } : {}),
    agents: saved.agents.map((a) => {
      const now = live.agents.find((x) => x.role === a.role)
      if (!now) return a
      const { pending: _stale, ...rest } = a
      return {
        ...rest,
        ...(now.after ? { after: now.after } : {}),
        ...(now.pending ? { pending: true } : {}),
        ...(now.dropped ? { dropped: true } : {}),
        ...(now.worktree ? { worktree: now.worktree } : {}),
        ...(now.branch ? { branch: now.branch } : {}),
        ...(now.cli ? { cli: now.cli } : {}),
        ...(now.model ? { model: now.model } : {})
      }
    })
  }
}
export async function scopedArchive(root: string, origin: DispatchOrigin, archived: ArchivedBatch[]) {
  const [r, l] = await Promise.all([
    fixed(root, 'team.json', 2_000_000),
    fixed(root, 'messages.jsonl', 8_000_000)
  ])
  const stamp = JSON.stringify([r?.stamp, l?.stamp])
  let hit = cache.get(root)
  if (!hit || hit.stamp !== stamp) {
    hit = { stamp, value: await readRecords(r?.f, l?.f) }
    cache.set(root, hit)
    if (cache.size > 4) cache.delete(cache.keys().next().value!)
  }
  const mine = new Map(archived.map((b) => [b.id, b]))
  for (const rb of hit.value.roster.batches) {
    if (!validOrigin(rb.origin)) continue
    if (rb.origin.moduleId !== origin.moduleId || rb.origin.historyKey !== origin.historyKey) {
      mine.delete(rb.id)
      continue
    }
    const b = dispatchOf(rb)
    if (b) mine.set(b.id, current(mine.get(b.id), b))
  }
  // 成员自己往下派的没有 origin，记着是谁名下的：那位在这段对话派的批次里，就跟着一起带出来
  for (const rb of hit.value.roster.batches) {
    const b = rb.origin ? null : dispatchOf(rb)
    if (b?.under && mine.has(b.under.batchId) && !mine.has(b.id)) mine.set(b.id, { ...b, round: 0 })
  }
  const batches = [...mine.values()].sort((a, b) => b.at - a.at)
  const receipts: CrewReceipt[] = []
  for (const b of batches)
    for (const a of b.agents) {
      const r = hit.value.history.get(JSON.stringify([b.id, a.role]))
      if (r) receipts.push(r)
    }
  return { batches, receipts }
}
