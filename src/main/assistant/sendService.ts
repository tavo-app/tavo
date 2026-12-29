// 助理代发的编排（设计 §3.5 §3.6 §4.3）：摆卡 → 用户点发送 → 再核授权与目标 → 路由 → 队列 / 拉起 → 结算 → 审计。
// 依赖全部注入（node --test 直接跑）；状态机在 sendCard.ts，路由在 sendRoute.ts。
import { SEND_CARD_TTL_MS, isTerminalState, type SendCardView, type SendReason } from '../../shared/assistantSend.ts'
import { buildResultBlock, buildSendText, sanitizeMentionText, validateSendText, type CatalogResult, type SendTextRefusal } from '../../shared/assistantMention.ts'
import type { QueueSettle } from '../agentChat/userQueue.ts'
import type { ChatCodesHandle } from './chatCodes.ts'
import { createSendCards, resultLine, type SendCardRec } from './sendCard.ts'
import { nowOf, routeSend, type LiveFacts, type TargetSnapshot } from './sendRoute.ts'
import { hashOf, type SendAuditEntry } from './sendAudit.ts'

export interface SendDeps {
  chatKeyOf(sessionId: string | undefined): string | undefined
  isAssistantSession(sessionId: string | undefined): boolean
  codes(): { forChat(key: string): ChatCodesHandle }
  queryChats(): Promise<CatalogResult>
  queryTarget(nodeId: string): Promise<TargetSnapshot | null>
  liveFacts(sessionId: string | undefined): LiveFacts
  cliAvailable(cli: string): Promise<boolean>
  enqueue(sessionId: string, text: string, settle: QueueSettle): { ok: true; released: boolean } | { ok: false; error: string }
  resume(i: { nodeId: string; cli: string; resumeId?: string; text: string }): Promise<{ ok: boolean; sessionId?: string; error?: string }>
  noteFirst(sessionId: string, text: string): void
  audit(e: SendAuditEntry): void
  /** 摆出一张等确认的卡：面板关着时让用户知道（系统通知），面板开着由渲染层自己画 */
  announce(card: SendCardView): void
  /** 卡片集合变了，推给渲染层重拉 */
  changed(): void
  now(): number
  id(): string
}

export type SendService = ReturnType<typeof createSendService>

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })
/** 原文过不了 validateSendText 时回给助理的话：说清哪里不对、怎么改 */
const SEND_TEXT_REFUSED: Record<SendTextRefusal, string> = {
  empty: '要发的话不能是空的。', // i18n-allow: 回给 AI 的工具结果
  'too-long': '这句话太长了（最多 4000 字），请拆短再发。', // i18n-allow: 回给 AI 的工具结果
  'too-many-lines': '这句话行数太多了（最多 200 行），请精简后再发。', // i18n-allow: 回给 AI 的工具结果
  'host-marker': '原文里不能带宿主标记（【宿主…】之类），请改写。', // i18n-allow: 回给 AI 的工具结果
  'hidden-chars': '原文里有看不见的字符（控制字符、零宽 / 双向控制 / 标签这类格式字符、变体选择符、行分隔符等），或连着 3 个以上的空白字形（盲文空格、全角空格之类）；确认卡上显示不出来，不能代发。请只用普通文字和空格重写。' // i18n-allow: 回给 AI 的工具结果
}

