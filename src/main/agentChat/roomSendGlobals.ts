/** Main-only global configuration revocation. No target enumeration or send authority. */
let generation = 0
const listeners = new Set<() => void>()
export const sendGlobalsGeneration = (): number => generation
export function onSendGlobalsInvalidated(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener) } }
export function invalidateSendGlobals(): void { generation++; for (const listener of listeners) { try { listener() } catch { console.warn('[room-send] global revocation observer failed') } } }

// A renderer-local preference write must remain fenced across both IPC trips.
// Tokens only revoke authority, are never persisted, and belong to the actual sender.
import { randomUUID } from 'node:crypto'
const pending = new Map<string, number>()
const completed = new Map<string, number>()
export const sendGlobalsPending = (): boolean => pending.size > 0
export function beginSendGlobalsEdit(senderId: number): { ok: true; token: string } | { ok: false; error: 'stale' } {
  if (pending.size >= 64) return { ok: false, error: 'stale' }
  const token = randomUUID()
  pending.set(token, senderId)
  invalidateSendGlobals()
  return { ok: true, token }
}
export function finishSendGlobalsEdit(senderId: number, token: string): { ok: true } | { ok: false; error: 'stale' } {
  if (completed.get(token) === senderId) return { ok: true }
  if (pending.get(token) !== senderId) return { ok: false, error: 'stale' }
  pending.delete(token); completed.set(token, senderId)
  while (completed.size > 128) completed.delete(completed.keys().next().value!)
  invalidateSendGlobals()
  return { ok: true }
}
export function dropSendGlobalsEdits(senderId?: number): void {
  let changed = false
  for (const [token, owner] of pending) if (senderId === undefined || owner === senderId) { pending.delete(token); changed = true }
  for (const [token, owner] of completed) if (senderId === undefined || owner === senderId) completed.delete(token)
  if (changed) invalidateSendGlobals()
}
