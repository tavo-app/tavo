// 共用队列那组函数（session.ts）抠进 vm：只这一组 + 真 userQueue，外围全是桩。queueWiring / queueSteer / queueExternal 三个测试共用
// 不是 *.test.ts，不会被当成测试跑。NAMES 里 session.ts 还没有的名字（后面任务才写的）会被跳过
import fs from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { createUserQueue, QUEUE_MAX } from './userQueue.ts'
import { createReturnedIds } from './returnedIds.ts'
import { isHostCommand } from '../../shared/hostCommands.ts'
import { capDisplayText } from './chatView.ts'
import { nextInboxDue } from './teamInbox.ts'
import { forgetCardSession, handleCardTool, hasPendingCard, pendingCardOf, setCardEmitter, settleAnsweredCard, skipPendingCards } from '../chatCards.ts'
import { awaitingCardOf, clearAwaitingCard } from '../cardPause.ts'
import { parseCardReply, queueRowText } from '../../shared/chatCard.ts'
import { planSend } from './sessionState.ts'

const NAMES = ['queueOf', 'queueLive', 'cardHold', 'queueReady', 'publishQueue', 'scheduleRelease', 'releaseQueued', 'deliverQueued', 'queueSee', 'phoneQueueOf', 'isErr',
  'enqueueDesk', 'queueRemoveDesk', 'queueSteerAny', 'queueResumeAny', 'queueStopAny', 'queueForceAny', 'readUserQueue',
  // 手机 / 团队面板答卡（忙时进队首）与团队收件箱的放行闸（用户队列非空就让路）：Task 4
  'deliverCardAnswer', 'canHostDeliver',
  'phoneReadOnly', 'enqueueExternal', 'queueSteerExternal', 'queueCancelExternal', 'queueResumeExternal', 'queueForceExternal', 'stopExternal', 'readPhoneQueue', 'syncReturnedForPhone',
  // 终审修复轮：「这一轮真在飞」的判据（手机按停只在它为真时打断，M3）、各条停止路径共用的暂停（含执行清单卡片的终止，M8）、会话整段收尾时推最后一份空队列（M5）
  'turnInFlight', 'pauseUserQueue', 'confirmedPlanInterrupt', 'endUserQueue',
  // 助理代发（第 3 份）：入队 / 会话事实 / 结算至多一次 / 收尾结算
  'enqueueAssistant', 'assistantLiveFacts', 'once', 'dropQueueSettles',
  // 当场无声拒收的判据（deliverMessage 与助理代发预判共用，复审 Minor 4）
  'silentlyRefuses']

/** realCards：卡片判据用真的 chatCards / cardPause 模块状态（会话号 's'），deliverMessage 桩照真身那样在收下时清等卡、跳过 / 回应卡。
 *  用完必须 cards.dispose()（模块状态跨用例共享） */