export function createSendService(deps: SendDeps) {
  const cards = createSendCards({ now: deps.now, id: deps.id })
  /** 卡上「此刻」与「上次活动」：摆卡与刷新时算，终态后不再变 */
  const cache = new Map<string, { now: SendCardView['now']; idleMinutes?: number }>()

  const viewOf = (c: SendCardRec): SendCardView => {
    const live = cache.get(c.id)
    return {
      id: c.id, state: c.state, ...(c.reason ? { reason: c.reason } : {}),
      name: c.target.name,
      where: { ...(c.target.project ? { project: c.target.project } : {}), ...(c.target.cli ? { cli: c.target.cli } : {}), ...(c.target.frame ? { frame: c.target.frame } : {}), node: c.target.node },
      now: live?.now ?? 'idle', ...(live?.idleMinutes !== undefined ? { idleMinutes: live.idleMinutes } : {}),
      text: c.text, expiresAt: c.createdAt + SEND_CARD_TTL_MS, ...(c.settledAt ? { settledAt: c.settledAt } : {})
    }
  }
  const finish = (c: SendCardRec, outcome: string): void => {
    deps.audit({ at: deps.now(), chatKey: c.chatKey, code: c.code, node: c.nodeId, len: Array.from(c.text).length, hash: hashOf(c.text), outcome })
    deps.changed()
  }
  /** decide 自己的结算（认领后核出不能发）：inflight=true 才碰得到已认领的卡 */
  const decline = (c: SendCardRec, reason: SendReason): { ok: false } => { if (cards.decline(c.id, reason, true)) finish(c, 'declined:' + reason); return { ok: false } }
  const refresh = async (c: SendCardRec): Promise<void> => {
    const snap = await deps.queryTarget(c.nodeId).catch(() => null)
    const live = snap?.sessionId ? deps.liveFacts(snap.sessionId) : null
    cache.set(c.id, { now: nowOf(snap, live), ...(snap?.lastAt ? { idleMinutes: Math.max(0, Math.round((deps.now() - snap.lastAt) / 60_000)) } : {}) })
  }

  /** 点了发送、已认领之后的全部过程：再核 → 路由 → 入队 / 拉起 → 结算 */
  const send = async (card: SendCardRec): Promise<{ ok: boolean }> => {
    const handle = deps.codes().forChat(card.chatKey)
    if (!handle.isAuthorized(card.code) || handle.nodeOf(card.code)?.nodeId !== card.nodeId) return decline(card, 'not-yours')
    const snap = await deps.queryTarget(card.nodeId).catch(() => null)
    const live = snap?.sessionId ? deps.liveFacts(snap.sessionId) : null
    const cliOk = snap?.cli ? await deps.cliAvailable(snap.cli).catch(() => false) : false
    const route = routeSend({ snap, live, cliAvailable: () => cliOk, expectSessionId: card.target.sessionId, expectResumeId: card.target.resumeId })
    if (route.kind === 'refuse') return decline(card, route.reason)
    if (route.kind === 'queue') {
      const r = deps.enqueue(route.sessionId, card.text, {
        delivered: () => { if (cards.sent(card.id)) finish(card, 'sent') },
        dropped: () => { if (cards.decline(card.id, 'dropped', true)) finish(card, 'declined:dropped') }
      })
      if (!r.ok) return decline(card, 'refused')
      if (r.released) { if (cards.sent(card.id)) finish(card, 'sent') } else if (cards.queued(card.id)) deps.changed()
      return { ok: true }
    }
    const r = await deps.resume({ nodeId: card.nodeId, cli: route.cli, ...(route.resumeId ? { resumeId: route.resumeId } : {}), text: card.text }).catch((e: unknown): { ok: boolean; sessionId?: string; error?: string } => ({ ok: false, error: String(e) }))
    let sessionId = r.ok ? r.sessionId : undefined
    // 渲染层那头可能比主进程的查询超时（5 秒）慢：报失败了其实已经起来、消息已经发出——复查快照，有了会话就当已发出（审查 I4）
    if (!sessionId) sessionId = (await deps.queryTarget(card.nodeId).catch(() => null))?.sessionId
    if (!sessionId) return decline(card, 'start-failed')
    deps.noteFirst(sessionId, buildSendText(card.text))
    if (cards.sent(card.id)) finish(card, 'sent')
    return { ok: true }
  }

  return {
    async request(args: unknown, ctx: { agentSessionId?: string }): Promise<{ ok: true; cardId: string } | { ok: false; error: string }> {
      if (!deps.isAssistantSession(ctx.agentSessionId)) return fail('这个工具只在「个人助理」对话里可用。') // i18n-allow: 回给 AI 的工具结果
      const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>
      const v = validateSendText(a.text)
      if (!v.ok) return fail(SEND_TEXT_REFUSED[v.reason])
      const key = deps.chatKeyOf(ctx.agentSessionId)
      if (!key) return fail('这段助理对话还没有存档名，不能代发。') // i18n-allow: 回给 AI 的工具结果
      const handle = deps.codes().forChat(key)
      const code = typeof a.chat === 'string' ? a.chat.trim() : ''
      const node = code ? handle.nodeOf(code) : undefined
      if (!node || !handle.isAuthorized(code)) return fail('编号已失效，或者用户还没在输入框里 @ 点名过这段对话。让用户 @ 一下它再发。') // i18n-allow: 回给 AI 的工具结果
      let chat
      try { chat = (await deps.queryChats()).chats.find((c) => c.nodeId === node.nodeId) } catch { return fail('画布暂时读不到，稍后再试。') } // i18n-allow: 回给 AI 的工具结果
      if (!chat) return fail('这段对话已经不在画布上了（被关掉或换了会话）。') // i18n-allow: 回给 AI 的工具结果
      const snap0 = await deps.queryTarget(node.nodeId).catch(() => null) // 摆卡时记下目标接着的历史（resumeId），点发送时比
      const { card } = cards.create({
        chatKey: key, code, nodeId: node.nodeId, text: v.text,
        target: { name: sanitizeMentionText(chat.name, 40), ...(chat.projectName ? { project: sanitizeMentionText(chat.projectName, 24) } : {}), ...(chat.cli ? { cli: chat.cli } : {}), node: node.nodeId.slice(-6).replace(/^[^A-Za-z0-9]+/, '') || node.nodeId.slice(-6), ...(chat.sessionId ? { sessionId: chat.sessionId } : {}), ...(snap0?.resumeId ? { resumeId: snap0.resumeId } : {}) }
      })
      await refresh(card)
      deps.changed()
      deps.announce(viewOf(card))
      return { ok: true, cardId: card.id }
    },

    async decide(id: string, action: 'send' | 'dismiss', editedText?: string): Promise<{ ok: boolean }> {
      const c = cards.get(id)
      if (!c) return { ok: false }
      if (action === 'dismiss') { const ok = cards.decline(id, 'user'); if (ok) finish(c, 'declined:user'); return { ok } }
      if (editedText !== undefined) {
        const v = validateSendText(editedText)
        if (!v.ok) return { ok: false }
        cards.edit(id, v.text)
      }
      const card = cards.claim(id) // 先到先得：连点只有第一下拿得到；认领后这张卡只由本函数结算（用户的「不发」/ 助理对话收尾都碰不到在途的卡）
      if (!card) return { ok: false }
      try { return await send(card) } catch { return decline(card, 'refused') } // 同步异常也要收口，别让卡永远停在「等你确认」
    },

    views(): SendCardView[] { return cards.list().map(viewOf) },
    async viewsAsync(): Promise<SendCardView[]> {
      for (const c of cards.list()) if (!isTerminalState(c.state)) await refresh(c)
      return cards.list().map(viewOf)
    },
    onUserMessage(chatKey: string): void { if (cards.cancelAwaiting(chatKey, 'user-message').length) deps.changed() },
    onChatEnd(chatKey: string): void {
      const a = cards.cancelAwaiting(chatKey, 'new-chat'), b = cards.voidChat(chatKey)
      if (a.length || b.length) deps.changed()
    },
    resultBlock(chatKey: string, nonce: string): string {
      const done = cards.takeResults(chatKey)
      return done.length ? buildResultBlock(done.map(resultLine), nonce) : ''
    },
    /** 卡上「打开对话」要定位的节点 */
    nodeOf(id: string): string | undefined { return cards.get(id)?.nodeId },
    tick(): void { if (cards.expireDue().length) deps.changed() }
  }
}
