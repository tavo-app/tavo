// 电脑对话的待发送队列：只是主进程共用队列（main/agentChat/userQueue.ts，P1b）的一份镜像。
//
// 队列本身、什么时候放下一条、调整方向 / 停止 / 继续 / 仍然发送，全在主进程（电脑和手机共用一份）；
// 这里只做两件主进程做不了的事：
//   1. 镜像：queue.status 推来整份就整份换掉（只给工具栏画队列条），不自己推演
//   2. 草稿表：按 ref（入队时这边生成的随机串）记芯片 / 附件 / 缩略图 / 带本机路径的文件——
//      取消排队时（queue.returned）放回输入框，放行时（queue.released）建气泡要用。主进程只拿得到显示用的文字和个数
// 放出去的那条（在跑）另记一格：fatal 把它放回队首、或它被同步拒收留在队首时（下一份 queue.status 里又有它），草稿回到表里——
// 之后取消照样放回芯片与附件、再放行照样记甘特；真结束（turn.done / message.unsent）或没被放回就丢掉。
// 渲染层重新加载会连本窗口的会话一起收掉（killAgentChatSessionsForWebContents），所以那种情况镜像从空开始是对的；
// 但接管 / 切视图重新挂载 / 团队面板点进来接上的是**还在跑的**会话，主进程那份可能还排着（暂停 / 被卡挡着时不会再推）——
// 所以 attachTo 订阅之后读一次整份（agentChat:queueRead，裁定 R12）。镜像按 attachTo 传进来的 sid 取，不按渲染时的 sessionId：
// attachTo 早于 setSessionId 的那次重渲染，preload 订阅时同步回放攒下的事件，按渲染时的判会把它们丢掉（放行那条的气泡就没了）。
import type { MentionRef } from '../../../../shared/assistantMention.ts'
import { useRef, useState } from 'react'
import type { ChatEvent, EnqueueResult, QueueViewWire } from '../../../../shared/agentChat.ts'
import { queueRowText } from '../../../../shared/chatCard.ts'
import type { SentFile } from '../../../../shared/attachments.ts'
import type { SentRef } from '../../../../shared/sentRef.ts'
import type { AttachmentItem } from './useAttachments'
import type { DictChip } from './chips.ts'
import type { ImageRefMap } from './imageRefs.ts'

/** 这条在界面上的样子：你打的字（芯片已展开）+ 缩略图 + 文件元数据（不是拼给 CLI 的那串路径） */
/** mentions：助理对话里发送那一刻按正文 `@标签` 解析出的点名项（主进程据此登记授权并拼点名块；其余对话没有） */
export interface SendMeta { text: string; images: { path: string; url: string }[]; files?: SentFile[]; mentions?: MentionRef[]; /** 正文里引用的文件 / 技能 / 插件…（气泡画芯片） */ refs?: SentRef[] }
/** 输入框发送时的原样（芯片未展开、附件条目）：取消排队 / 投递失败时放回输入框 */
/** imageRefs：发送那刻图片的 `@图片N` 序号表（imageRefs.ts）——放回输入框时正文里的引用要对得上图 */
export interface SendDraft { text: string; chips: DictChip[]; items: AttachmentItem[]; imageRefs?: ImageRefMap }
export interface DeskDraft extends SendDraft {
  /** 建气泡用的缩略图（主进程只带路径） */
  thumbs: { path: string; url: string }[]
  /** 建气泡用的全文（主进程 queue.released 带的 display.text 截到 4000 字）与带本机路径的文件（主进程只带名字 / 类型 / 大小） */
  shown?: string
  files?: SentFile[]
  refs?: SentRef[]
}
export type QueueRow = QueueViewWire['items'][number]
export const EMPTY_QUEUE: QueueViewWire = { items: [], paused: false, interrupting: false, holdForCard: false }

export function createDraftBook(): { put(ref: string, d: DeskDraft): void; take(ref: string): DeskDraft | undefined; peek(ref: string): DeskDraft | undefined; clear(): void } {
  const book = new Map<string, DeskDraft>()
  return {
    put: (ref, d) => { book.set(ref, d) },
    take: (ref) => { const d = book.get(ref); book.delete(ref); return d },
    peek: (ref) => book.get(ref),
    clear: () => { book.clear() }
  }
}
export type DraftBook = ReturnType<typeof createDraftBook>

/** 调用方（AgentChatView）要做的事：released 建气泡 / 记甘特；unreleased 撤回气泡、报原因；returned 把草稿放回输入框 */
export type MirrorOut =
  | { k: 'released'; ref?: string; local: boolean; draft?: DeskDraft; display: Extract<ChatEvent, { k: 'queue.released' }>['display'] }
  | { k: 'unreleased'; ref?: string; reason: string }
  | { k: 'returned'; draft: SendDraft }
  | null

export interface QueueMirror {
  drafts: DraftBook
  view(): QueueViewWire
  onEvent(e: ChatEvent): MirrorOut
  /** 发 agentChat:queueRead 那一刻记一下（已收到几份 queue.status） */
  readToken(): number
  /** 读回来的整份：只在发请求之后没再收到 queue.status 时用（之后推来的更新，不能被它盖回去）；null = 主进程没有队列，不动。回是否用了 */
  applyRead(q: QueueViewWire | null, token: number): boolean
}

