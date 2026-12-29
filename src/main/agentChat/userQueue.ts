import type { ExplicitSend } from './explicitSend.ts'
import type { TurnOrigin } from './turnOrigin.ts'
// 电脑和手机共用的用户消息队列（P1b，2026-10-23，spec 6.1–6.3）。纯状态机：不碰会话表、不碰进程。
// session.ts 判断「现在能不能放行」（见 releaseQueued / queueReady），能就 take() 取队首交给 deliverMessage，
// 收下 accepted()、同步拒收 refused()；结束 / 失败 / 未投递三种事件喂 onTurnDone / onFatal / onUnsent。
// 语义照搬原渲染层 messageQueue.ts（P1b Task 5 起删掉，电脑界面只留镜像 useMainQueue.ts；10d「对话待发送队列」）：
//   · 只有真结束才放下一条；fatal 把已接受的那条放回队首并暂停（直接投递那条除外，它从没进过队列）
//   · message.unsent 只暂停不放回——那句已在对话里变成「恢复草稿」，不得自动重试（03b:167）
//   · 唯一例外：调整方向自己打断时产生的 message.unsent 不暂停（spec 6.3 修的坑）
//   · 点卡的回应插到队首、不受「待答卡」挡（D2），也不受暂停挡（R9，它自己被拒收 / fatal 引起的暂停除外）；「仍然发送」只放行一条
import { stripRefBlock } from '../../shared/refBlock.ts'
import { headCut } from '../../shared/textCut.ts'
import { stripSendHead } from '../../shared/assistantMention.ts'
import { QUEUE_ROW_TEXT, type QueueViewWire } from '../../shared/agentChat.ts'

/** island：灵动岛投进来的（2026-12-21）。人在电脑前亲手发的（这一轮的来源记 desk），但不经过对话的输入框 —— 用户轮由主进程推，同手机 */
export type QueueOrigin = 'desk' | 'phone' | 'assistant' | 'island'
/** 助理代发的结算：真送进对话了 / 没送成就被丢了。session.ts 保证每条至多触发一次 */
export interface QueueSettle { delivered(): void; dropped(reason: 'removed' | 'session-end' | 'refused'): void }
export type QueueKind = 'message' | 'cardAnswer' | 'retry'
export interface QueueDisplay { text: string; images: string[]; files: { name: string; kind: string; size: number; path?: string }[] }
export interface QueueEntry {
  /** Main-only slot; not a draft, never requeued or projected to phone/composer. */
  explicit?: ExplicitSend
  id: number; ref?: string; payload: string; display: QueueDisplay; origin: QueueOrigin; kind: QueueKind; at: number
  /** 放行时这一轮记的来源（turnOrigin.ts），不给就按 origin（desk / phone / assistant 本身就是来源值）。
   *  只有 origin 是显示语义、和真实来源对不上时才给：团队面板忙时答卡排进来的条目 origin 记 phone（照旧推 user.message），来源是 team */
  turnOrigin?: TurnOrigin
  /** 入队时没带可信的显示信息：display 只是截断后的原文，放行时主进程归约器不记这一条（同 agentChat:send 显示信息无效时不 noteUser） */
  noDisplay?: true
  /** 助理代发才有：结算回调（不进线上视图） */
  settle?: QueueSettle
  /** 已经进过对话了（session.ts deliverQueued 置）：手机 / 团队面板排的（origin phone）= 放行时推过 user.message；电脑排的 = 收下时记进过主进程归约器（noteUser）。
   *  之后它被同步拒收留在队首、或 fatal 放回队首，点继续重投时不再推 / 记第二次——不然电脑对话、摘要、主进程归约器里同一句话出现两遍（P1b Task 7；电脑排的那半是终审 M1） */
  shown?: true
}
/** 推给渲染层 / 手机的形状只有一份定义（shared/agentChat.ts 的 QueueViewWire，随 queue.status 事件走），这里只取别名，免得两边漂移 */
export type QueueView = QueueViewWire
export type QueueRow = QueueViewWire['items'][number]
/** 队列行文字只给前这么多（定义在 shared：电脑工具栏认「这行是不是截过的」也要用，复审 M1） */
export { QUEUE_ROW_TEXT } from '../../shared/agentChat.ts'
/** 每会话最多排几条（P1b 尾巴 T2 / 终审 M7，2026-10-25 定）：电脑和手机排的一起算，卡片回应占格子但自己不受限。
 *  不设的话配了对的手机能把一段对话的队列一直往上堆，直到这一轮结束 */
export const QUEUE_MAX = 30

