// Local-only annotation drafts, shared lifecycle with task form attempts; never auto-submit.
import type { TaskMsg, WireAnchor } from '../../../../../shared/roomTasks.ts'
import { checkComment, clearDraft, draftKey, getDraft, setDraft } from './taskFormModel.ts'
let revision = 0
const listeners = new Set<() => void>()
export const subscribeAnnotationDrafts = (fn: () => void): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
export const annotationDraftRevision = (): number => revision
const changed = (): void => { revision++; for (const fn of listeners) fn() }
export type AnnotationDraft = { id: string; text: string; anchor?: WireAnchor }
export const draftsKey = (spaceId: string, taskId: string): string => draftKey(spaceId, `annotations:${taskId}`)
export const annotationDrafts = (key: string): readonly AnnotationDraft[] => getDraft<readonly AnnotationDraft[]>(key) ?? []
export function addAnnotationDraft(key: string, draft: AnnotationDraft): boolean {
  const old = annotationDrafts(key)
  if (old.length >= 10 || old.some(d => d.id === draft.id) || checkComment(draft.text)) return false
  setDraft(key, [...old, { ...draft, ...(draft.anchor ? { anchor: { ...draft.anchor } } : {}) }])
  changed()
  return true
}
export function removeAnnotationDraft(key: string, id: string): void { setDraft(key, annotationDrafts(key).filter(d => d.id !== id)); changed() }
export const clearAnnotationDrafts = (key: string): void => { clearDraft(key); changed() }
/** A successful request only owns the draft snapshot it sent, not later additions. */
export function clearSubmittedAnnotationDrafts(key: string, submitted: readonly AnnotationDraft[]): void {
  const ids = new Set(submitted.map(d => d.id))
  const remaining = annotationDrafts(key).filter(d => !ids.has(d.id))
  if (remaining.length) setDraft(key, remaining)
  else clearDraft(key)
  changed()
}
export function buildAnnotationBatch(taskId: string, drafts: readonly AnnotationDraft[], id: string, caps: number): TaskMsg {
  if (caps < 3) throw Error('v3-unsupported')
  if (drafts.length < 1 || drafts.length > 10 || drafts.some(d => checkComment(d.text))) throw Error('bad-input')
  return { id, type: 'comment-batch', task: taskId, payload: { items: drafts.map(d => ({ text: d.text, ...(d.anchor && d.anchor.kind !== 'whole' ? { anchor: d.anchor } : {}) })) } }
}
