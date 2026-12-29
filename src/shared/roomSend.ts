import type { HostScopeStamp } from './roomAgent.ts'
/** Human IPC only. No replacement body, target, authorization or model tool. */
export type HostTaskSelection = { kind: 'brief' | 'delivery' | 'comments'; commentIds?: string[] }
export type SendTargetStamp = HostScopeStamp & { configVersion: string; sessionId?: string; sessionEpoch?: number }
export type RoomSendPhase = 'preview' | 'queued' | 'dispatching' | 'handed-off' | 'unknown' | 'not-sent' | 'cancelled' | 'stale'
export interface RoomSendState { ok: true; intentId: string; phase: RoomSendPhase; sessionId?: string }
export interface RoomSendPreview extends RoomSendState { phase: 'preview'; text: string; targetLabel: string; scopeLabel: string; expiresAt: number; willQueue: boolean }
export function isHostTaskSelection(x: unknown): x is HostTaskSelection {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false
  const s = x as HostTaskSelection
  if (Object.keys(s).some(k => k !== 'kind' && k !== 'commentIds')) return false
  if (s.kind === 'brief' || s.kind === 'delivery') return s.commentIds === undefined
  return s.kind === 'comments' && Array.isArray(s.commentIds) && s.commentIds.length > 0 && s.commentIds.length <= 10 && new Set(s.commentIds).size === s.commentIds.length && s.commentIds.every(id => typeof id === 'string' && id.length > 0 && id.length <= 200)
}

/** Complete quoted user envelope, including timeline/plan additions. Refuse; never clip. */
export const ROOM_SEND_MAX_CODEPOINTS = 8000
export const ROOM_SEND_MAX_UTF16 = 16384
export function roomSendTextFits(text: string): boolean {
  return text.length <= ROOM_SEND_MAX_UTF16 && Array.from(text).length <= ROOM_SEND_MAX_CODEPOINTS
}
