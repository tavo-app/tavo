import type { DispatchOrigin, DispatchRecord } from '../../../../shared/shelfCrew'
type Listener = (origin: DispatchOrigin, batch: DispatchRecord) => void
const questions = new Map<string, { origin: DispatchOrigin; seq: number }>()
export function linkDispatchQuestion(sid: string, origin: DispatchOrigin, seq: number): () => void {
  const q = { origin, seq }
  questions.set(sid, q)
  return () => {
    if (questions.get(sid) === q) questions.delete(sid)
  }
}
export function dispatchQuestion(sid: string, origin: DispatchOrigin): number | undefined {
  const q = questions.get(sid)
  return q?.origin.moduleId === origin.moduleId && q.origin.historyKey === origin.historyKey
    ? q.seq
    : undefined
}
const bySession = new Map<string, Set<Listener>>()
export function listenDispatch(sid: string, fn: Listener): () => void {
  const set = bySession.get(sid) ?? new Set<Listener>()
  set.add(fn)
  bySession.set(sid, set)
  return () => {
    set.delete(fn)
    if (!set.size) bySession.delete(sid)
  }
}
export function emitDispatch(sid: string, origin: DispatchOrigin, batch: DispatchRecord): void {
  window.api.agentChat.noteDispatch(sid, origin, batch)
  bySession.get(sid)?.forEach((fn) => fn(origin, batch))
}
