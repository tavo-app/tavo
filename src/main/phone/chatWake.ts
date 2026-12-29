// An invalidation hint, never a transcript or a delivery acknowledgement. No per-token work on unwatched chats.
import { randomUUID } from 'node:crypto'

type Result = 'changed' | 'idle' | 'closed' | 'limited'
type Finish = (r: Result) => void
type Slot = { epoch: string; seq: number; used: number; pending?: ReturnType<typeof setTimeout>; listeners: Set<Finish> }
export function createChatWake({ waitMs = 2200, batchMs = 120, perDevice = 2, total = 8, capacity = 128 } = {}) {
  const slots = new Map<string, Slot>(), devices = new Map<string, Set<Finish>>()
  let count = 0
  const value = (s: Slot) => s.epoch + ':' + s.seq
  function remove(id: string, s: Slot) {
    if (s.pending) clearTimeout(s.pending)
    slots.delete(id)
  }
  function cursor(id: string): string {
    let s = slots.get(id)
    if (!s) {
      if (slots.size >= capacity) {
        // Insertion order is LRU. Waiting slots are pinned (production capacity > total).
        for (const [key, item] of slots) if (!item.listeners.size) { remove(key, item); break }
        if (slots.size >= capacity) return ''
      }
      s = { epoch: randomUUID(), seq: 0, used: 0, listeners: new Set() }
    }
    slots.delete(id); slots.set(id, s); s.used = performance.now()
    return value(s)
  }
  function touch(id: string) {
    const s = slots.get(id)
    if (!s || s.pending) return
    if (!s.listeners.size && performance.now() - s.used > 15_000) { remove(id, s); return }
    s.pending = setTimeout(() => {
      s.pending = undefined; s.seq++
      for (const done of s.listeners) done('changed')
    }, batchMs)
  }
  function wait(device: string, id: string, since: string, signal?: AbortSignal): Promise<Result> {
    if (signal?.aborted) return Promise.resolve('closed')
    const s = slots.get(id)
    if (!s || value(s) !== since) return Promise.resolve('changed')
    const ds = devices.get(device) ?? new Set<Finish>()
    if (ds.size >= perDevice || count >= total) return Promise.resolve('limited')
    s.used = performance.now(); devices.set(device, ds)
    return new Promise(resolve => {
      const abort = () => finish('closed')
      const finish: Finish = r => {
        if (!ds.delete(finish)) return
        count--; if (!ds.size) devices.delete(device)
        s.listeners.delete(finish); signal?.removeEventListener('abort', abort); clearTimeout(timer); resolve(r)
      }
      const timer = setTimeout(() => finish('idle'), waitMs)
      count++; ds.add(finish); s.listeners.add(finish); signal?.addEventListener('abort', abort, {once: true})
    })
  }
  function revoke(d: string) { for (const done of devices.get(d) ?? []) done('closed') }
  function clear() { for (const d of devices.keys()) revoke(d); for (const [id, s] of slots) remove(id, s) }
  function owns(id: string, prior: string): boolean {
    const s = slots.get(id)
    if (!s || !prior.startsWith(s.epoch + ':')) return false
    const seq = prior.slice(s.epoch.length + 1)
    return /^\d{1,16}$/.test(seq) && Number(seq) <= s.seq
  }
  return { cursor, owns, touch, wait, revoke, clear }
}
export const phoneChatWake = createChatWake()
