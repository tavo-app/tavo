import { showReviewDraftIntent } from '../teamspace/tasks/reviewDraftAdoption.ts'
import { useEffect, useRef, useState } from 'react'
import type { ReviewDraftSnapshot, ReviewDraftView } from '../../../../shared/roomReviewDraft.ts'
import { useT } from '../../i18n'
import { Notice } from '../../ui/Notice'
import { Tag } from '../../ui/Tag'
import { focusTeamCard } from '../teamspace/cards/cardFocus.ts'
/** Local, display-only shelf: no Turn, generic card, composer, focus or queue dependency. */
export function RoomReviewDraftShelf({ snapshot, captureCurrent }: { snapshot?: ReviewDraftSnapshot; captureCurrent(): () => boolean }): JSX.Element | null {
  const tr = useT()
  if (!snapshot?.drafts.length) return null
  return <details className="ac-review-shelf chat-card is-quiet is-compact" data-room-review-draft="">
    <summary>{tr('teamTasks.reviewShelf.title', { n: snapshot.drafts.length })}</summary>
    <p className="ac-review-local">{tr('teamTasks.reviewShelf.local')}</p>
    {snapshot.drafts.map(draft => <Draft key={draft.draftId} draft={draft} captureCurrent={captureCurrent} />)}
  </details>
}
function Draft({ draft, captureCurrent }: { draft: ReviewDraftView; captureCurrent(): () => boolean }): JSX.Element {
  const tr = useT()
  const live = useRef(false), inFlight = useRef(false)
  const latest = useRef({ draft, captureCurrent }); latest.current = { draft, captureCurrent }
  const actionEpoch = useRef(0)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => { live.current = true; return () => { live.current = false; actionEpoch.current++ } }, [])
  async function act(index?: number | 'open'): Promise<void> {
    const ownerCurrent = captureCurrent()
    if (inFlight.current || !live.current || !ownerCurrent()) return
    const epoch = ++actionEpoch.current
    // Never consult a new/latest attach callback to authorize an old human action.
    const current = () => live.current && actionEpoch.current === epoch && ownerCurrent() && (index === undefined || latest.current.draft.status === 'ready')
    inFlight.current = true; setPending(true); setFailed(false)
    try {
      const result = index === undefined
        ? await window.api.room.reviewDraftAction(draft.draftId, 'discard')
        : index === 'open' ? await window.api.room.reviewDraftAction(draft.draftId, 'open')
        : await window.api.room.reviewDraftEvidence(draft.draftId, index)
      if (!current()) return
      if (!result.ok) { setFailed(true); return }
      if ('openIntent' in result && result.openIntent) showReviewDraftIntent(result.openIntent, current)
      if ('cardTarget' in result && result.cardTarget) {
        const focused = await focusTeamCard(result.cardTarget.spaceId, result.cardTarget.cardId, current)
        if (current() && focused !== 'ok') setFailed(true)
      }
    } catch { if (current()) setFailed(true) }
    finally { if (live.current && actionEpoch.current === epoch) { inFlight.current = false; setPending(false) } }
  }
  return <section className="ac-review-draft" aria-label={tr('teamTasks.reviewShelf.draft')}>
    <div className="ac-review-tags">
      <Tag tier="terminal" tone="neutral" glyph="ring0" label={tr('teamTasks.reviewShelf.unchanged')} />
      <span>{tr(`teamTasks.reviewShelf.${draft.verdict}`)}</span>
      {draft.status !== 'ready' && <span>{tr(`teamTasks.reviewShelf.${draft.status}`)}</span>}
    </div>
    <p>{draft.summary}</p>
    {draft.changes?.length ? <ul>{draft.changes.map((text, i) => <li key={i}>{text}</li>)}</ul> : null}
    {draft.rejectReason && <p>{draft.rejectReason}</p>}
    {draft.truncated && <Notice tone="warn">{tr('teamTasks.reviewShelf.incomplete')}</Notice>}
    {draft.newActivity && <Notice tone="info">{tr('teamTasks.reviewShelf.newActivity')}</Notice>}
    {failed && <Notice tone="error">{tr('teamTasks.reviewShelf.failed')}</Notice>}
    <div className="ac-review-actions">
      <button type="button" className="ui-btn ui-btn--sm" disabled={pending || draft.status !== 'ready'} onClick={() => void act('open')}>{tr('teamTasks.reviewShelf.open')}</button>
      {(draft.evidenceRefs ?? []).map((_, index) => <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" key={index} disabled={pending || draft.status !== 'ready'} onClick={() => void act(index)}>{tr('teamTasks.reviewShelf.evidence', { n: index + 1 })}</button>)}
      <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" disabled={pending} onClick={() => void act()}>{tr('teamTasks.reviewShelf.discard')}</button>
    </div>
  </section>
}
