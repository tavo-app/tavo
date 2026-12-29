import type { ChatEvent } from '../../../../shared/agentChat.ts'
import { isReviewDraftEvent, isReviewDraftRevision, reviewDraftEventNeedsRefresh, type ReviewDraftSnapshot } from '../../../../shared/roomReviewDraft.ts'
import type { RoomRefusal } from '../../../../shared/roomAgent.ts'
/** One attach lifetime, established BEFORE synchronous preload replay. No render SID closure,
 * messages, timers or queue interactions. At most one read-only refresh is in flight. */
export function attachRoomReviewDrafts(deps: {
  sessionId: string; isCurrent(): boolean
  subscribe(sid: string, onEvent: (event: ChatEvent) => void): () => void
  onEvent(event: ChatEvent): void
  snapshot(): ReviewDraftSnapshot | undefined
  apply(snapshot: ReviewDraftSnapshot): void
  list(sid: string): Promise<ReviewDraftSnapshot | RoomRefusal>
}): () => void {
  let active = true, subscribed = false, pending = false, demanded = 0, demandEpoch = 0, unknownEpoch = 0
  const current = () => active && deps.isCurrent()
  const refresh = (): void => {
    if (!current() || !subscribed || pending) return
    const targetEpoch = demandEpoch
    const targetUnknown = unknownEpoch
    pending = true
    void deps.list(deps.sessionId).then(snapshot => {
      if (current() && 'drafts' in snapshot) deps.apply(snapshot)
    }).catch(() => { /* Keep the last complete local projection; never send a model retry. */ }).finally(() => {
      pending = false
      // A request begun before a later gap may be stale. One fresh request covers that
      // demand; a refusal/lagging fresh reply must not create an infinite refresh loop.
      if (current() && demandEpoch > targetEpoch && (unknownEpoch > targetUnknown || (deps.snapshot()?.revision ?? 0) < demanded)) refresh()
    })
  }
  const unsubscribe = deps.subscribe(deps.sessionId, event => {
    if (!current()) return
    const gap = isReviewDraftEvent(event) && reviewDraftEventNeedsRefresh(deps.snapshot(), event)
    if (gap && isReviewDraftEvent(event)) {
      demandEpoch++
      if (isReviewDraftRevision(event.revision) && event.revision > 0) demanded = Math.max(demanded, event.revision)
      else unknownEpoch = demandEpoch
    }
    deps.onEvent(event)
    if (gap) refresh()
  })
  subscribed = true
  refresh()
  return () => { active = false; unsubscribe() }
}