export interface UserQueue {
  add(e: Omit<QueueEntry, 'id'>): QueueEntry
  /** 还能不能再排一条这种的：卡片回应永远能（卡上已显示回应过，绝不能拒）；其余在排满 QUEUE_MAX 条（各种一起数）之后不能。
   *  拒不拒由 session.ts 的入口判（enqueueDesk / enqueueExternal 回 queue-full），add 本身不拦 */
  canAdd(kind: QueueKind): boolean
  remove(id: number, explicit?: ExplicitSend): QueueEntry | undefined
  /** 挑中的那条挪到队首。interrupt = 这一刻有一轮在跑、要打断它（默认）；不在跑传 false：只换次序，不留打断要求
   *  （被卡挡着没放出去时，留着的要求会把之后直接送进去的无关一轮打断，Task 4） */
  steer(id: number, interrupt?: boolean): boolean
  pause(): void
  resume(): void
  forceOnce(): void
  /** 有被调整方向挑中的那条、还没发过打断 → session 去 interruptManagedTurn（只一次） */
  wantsInterrupt(): boolean
  markInterrupting(): void
  /** 队首此刻被待答卡挡着（hold = 会话有待答卡）：非回应、没点仍然发送。session 据此不为它发调整方向的打断（裁定 R2） */
  heldForCard(hold: boolean): boolean
  /** 取队首准备放行（不出队）：空 / 被卡挡（非回应、没点仍然发送）/ 暂停回 undefined。
   *  暂停不挡队首的回应（裁定 R9：卡上已显示回应过，原来的单槽也不看暂停）——除非暂停正是这条回应自己被拒收 / fatal 放回引起的（那要等继续，不自动重试）。
   *  take(false) 也就是「不算卡的话现在能不能放」，收件箱让路用它判（canHostDeliver） */
  take(hold: boolean): QueueEntry | undefined
  /** deliverMessage 收下：出队，记成在跑的那条；direct = 空闲时当场直接投递的（fatal 不放回，同渲染层 queued=false） */
  accepted(id: number, direct: boolean): void
  /** 同步拒收：direct → 移出队列交回原端（原端放回输入框）；否则留在队首并暂停 */
  refused(id: number, direct: boolean): void
  onTurnDone(): void
  onFatal(): void
  onUnsent(): void
  size(): number
  /** 刚失败、被放回队首的那条（没有 = null） */
  failed(): number | null
  view(hold: boolean): QueueView
  clear(): QueueEntry[]
}

