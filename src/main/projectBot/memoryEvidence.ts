import type { BotMemorySource } from '../../shared/botMemory.ts'

export function memoryFields(v: unknown, keys: readonly string[]): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && [null, Object.prototype].includes(Object.getPrototypeOf(v)) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))
}
export const memoryUuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
export type DeliveryReceipt = Pick<BotMemorySource, 'deliveryId'|'deliverySeq'|'acceptedAt'>
export function isMemoryReceipt(v: unknown): v is DeliveryReceipt {
  if (!memoryFields(v, ['deliveryId','deliverySeq','acceptedAt'])) return false
  return (memoryUuid(v.deliveryId) || (typeof v.deliveryId === 'string' && /^tm-[a-z0-9]{1,16}-[a-z0-9]{1,16}$/.test(v.deliveryId))) &&
    typeof v.deliverySeq === 'number' && Number.isSafeInteger(v.deliverySeq) && v.deliverySeq > 0 &&
    typeof v.acceptedAt === 'number' && Number.isSafeInteger(v.acceptedAt) && v.acceptedAt > 0 && v.acceptedAt <= 8.64e15
}
export function isMemorySource(v: unknown): v is BotMemorySource {
  if (!memoryFields(v,['conversationId','revision','runId','deliveryId','deliverySeq','acceptedAt'])) return false
  const {conversationId,revision,runId,...receipt} = v
  return memoryUuid(conversationId) && memoryUuid(revision) && memoryUuid(runId) && isMemoryReceipt(receipt)
}
