// 代发卡的状态机（纯：时钟与 id 注入）。两个中间态「等你确认 awaiting」「已排队 queued」，五个终态
// 已发出 sent / 没发 declined / 已过期 expired / 已取消 cancelled / 已作废 voided（设计 §3.6）。
// 只结算一次：claim 先到先得，终态不再变。状态只在内存（Ruling 5）。
import { SEND_CARD_TTL_MS, isTerminalState, type SendCardState, type SendReason } from '../../shared/assistantSend.ts'

export interface SendCardRec {
  id: string; chatKey: string; code: string; nodeId: string
  target: { name: string; project?: string; frame?: string; cli?: string; node: string; sessionId?: string; resumeId?: string }
  text: string; state: SendCardState; reason?: SendReason
  createdAt: number; settledAt?: number; reported: boolean; claimed: boolean
}

export interface SendCards {
  create(i: { chatKey: string; code: string; nodeId: string; target: SendCardRec['target']; text: string }): { card: SendCardRec; superseded: SendCardRec[] }
  get(id: string): SendCardRec | undefined
  list(chatKey?: string): SendCardRec[]
  edit(id: string, text: string): boolean
  claim(id: string): SendCardRec | null
  queued(id: string): boolean
  sent(id: string): boolean
  /** inflight=true 只给 decide 自己用（它认领后在等异步，自己核出不能发）；别处的结算（用户点不发 / 收尾）碰不到在途的卡 */
  decline(id: string, reason: SendReason, inflight?: boolean): boolean
  expireDue(): SendCardRec[]
  cancelAwaiting(chatKey: string, reason: 'user-message' | 'new-chat'): SendCardRec[]
  voidChat(chatKey: string): SendCardRec[]
  takeResults(chatKey: string): SendCardRec[]
}

const KEEP_TERMINAL = 50

export function createSendCards(deps: { now(): number; id(): string }): SendCards {
  const cards = new Map<string, SendCardRec>()
  const settle = (c: SendCardRec, state: SendCardState, reason?: SendReason): boolean => {
    if (isTerminalState(c.state)) return false
    c.state = state; if (reason) c.reason = reason; c.settledAt = deps.now()
    return true
  }
  const prune = (): void => {
    const done = [...cards.values()].filter((c) => isTerminalState(c.state) && c.reported)
    for (const c of done.slice(0, Math.max(0, done.length - KEEP_TERMINAL))) cards.delete(c.id)
  }
  return {
    create(i) {
      const superseded: SendCardRec[] = []
      for (const c of cards.values()) if (c.chatKey === i.chatKey && c.nodeId === i.nodeId && c.state === 'awaiting' && !c.claimed && settle(c, 'cancelled', 'superseded')) superseded.push(c)
      const card: SendCardRec = { id: deps.id(), ...i, state: 'awaiting', createdAt: deps.now(), reported: false, claimed: false }
      cards.set(card.id, card); prune()
      return { card, superseded }
    },
    get: (id) => cards.get(id),
    list: (chatKey) => [...cards.values()].filter((c) => !chatKey || c.chatKey === chatKey),
    edit(id, text) { const c = cards.get(id); if (!c || c.state !== 'awaiting' || c.claimed) return false; c.text = text; return true },
    claim(id) {
      const c = cards.get(id); if (!c || c.state !== 'awaiting' || c.claimed) return null
      if (deps.now() - c.createdAt > SEND_CARD_TTL_MS) { settle(c, 'expired'); return null } // tick 是 30 秒一扫，认领时再核一次
      c.claimed = true; return c
    },
    queued(id) { const c = cards.get(id); if (!c || c.state !== 'awaiting' || !c.claimed) return false; c.state = 'queued'; return true },
    sent(id) { const c = cards.get(id); if (!c || (c.state !== 'awaiting' && c.state !== 'queued') || !c.claimed) return false; return settle(c, 'sent') },
    decline(id, reason, inflight) {
      const c = cards.get(id); if (!c || (c.state !== 'awaiting' && c.state !== 'queued')) return false
      if (c.state === 'awaiting' && c.claimed && !inflight) return false
      return settle(c, 'declined', reason)
    },
    expireDue() {
      const out: SendCardRec[] = []
      for (const c of cards.values()) if (c.state === 'awaiting' && !c.claimed && deps.now() - c.createdAt > SEND_CARD_TTL_MS && settle(c, 'expired')) out.push(c)
      return out
    },
    cancelAwaiting(chatKey, reason) {
      const out: SendCardRec[] = []
      for (const c of cards.values()) if (c.chatKey === chatKey && c.state === 'awaiting' && !c.claimed && settle(c, 'cancelled', reason)) out.push(c)
      return out
    },
    voidChat(chatKey) {
      const out: SendCardRec[] = []
      for (const c of cards.values()) if (c.chatKey === chatKey && c.state === 'awaiting' && !c.claimed && settle(c, 'voided')) out.push(c)
      return out
    },
    takeResults(chatKey) {
      const out = [...cards.values()].filter((c) => c.chatKey === chatKey && isTerminalState(c.state) && !c.reported)
      for (const c of out) c.reported = true
      return out
    }
  }
}

const REASON_ZH: Record<SendReason, string> = { // i18n-allow: 发给 AI 的结果行
  user: '用户点了不发', 'target-changed': '点发送时目标已经换了会话', 'target-gone': '这段对话已经不在画布上了', refused: '对方这一刻收不下这条消息',
  dropped: '排队等待时被取消或对话收尾了', 'cli-missing': '对方用的 AI 工具这台机器上没法用', 'needs-open': '对方带着角色 / 工作树 / 插件，需要用户先自己打开它',
  'start-failed': '对话没能启动', 'not-yours': '不是用户自己开的对话', 'user-message': '用户发了新消息，卡被取消', superseded: '被同一个对话的新卡顶掉了', 'new-chat': '助理对话换了一段'
}

/** 发给助理的一行结果（宿主附在助理下一轮的用户消息里，同点名块的机读标记） */
export function resultLine(c: SendCardRec): string {
  const head = `上次代发到 ${c.code}「${c.target.name}」：` // i18n-allow: 发给 AI 的结果行
  if (c.state === 'sent') return head + '已发出' // i18n-allow: 发给 AI 的结果行
  if (c.state === 'expired') return head + '没发（用户没在 10 分钟内确认）' // i18n-allow: 发给 AI 的结果行
  if (c.state === 'voided') return head + '没发（这段助理对话已结束）' // i18n-allow: 发给 AI 的结果行
  return head + `没发（${c.reason ? REASON_ZH[c.reason] : '未知原因'}）` // i18n-allow: 发给 AI 的结果行
}