export function createUserQueue(now: () => number = Date.now): UserQueue {
  let items: QueueEntry[] = []
  let serial = 0, paused = false, redirect = false, interrupting = false, force = false
  /** 已交给 CLI、还没结束的那条；queued = 它是从队列里放出去的（fatal 时才放回） */
  let active: { entry: QueueEntry; queued: boolean } | null = null
  /** 自己引起暂停的那条（被同步拒收 / fatal 放回队首）：它是回应也不绕过暂停（R9 的例外），继续或它被收下 / 取消后作废 */
  let failedId: number | null = null
  const held = (hold: boolean): boolean => hold && items.length > 0 && items[0].kind !== 'cardAnswer' && !force
  /** 暂停时还能交出的队首：没被拒收 / fatal 放回过的回应（R9） */
  const passesPause = (e: QueueEntry): boolean => e.kind === 'cardAnswer' && e.id !== failedId
  const row = (e: QueueEntry): QueueRow => {
    // 助理代发的出处行不进队列条；「@ 引用展开段」宿主拼给 AI 的，也不进（先剥再截，截在半截的抬头就不会出现）。回应行的机读标记留给 queueRowText 剥
    const shown = stripRefBlock(e.origin === 'assistant' ? stripSendHead(e.display.text) : e.display.text)
    return {
    id: e.id, ...(e.ref ? { ref: e.ref } : {}),
    text: shown.length > QUEUE_ROW_TEXT ? (JSON.parse(JSON.stringify(headCut(shown, QUEUE_ROW_TEXT))) as string) : shown,
    images: e.display.images.length, files: e.display.files.length, origin: e.origin, kind: e.kind
    }
  }
  return {
    add(e) {
      // 队列空、也没有在跑的那条：上一次停止留下的「暂停」不该拦住这句直接投递（同渲染层 submit 的直接路径会把 paused 清掉）。
      // 还有在跑的那条时不清——停止后、收尾前插进来的消息照旧等用户点继续
      if (!items.length && !active) paused = false
      const entry: QueueEntry = { ...e, id: ++serial, at: e.at || now() }
      if (entry.kind === 'cardAnswer') {
        const k = items.findIndex(i => i.kind !== 'cardAnswer')
        items = k < 0 ? [...items, entry] : [...items.slice(0, k), entry, ...items.slice(k)]
      } else items = [...items, entry]
      return entry
    },
    canAdd: (kind) => kind === 'cardAnswer' || items.length < QUEUE_MAX,
    remove(id, explicit) {
      const e = items.find(i => i.id === id); if (!e || (e.explicit && e.explicit !== explicit)) return undefined
      const wasHead = items[0] === e
      items = items.filter(i => i.id !== id)
      if (failedId === id) failedId = null
      // 打断要求（调整方向）只属于被挑中、挪到队首的那条：它被取消了就一起落下（Task 7 修复轮 I-1）——
      // 不落的话，它被待答卡挡着没打断（R2）、卡一没了，下一次重新判就会为队首那条没人挑过的消息打断在跑的一轮
      // 「仍然发送」同理（P1b 尾巴 T3，2026-10-25）：它只给当时的队首放行一次——那条被取消了就作废，不顺延给下一条队首（原来下一条会穿过卡挡 / 暂停一次）
      if (wasHead) { redirect = false; interrupting = false; force = false }
      if (!items.length) paused = false
      return e
    },
    steer(id, interrupt = true) {
      const e = items.find(i => i.id === id); if (!e) return false
      // 「仍然发送」只属于点它那一刻的队首：调整方向换了队首（或对队首本身又下了别的指令）就作废，不顺延给被挑中的那条（复审 M5）
      items = [e, ...items.filter(i => i.id !== id)]; redirect = interrupt; paused = false; force = false
      return true
    },
    // 停止同时作废已点过的「仍然发送」，免得恢复后它偷偷放行一条
    pause() { paused = true; redirect = false; force = false },
    resume() { paused = false; failedId = null },
    // 队列空时点「仍然发送」是过期的点击，不留痕——否则下一条普通消息会绕过卡片挡。
    // **不解除暂停**（终审 M2）：暂停着又有待答卡时三端都同时给「继续」和「仍然发送」；它只让队首这一条穿过暂停一次（take），
    // 原来顺手把暂停也解了——卡一答，后面排着的全自己发出去，用户从没点过「继续」
    forceOnce() { if (!items.length) return; force = true },
    wantsInterrupt: () => redirect && !interrupting && !paused && items.length > 0,
    markInterrupting() { interrupting = true },
    heldForCard: held,
    take(hold) {
      if (!items.length || held(hold)) return undefined
      // 点过「仍然发送」的队首穿过暂停一次（M2）；收下（accepted）或被拒收（refused）都把它作废
      if (paused && !passesPause(items[0]) && !force) return undefined
      return items[0]
    },
    accepted(id, direct) {
      const e = items.find(i => i.id === id)
      items = items.filter(i => i.id !== id)
      active = e ? { entry: e, queued: !direct } : null
      force = false; redirect = false; interrupting = false
      if (failedId === id) failedId = null
      if (!items.length) paused = false
    },
    refused(id, direct) {
      if (direct) { items = items.filter(i => i.id !== id); return }
      // 暂停了就别再要求打断：留着 redirect，之后无关的一轮会被打断。
      // 记下是它引起的暂停：它是回应也不再绕过暂停（R9），不然每次重新判都重投一次、拒收一次。
      // 「仍然发送」一起作废（M2）：它现在能穿过暂停，留着的话之后每次重新判都会把这条重投一次；卡还挂着时继续了也不该绕过卡
      paused = true; redirect = false; interrupting = false; failedId = id; force = false
    },
    // 真结束了「正在打断」就该落下（卡片挡着没放行下一条时 accepted 不会来清）；
    // onUnsent 不清它——自己打断引出的 unsent 先于真结束到达，清了会再打断一次。
    // 打断要求（redirect）一起落下（裁定 R3）：它只表示「打断现在在跑的这一轮」，这一轮结束了，被挑中的那条留在队首照常等放行——
    // 不落的话，它没被放出去（卡挡着、拒收…）时，之后无关的下一轮会被白白打断
    onTurnDone() { active = null; interrupting = false; redirect = false },
    onFatal() {
      // 放回队首的那条记成「引起暂停的」：它是回应也不自动重发（fatal 一律等继续，R9 的例外）
      if (active?.queued && !active.entry.explicit && !items.some(i => i.id === active!.entry.id)) { items = [active.entry, ...items]; failedId = active.entry.id }
      active = null
      paused = items.length > 0
      redirect = false; interrupting = false
    },
    onUnsent() {
      active = null
      if (redirect || interrupting) return
      if (items.length) paused = true
    },
    size: () => items.length,
    failed: () => failedId,
    view: hold => ({ items: items.filter(e => !e.explicit).map(row), paused, interrupting, holdForCard: held(hold), ...(paused && items.length > 0 && passesPause(items[0]) ? { headAnswerSends: true as const } : {}) }),
    clear() { const all = items; items = []; active = null; paused = false; redirect = false; interrupting = false; force = false; failedId = null; return all }
  }
}
