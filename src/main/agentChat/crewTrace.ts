// 协作成员「每一步做了什么、花了多久」的记录（执行时间线，2026-12-22）。
//
// 数据来源只有一个：主进程按会话跑的那份归约器（chatView.ts）。成员没有自己的对话窗格，渲染层手里没有它的过程。
// 每轮结束存一份到 userData/crew-traces/<批次>.json，重启应用后时间线还看得到。
//
// **认人只认「批次 + 角色」，不认会话号**：ac-N 每次启动从 1 数，拿它去取会认到别人名下。取活着的会话时也要先核对它就是这一批的这个角色。
// 存的只有动作、对象和时刻（execTrace.ts 的 TraceStep），没有参数、输出、正文。
import fs from 'node:fs'
import path from 'node:path'
import type { ChatView } from '../../shared/chatReduce.ts'
import { traceStep, type TraceStep, type WaitSpan } from '../../shared/execTrace.ts'
import type { CrewTrace, CrewTraceRef } from '../../shared/crewTimeline.ts'

export const TRACE_STEPS_MAX = 400
const FILES_MAX = 200
const BATCH = /^[\w-]{1,100}$/
interface Meta { batchId: string; role: string }
export interface CrewTraceDeps {
  dir: () => string
  /** 会话号 → 它此刻的身份；不是协作成员、已经没了 → undefined */
  metaOf: (sessionId: string) => Meta | undefined
  view: (sessionId: string) => ChatView | null
  write: (dir: string, name: string, value: unknown) => void
}

const keyOf = (s: TraceStep): string => s.id + '@' + s.at // 有的 agent 每次重开条目号从头数，单看号会把两次的并成一条
export function mergeTrace(a: CrewTrace, b: CrewTrace): CrewTrace {
  const steps = new Map(a.steps.map((s) => [keyOf(s), s]))
  for (const s of b.steps) steps.set(keyOf(s), s)
  const waits = new Map(a.waits.map((w) => [w.id + '@' + w.at, w]))
  for (const w of b.waits) waits.set(w.id + '@' + w.at, w)
  return {
    steps: [...steps.values()].sort((x, y) => x.at - y.at).slice(-TRACE_STEPS_MAX),
    waits: [...waits.values()].sort((x, y) => x.at - y.at).slice(-100)
  }
}
export function traceOfView(view: ChatView | null): CrewTrace {
  const steps: TraceStep[] = [], waits: WaitSpan[] = []
  for (const t of view?.turns ?? []) {
    for (const e of t.execs) { const s = traceStep(e); if (s) steps.push(s) }
    if (t.waits) waits.push(...t.waits.map((w) => ({ ...w })))
  }
  return mergeTrace({ steps: [], waits: [] }, { steps, waits })
}
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
function cleanTrace(v: unknown): CrewTrace {
  if (!obj(v)) return { steps: [], waits: [] }
  const list = (x: unknown): Record<string, unknown>[] => (Array.isArray(x) ? x.filter(obj) : [])
  return {
    // 存盘的都已经过去：还写着在跑的是上次没收尾的，不能让它一直转
    steps: list(v.steps).filter((s) => typeof s.id === 'string' && typeof s.act === 'string' && typeof s.target === 'string' && num(s.at))
      .map((s) => (s.state === 'ok' ? s : { ...s, state: 'failed' }) as unknown as TraceStep),
    waits: list(v.waits).filter((w) => typeof w.id === 'string' && num(w.at)) as unknown as WaitSpan[]
  }
}

export function createCrewTraceStore(d: CrewTraceDeps) {
  /** 这次启动里见过的成员会话是谁：会话停掉时先从表里删、再来收尾，那时已经查不到身份 */
  const seen = new Map<string, Meta>()
  function read(batchId: string): Record<string, CrewTrace> {
    if (!BATCH.test(batchId)) return {}
    try {
      const raw: unknown = JSON.parse(fs.readFileSync(path.join(d.dir(), batchId + '.json'), 'utf8'))
      return obj(raw) && obj(raw.roles) ? Object.fromEntries(Object.entries(raw.roles).map(([r, t]) => [r, cleanTrace(t)])) : {}
    } catch { return {} }
  }
  function prune(): void {
    const dir = d.dir(), all = fs.readdirSync(dir).filter((f) => f.endsWith('.json'))
    if (all.length <= FILES_MAX) return
    const aged = all.map((f) => ({ f, at: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.at - a.at)
    for (const { f } of aged.slice(FILES_MAX)) fs.unlinkSync(path.join(dir, f))
  }
  return {
    /** 归约器那边的时机：开始一轮（记身份）、一轮结束（存）、会话收掉（存最后一次）。出错只记日志，不影响对话 */
    mark(sessionId: string, at: 'start' | 'done' | 'drop'): void {
      try {
        const meta = d.metaOf(sessionId) ?? (at === 'drop' ? seen.get(sessionId) : undefined)
        if (!meta || !BATCH.test(meta.batchId)) return
        if (at === 'drop') seen.delete(sessionId)
        else seen.set(sessionId, { batchId: meta.batchId, role: meta.role })
        if (at === 'start') return
        const now = traceOfView(d.view(sessionId))
        if (!now.steps.length) return
        const roles = read(meta.batchId)
        const had = Object.hasOwn(roles, meta.role) ? roles[meta.role] : { steps: [], waits: [] }
        d.write(d.dir(), meta.batchId + '.json', { v: 1, roles: { ...roles, [meta.role]: mergeTrace(had, now) } })
        if (at === 'done') prune()
      } catch (err) { console.error('[crewTrace] 协作过程没存下来（时间线会缺这一段，不影响对话）', err) }
    },
    /** 按给的顺序回。存下来的打底，活着的会话盖在上面 */
    get(refs: readonly CrewTraceRef[]): CrewTrace[] {
      const files = new Map<string, Record<string, CrewTrace>>()
      return refs.map(({ batchId, role, sid }) => {
        if (!files.has(batchId)) files.set(batchId, read(batchId))
        const saved = files.get(batchId)!, base = Object.hasOwn(saved, role) ? saved[role] : { steps: [], waits: [] }
        const m = sid ? d.metaOf(sid) : undefined
        return m && m.batchId === batchId && m.role === role ? mergeTrace(base, traceOfView(d.view(sid!))) : base
      })
    }
  }
}
export type CrewTraceStore = ReturnType<typeof createCrewTraceStore>

/** IPC 参数清洗：最多 40 位 */
export function parseTraceRefs(v: unknown): CrewTraceRef[] {
  return (Array.isArray(v) ? v : []).filter(obj).slice(0, 40)
    .map((r) => ({ batchId: typeof r.batchId === 'string' ? r.batchId : '', role: typeof r.role === 'string' ? r.role : '', ...(typeof r.sid === 'string' ? { sid: r.sid } : {}) }))
}
