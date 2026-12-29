import { useCallback, useSyncExternalStore } from 'react'
import type { BotIdentity } from '../../../../shared/projectBot'
import { pngSource } from './portraitData'
// One metadata request/subscription per visible project, not one open() (runs + brief) per list row.
type Bucket = { items: Map<string, BotIdentity>; subs: Set<() => void>; seq: number; off: () => void }
const buckets = new Map<string, Bucket>()
function subscribe(pid: string, cb: () => void) {
  let group = buckets.get(pid)
  if (!group) {
    const b: Bucket = { items: new Map(), subs: new Set(), seq: 0, off: () => {} }
    group = b
    buckets.set(pid, b)
    const load = () => {
      const n = ++b.seq
      void window.api.projectBots
        .list(pid)
        .then((r) => {
          if (!r.ok || buckets.get(pid) !== b || b.seq !== n) return
          b.items = new Map(r.value.map((x) => [x.id, x]))
          for (const f of b.subs) f()
        })
        .catch(() => {})
    }
    b.off = window.api.projectBots.onProfileChanged((k) => {
      if (k.projectId === pid) load()
    })
    load()
    // Subscribe after creation too: a project list may already have mounted for a different Bot.
    const wake = (e: Event) => {
      if ((e as CustomEvent<string>).detail === pid) load()
    }
    window.addEventListener('eas-bot-created', wake)
    const off = b.off
    b.off = () => {
      off()
      window.removeEventListener('eas-bot-created', wake)
    }
  }
  const b = group
  b.subs.add(cb)
  return () => {
    b.subs.delete(cb)
    if (!b.subs.size) {
      b.off()
      buckets.delete(pid)
    }
  }
}
export function useRowIdentity(pid: string, id: string) {
  return useSyncExternalStore(
    useCallback((f) => subscribe(pid, f), [pid]),
    useCallback(() => buckets.get(pid)?.items.get(id), [pid, id])
  )
}
const imgs = new Map<string, Promise<string | undefined>>()
export function readSavedPicture(projectId: string, id: string, version: string) {
  const k = JSON.stringify([projectId, id, version]),
    cached = imgs.get(k)
  if (cached) return cached
  const p = window.api.projectBots
    .avatar({ projectId, botId: id })
    .then((r) => (r.ok && r.value ? pngSource(r.value) : undefined))
    .catch(() => undefined)
  if (imgs.size >= 48) imgs.delete(imgs.keys().next().value!)
  imgs.set(k, p)
  void p.then((u) => {
    if (!u && imgs.get(k) === p) imgs.delete(k)
  })
  return p
}
