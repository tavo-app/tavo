// 「这段助理对话读过外部内容」的标记表，按助理对话的存档名（assistantChatKey）落盘。
// 为什么要落盘 + 按存档名：原来是内存里一个按会话 id 的 Set，进程一退出就清（session.ts 的 exit 处）——Codex 每轮一个进程，
// 第二轮起 memory_note 不再进待审；重启后 --resume 也是新会话 id。存档名跨进程、跨重启不变，「新对话」= 新存档名所以自然干净，
// 从历史接回旧的一段则继续带着标记（设计 M8）。
// 纯 fs、不引 electron，node --test 直接跑。
import fs from 'node:fs'
import path from 'node:path'

export interface ExternalFlags {
  has(chatKey: string): boolean
  mark(chatKey: string): void
  /** 删对话时清掉它的键（助理 asst- 存档名 / Bot 的 bot:<项目>:<Bot>:<对话>）。没有这个键不写盘 */
  forget(chatKey: string): void
}

/** 每条约 30 字节，5000 条也就 150KB；上限只为防无限增长，放得够大才不会把很久以前读过网页的对话挤出去（审查 I3） */
const DEFAULT_MAX = 5000

interface Table { keys: Record<string, number>; brokenAt?: number }

/** 存档名里带着创建时间：`asst-<base36 毫秒><6 位随机>`（assistantConv.ts newAssistantChatKey）。认不出的一律当「很早以前」 */
function createdBefore(key: string, at: number): boolean {
  const m = /^asst-([0-9a-z]+)[0-9a-z]{6}$/.exec(key)
  const t = m ? parseInt(m[1], 36) : NaN
  return !Number.isFinite(t) || t <= at
}

function parse(raw: string): Table | null {
  try {
    const v = JSON.parse(raw) as { v?: unknown; keys?: unknown; brokenAt?: unknown } | null
    if (!v || v.v !== 1 || !v.keys || typeof v.keys !== 'object' || Array.isArray(v.keys)) return null
    const out: Record<string, number> = {}
    for (const [k, t] of Object.entries(v.keys)) {
      if (typeof t !== 'number' || !Number.isFinite(t)) return null
      out[k] = t
    }
    if (v.brokenAt !== undefined && (typeof v.brokenAt !== 'number' || !Number.isFinite(v.brokenAt))) return null
    return { keys: out, ...(typeof v.brokenAt === 'number' ? { brokenAt: v.brokenAt } : {}) }
  } catch { return null }
}

export function createExternalFlags(opts: { file: string; now?: () => number; max?: number }): ExternalFlags {
  const now = opts.now ?? Date.now
  const max = opts.max ?? DEFAULT_MAX
  let table: Table | null = null
  /** 文件损坏的那个进程：连新对话也一律当读过——宁可让用户多确认几次，也不能静默放行 */
  let corruptHere = false
  /** 文件在但读不出来（权限 / IO 错误，不是不存在）：这个进程里一律当读过，且绝不写它，免得把还完好的内容覆盖掉（审查 I2） */
  let unreadable = false

  const load = (): Table => {
    if (table) return table
    let raw: string
    try { raw = fs.readFileSync(opts.file, 'utf8') } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') return (table = { keys: {} })
      unreadable = true
      return (table = { keys: {} })
    }
    const parsed = parse(raw)
    if (parsed) return (table = parsed)
    // 损坏：挪到 .bad，从空表开始，但把「损坏发生的时刻」写进新文件——之后无论重启几次，
    // 这一刻之前创建的对话都当读过，这一刻之后新开的才是干净的（审查 I1）
    corruptHere = true
    try { fs.renameSync(opts.file, opts.file + '.bad') } catch { /* 挪不动就留着，下个进程再试 */ }
    table = { keys: {}, brokenAt: now() }
    persist(table)
    return table
  }

  const persist = (t: Table): void => {
    try {
      fs.mkdirSync(path.dirname(opts.file), { recursive: true })
      const tmp = `${opts.file}.tmp-${process.pid}`
      fs.writeFileSync(tmp, JSON.stringify({ v: 1, keys: t.keys, ...(t.brokenAt !== undefined ? { brokenAt: t.brokenAt } : {}) }))
      fs.renameSync(tmp, opts.file)
    } catch (e) {
      console.warn('[assistant] 外部内容标记没能写盘（这个进程里仍然记得）：', e instanceof Error ? e.message : e)
    }
  }

  return {
    has(chatKey) {
      const t = load()
      if (corruptHere || unreadable) return true
      if (Object.hasOwn(t.keys, chatKey)) return true
      return t.brokenAt !== undefined && createdBefore(chatKey, t.brokenAt)
    },
    mark(chatKey) {
      const t = load()
      if (Object.hasOwn(t.keys, chatKey)) return
      const entries = Object.entries({ ...t.keys, [chatKey]: now() }).sort((a, b) => b[1] - a[1]).slice(0, max)
      const next: Record<string, number> = {}
      for (const [key, ts] of entries) next[key] = ts
      table = { keys: next, ...(t.brokenAt !== undefined ? { brokenAt: t.brokenAt } : {}) }
      if (!unreadable) persist(table)
    },
    forget(chatKey) {
      const t = load()
      if (!Object.hasOwn(t.keys, chatKey)) return
      const next = { ...t.keys }
      delete next[chatKey]
      table = { keys: next, ...(t.brokenAt !== undefined ? { brokenAt: t.brokenAt } : {}) }
      if (!unreadable) persist(table)
    }
  }
}
