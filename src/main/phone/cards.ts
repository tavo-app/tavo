import { CARD_INTERACTIVE, validateAnswer, type CardAnswer, type CardKind, type CardStatus, type CardTone, type ChatCard, type ConfirmBody } from '../../shared/chatCard.ts'
import { cardResultText } from '../../shared/cardHuman.ts'
import { tm } from '../../shared/i18n/current.ts'
import type { TranscriptEntry } from '../agentChat/transcript.ts'
import { isPayCard } from './payAnswer.ts'

/** 为什么只能到电脑上处理：花钱（要口令）/ 协作建议（要亲手开开关）/ 团队成员的卡（在「协作」页 / 看板上答）/ 定时任务对话（手机上只读，同输入条那句） */
export type PhoneCardDesk = 'pay' | 'team' | 'member' | 'schedule'

export interface PhoneCard {
  id: string
  kind: CardKind
  title: string
  summary?: string
  tone: CardTone
  body: ChatCard['body']
  /** 手机看到的状态：待回应但已不是这条对话此刻在等的那张（会话停了、被新卡顶掉、电脑重启）→ expired */
  status: CardStatus
  answer?: CardAnswer
  /** 已回应时的结果一句话（跟着电脑当前界面语言，同电脑上卡片的「已回应」那行） */
  result?: string
  /** 插件卡的插件名（内置卡没有） */
  brand?: string
  desk?: PhoneCardDesk
  /** 花钱的确认卡：点「确认」要手机输电脑上的操作口令（App 要先登录账号，再过一次 Face ID / 设备密码）；老 App 不认这个字段 */
  payPasscode?: true
  /** 花钱的确认卡：授权还有效时的到期时刻（毫秒），这之前手机不用再输口令；没有 = 要口令 */
  payGrantUntil?: number
  /** 手机现在能不能答：待回应、正是这条对话在等的那张、不是只能在电脑上处理的 */
  respondable: boolean
}

/** 这张卡是不是只能在电脑上处理。只看卡本身与会话归属，不看状态。
 *  会话归属与手机只读（session.ts phoneReadOnly，D5：team / schedule）对齐（终审 M4）：定时任务对话的输入条说「只能在电脑上操作」，卡也一样。
 *  定时任务里摆交互卡本身已被网关拒（cardPause 的无人值守判据）——这是第二道，两处说法一致 */
export function deskOnlyReason(card: Pick<ChatCard, 'kind' | 'body'>, owner?: string): PhoneCardDesk | undefined {
  if (card.kind === 'team') return 'team'
  if (owner === 'team') return 'member'
  if (owner === 'schedule') return 'schedule'
  // Bot（2026-12-24 起手机能答）：花钱那张仍在电脑上确认
  if (owner === 'bot' && isPayCard(card)) return 'pay'
  return undefined
}

/** 一张卡 → 手机上的样子。pendingId = 这条对话此刻在等的那张卡（chatCards.pendingCardOf），没有就是 undefined */
export function phoneCard(card: ChatCard, ctx: { pendingId?: string; owner?: string; payGrantUntil?: number | null }): PhoneCard {
  const waiting = card.status === 'pending' && card.id === ctx.pendingId
  const status: CardStatus = card.status === 'pending' && !waiting ? 'expired' : card.status
  const desk = CARD_INTERACTIVE[card.kind] ? deskOnlyReason(card, ctx.owner) : undefined
  // 回应内容可能是从用户消息里解析出来的（电脑上点卡只在渲染层标状态，主进程从消息里拿到它）：先按契约校验，过了才拼结果文字
  const checked = status === 'answered' && card.answer ? validateAnswer(card, card.answer) : null
  const answer = checked?.ok ? checked.value : undefined
  return {
    id: card.id, kind: card.kind, title: card.title, ...(card.summary ? { summary: card.summary } : {}), tone: card.tone,
    body: card.body, status,
    ...(answer ? { answer, result: cardResultText({ ...card, status, answer }, tm) } : {}),
    ...(card.brand ? { brand: card.brand.name } : {}),
    ...(desk ? { desk } : {}),
    ...(isPayCard(card) ? { payPasscode: true as const } : {}),
    ...(isPayCard(card) && waiting && ctx.payGrantUntil ? { payGrantUntil: Math.round(ctx.payGrantUntil) } : {}),
    respondable: waiting && !desk
  }
}

/** 一条对话记录在手机上的样子：卡片记录换成 PhoneCard + 一句兜底文字（旧 App 只认 role / text / at） */
export interface PhoneEntry { role: 'user' | 'assistant'; text: string; at: number; card?: PhoneCard }
export function toPhoneEntries(entries: readonly TranscriptEntry[], ctx: { pendingId?: string; owner?: string }): PhoneEntry[] {
  return entries.map((e) => {
    if (!e.card) return { role: e.role, text: e.text, at: e.at }
    const card = phoneCard(e.card, ctx)
    return { role: 'assistant', text: cardFallbackText(card), at: e.at, card }
  })
}

/** 旧版 App 不认 card 字段时看到的那一句（当成一条 AI 消息显示） */
export function cardFallbackText(c: PhoneCard): string {
  if (!CARD_INTERACTIVE[c.kind]) return tm('errCore.phone.cardFallbackShow', { title: c.title })
  if (c.status === 'answered' && c.result) return tm('errCore.phone.cardFallbackDone', { title: c.title, result: c.result })
  if (c.status === 'pending') return tm('errCore.phone.cardFallbackAsk', { title: c.title })
  return tm('errCore.phone.cardFallbackClosed', { title: c.title })
}
