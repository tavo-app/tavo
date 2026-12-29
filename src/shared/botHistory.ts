// Display-only archive. An ID, path label or hash here cannot authorize a read or a dispatch.
import type { BotRelayCodeReceipt, BotRelayCodeScope, BotRelayPhase, NativeBatchPhase } from './botRelayProposal.ts'

export type BotHistoryScope = 'conversation' | 'project'
export type BotHostedHistory = {
  kind:'hosted'
  state:'recorded'
  runId:string
  phase:Extract<BotRelayPhase, 'completed'|'failed'|'interrupted'|'cancelled'|'declined'>
  codeScope?:BotRelayCodeScope
  sealedCode?:BotRelayCodeReceipt
  verifiedCode?:BotRelayCodeReceipt
  review?:{ deliveryId:string; deliverySeq:number; acceptedAt:number }
}
export type BotSubscriptionHistory = {
  kind:'subscription'
  state:'recorded'
  phase:NativeBatchPhase
  acceptedTextSha256?:string
}
export type BotHistoryBatch = BotHostedHistory | BotSubscriptionHistory | import('./botClaudeFile.ts').FileArchive |
  { kind:'hosted'; state:'unsealed' } |
  { kind:'hosted'|'subscription'|'claude-file'; state:'unavailable' }
export interface BotHistoryRow {
  id:string
  /** Local record time, not model execution time. */
  recordedAt:number|null
  origin?:{ conversationId:string; title:string; revision:string }
  batch:BotHistoryBatch
}
export interface BotHistoryPage {
  rows:BotHistoryRow[]
  nextCursor:string|null
}
