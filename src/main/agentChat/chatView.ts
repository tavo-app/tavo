// 主进程按会话跑电脑同一份归约器（2026-10-22，手机对话同源 P1a）。
//
// 为什么：手机原来只拿主进程记的一份纯文字摘要（transcript.ts），工具调用一条都没有；电脑上每一轮长什么样由渲染层
// reduce.ts 算。归约器是纯逻辑，挪到 shared 后主进程在唯一事件出口 emitEvent 上再喂一份，看到的事件与渲染层完全一致
//（静默的 slash 回执两边都看不到；卡片、审批、插件调用都经 emitEvent）。
// 渲染层自己合成、主进程看不到的三样由调用方补：电脑打的用户消息（noteUser）、电脑点卡（push card.status）、插件产出（push turn.output）。
//
// 与渲染层那份的两处不同（都只为内存）：大字段只留尾巴（手机最多看 8 KB）；最多留 200 轮（渲染层 60），让手机窗口几乎都落在这份里、
// 很少碰到和磁盘存档拼接的边界。
import { createChatReducer, type ChatView, type Notice } from '../../shared/chatReduce.ts'
import { isReviewDraftEvent } from '../../shared/roomReviewDraft.ts'
import type { ChatEvent } from '../../shared/agentChat.ts'
import type { SentFile } from '../../shared/attachments.ts'
import { headCut, tailCut } from '../../shared/textCut.ts'

export const MAIN_DETAIL_CAP = 16384
export const MAIN_MAX_TURNS = 200
const DISPLAY_TEXT_MAX = 4000

export interface SendDisplay {
  text: string
  /** 电脑那边这条消息的 seq（SentMessage.seq）：磁盘存档里同一条用的就是它，拼接时按它对齐 */
  seq?: number
  images?: string[]
  /** path 只有 Bot 对话给：它在电脑上画的就是主进程这份，点文件要打得开。发给手机的只有名字（main/phone/chatView.ts） */
  files?: { name: string; kind: string; size: number; path?: string }[]
}

/** 手机状态行里那条「没有失败卡的致命错误」（chat 回包 status.notice，P1a 遗留 E1）。text 是主进程推的原文（封顶 NOTICE_TEXT_MAX），kind 同 Notice.kind */
export interface ChatNoticeBrief { text: string; kind?: Notice['kind'] }
export const NOTICE_TEXT_MAX = 500

export interface ChatViewStore {
  push(sessionId: string, e: ChatEvent): void
  noteUser(sessionId: string, d: SendDisplay): void
  view(sessionId: string): ChatView | null
  /** 正常结束的这一轮最后一段完整文字的序号，不从历史或进度猜。 */
  completedReplySeq(sessionId: string): number | undefined
  /** 最近一条致命错误——只在它之后还没开始新的一轮（turn.start / 用户轮）、最后一轮没有失败卡（手机已画了失败卡）、不忙时给 */
  notice(sessionId: string): ChatNoticeBrief | undefined
  drop(sessionId: string): void
}

// 截断一律不从一对代理项中间切开（shared/textCut.ts，终审 F4）：半个表情进了回包，iOS 整份都解不开。
// **裁出来的那截要复制一份**（M9 实测，main-memory.md）：V8 的 slice 出来的串会拽着原串，200 KB 的输出裁成 16 KB 后留在这里的仍是整个 200 KB——
// 裁尾等于没裁（每会话 19 MB 而不是 2 MB）。JSON 来回一趟得到一份新的扁平串（内容逐字不变，含落单的代理项），原串才放得掉；只在真裁了的时候做
const tail = (s: string, cap: number): string => (s.length > cap ? (JSON.parse(JSON.stringify(tailCut(s, cap))) as string) : s)
/** 头部截断 + 复制：parseSendDisplay 用（电脑发话不设长度上限，贴进 1 MB 日志不能整份拽在用户轮里） */
const head = (s: string, cap: number): string => (s.length > cap ? (JSON.parse(JSON.stringify(headCut(s, cap))) as string) : s)
/** 同 parseSendDisplay 的文字上限与复制：共用队列入队时没带（或带了形状不对的）显示信息，界面那份拿截断后的原文代替（session.ts enqueueDesk） */
export const capDisplayText = (s: string): string => head(s, DISPLAY_TEXT_MAX)

