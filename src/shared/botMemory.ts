// Project experience is user-reviewed reference data, never model/system instructions or a worker grant.
export const BOT_MEMORY_LIMITS = { fact: 240, scope: 160, items: 48, approved: 12 } as const

export interface BotMemoryFact {
  fact: string
  scope: string
}
export interface BotMemorySource {
  conversationId: string
  revision: string // Exact reviewed proposal.
  runId: string
  deliveryId: string // Final, accepted QA delivery, not a filename or a hash of client text.
  deliverySeq: number
  acceptedAt: number // Host clock when this exact result was accepted; not file mtime.
}
export interface BotMemoryEntry extends BotMemoryFact {
  id: string
  state: 'candidate' | 'approved'
  source: BotMemorySource
}
export interface BotMemoryView {
  revision: string | null // CAS token for this private project+Bot partition.
  entries: BotMemoryEntry[]
}
/** Only a local display pointer. It never becomes conversation text or an outbound grant. */
export interface BotMemoryPointer {
  id: string
  version: string
}
export interface BotMemoryReference extends BotMemoryPointer, BotMemoryFact {
  source: BotMemorySource
  sourceTitle: string
}
export type BotMemoryAction =
  | { type: 'accept' | 'reject' | 'forget'; id: string }
  | { type: 'edit'; id: string; fact: string; scope: string }
