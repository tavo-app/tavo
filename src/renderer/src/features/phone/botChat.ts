// 手机上接着和 Bot 聊（2026-12-24）：发下一句、按停、答征询卡。和 newBot.ts 同一条路——
// 只认工作台里真挂着的那个 Bot 窗格拿到的挂载号；没挂着就悄悄打开一个（不动用户的视野），手机拿不到、也伪造不了这个号。
// 工具审批、花钱卡、派人确认卡不在这里：仍要在电脑上点。
import type { BotConversationParams } from '../../../../shared/botConversation.ts'

export interface BotNow { sessionId?: string; requestId?: string; requests: readonly string[]; interactive: boolean; busy: boolean; card: boolean }
export type BotChatRefusal = 'bad-args' | 'gone' | 'no-frame' | 'not-mounted' | 'busy' | 'card' | 'send' | 'expired'
export type BotChatResult = { ok: true; sessionId?: string } | { ok: false; reason: BotChatRefusal; code?: string }
export interface BotChatSteps {
  /** 存档里的每一句；这段对话不在了 = null */
  asked(): Promise<readonly { requestId: string; status: string; params?: BotConversationParams }[] | null>
  /** 此刻挂着这段对话的窗格（可能不止一个） */
  mounts(): readonly string[]
  open(): Promise<boolean>
  now(mountId: string): Promise<BotNow | null>
  /** **这一轮说完才返回**，不能等它；当场被拒会很快带着 code 回来 */
  send(id: string, text: string, params: BotConversationParams, mountId: string): Promise<{ ok: true } | { ok: false; code: string }>
  stop(id: string, mountId: string): Promise<boolean>
  answer(mountId: string, cardId: string, status: 'answered' | 'cancelled', answer: unknown): Promise<boolean>
  wait(ms: number): Promise<void>
}
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

/** 开着好几个窗格时，会话只认其中一个：优先它，都没有会话就第一个 */
async function mountOf(s: BotChatSteps): Promise<{ id: string; now: BotNow | null } | 'no-frame' | 'not-mounted'> {
  const pick = async (): Promise<{ id: string; now: BotNow | null } | null> => {
    let first: { id: string; now: BotNow | null } | null = null
    for (const id of s.mounts()) {
      const now = await s.now(id)
      if (now?.interactive) return { id, now }
      first ??= { id, now }
    }
    return first
  }
  const had = await pick()
  if (had) return had
  if (!(await s.open())) return 'no-frame'
  for (let i = 0; i < 32; i++) {
    await s.wait(250)
    const got = await pick()
    if (got) return got
  }
  return 'not-mounted'
}

/** 同一个 requestId 是同一句话：回包丢了重发，电脑只收一次 */
export async function sayToBot(args: { text?: unknown; requestId?: unknown }, s: BotChatSteps): Promise<BotChatResult> {
  const id = typeof args.requestId === 'string' ? args.requestId : '', text = typeof args.text === 'string' ? args.text.trim() : ''
  if (!UUID.test(id) || !text) return { ok: false, reason: 'bad-args' }
  const asked = await s.asked()
  if (!asked?.length) return { ok: false, reason: 'gone' }
  const at = await mountOf(s)
  if (typeof at === 'string') return { ok: false, reason: at }
  const mine = asked.find((t) => t.requestId === id)
  if (!mine) {
    if (at.now?.card) return { ok: false, reason: 'card' }
    if (at.now?.busy || asked.at(-1)?.status === 'pending') return { ok: false, reason: 'busy' }
  }
  let refused: string | undefined, over = false
  // 模型和思考强度沿用上一句的，手机不另选
  void s.send(id, text, (mine ?? asked.at(-1))?.params ?? {}, at.id).then((r) => { if (r.ok) over = true; else refused = r.code }, (e) => { refused = e instanceof Error ? e.message : String(e) })
  for (let i = 0; i < 40; i++) {
    await s.wait(250)
    if (refused) return refused === 'bot-busy' ? { ok: false, reason: 'busy' } : { ok: false, reason: 'send', code: refused }
    const now = await s.now(at.id)
    if (now?.sessionId && now.requests.includes(id)) return { ok: true, sessionId: now.sessionId }
    if (over) return { ok: true, ...(now?.sessionId ? { sessionId: now.sessionId } : {}) }
  }
  return { ok: true }
}

/** 手机看到的「在忙」会晚几秒：已经说完了就什么都不做，别把闲着的会话关掉 */
export async function stopBot(s: BotChatSteps): Promise<BotChatResult> {
  const at = await mountOf(s)
  if (typeof at === 'string') return { ok: false, reason: at }
  if (!at.now?.interactive || !at.now.busy) return { ok: true }
  return at.now.requestId && (await s.stop(at.now.requestId, at.id)) ? { ok: true } : { ok: false, reason: 'gone' }
}

export async function answerBot(args: { cardId?: unknown; status?: unknown; answer?: unknown }, s: BotChatSteps): Promise<BotChatResult> {
  if (typeof args.cardId !== 'string' || !args.cardId || (args.status !== 'answered' && args.status !== 'cancelled')) return { ok: false, reason: 'bad-args' }
  const at = await mountOf(s)
  if (typeof at === 'string') return { ok: false, reason: at }
  return (await s.answer(at.id, args.cardId, args.status, args.answer)) ? { ok: true } : { ok: false, reason: 'expired' }
}
