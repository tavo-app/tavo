// 手机「新建 Bot」的回包（server.ts newBot 分支）：渲染层给的是原因码，这里换成电脑语言的一句 + reason。
import type { createT, I18nKey } from '../../shared/i18n/index.ts'
import { validateAnswer, type ChatCard } from '../../shared/chatCard.ts'
import { deskOnlyReason } from './cards.ts'
type T = ReturnType<typeof createT>

export function botReplyOf(raw: unknown, t: T): { code: number; existed: boolean; body: Record<string, unknown> } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as { ok?: unknown; reason?: unknown; code?: unknown; nodeId?: unknown; sessionId?: unknown; historyKey?: unknown; name?: unknown; existed?: unknown }
  const s = (x: unknown): string | undefined => (typeof x === 'string' && x ? x : undefined)
  if (r.ok === true) {
    const body = Object.fromEntries(Object.entries({ nodeId: s(r.nodeId), sessionId: s(r.sessionId), historyKey: s(r.historyKey), name: s(r.name), existed: r.existed === true }).filter(([, v]) => v !== undefined))
    return { code: 200, existed: r.existed === true, body }
  }
  const login = r.reason === 'no-engine' || r.code === 'engine-login' || r.code === 'engine-unavailable'
  const reason = login ? 'no-engine' : s(r.reason) ?? 'renderer'
  const error = login ? t('errCore.phone.botNoEngine') : reason === 'no-frame' ? t('errCore.phone.botNoFrame') : reason === 'no-dir' ? t('errCore.phone.botNoDir') : t('errCore.phone.botFailed')
  // 电脑没应（窗口没起好 / 超时）是「再试一次」，其余是这次请求本身办不了
  return { code: reason.startsWith('renderer') ? 503 : 400, existed: false, body: { error, reason } }
}

const CHAT: Record<string, { code: number; key: I18nKey }> = {
  gone: { code: 400, key: 'errCore.phone.sessionGone' },
  'no-frame': { code: 400, key: 'errCore.phone.botNoFrame' },
  busy: { code: 409, key: 'errCore.phone.botBusy' },
  card: { code: 409, key: 'errCore.phone.botCard' },
  expired: { code: 409, key: 'errCore.phone.cardExpired' },
  'desk-only': { code: 403, key: 'errCore.phone.cardDeskOnly' },
  invalid: { code: 400, key: 'errCore.phone.cardInvalid' }
}
/** 手机接着和 Bot 聊（发话 / 停止 / 答卡）的回包：渲染层 botChat.ts 给原因码，这里换成电脑语言的一句 + reason（iOS 按 reason 说自己的话） */
export function botChatReplyOf(raw: unknown, t: T): { code: number; body: Record<string, unknown> } {
  const r = (raw && typeof raw === 'object' ? raw : { reason: 'renderer' }) as { ok?: unknown; reason?: unknown; code?: unknown; sessionId?: unknown }
  if (r.ok === true) return { code: 200, body: { ok: true, ...(typeof r.sessionId === 'string' && r.sessionId ? { sessionId: r.sessionId } : {}) } }
  if (r.code === 'engine-login' || r.code === 'engine-unavailable') return { code: 400, body: { error: t('errCore.phone.botNoEngine'), reason: 'no-engine' } }
  const reason = typeof r.reason === 'string' ? r.reason : 'refused', e = CHAT[reason]
  if (e) return { code: e.code, body: { error: t(e.key), reason: reason === 'busy' || reason === 'card' ? 'bot-' + reason : reason } }
  // 电脑没应：error 用机读码，手机说「电脑正忙，再试一次」
  if (reason.startsWith('renderer')) return { code: 503, body: { error: 'renderer-timeout' } }
  return { code: 400, body: { error: t('errCore.phone.cantSend'), reason: 'refused' } }
}
/** 手机答 Bot 的卡，转给渲染层之前先看：只认此刻在等的那张；派人和花钱的仍在电脑上点；内容按卡片契约校验 */
export function botCardRefusal(card: ChatCard | undefined, args: { cardId?: unknown; status?: unknown; answer?: unknown }): 'expired' | 'desk-only' | 'invalid' | null {
  if (!card || card.id !== args.cardId) return 'expired'
  if (deskOnlyReason(card, 'bot')) return 'desk-only'
  if (args.status === 'cancelled') return null
  return args.status === 'answered' && validateAnswer(card, args.answer).ok ? null : 'invalid'
}

/** 起一个 Bot 要好几秒，手机走局域网 4 秒就当断了：等 waitMs 还没办完就先回 null（还在办），手机拿同一个请求号再来问。
 *  同一个号永远是同一件事——连接断了重试、两条路各发一次，都不会办两遍。办成的留着给晚到的重试，没办成的丢掉、可以再试 */
export function createBotJobs<R>(waitMs = 2500, keep: (r: R) => boolean = () => true, max = 32): { ask(key: string, run: () => Promise<R>): Promise<R | null> } {
  const jobs = new Map<string, Promise<R>>()
  return {
    ask(key, run) {
      let job = jobs.get(key)
      if (!job) {
        job = run()
        jobs.set(key, job)
        const drop = (): void => { if (jobs.get(key) === job) jobs.delete(key) }
        job.then((r) => { if (!keep(r)) drop() }, drop)
        for (const old of [...jobs.keys()].slice(0, Math.max(0, jobs.size - max))) jobs.delete(old)
      }
      let timer: ReturnType<typeof setTimeout>
      return Promise.race([job, new Promise<null>((r) => { timer = setTimeout(() => r(null), waitMs) })]).finally(() => clearTimeout(timer))
    }
  }
}
