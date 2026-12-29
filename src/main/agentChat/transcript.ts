// 每个会话的对话摘要，留在主进程里。**零 import，能单测。**
//
// ── 为什么主进程要记这个（2026-08-30）────────────────────────────
// 手机端第二步是「收发消息」。发那半直接进主进程就行；**收那半原来无处可取** ——
// 对话内容只活在渲染层那个 AgentChatView 组件的归约器里，当时画布会把视口外的面板整个卸掉，
// 「手机上能不能看到回复」会取决于「你电脑上的画布此刻滚到哪儿」。
// （现在面板一直挂着：视口外 / 折叠 / 后台空间只 hidden 不卸载，见 03b「多画布空间」；
// 但渲染层那份仍不出渲染进程，手机要的东西还是得主进程自己记。）
//
// 所以在主进程留一份。主进程手里本来就有完整事件流，记下来几乎不花什么。
//
// ── 2026-10-22 起这份只服务旧路径 ────────────────────────────────
// 手机网页与 iOS 读 AI 对话改走 `chat` 动作：主进程按会话跑电脑同一份归约器（chatView.ts），
// 工具调用 / 卡片 / 失败都和电脑一致（phone/chatView.ts 整理、phone/chatAction.ts 回包）。
// 这里的纯文字摘要留给 `transcript` 动作：终端、旧 App、老电脑退回时用——回包形状只加不改。
//
// ── 只记「说完的话」，不记流式增量 ──────────────────────────────
// 挂在 `text.done`（每轮一次）而不是 `text.delta`（每几十毫秒一次）。
// 挂错地方会让这份记录变成事件流上的热点 —— 而它只是给手机看的旁支。
//
// ── 有上限，而且是两层 ────────────────────────────────────────────
// ① 每个会话留多少条  ② 每条留多长
// 少了哪一层都能被撑爆：一个会话聊上几百轮，或者一次贴进来一份几 MB 的日志。
// 用户长期高强度使用这个软件，无上限的驻留结构就是泄漏。

import { tm } from '../../shared/i18n/current.ts'
import type { CardAnswer, CardStatus, ChatCard } from '../../shared/chatCard.ts'
// 下面所有截断都不从一对代理项中间切开（终审 F4）：半个表情进了回包，iOS 的 JSONDecoder 整份都解不开
import { headCut } from '../../shared/textCut.ts'

/** 一条对话记录。**不含执行项/工具调用** —— 手机上要看的是「它说了什么」，
 *  不是「它跑了哪些命令」，后者在小屏上只会把正文挤没。
 *  **征询卡例外**（2026-10-21）：AI 摆了卡就停下来等你，卡本身就是「它说了什么」——
 *  只记卡、text 留空（手机层 phone/cards.ts 再给旧 App 补一句兜底文字）。一张卡受 CARD_LIMITS.bytes（8KB）限制。 */
export interface TranscriptEntry {
  role: 'user' | 'assistant'
  text: string
  at: number
  card?: ChatCard
}

/** 卡片摆出之后的状态变化（已回应 / 取消 / 过期）。落盘记录里的旧卡也要按它改，见 phone/history.ts */
export interface CardState { status: CardStatus; answer?: CardAnswer }

/** 每个会话留多少条。40 条 ≈ 20 个来回，手机上翻起来也就到头了 */
export const MAX_ENTRIES = 40
/** 单条留多长。超出截断并标出来 —— **不能悄悄截**，
 *  否则用户以为 agent 就说了这么多 */
export const MAX_TEXT = 4000

