// One explicit human click => one atomic batch. Failure retains every local draft.
import { useState, useSyncExternalStore } from 'react'
import { useT } from '../../../i18n.ts'
import { Notice } from '../../../ui/Notice'
import { annotationDrafts, annotationDraftRevision, subscribeAnnotationDrafts, buildAnnotationBatch, clearSubmittedAnnotationDrafts, draftsKey, removeAnnotationDraft } from './annotationDrafts.ts'
import { useTaskAction, errorParams } from './taskOps.ts'
import { errorKey } from './tasksModel.ts'
export function AnnotationBatch({ spaceId, taskId, caps, writable, version }: { spaceId: string; taskId: string; caps: number; writable: boolean; version: number }): JSX.Element | null {
  const t = useT(), key = draftsKey(spaceId, taskId)
  const [, refresh] = useState(0)
  useSyncExternalStore(subscribeAnnotationDrafts, annotationDraftRevision, annotationDraftRevision)
  const act = useTaskAction(spaceId, key), drafts = annotationDrafts(key)
  void version // parent draft-add re-renders this exact task key
  if (!drafts.length) return null
  return <section className="tk-metadata" data-tk-annotation-drafts>
    <h4 className="tk-h4">{t('teamTasks.v3.draftCount', { n: drafts.length })}</h4>
    <Notice tone="muted">{t('teamTasks.v3.draftHint')}</Notice>
    {caps < 3 && <Notice tone="warn" data-tk-v3-unsupported>{t('teamTasks.v3.unsupported')}</Notice>}
    <ol className="tk-annotation-list">{drafts.map((d, i) => <li key={d.id} data-tk-annotation-item={i}>
      <textarea className="ui-input tk-ta" rows={2} readOnly value={d.text} aria-label={t('teamTasks.v3.draftItem', { n: i + 1 })} />
      <span className="tk-hint">{t(d.anchor && d.anchor.kind !== 'whole' ? 'teamTasks.v3.anchored' : 'teamTasks.v3.whole')}</span>
      <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" disabled={act.busy} data-tk-annotation-remove={i} onClick={() => { removeAnnotationDraft(key, d.id); act.clearError(); refresh(v => v + 1) }}>{t('teamTasks.v3.removeDraft')}</button>
    </li>)}</ol>
    {act.error && <Notice tone="error" data-tk-batch-error data-tk-batch-index={act.errorIndex ?? undefined}>{act.errorIndex !== null ? t('teamTasks.v3.batchFail', { n: act.errorIndex + 1 }) + ' ' : ''}{t(errorKey(act.error), errorParams(act.error))}</Notice>}
    <button type="button" className="ui-btn ui-btn--sm" data-tk-annotation-submit disabled={act.busy || !writable || caps < 3} onClick={() => {
      if (act.busy || !writable || caps < 3) return
      void act.run(id => buildAnnotationBatch(taskId, drafts, id, caps), () => { clearSubmittedAnnotationDrafts(key, drafts); refresh(v => v + 1) })
    }}>{t('teamTasks.v3.submitDrafts', { n: drafts.length })}</button>
  </section>
}
