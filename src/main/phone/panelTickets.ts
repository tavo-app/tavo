// 手机面板文档的一次性票（2026-11-11，P1）。**纯逻辑 + node:crypto，不碰 electron，可单测。**
//
// 为什么要票：面板那份 HTML 必须由 `<iframe>` 去取（CSP 得走**响应头**下发，srcdoc / blob 会继承父页 CSP，
// 插件的内联脚本必死 —— 电脑那边 2026-09-05 踩过，panelHtml.ts 开头写着）。而 `iframe.src` 带不了
// `Authorization` 头，`/media` 那条 Bearer 的路子在这里不适用。所以 `panelOpen` 发一张票，
// 票就是这一次取文档的全部凭证：**128 位随机、只能用一次、60 秒过期、绑死那一个面板会话**。
//
// 票里不放任何内容，只是一个指针；真正的授权发生在 `panelOpen`（那一步过了 Bearer + 白名单 + 只读档）。
import { randomBytes } from 'node:crypto'
import { PHONE_PANEL_TICKET_TTL_MS } from '../../shared/phonePanel.ts'

/** 手机面板这几个动作（server.ts 据此分流）。名字的权威仍是 pairing.ts 的 ACTIONS（白名单），这里只是分流用的小集合。
 *  `panelChatSend` 是 P2 加的「把一句话交给 AI 对话」。 */
export const PANEL_ACTIONS: readonly string[] = ['panelList', 'panelOpen', 'panelRpc', 'panelPoll', 'panelClose', 'panelChatSend', 'panelChatOpen', 'panelPayAuth']

export interface PanelTicketRecord {
  deviceId: string
  session: string
  at: number
}

/** 同时最多留这么多张未用的票：手机换页 / 重连会留下没人兑的票，超了丢最旧的（不让它无界增长） */
const MAX_LIVE = 32

export interface PanelTickets {
  issue(deviceId: string, session: string, now?: number): string
  /** 兑票：**成功即作废**。过期、不存在、已用过一律 null */
  consume(ticket: unknown, now?: number): PanelTicketRecord | null
  /** 面板关了 / 被回收：它名下还没兑的票一起作废 */
  dropSession(session: string): void
  size(): number
}

export function createPanelTickets(deps: { newTicket?: () => string } = {}): PanelTickets {
  const live = new Map<string, PanelTicketRecord>()
  const mint = deps.newTicket ?? ((): string => randomBytes(18).toString('base64url'))
  const sweep = (now: number): void => {
    for (const [id, r] of live) if (now - r.at > PHONE_PANEL_TICKET_TTL_MS) live.delete(id)
  }
  return {
    issue(deviceId, session, now = Date.now()) {
      sweep(now)
      while (live.size >= MAX_LIVE) live.delete(live.keys().next().value as string)
      const id = mint()
      live.set(id, { deviceId, session, at: now })
      return id
    },
    consume(ticket, now = Date.now()) {
      if (typeof ticket !== 'string' || !ticket) return null
      sweep(now)
      const r = live.get(ticket)
      if (!r) return null
      live.delete(ticket)
      return r
    },
    dropSession(session) {
      for (const [id, r] of live) if (r.session === session) live.delete(id)
    },
    size: () => live.size
  }
}
