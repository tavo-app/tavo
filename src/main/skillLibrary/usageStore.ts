// 用量表的内存累计 + 防抖落盘 + 节流通知。文件 IO、定时器、时钟都注入，所以防抖 / 节流 / 坏文件这些容易写错的规则能单测。
// 只存名字 / 次数 / 时间（见 usage.ts）。写盘失败不抛：用量统计绝不能影响会话。
import { applyUse, emptyUsage, sanitizeUsage, type UsageData } from './usage.ts'

export const SAVE_DEBOUNCE_MS = 2000
export const NOTIFY_THROTTLE_MS = 500

export function createUsageStore(
  io: { read(): string | null; write(text: string): void },
  opts: { now(): number; schedule(fn: () => void, ms: number): () => void; onChange?(): void }
): {
  snapshot(): UsageData
  record(u: { projectId: string | null; name: string; approx: boolean; at: number }): void
  clear(): void
  flush(): void
} {
  let data: UsageData
  try {
    const text = io.read()
    data = sanitizeUsage(text ? JSON.parse(text) : null, opts.now())
  } catch {
    data = emptyUsage(opts.now())
  }
  let dirty = false
  let cancelSave: (() => void) | null = null
  let cancelNotify: (() => void) | null = null

  const save = (): void => {
    if (cancelSave) { cancelSave(); cancelSave = null }
    if (!dirty) return
    dirty = false
    try { io.write(JSON.stringify(data)) } catch (e) { console.warn('[skillUsage] 写盘失败（不影响会话）', e) }
  }
  const changed = (): void => {
    dirty = true
    if (!cancelSave) cancelSave = opts.schedule(() => { cancelSave = null; save() }, SAVE_DEBOUNCE_MS)
    if (!cancelNotify) cancelNotify = opts.schedule(() => { cancelNotify = null; opts.onChange?.() }, NOTIFY_THROTTLE_MS)
  }

  return {
    snapshot: () => data,
    record(u) {
      const next = applyUse(data, u)
      if (next === data) return
      data = next
      changed()
    },
    clear() {
      data = emptyUsage(opts.now())
      dirty = true
      save()
      if (!cancelNotify) cancelNotify = opts.schedule(() => { cancelNotify = null; opts.onChange?.() }, NOTIFY_THROTTLE_MS)
    },
    flush: save
  }
}
