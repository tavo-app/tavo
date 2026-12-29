import type { When } from '../../shared/schedule.ts'

export interface RemindTask {
  id: string
  name: string
  state: 'draft' | 'active' | 'paused' | 'broken'
  when: When
  tz: string
  nextAt: number | null
  last: { at: number; kind: 'ran' | 'skipped'; outcome?: string; reason?: string } | null
  running: boolean
  /** 是不是助理建的（createdBy 有值） */
  byAi: boolean
}
type Done = { ok: true } | { ok: false; code?: string }
export interface RemindDeps {
  /** 任务表；引擎没起来 = null */
  tasks(): RemindTask[] | null
  enable(id: string): Done
  pause(id: string): Done
  drop(id: string): Done
  setWhen(id: string, when: When): Done
  /** 任务变了：通知电脑上的定时任务面板 / 助理对话刷新 */
  changed(): void
}
export interface AsstRemindRes { code: number; body: unknown }
export const REMIND_ACTIONS: readonly string[] = ['asstReminders', 'asstReminderAct']

const ID_RE = /^[a-z0-9]{4,16}$/
const MAX_IDS = 20
const asObj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {})
const bad: AsstRemindRes = { code: 400, body: { error: 'bad-args' } }
const err = (code: number, error: string): AsstRemindRes => ({ code, body: { error } })

/** 手机给的 when 只认四种形状，多余字段一律丢（校验本身还会在 validateTask 里再过一遍） */
function whenOf(v: unknown): When | null {
  const o = asObj(v)
  const s = (k: string): string | null => (typeof o[k] === 'string' && (o[k] as string).length <= 20 ? (o[k] as string) : null)
  const days = (): number[] | null => (Array.isArray(o.days) && o.days.length <= 7 && o.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) ? (o.days as number[]) : null)
  switch (o.kind) {
    case 'once': { const at = s('at'); return at ? { kind: 'once', at } : null }
    case 'daily': { const at = s('at'); if (!at) return null; const d = o.days === undefined ? undefined : days(); return d === null ? null : { kind: 'daily', at, ...(d ? { days: d } : {}) } }
    case 'weekly': { const at = s('at'); const d = days(); return at && d ? { kind: 'weekly', at, days: d } : null }
    case 'interval': { const every = s('every'); return every ? { kind: 'interval', every } : null }
    default: return null
  }
}

export async function handleAsstRemind(action: string, rawArgs: unknown, deps: RemindDeps): Promise<AsstRemindRes> {
  if (!REMIND_ACTIONS.includes(action)) return bad
  const args = asObj(rawArgs)
  const tasks = deps.tasks()
  if (!tasks) return err(503, 'not-ready')

  if (action === 'asstReminders') {
    const ids = args.ids
    if (!Array.isArray(ids) || ids.length > MAX_IDS || !ids.every((x) => typeof x === 'string' && ID_RE.test(x))) return bad
    const items: unknown[] = []
    const gone: string[] = []
    for (const id of ids as string[]) {
      const t = tasks.find((x) => x.id === id && x.byAi)
      if (!t) { gone.push(id); continue }
      items.push({ id: t.id, name: t.name, state: t.state, when: t.when, tz: t.tz, nextAt: t.nextAt, running: t.running, last: t.last })
    }
    return { code: 200, body: { data: { items, gone } } }
  }

  const id = args.id
  if (typeof id !== 'string' || !ID_RE.test(id)) return bad
  const op = args.op
  if (op !== 'enable' && op !== 'pause' && op !== 'drop' && op !== 'setWhen') return bad
  const when = op === 'setWhen' ? whenOf(args.when) : null
  if (op === 'setWhen' && !when) return bad
  const t = tasks.find((x) => x.id === id)
  if (!t) return err(404, 'gone')
  if (!t.byAi) return err(403, 'not-assistant')
  if (t.running) return err(409, 'running')

  let r: Done
  if (op === 'enable') {
    if (t.state !== 'draft' && t.state !== 'paused') return err(409, 'state')
    r = deps.enable(id)
  } else if (op === 'pause') {
    if (t.state !== 'active') return err(409, 'state')
    r = deps.pause(id)
  } else if (op === 'drop') {
    if (t.state === 'active') return err(409, 'state')
    r = deps.drop(id)
  } else {
    r = deps.setWhen(id, when as When)
  }
  if (!r.ok) return err(r.code === 'invalid' ? 422 : 409, r.code === 'invalid' ? 'invalid' : 'refused')
  deps.changed()
  return { code: 200, body: { data: { ok: true } } }
}