export interface TranscriptStore {
  /** 记一条。text 为空白时**不记** —— 空气泡在手机上尤其莫名其妙 */
  push(sessionId: string, role: TranscriptEntry['role'], text: string, at: number): void
  /** 记「正在说的那半句」。**这一条是挂在 text.delta 上的**（见文件头那段
   *  「只记说完的话」—— 那条现在只对**历史**成立，正在说的这一句要另存）。
   *
   *  用户实测反馈：手机上不是流式输出，一句话要等它整段说完才出现，
   *  长回答就是干等几十秒盯着一个「正在想…」。
   *
   *  代价可控：**一个会话只留一条**，而且封顶。说完时由 push 顺手清掉。
   *
   *  2026-10-22 起 notePartial 只用来**整句设置 / 清空**（新一轮 turn.start 时传空串清掉上一轮被中断的残留）；
   *  流式的一小截一小截用 appendPartial 累加。 */
  notePartial(sessionId: string, text: string): void
  /** 「正在说的那半句」加一截（2026-10-22 修：三家 CLI 的 text.delta 都是**增量**，原来按全文覆盖，手机上只剩最后一截）。
   *  封顶后多出来的直接不要——保持前缀稳定，手机按长度 + 末尾几个字做的增量（transcriptDelta.ts）才对得上 */
  appendPartial(sessionId: string, delta: string): void
  /** 正在说的那半句；没有就是空串 */
  partial(sessionId: string): string
  /** 记「此刻在做什么」（工具调用的标签，如「运行 npm test」）；null = 清掉。
   *  **不进历史** —— 文件头那条「不含执行项」对记录仍然成立，这只是一格会被覆盖的状态：
   *  手机上 AI 在跑命令 / 读文件那几十秒，不然对话区是静止的（2026-10-02 真机回归用户问「为什么没有正在处理的提示」）。
   *  说完一句（push）、开始吐字、工具结束、这一轮结束都会清。 */
  noteActivity(sessionId: string, label: string | null): void
  /** 此刻在做什么；没有就是空串 */
  activity(sessionId: string): string
  /** 卡在审批上：记下等的是哪一项（审批卡片标题）；null = 不等了。
   *  和 activity 分开存 —— 审批放行之后工具才真的开始跑，那时 activity 还要在 */
  noteAwaiting(sessionId: string, title: string | null): void
  /** 在等审批的那一项；没在等就是空串 */
  awaiting(sessionId: string): string
  /** 记一张摆出来的卡（card.show）。同 id 再来一次只更新、不重复记 */
  pushCard(sessionId: string, card: ChatCard, at: number): void
  /** 卡的状态变了（card.status）：改记录里那张，并单独记一笔——卡若早于电脑上那份落盘记录，记录里只剩它，靠这笔改状态 */
  cardStatus(sessionId: string, cardId: string, state: CardState): void
  /** 这个会话里各张卡最新的状态（只留最近 MAX_ENTRIES 张） */
  cardStates(sessionId: string): ReadonlyMap<string, CardState>
  /** 取最近若干条，**旧的在前**（手机上从上往下读） */
  recent(sessionId: string, n?: number): TranscriptEntry[]
  /** 会话没了就丢掉它那份 —— 不清的话，开一天软件攒下的是所有关过的会话 */
  drop(sessionId: string): void
  size(sessionId: string): number
}

