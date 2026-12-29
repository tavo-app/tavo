// 手机上「新建 Bot」（2026-12-23）：这个项目还没有 Bot 就建一个，有就用现有的；开一段新对话，把手机写的第一句发出去。
// 建档、开窗格、挂载凭据、发送全走电脑面板那一套（window.api.projectBots.*），这里只排顺序——
// 发送要的挂载凭据仍由工作台里真挂着的窗格拿到，手机拿不到、也伪造不了。
// 之后接着聊走 botChat.ts。
import { botTaskId } from '../../../../shared/botConversation.ts'
import { MAX_BOT_NAME } from '../../../../shared/projectBot.ts'

export interface PhoneBot { id: string; name: string }
export type PhoneBotResult =
  | { ok: true; nodeId?: string; sessionId?: string; historyKey: string; name: string; existed: boolean }
  | { ok: false; reason: 'bad-args' | 'no-frame' | 'no-dir' | 'no-engine' | 'not-mounted' | 'send'; code?: string }
export interface PhoneBotSteps {
  project(): { id: string; name: string; frame: boolean; dir: boolean } | null
  bots(): Promise<readonly PhoneBot[]>
  /** 第一家装好且登好的；都没有 = null */
  engine(): Promise<string | null>
  create(d: { name: string; engine: string }): Promise<PhoneBot>
  open(bot: PhoneBot, conversationId: string): { nodeId?: string } | null
  /** 等窗格挂上，拿到它的挂载号；等不到 = null */
  mount(bot: PhoneBot, conversationId: string): Promise<string | null>
  /** **这一轮说完才返回**，所以不能等它；当场被拒会很快带着 code 回来 */
  send(bot: PhoneBot, conversationId: string, mountId: string): Promise<{ ok: true } | { ok: false; code: string }>
  session(bot: PhoneBot, conversationId: string, mountId: string): Promise<string | undefined>
  wait(ms: number): Promise<void>
}
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const TRIES = 40

/** 「有没有 → 没有就建」中间要等几秒：同一个项目一个个来，两台手机同时点也只建一个 */
const queues = new Map<string, Promise<unknown>>()
function oneAtATime<T>(project: string, run: () => Promise<T>): Promise<T> {
  const mine = (queues.get(project) ?? Promise.resolve()).then(run, run)
  const tail = mine.catch(() => undefined).then(() => { if (queues.get(project) === tail) queues.delete(project) })
  queues.set(project, tail)
  return mine
}

/** requestId 由手机给，同时当对话号和这句话的请求号：回包丢了重试一次，打开的是同一段、发的是同一句，不会多出一段来 */
export async function startPhoneBot(args: { message?: unknown; requestId?: unknown }, s: PhoneBotSteps): Promise<PhoneBotResult> {
  const id = typeof args.requestId === 'string' ? args.requestId : ''
  if (!UUID.test(id) || typeof args.message !== 'string' || !args.message.trim()) return { ok: false, reason: 'bad-args' }
  const p = s.project()
  if (!p?.frame) return { ok: false, reason: 'no-frame' }
  if (!p.dir) return { ok: false, reason: 'no-dir' }
  const got = await oneAtATime(p.id, async () => {
    const had = (await s.bots())[0]
    if (had) return { bot: had, existed: true }
    const engine = await s.engine()
    return engine ? { bot: await s.create({ name: p.name.slice(0, MAX_BOT_NAME - 4).trim() + ' Bot', engine }), existed: false } : null
  })
  if (!got) return { ok: false, reason: 'no-engine' }
  const { bot, existed } = got
  const at = s.open(bot, id)
  const mountId = at && (await s.mount(bot, id))
  if (!at || !mountId) return { ok: false, reason: 'not-mounted' }
  let refused: string | undefined
  void s.send(bot, id, mountId).then((r) => { if (!r.ok) refused = r.code }, (e) => { refused = e instanceof Error ? e.message : String(e) })
  const done = { ok: true as const, ...(at.nodeId ? { nodeId: at.nodeId } : {}), historyKey: botTaskId({ projectId: p.id, botId: bot.id, conversationId: id }), name: bot.name, existed }
  for (let i = 0; i < TRIES; i++) {
    await s.wait(250)
    const sessionId = await s.session(bot, id, mountId)
    if (sessionId) return { ...done, sessionId }
    if (refused) return { ok: false, reason: 'send', code: refused }
  }
  return done
}