export function capEvent(e: ChatEvent, cap = MAIN_DETAIL_CAP): ChatEvent {
  if (e.k === 'exec.start' || e.k === 'exec.changes') return e.detail.length > cap ? { ...e, detail: tail(e.detail, cap) } : e
  if (e.k === 'exec.done') {
    const out = e.output.length > cap
    const det = typeof e.detail === 'string' && e.detail.length > cap
    if (!out && !det) return e
    return { ...e, ...(out ? { output: tail(e.output, cap) } : {}), ...(det ? { detail: tail(e.detail as string, cap) } : {}) }
  }
  return e
}

/** IPC 进来的显示信息：渲染层是可信的，但形状照样校验，多余字段（含文件绝对路径）丢掉 */
export function parseSendDisplay(raw: unknown, keepPath = false): SendDisplay | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.text !== 'string') return null
  const out: SendDisplay = { text: head(r.text, DISPLAY_TEXT_MAX) }
  if (typeof r.seq === 'number' && Number.isFinite(r.seq)) out.seq = r.seq
  if (Array.isArray(r.images)) out.images = r.images.filter((p): p is string => typeof p === 'string').slice(0, 20)
  if (Array.isArray(r.files)) {
    out.files = r.files.flatMap((f) => {
      if (!f || typeof f !== 'object') return []
      const x = f as Record<string, unknown>
      return typeof x.name === 'string' ? [{ name: headCut(x.name, 200), kind: typeof x.kind === 'string' ? x.kind : 'file', size: typeof x.size === 'number' ? x.size : 0, ...(keepPath && typeof x.path === 'string' ? { path: x.path } : {}) }] : []
    }).slice(0, 20)
  }
  return out
}

type Reducer = Pick<ReturnType<typeof createChatReducer>, 'push' | 'view'>

export interface ChatViewStoreOptions {
  changed?: (sessionId: string) => void
  /** 电脑上打的一句话记进来时通知一声（记忆索引要知道这一轮问的是什么，assistant/recall.ts noteAssistantQuestion） */
  asked?: (sessionId: string, text: string) => void
  /** 一轮开始 / 结束、会话收掉（收掉时在丢弃之前叫，还读得到）。协作时间线靠它存过程（crewTrace.ts） */
  mark?: (sessionId: string, at: 'start' | 'done' | 'drop') => void
  /** 测试注入：归约器工厂（默认 createChatReducer({ maxTurns: MAIN_MAX_TURNS })） */
  makeReducer?: () => Reducer
  /** 测试注入：出错日志（默认 console.error） */
  log?: (...args: unknown[]) => void
}

/**
 * **这份只给手机看，绝不能改变或打断电脑现有行为**（裁定 R7，2026-10-22 审查）。调用点都在投递主路上：
 * emitEvent（发给渲染层之前）、deliverMessage 点卡回应（真正投递 / 暂停复位之前）、start 与 send 的 noteUser（会话已建 / 消息已送出之后）——
 * 这里一抛，点卡回应送不到 CLI、启动成功却报失败留下孤儿会话、已送出的气泡被撤回。所以 push / noteUser / view 内部兜住一切异常：
 * 不往外抛；丢掉这个会话的归约器（坏状态不继续累积，之后的事件从空开始建新的——手机那段退回读盘前缀，可接受）；每会话只记一次日志。
 */
