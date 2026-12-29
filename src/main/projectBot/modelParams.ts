import type { BotConversationParams } from '../../shared/botConversation.ts'
import { fail } from './ownedFiles.ts'

// Wire/archive shape only. Membership and capabilities are checked against the host's
// current engine catalog at admission and launch, not a renderer-provided provider list.
export function validParams(v: unknown): v is BotConversationParams | undefined {
  if (v === undefined) return true
  if (!v || typeof v !== 'object' || Array.isArray(v) || ![Object.prototype, null].includes(Object.getPrototypeOf(v)))
    return false
  return Object.entries(v).every(
    ([k, val]) =>
      (k === 'model' || k === 'effort') &&
      typeof val === 'string' &&
      val.length > 0 &&
      val.length <= (k === 'model' ? 512 : 48) &&
      val.trim() === val &&
      !/[\x00-\x1f\x7f]/.test(val)
  )
}
export function modelParams(v: unknown): BotConversationParams {
  if (!validParams(v)) return fail('invalid-model')
  return Object.freeze({ ...(v?.model ? { model: v.model } : {}), ...(v?.effort ? { effort: v.effort } : {}) })
}
export function sameParams(a?: BotConversationParams, b?: BotConversationParams): boolean {
  return a?.model === b?.model && a?.effort === b?.effort
}
