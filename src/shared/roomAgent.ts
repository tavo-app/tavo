// Host/main-only room authority data. No task bodies, credentials or paths cross this protocol.
export type PaneRef = { agentLeafId: string; agentNodeId?: string }
export type SessionRoomIdentity = PaneRef & { sessionId: string; sessionEpoch: number; senderId: number }
export type ScopeBinding = { kind: 'work' | 'review'; spaceId: string; taskId: string }
export type ScopeSelection = PaneRef & ScopeBinding
export type HostScopeStamp = ScopeSelection & { senderId: number; paneEpoch: number; scopeGeneration: number; roomGeneration: number; localActor: string }
export type ScopeStamp = HostScopeStamp & SessionRoomIdentity
export type RoomRefusal = { ok: false; error: 'not-managed' | 'no-scope' | 'ambiguous' | 'stale' | 'forbidden' | 'offline' | 'not-found' | 'too-large' | 'bad-input' }
export type ResolvedHostScope = { ok: true; stamp: HostScopeStamp }
export type ResolvedScope = { ok: true; stamp: ScopeStamp }
export type ScopeChange = { leafId: string; requestId: string | null; scopeGeneration: number; stamp: HostScopeStamp | null }
export type ScopeResult = ResolvedHostScope | RoomRefusal
export type PaneScopeFacts = PaneRef & { kind: 'agent'; sessionId?: string; bindings: ScopeBinding[] }
export type PaneScopeQuery = PaneRef & { nonce: string; paneEpoch: number; scopeGeneration: number }
export type PaneScopeReply = PaneScopeQuery & { facts: PaneScopeFacts | null }
const id = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 200 && !/[\u0000-\u001f]/.test(x)
export function isPaneRef(x: unknown): x is PaneRef {
  if (!x || typeof x !== 'object') return false
  const p = x as PaneRef
  return id(p.agentLeafId) && (p.agentNodeId === undefined || id(p.agentNodeId))
}
export function isScopeBinding(x: unknown): x is ScopeBinding {
  if (!x || typeof x !== 'object') return false
  const b = x as ScopeBinding
  return (b.kind === 'work' || b.kind === 'review') && id(b.spaceId) && id(b.taskId)
}
export function isScopeSelection(x: unknown): x is ScopeSelection { return isPaneRef(x) && isScopeBinding(x) }
export function samePane(a: PaneRef, b: PaneRef): boolean { return a.agentLeafId === b.agentLeafId && a.agentNodeId === b.agentNodeId }
export function sameBinding(a: ScopeBinding, b: ScopeBinding): boolean { return a.kind === b.kind && a.spaceId === b.spaceId && a.taskId === b.taskId }
export function isPaneScopeFacts(x: unknown): x is PaneScopeFacts {
  if (!isPaneRef(x)) return false
  const f = x as PaneScopeFacts & { owner?: unknown }
  return f.kind === 'agent' && f.owner === undefined && (f.sessionId === undefined || id(f.sessionId)) && Array.isArray(f.bindings) && f.bindings.length <= 2000 && f.bindings.every(isScopeBinding)
}

// Explicit tool-result whitelist. Never extend Task or spread a room/task object into it.
export type BoundTaskRef = { kind: 'link'; url: string } | { kind: 'card'; cardId: string }
export interface BoundTaskProject { kind: 'git'; name: string; remote: string; branch?: string; cardId?: string }
export interface BoundTaskGit { branch?: string; commit?: string }
export type BoundTaskAnchor =
  | { kind: 'whole' }
  | { kind: 'item'; target: 'entry'; entry: string }
  | { kind: 'item'; target: 'brief-ref' | 'delivery-ref'; index: number; round?: number; gone?: true }
  | { kind: 'text'; field: 'brief' | 'delivery'; start: number; end: number; hash: string; quote: string; round?: number; hidden?: true; gone?: true }
export interface BoundTaskComment {
  id: string; by: string; byName: string; at: number; text: string
  ask?: boolean; round?: number; editedAt?: number; withdrawn?: boolean; redacted?: boolean
  anchor?: BoundTaskAnchor
  confirm?: { need: string[]; by: Array<{ id: string; name: string; at: number }>; waived?: string[] }
  via?: 'agent'; batch?: { id: string; n: number; i: number }
}
export interface BoundTaskDelivery { summary: string; refs: BoundTaskRef[]; at: number; by: string; round: number; redacted?: boolean; git?: BoundTaskGit }
export interface BoundTaskBase {
  id: string; title: string; brief: string | null; briefRedacted?: boolean; due?: string
  refs: BoundTaskRef[]; project?: BoundTaskProject
  state: 'todo' | 'doing' | 'review' | 'done' | 'closed'; round: number
  assigner: string; assignerName: string; assignee: string; assigneeName: string
  delivery?: BoundTaskDelivery
}
export interface BoundTaskView extends BoundTaskBase { comments: BoundTaskComment[]; rev: number }
export type BoundTaskReadResult = { ok: true; task: BoundTaskView; readReceipt: string; truncated: boolean; omittedComments: number; asOfRev: number } | RoomRefusal