export function createChatViewStore(opts: ChatViewStoreOptions = {}): ChatViewStore {
  const makeReducer = opts.makeReducer ?? (() => createChatReducer({ maxTurns: MAIN_MAX_TURNS }))
  const log = opts.log ?? ((...args: unknown[]) => console.error(...args))
  const map = new Map<string, Reducer>()
  /** 出过错、已记过日志的会话；drop 时清 */
  const failed = new Set<string>()
  /** 每会话最近一条还算数的致命错误（notice 读它）。**不按 notices 的 id / 下标记**：同文同 fatal 的会被归约器合并成一条计数（id 不变），
   *  归约器重建时 id 又从 1 数——这里只看事件：fatal（不带失败卡）记下，之后一来 turn.start / 用户轮（手机的 user.message、电脑的 noteUser）就作废；
   *  fatal 放回队首后点继续重发那一轮没有新的用户轮，靠 turn.start 作废。归约器被丢掉 / drop 时一起清 */
  const fatal = new Map<string, ChatNoticeBrief>()
  // 每个活会话只记一个序号；不复制正文。没有范围清楚的 turn.start / turn.done 时不签发正文。
  const replies = new Map<string, { open: boolean; seq?: number }>()
  const invalidateReply = (id: string) => {
    const r = replies.get(id)
    if (r?.open) r.seq = undefined
    else replies.delete(id)
  }
  const get = (id: string): Reducer => {
    let r = map.get(id)
    if (!r) { r = makeReducer(); map.set(id, r) }
    return r
  }
  const fail = (id: string, where: string, err: unknown): void => {
    map.delete(id)
    fatal.delete(id)
    replies.delete(id)
    if (failed.has(id)) return
    failed.add(id)
    try { log('[chatView] 主进程对话整理出错，丢掉这个会话的整理结果从空重来（手机那段退回读盘，电脑不受影响）', id, where, err) } catch { /* 日志本身出错也不能往外抛 */ }
  }
  return {
    push(id, e) {
      if (!id) return
      try {
        const reducer = get(id)
        reducer.push(capEvent(e))
        if (e.k === 'turn.start') replies.set(id, { open: true })
        else if (e.k === 'text.done') {
          const reply = replies.get(id)
          if (reply?.open) {
            const turn = reducer.view().turns.at(-1)
            reply.seq = turn?.role === 'assistant' && turn.text === e.text && e.text.trim() ? turn.seq : undefined
          } else replies.delete(id)
        } else if (e.k === 'turn.done') {
          const reply = replies.get(id)
          if (reply?.open && reply.seq !== undefined && !e.interrupted && !e.pausedForCard) reply.open = false
          else replies.delete(id)
        } else if (e.k === 'message.unsent' || (e.k === 'error' && e.fatal)) replies.delete(id)
        else if (e.k === 'user.message' || e.k === 'text.delta' || e.k === 'exec.start' || e.k === 'exec.done') invalidateReply(id)
        if (e.k === 'turn.start' || e.k === 'user.message') fatal.delete(id)
        // 带失败卡的（Codex 分好类的失败）归约器开一轮失败卡、不进 notices，手机已经画了，不用再报
        else if (e.k === 'error' && e.fatal && !e.failure) fatal.set(id, { text: head(e.message, NOTICE_TEXT_MAX), ...(e.kind ? { kind: e.kind } : {}) })
      } catch (err) { fail(id, 'push', err) }
      if (opts.changed && !isReviewDraftEvent(e)) opts.changed(id)
      if (e.k === 'turn.start' || e.k === 'turn.done') opts.mark?.(id, e.k === 'turn.start' ? 'start' : 'done')
    },
    noteUser(id, d) {
      if (!id) return
      try {
        const text = (d.text ?? '').trim()
        if (!text && !d.images?.length && !d.files?.length) return
        invalidateReply(id)
        fatal.delete(id) // 电脑上又说了一句：之前那条致命错误翻篇了
        opts.asked?.(id, text)
        opts.changed?.(id) // coalesced notification is delivered after this synchronous reduction
        const r = get(id)
        r.push({ k: 'user.message', text })
        const turns = r.view().turns
        const u = turns[turns.length - 1]
        if (u?.role !== 'user') return
        if (typeof d.seq === 'number') u.seq = d.seq
        if (d.images?.length) u.images = d.images.map((path) => ({ path, url: '' }))
        // 手机只看名字 / 大小 / 类型：path 留空（电脑上的绝对路径不往外带）；kind 来自渲染层、形状已在 parseSendDisplay 校验过是 string
        if (d.files?.length) u.files = d.files.map((f): SentFile => ({ ...f, kind: f.kind as SentFile['kind'], path: f.path ?? '' }))
      } catch (err) { fail(id, 'noteUser', err) }
    },
    view(id) {
      try { return map.get(id)?.view() ?? null } catch (err) { fail(id, 'view', err); return null }
    },
    completedReplySeq(id) {
      const reply = replies.get(id)
      return reply?.open === false ? reply.seq : undefined
    },
    notice(id) {
      const n = fatal.get(id)
      if (!n) return undefined // 绝大多数时候到这里就返回了：下面要现算一份 view，只在真有一条待报的 fatal 时才算
      try {
        const v = map.get(id)?.view()
        if (!v || v.busy || v.turns[v.turns.length - 1]?.failure) return undefined
        return n
      } catch (err) { fail(id, 'notice', err); return undefined }
    },
    drop(id) {
      opts.changed?.(id)
      opts.mark?.(id, 'drop')
      map.delete(id)
      failed.delete(id)
      fatal.delete(id)
      replies.delete(id)
    }
  }
}
