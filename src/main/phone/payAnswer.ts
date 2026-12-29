import { GRANT_MINUTES, type AuthorizeResult } from '../secrets/spendAuth.ts'
import type { CardAnswer, ChatCard, ConfirmBody } from '../../shared/chatCard.ts'

export type PayAnswerError = 'passcode-required' | 'passcode-unset' | 'passcode-bad' | 'passcode-locked'
export type PayAnswerResult = { ok: true } | { ok: false; error: PayAnswerError; retryMs?: number }

/** 这张卡是不是花钱的确认卡 */
export const isPayCard = (card: Pick<ChatCard, 'kind' | 'body'>): boolean => card.kind === 'confirm' && !!(card.body as ConfirmBody).pay

/** 手机答花钱卡时的口令关：status=answered 且 accepted 才要口令并开窗口；其它（拒绝 / 取消）直接放行。
 *  answer 已经过 validateAnswer（含 grantMinutes 只认 5/30/120），这里不重复校验时长，交给 authorize 再认一次。 */
export function authorizePhonePay(
  spend: { authorize(code: unknown, minutes: unknown): AuthorizeResult; active(): boolean },
  card: Pick<ChatCard, 'kind' | 'body'>,
  status: 'answered' | 'cancelled',
  answer: CardAnswer | undefined,
  passcode: unknown
): PayAnswerResult {
  if (!isPayCard(card) || status !== 'answered' || !answer || !('accepted' in answer) || !answer.accepted) return { ok: true }
  if ((passcode === undefined || passcode === '') && spend.active()) return { ok: true }
  if (typeof passcode !== 'string' || !passcode) return { ok: false, error: 'passcode-required' }
  const minutes = (answer as { grantMinutes?: number }).grantMinutes
  if (!GRANT_MINUTES.some((m) => m === minutes)) return { ok: false, error: 'passcode-required' }
  const r = spend.authorize(passcode, minutes)
  if (r.ok) return { ok: true }
  if (r.reason === 'unset') return { ok: false, error: 'passcode-unset' }
  if (r.reason === 'locked') return { ok: false, error: 'passcode-locked', ...(r.retryMs ? { retryMs: r.retryMs } : {}) }
  if (r.reason === 'bad') return { ok: false, error: 'passcode-bad', ...(r.retryMs ? { retryMs: r.retryMs } : {}) }
  return { ok: false, error: 'passcode-required' }
}