export function createTranscriptStore(
  maxEntries = MAX_ENTRIES,
  maxText = MAX_TEXT
): TranscriptStore {
  const byId = new Map<string, TranscriptEntry[]>()
  /** 每个会话「正在说的那半句」。**一个会话最多一条**，说完即清 */
  const live = new Map<string, string>()
  /** 每个会话「此刻在做什么」，一格、覆盖、封顶 160 字（只给手机看个进度） */
  const doing = new Map<string, string>()
  /** 每个会话「卡在哪一项审批上」，同样一格 */
  const waitingFor = new Map<string, string>()
  /** 每个会话各张卡的最新状态（封顶 maxEntries 张，旧的先丢） */
  const cards = new Map<string, Map<string, CardState>>()
  const append = (sessionId: string, entry: TranscriptEntry): void => {
    let list = byId.get(sessionId)
    if (!list) {
      list = []
      byId.set(sessionId, list)
    }
    list.push(entry)
    if (list.length > maxEntries) list.splice(0, list.length - maxEntries)
  }
  return {
    pushCard(sessionId, card, at) {
      if (!sessionId || !card?.id) return
      const list = byId.get(sessionId)
      const i = list ? list.findIndex((e) => e.card?.id === card.id) : -1
      if (list && i >= 0) list[i] = { ...list[i], card }
      else append(sessionId, { role: 'assistant', text: '', at, card })
    },
    cardStatus(sessionId, cardId, state) {
      if (!sessionId || !cardId) return
      const list = byId.get(sessionId)
      const e = list?.find((x) => x.card?.id === cardId)
      if (e?.card) e.card = { ...e.card, status: state.status, ...(state.answer ? { answer: state.answer } : {}) }
      let m = cards.get(sessionId)
      if (!m) { m = new Map(); cards.set(sessionId, m) }
      m.delete(cardId)
      m.set(cardId, state)
      if (m.size > maxEntries) m.delete(m.keys().next().value as string)
    },
    cardStates(sessionId) {
      return cards.get(sessionId) ?? new Map()
    },
    noteActivity(sessionId, label) {
      if (!sessionId) return
      const t = (label ?? '').replace(/\s+/g, ' ').trim()
      if (!t) doing.delete(sessionId)
      else doing.set(sessionId, t.length > 160 ? headCut(t, 160) + '…' : t)
    },
    activity(sessionId) {
      return doing.get(sessionId) ?? ''
    },
    noteAwaiting(sessionId, title) {
      if (!sessionId) return
      const t = (title ?? '').replace(/\s+/g, ' ').trim()
      if (!t) waitingFor.delete(sessionId)
      else waitingFor.set(sessionId, t.length > 160 ? headCut(t, 160) + '…' : t)
    },
    awaiting(sessionId) {
      return waitingFor.get(sessionId) ?? ''
    },
    notePartial(sessionId, text) {
      if (!sessionId) return
      const t = text ?? ''
      // 封顶。超长的那部分**直接不要**，不做拼接 ——
      // 这是给手机看个进度，不是完整记录（完整的在 push 那份里）
      live.set(sessionId, headCut(t, maxText))
    },
    appendPartial(sessionId, delta) {
      if (!sessionId || !delta) return
      const cur = live.get(sessionId) ?? ''
      // 封顶就不再接：切点落在一对代理项中间时只留了 maxText - 1 个码元，这时再往后接就会把那个被丢掉的表情「跳过去」、
      // 把不相邻的字拼在一起，所以差一个码元也算满（自然长到正好 maxText - 1 的那句少接一个字，无妨：这里只是给手机看个进度）
      if (cur.length >= maxText - 1) return
      const next = cur + delta
      live.set(sessionId, headCut(next, maxText))
    },
    partial(sessionId) {
      return live.get(sessionId) ?? ''
    },
    push(sessionId, role, text, at) {
      // 这一轮说完了 → 把「正在说」清掉，否则手机上会同时看到
      // 完整的那条和残缺的半句
      live.delete(sessionId)
      doing.delete(sessionId)
      waitingFor.delete(sessionId)
      if (!sessionId) return
      const t = (text ?? '').trim()
      if (!t) return
      // 截出来的那截复制一份（V8 的 slice 拽着原串，超过 4000 字的回答每会话最多 40 条都会连原文一起留着；同 chatView.ts 的 capEvent，内容逐字不变）
      const clipped = t.length > maxText ? (JSON.parse(JSON.stringify(headCut(t, maxText))) as string) + '\n' + tm('errCore.phone.truncatedMore', { n: t.length - maxText }) : t
      // 超了从最旧的丢（append 里）。**不 clear()** —— 那会让手机上的记录周期性整段消失
      append(sessionId, { role, text: clipped, at })
    },
    recent(sessionId, n = maxEntries) {
      const list = byId.get(sessionId)
      if (!list) return []
      return list.slice(-n)
    },
    drop(sessionId) {
      byId.delete(sessionId)
      live.delete(sessionId)
      doing.delete(sessionId)
      waitingFor.delete(sessionId)
      cards.delete(sessionId)
    },
    size(sessionId) {
      return byId.get(sessionId)?.length ?? 0
    }
  }
}
