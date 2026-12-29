import type { TrustedContext } from './agentScope.ts'
import type { BoundTaskReadResult, ResolvedScope, ScopeStamp, RoomRefusal } from '../../shared/roomAgent.ts'
import type { ReviewDraftResult } from '../../shared/roomReviewDraft.ts'
export const roomAgentToolNames = ['room_task_read', 'room_review_draft'] as const
type ToolResult = BoundTaskReadResult | ReviewDraftResult
/** MAIN-only decision/permit; never a tool/catalog payload. Bound to the original scope. */
export type RoomToolDecision = { ok: true; name: 'room_task_read' | 'room_review_draft'; stamp: ScopeStamp } | RoomRefusal
interface RoomAgentToolDeps {
  resolveRoomScope(ctx: TrustedContext, purpose: 'read'): Promise<ResolvedScope | RoomRefusal>
  checkRoomScope(scope: ScopeStamp): { ok: true } | RoomRefusal
  readBoundTask(ctx: TrustedContext): Promise<BoundTaskReadResult>
  resolveReviewDraftScope(ctx: TrustedContext): Promise<ResolvedScope | RoomRefusal>
  checkReviewDraftScope(scope: ScopeStamp): { ok: true } | RoomRefusal
  createLocalReviewDraft(ctx: TrustedContext, input: unknown): Promise<ReviewDraftResult>
  checkResult(result: ToolResult): { ok: true } | RoomRefusal
}
/** One registry for catalog/cached-name calls; every async consumer must recheck the
 * original main decision/result permit synchronously, never authorize old A using new B. */
export function createRoomAgentTools(deps: RoomAgentToolDeps) {
  const results = new WeakMap<object, RoomToolDecision>()
  function checkRoomAgentDecision(d: RoomToolDecision): { ok: true } | RoomRefusal {
    if (!d.ok) return d
    return d.name === 'room_review_draft' ? deps.checkReviewDraftScope(d.stamp) : deps.checkRoomScope(d.stamp)
  }
  async function roomAgentToolDecision(name: string, ctx: TrustedContext): Promise<RoomToolDecision> {
    if (name !== 'room_task_read' && name !== 'room_review_draft') return { ok: false, error: 'forbidden' }
    if (!ctx) return { ok: false, error: 'not-managed' }
    const s = await (name === 'room_review_draft' ? deps.resolveReviewDraftScope(ctx) : deps.resolveRoomScope(ctx, 'read'))
    if (!s.ok) return s
    const d: RoomToolDecision = { ok: true, name, stamp: s.stamp }
    const gate = checkRoomAgentDecision(d); return gate.ok ? d : gate
  }
  async function roomAgentToolVisible(name: string, ctx: TrustedContext): Promise<boolean> {
    return checkRoomAgentDecision(await roomAgentToolDecision(name, ctx)).ok
  }
  function checkRoomAgentToolResult(result: ToolResult): { ok: true } | RoomRefusal {
    if (!result.ok) return result
    const d = results.get(result)
    if (!d) return { ok: false, error: 'stale' }
    const gate = checkRoomAgentDecision(d)
    return gate.ok ? deps.checkResult(result) : gate
  }
  async function callRoomAgentTool(name: string, args: unknown, ctx: TrustedContext): Promise<ToolResult> {
    const d = await roomAgentToolDecision(name, ctx)
    const gate = checkRoomAgentDecision(d); if (!gate.ok) return gate
    if (name === 'room_task_read' && (!args || typeof args !== 'object' || Array.isArray(args) || Reflect.ownKeys(args).length !== 0)) return { ok: false, error: 'bad-input' }
    const result = await (name === 'room_review_draft' ? deps.createLocalReviewDraft(ctx, args) : deps.readBoundTask(ctx))
    if (!result.ok) return result
    results.set(result, d)
    const final = checkRoomAgentToolResult(result); return final.ok ? result : final
  }
  return { roomAgentToolVisible, roomAgentToolDecision, checkRoomAgentDecision, callRoomAgentTool, checkRoomAgentToolResult }
}
