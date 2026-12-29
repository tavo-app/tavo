// 个人助理「代发」卡里的信息行与状态词（第 3 份，设计 §2.3）：纯函数、零 React，文案全走词典。
// 卡上只写渲染层现成拿得到的：发到（改不了的身份）、此刻（目标的状态）、上次活动距今；
// 距今超过 IDLE_LONG_MIN 分钟提示「闲置较久，可能整段重读上下文」——不写具体 token 数、不声称哪家缓存时效（第 3 份 Ruling 4）。
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import type { SendCardView } from '../../../../shared/assistantSend.ts'

type Tr = (key: I18nKey, params?: Record<string, string | number>) => string

export const IDLE_LONG_MIN = 60

export interface SendCardFact { key: 'where' | 'now' | 'idle'; label: string; value: string; warn?: boolean }

export function sendCardFacts(v: SendCardView, t: Tr): SendCardFact[] {
  const where = [v.where.project, v.where.frame, v.where.cli, '#' + v.where.node].filter(Boolean).join(' · ')
  const rows: SendCardFact[] = [{ key: 'where', label: t('assistant.send.facts.where'), value: where }]
  const nowWord = t(`assistant.send.now.${v.now}` as I18nKey)
  const hint = v.now === 'idle' || v.now === 'gone' ? '' : t(`assistant.send.nowHint.${v.now}` as I18nKey)
  rows.push({ key: 'now', label: t('assistant.send.facts.now'), value: hint ? `${nowWord} · ${hint}` : nowWord })
  if (v.idleMinutes !== undefined) {
    const long = v.idleMinutes > IDLE_LONG_MIN
    const ago = t('assistant.send.idleAgo', { n: v.idleMinutes })
    rows.push({ key: 'idle', label: t('assistant.send.facts.idle'), value: long ? `${ago} · ${t('assistant.send.idleLong')}` : ago, ...(long ? { warn: true } : {}) })
  }
  return rows
}

const STATUS: Record<SendCardView['state'], { key: I18nKey; tone: 'caution' | 'run' | 'ok' | 'hollow' }> = {
  awaiting: { key: 'assistant.send.state.awaiting', tone: 'caution' },
  queued: { key: 'assistant.send.state.queued', tone: 'run' },
  sent: { key: 'assistant.send.state.sent', tone: 'ok' },
  declined: { key: 'assistant.send.state.declined', tone: 'hollow' },
  expired: { key: 'assistant.send.state.expired', tone: 'hollow' },
  cancelled: { key: 'assistant.send.state.cancelled', tone: 'hollow' },
  voided: { key: 'assistant.send.state.voided', tone: 'hollow' }
}
export const sendCardStatus = (v: Pick<SendCardView, 'state'>): { key: I18nKey; tone: 'caution' | 'run' | 'ok' | 'hollow' } => STATUS[v.state]

/** 从 assistant_chat_send 的工具输出里取卡 id。输出是 JSON 文本，可能被包了一层（转义过的引号）；取不到就 null（不画卡） */
export function cardIdOfOutput(output: string | undefined): string | null {
  if (!output) return null
  const m = /"cardId\\?"\s*:\s*\\?"([A-Za-z0-9]{4,32})/.exec(output)
  return m ? m[1] : null
}

/** 这个工具名是不是助理代发（带不带 mcp__eas-term__ 前缀都认） */
export function isSendCardTool(name: string | undefined): boolean { return !!name && /(^|__)assistant_chat_send$/.test(name) }