/** bootAt：这个「进程」起来的时刻（交回手机的 id 按它起号，returnedIds.ts）——两个 kit 给不同的 bootAt = 电脑重启前后（复审 I1） */
export function queueKit(opts: { realCards?: boolean; bootAt?: number } = {}) {
  const source = ts.createSourceFile('session.ts', fs.readFileSync(new URL('./session.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true)
  const fns = source.statements.filter((n): n is ts.FunctionDeclaration => ts.isFunctionDeclaration(n) && NAMES.includes(n.name?.text ?? ''))
  const code = ts.transpileModule(fns.map((n) => n.getText(source).replace(/^export /, '')).join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  const events: any[] = [], delivered: string[] = [], interrupts: string[] = [], handled: any[] = [], settled: string[] = [], externals: string[] = []
  const origins: (string | undefined)[] = [] // 每次收下时传下去的来源（deliverMessage 第 6 个参数 / deliverExternalMessage 第 3 个）
  const inboxFlushes: number[] = [] // scheduleInboxFlush 被排的延时（收件箱补投，R8）
  const cardEvents: any[] = [] // realCards：chatCards 经 emitter 推的 card.show / card.status
  const timers: (() => void)[] = []
  const live: any = { rec: { id: 's', cli: 'claude', busy: false }, silence: { turns: 0 } }
  const real = !!opts.realCards
  const cards = {
    pending: false, awaiting: undefined as string | undefined,
    /** realCards：摆一张单选卡（同网关 card_choose），回卡片 id */
    publish(): string {
      setCardEmitter((_sid, e) => { cardEvents.push(e); return true })
      const r = handleCardTool('card_choose', { title: '选', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }, { agentSessionId: 's' })
      if (!r.ok) throw new Error(r.error)
      return (r.data as { cardId: string }).cardId
    },
    expired: (): string[] => cardEvents.filter((e) => e.k === 'card.status' && e.status === 'expired').map((e) => e.cardId),
    dispose(): void { forgetCardSession('s'); setCardEmitter(null) }
  }
  let deliverOk = true
  const ctx: any = {
    noteBotHostStop() {}, // confirmedPlanInterrupt：Bot 会话被宿主停时先告知（botSession.ts），这里不验
    sessions: new Map([['s', live]]), userQueues: new Map(), releaseTimers: new Map(), returnedForPhone: new Map(),
    RETURNED_MAX: 10, RETURNED_TTL: 600_000, nextReturnedId: createReturnedIds(() => opts.bootAt ?? Date.now()),
    createUserQueue, QUEUE_MAX, isHostCommand, queueRowText, // 手机那一层（Task 7）：宿主命令判据、回应那行剥机读标记都用真的；排满的上限（T2）用真的
    hasPendingCard: real ? hasPendingCard : () => cards.pending,
    pendingCardOf: real ? pendingCardOf : () => (cards.pending ? { id: 'c' } : undefined),
    awaitingCardOf: real ? awaitingCardOf : () => cards.awaiting,
    emitEvent: (_l: unknown, e: any) => { events.push(e) },
    handleEvent: (_l: unknown, e: any) => { handled.push(e) },
    // 第 6 个参数是这一轮的来源（turnOrigin.ts，首启 B 期任务 1）：照真身那样只在收下时记一笔
    deliverMessage: (_l: unknown, m: string, _host?: unknown, _explicit?: unknown, _spend?: unknown, turnOrigin?: string) => {
      if (!deliverOk) return { ok: false, error: 'refused' }
      origins.push(turnOrigin)
      if (real) { // 真身（session.ts deliverMessage）收下时的卡片副作用：清等卡；直接打字 = 跳过一次（第二句过期），带回应标记 = 回应了那张卡
        clearAwaitingCard('s')
        const reply = parseCardReply(m)
        if (!reply) skipPendingCards('s'); else settleAnsweredCard('s', reply.cardId)
      }
      delivered.push(m); live.rec.busy = true; return { ok: true }
    },
    // 团队收件箱（canHostDeliver 让路 / publishQueue 补投，R8）
    nextInboxDue, scheduleInboxFlush: (l: any, ms: number) => { inboxFlushes.push(ms); l.inboxTimer = {} },
    interruptManagedTurn: (id: string) => { interrupts.push(id) },
    parseSendDisplay: (d: any) => (d && typeof d.text === 'string' ? { text: d.text, images: d.images ?? [], files: d.files ?? [] } : null),
    capDisplayText, // 真的那个（chatView.ts）：没带显示信息时界面那份用截断 + 复制过的原文
    buildSendText: (t: string) => 'HEAD\n' + t,
    assistantEndHook: null as null | ((k: string) => void),
    composeAssistantMessage: (_sid: string | undefined, message: string) => message, // 助理点名块拼接（assistant/service.ts）：队列测试不涉及点名，原样返回
    chatViews: { noteUser: () => {} }, externalRounds: { onMessage: () => {}, onTurnDone: () => {} }, roundSession: () => ({}),
    // deliverCardAnswer 的外围：卡片标已回应、面板刷新、不忙时直接送（deliverExternalMessage 真身在 externalRounds.test.ts 里钉着）
    settleAnsweredCard: (sid: string, cardId: string) => { settled.push(cardId); if (real) settleAnsweredCard(sid, cardId) }, briefPusher: { touch: () => {}, activity: () => {}, forget: () => {} },
    // 执行清单卡片的终止（confirmedPlanInterrupt）：kit 的会话没有进程，走 interruptManagedTurn 那支；退役轮次 / 等真结束的表只给桩
    retirePlanTurn: () => {}, planStopWaiters: new Map(),
    deliverExternalMessage: (_sid: string, text: string, turnOrigin?: string) => { externals.push(text); origins.push(turnOrigin); live.rec.busy = true; return { ok: true } },
    tm: (k: string) => k, Date,
    planSend, // 真的那个（sessionState.ts，纯函数）：silentlyRefuses 用它判会不会当场被拒（审查 M2 / 复审 Minor 4）
    setTimeout: (fn: () => void) => { timers.push(fn); return timers.length }, clearTimeout: () => {}
  }
  const api = runInNewContext(code + `\n({${fns.map((n) => n.name!.text).join(',')}})`, ctx)
  return {
    api, ctx, live, events, delivered, interrupts, handled, cards, settled, externals, inboxFlushes, origins,
    setDeliverOk: (v: boolean) => { deliverOk = v },
    /** 跑完排着的 setTimeout 0（放行就在这里发生） */
    flush: () => { while (timers.length) timers.shift()!() },
    /** 模拟一轮真结束：rec.busy 清掉 + 喂 turn.done */
    done: () => { live.rec.busy = false; api.queueSee(live, { k: 'turn.done' }) },
    q: () => ctx.userQueues.get('s'),
    last: (k: string) => events.filter((e) => e.k === k).at(-1)
  }
}
