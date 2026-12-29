import type { ChatEvent, ChatToolInfo } from '../../shared/agentChat.ts'
import type { SessionRoomIdentity, RoomRefusal } from '../../shared/roomAgent.ts'
import type { ReviewDraftEvent } from '../../shared/roomReviewDraft.ts'
import type { ReviewDraftChange } from './reviewDrafts.ts'
export function reviewDraftEvent(change: ReviewDraftChange): ReviewDraftEvent {
  return 'draft' in change
    ? { k: 'room.review-draft.show', revision: change.revision, draft: change.draft, ...(change.evictedId ? { evictedId: change.evictedId } : {}) }
    : { k: 'room.review-draft.status', revision: change.revision, draftId: change.draftId, status: change.status }
}
/** Identity is the actual MCP server mapping, never an exec label or untrusted result. */
function roomTaskTool(tool?: ChatToolInfo): boolean {
  if (!tool) return false
  return ['room_task_read', 'room_review_draft'].some(name =>
    tool.name === `mcp__eas-term__${name}` && (!tool.server || tool.server === 'eas-term')
    || tool.server === 'eas-term' && tool.name === name)
}
export function roomPrivateEvent(event: ChatEvent, exposed: boolean): ChatEvent {
  if ((event.k === 'exec.start' || event.k === 'exec.done') && (roomTaskTool(event.tool) || exposed && !event.tool?.name)) return { ...event, roomTaskPrivate: true }
  return event
}
const sameIdentity = (a: SessionRoomIdentity | null, b: SessionRoomIdentity): boolean => !!a && a.sessionId === b.sessionId && a.sessionEpoch === b.sessionEpoch && a.senderId === b.senderId && a.agentLeafId === b.agentLeafId && a.agentNodeId === b.agentNodeId
/** Preserve the original private result permit. No cloning or reauthorization through a
 * newly resolved scope: a late A result cannot be authorized by current valid B. */
export async function readWithRoomExposure<T extends { ok: boolean }>(deps: {
  identity(): SessionRoomIdentity | null; read(): Promise<T>
  check(result: T): { ok: true } | RoomRefusal; mark(identity: SessionRoomIdentity): void
}): Promise<T | RoomRefusal> {
  const identity = deps.identity()
  const result = await deps.read()
  if (!result.ok) return result
  const gate = deps.check(result)
  if (!gate.ok) return gate
  if (!identity || !sameIdentity(deps.identity(), identity)) return { ok: false, error: 'stale' }
  deps.mark(identity)
  return result
}