export function createQueueMirror(): QueueMirror {
  let view = EMPTY_QUEUE
  let statusSeen = 0
  const drafts = createDraftBook()
  /** 放出去、还没结果的那条（同一会话同时只有一条在跑）。fatal 后 ended：等下一份 queue.status 看它有没有被放回队首 */
  let inFlight: { ref: string; draft: DeskDraft; ended: boolean } | null = null
  const putBack = (): void => { if (inFlight) drafts.put(inFlight.ref, inFlight.draft); inFlight = null }
  return {
    drafts,
    view: () => view,
    readToken: () => statusSeen,
    applyRead(q, token) {
      if (!q || token !== statusSeen) return false
      view = q
      return true
    },
    onEvent(e) {
      switch (e.k) {
        case 'queue.status':
          statusSeen++
          view = e.q
          if (inFlight) {
            if (e.q.items.some((i) => i.ref === inFlight!.ref)) putBack()
            else if (inFlight.ended) inFlight = null
          }
          return null
        case 'queue.released': {
          const d = e.ref ? drafts.take(e.ref) : undefined
          inFlight = d && e.ref ? { ref: e.ref, draft: d, ended: false } : null
          return { k: 'released', ...(e.ref ? { ref: e.ref } : {}), local: !!d, ...(d ? { draft: d } : {}), display: e.display }
        }
        case 'queue.unreleased':
          if (inFlight && inFlight.ref === e.ref) putBack()
          return { k: 'unreleased', ...(e.ref ? { ref: e.ref } : {}), reason: e.reason }
        case 'queue.returned': {
          let d = e.ref ? drafts.take(e.ref) : undefined
          if (!d && inFlight && inFlight.ref === e.ref) { d = inFlight.draft; inFlight = null }
          return { k: 'returned', draft: d ? { text: d.text, chips: d.chips, items: d.items, ...(d.imageRefs ? { imageRefs: d.imageRefs } : {}) } : { text: e.text, chips: [], items: [] } }
        }
        case 'turn.done':
        case 'message.unsent':
          inFlight = null
          return null
        case 'error':
          if (e.fatal && inFlight) inFlight.ended = true
          return null
        default:
          return null
      }
    }
  }
}

/** 队列行显示的文字（回应那条剥掉机读标记）。定义挪到 shared/chatCard.ts：手机 chat 回包的 queue 由主进程用同一份剥（P1b Task 7） */
export { queueRowText }

/** 入队没成（agentChat:enqueue 回 ok:false）在输入框上方怎么提示：文字就是主进程给的那句（已按界面语言、走词典）。
 *  排满了（reason queue-full，两端一起 30 条，P1b 尾巴 T2）画成会自己消失的黄条——字已放回输入框，等前面的发完再排就行；其余失败照旧红条 */
export function enqueueFailNotice(r: Extract<EnqueueResult, { ok: false }>): { text: string; fatal: boolean } {
  return { text: r.error, fatal: r.reason !== 'queue-full' }
}

/** 队列行要不要画「手机」小标：只给手机排的普通消息。回应那一行不画（终审 M9）——团队面板上答的卡进队列时也记成 origin phone
 *  （放行时要推 user.message，session.ts deliverCardAnswer），按 origin 画的话用户明明在电脑上答的却标成「手机」；回应的出处本来就不准，卡上也已显示回应过 */
export function queueRowPhoneTag(row: { origin: string; kind: string }): boolean {
  return row.origin === 'phone' && row.kind !== 'cardAnswer'
}

/** 一个对话视图同时只接一个会话：按会话 id 取镜像，换了会话就换一份（旧会话的草稿随之丢掉；主进程那份队列由会话收尾清）。
 *  of 由 attachTo 的 sid 驱动（订阅、回放、读整份都用它）；peek 给渲染用——渲染时的 sessionId 还没跟上时读到的是空 */
export function createMirrorBox(): { of(sid: string): QueueMirror; peek(sid: string | null): QueueMirror | null } {
  let sid: string | null = null
  let m = createQueueMirror()
  return {
    of(s) { if (sid !== s) { sid = s; m = createQueueMirror() } return m },
    peek: (s) => (s !== null && sid === s ? m : null)
  }
}

export function useMainQueue(sessionId: string | null): {
  sessionId: string | null; view: QueueViewWire; drafts: DraftBook
  /** attachTo 收到的每个事件：按 attachTo 的 sid 进镜像（不按渲染时的 sessionId，见文件头） */
  onEvent(sid: string, e: ChatEvent): MirrorOut
  /** attachTo 订阅（回放）之后调：读一次主进程那份整份 */
  attach(sid: string): void
} {
  const boxRef = useRef<ReturnType<typeof createMirrorBox> | null>(null)
  if (!boxRef.current) boxRef.current = createMirrorBox()
  const box = boxRef.current
  const [, rerender] = useState(0)
  // 渲染只 peek、不换镜像：有会话时 attachTo 必然先接上它（handleSend / 接管都是先 attachTo），渲染时的 sessionId 落后时读到空
  const cur = box.peek(sessionId)
  return {
    sessionId,
    view: cur ? cur.view() : EMPTY_QUEUE,
    // 没接上会话时没人入队（enqueueFollowup 要 sessionId）；给一份用完即丢的，免得调用方判空
    drafts: cur ? cur.drafts : createDraftBook(),
    onEvent: (sid, e) => {
      const out = box.of(sid).onEvent(e)
      if (e.k === 'queue.status') rerender((n) => n + 1)
      return out
    },
    attach: (sid) => {
      const m = box.of(sid)
      const token = m.readToken()
      void window.api.agentChat.queueRead(sid)
        .then((q) => { if (box.peek(sid) === m && m.applyRead(q, token)) rerender((n) => n + 1) })
        .catch(() => { /* 读不到就等下一次 queue.status，界面不报错 */ })
    }
  }
}
