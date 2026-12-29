import type { RoomSendState } from '../../../../../shared/roomSend.ts'
import { isImeComposing, type EnterKeyLike } from '../../../ui/imeEnter.ts'
import { isKeyRepeatActivation, okIntent } from '../teamConfirmModel.ts'

export function roomSendIntent(e: EnterKeyLike & { repeat: boolean; detail: number; sinceOpenMs: number; busy: boolean; owned: boolean }): 'send' | 'cancel' | null {
  if (!e.owned || e.busy || isImeComposing(e) || isKeyRepeatActivation(e)) return null
  if (e.key === 'Escape') return 'cancel'
  if ((e.key === 'click' || e.key === 'Enter' || e.key === ' ') && okIntent(e.detail, e.sinceOpenMs)) return 'send' // ime-allow: guarded button activation
  return null
}
const rank = { preview: 0, queued: 1, dispatching: 2, 'handed-off': 3, unknown: 3, 'not-sent': 3, cancelled: 3, stale: 3 }
export function mergeRoomSendState(current: RoomSendState, next: RoomSendState): RoomSendState {
  if (next.intentId !== current.intentId) return current
  // A lost IPC reply is local uncertainty, not evidence that a later owner-scoped read is unknowable.
  if (current.phase === 'unknown' && ['handed-off', 'not-sent', 'cancelled', 'stale'].includes(next.phase)) return next
  if (rank[current.phase] === 3 || rank[next.phase] < rank[current.phase]) return current
  return next
}
