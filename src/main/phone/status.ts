import type { ChatCard, ChooseBody } from '../../shared/chatCard.ts'
import { CARD_INTERACTIVE } from '../../shared/chatCard.ts'
import { deskOnlyReason, type PhoneCardDesk } from './cards.ts'
import { attachSummaries, historyKeysOf, lookupSummaries, type SummariesOf } from './summaries.ts'

type TermState = 'running' | 'approval' | 'done'

/** 渲染层给的一条「等你 / 在跑」（collect.ts 的 PhoneLive；主进程不引渲染层代码，这里只写用得到的字段） */
export interface LiveRow {
  id: string
  kind: 'terminal' | 'agent'
  title: string
  projectId: string
  projectName: string
  state?: TermState
  ask?: { kind: 'approval' | 'card'; title: string }
  startedAt?: number
  doneAt?: number
  historyKey?: string
  attention?: true
  [k: string]: unknown
}

export interface StatusView {
  waiting: LiveRow[]
  running: LiveRow[]
  finished: unknown[]
}

/** 待回应那张卡在手机上的摘要（列表行打「手机可答 / 到电脑上」标签、通知里一点就答都用它） */
export interface LiveCard {
  id: string
  kind: ChatCard['kind']
  title: string
  /** 手机现在能不能答（不是花钱 / 协作 / 团队成员的卡） */
  respondable: boolean
  desk?: PhoneCardDesk
  /** 一点就能答的选项：只有单选、选项 ≤ 4 的选择卡才给（手表 / 通知按钮放得下）；其余要进对话里答 */
  quick?: { id: string; label: string; recommended?: true }[]
}

export type NoticeKind = 'approval' | 'card' | 'done' | 'running'

/** 一条提醒。**同一件事 key 不变**：手机据此判断「这条提醒过没有」，推送服务据此去重 */
export interface PhoneNotice {
  key: string
  kind: NoticeKind
  sessionId: string
  /** 对话存档名：点通知直接进对话要它（同 PhoneLive.historyKey） */
  historyKey?: string
  sessionKind: 'terminal' | 'agent'
  projectId: string
  projectName: string
  /** 会话名 */
  title: string
  /** 原文（不带「等你回应：」这种前缀——前缀由手机按自己的界面语言拼）：
   *  卡片标题 / 等你允许的那一项 / AI 最后说的那句 / 此刻在做什么。可能是空串 */
  body: string
  at: number
  /** kind=card：手机 / 手表能不能直接答、一点就答的选项 */
  card?: LiveCard
}

export interface EnrichDeps {
  /** 对话此刻在做什么（已按电脑界面语言翻好；同 transcript 回包的 activity） */
  activity: (sessionId: string) => string
  pendingCard: (sessionId: string) => ChatCard | undefined
  owner: (sessionId: string) => string | undefined
  /** AI 最后说的那句（纯文字，已截断）；没有就空串 */
  lastText: (sessionId: string) => string
  /** 存档名 → 最新对话摘要（2026-11-19）：给 waiting / running / finished 每一行补 `summary`。动态行自己不画它，
   *  从动态点进对话时页头要用（见 phone/summaries.ts）。不给就不补 */
  summaries?: SummariesOf
}

/** 选择卡最多给几个「一点就答」的选项：手表一屏、系统通知的按钮都只放得下这么多 */
export const QUICK_MAX = 4

export function liveCardOf(card: ChatCard, owner: string | undefined): LiveCard {
  const desk = CARD_INTERACTIVE[card.kind] ? deskOnlyReason(card, owner) : undefined
  const respondable = card.status === 'pending' && !!CARD_INTERACTIVE[card.kind] && !desk
  let quick: LiveCard['quick']
  if (respondable && card.kind === 'choose') {
    const b = card.body as ChooseBody
    if (!b.multi && b.options.length > 0 && b.options.length <= QUICK_MAX) {
      quick = b.options.map((o) => ({ id: o.id, label: o.label, ...(o.recommended ? { recommended: true as const } : {}) }))
    }
  }
  return { id: card.id, kind: card.kind, title: card.title, respondable, ...(desk ? { desk } : {}), ...(quick ? { quick } : {}) }
}

/** 给每条「等你 / 在跑」补 activity / card，并算出这一刻该有的提醒。不改入参 */
export function enrichStatus(view: StatusView, deps: EnrichDeps): StatusView & { notices: PhoneNotice[] } {
  const enrich = (r: LiveRow): LiveRow => {
    if (r.kind !== 'agent') return r
    const extra: Record<string, unknown> = {}
    if (r.state === 'running') {
      const a = deps.activity(r.id)
      if (a) extra.activity = a
    }
    if (r.ask?.kind === 'card') {
      const c = deps.pendingCard(r.id)
      if (c) extra.card = liveCardOf(c, deps.owner(r.id))
    }
    if (r.state === 'done') {
      const t = deps.lastText(r.id)
      if (t) extra.lastText = t
    }
    return Object.keys(extra).length ? { ...r, ...extra } : r
  }
  // 摘要：三个列表的存档名合在一起只取一次（冷读的时间预算是「一次回包」的）。通知负载不带它——noticeOf 按字段挑，不展开整行
  const got = deps.summaries ? lookupSummaries(historyKeysOf(view.waiting, view.running, view.finished), deps.summaries) : null
  const waiting = view.waiting.map(enrich)
  const running = view.running.map(enrich)
  const notices = [...waiting, ...running].flatMap((r) => noticeOf(r))
  if (!got || !got.size) return { ...view, waiting, running, notices }
  return { ...view, waiting: attachSummaries(waiting, got), running: attachSummaries(running, got), finished: attachSummaries(view.finished, got), notices }
}

/** 一条会话此刻值不值得提醒、提醒什么。没有三态（旧渲染层）的一律不提醒 —— 不猜 */
export function noticeOf(r: LiveRow): PhoneNotice[] {
  if (!r.state) return []
  const base = {
    sessionId: r.id, ...(r.historyKey ? { historyKey: r.historyKey } : {}), sessionKind: r.kind,
    projectId: r.projectId, projectName: r.projectName, title: r.title
  }
  const card = r.card as LiveCard | undefined
  if (r.state === 'approval') {
    if (r.ask?.kind === 'card') {
      // 同一张卡同一个 key；电脑重启后卡片 id 拿不到时退回卡片标题
      const id = card?.id ?? r.ask.title
      return [{ ...base, key: `${r.id}:card:${id}`, kind: 'card', body: card?.title ?? r.ask.title, at: r.doneAt ?? r.startedAt ?? 0, ...(card ? { card } : {}) }]
    }
    const what = r.ask?.title ?? ''
    return [{ ...base, key: `${r.id}:approval:${r.startedAt ?? 0}:${what}`, kind: 'approval', body: what, at: r.startedAt ?? 0 }]
  }
  if (r.state === 'done') {
    const at = r.doneAt ?? 0
    return [{ ...base, key: `${r.id}:done:${at}`, kind: 'done', body: typeof r.lastText === 'string' ? r.lastText : '', at }]
  }
  // 在跑：一轮一条（「开始在跑」默认不提醒，手机设置里自己打开）。「还在跑但叫了你」不另算一条
  if (r.attention) return []
  const at = r.startedAt ?? 0
  return [{ ...base, key: `${r.id}:running:${at}`, kind: 'running', body: typeof r.activity === 'string' ? r.activity : '', at }]
}

/** AI 最后那段话 → 通知里的一句：去掉 Markdown 记号、压成一行、截到 max 个字 */
export function plainLine(md: string, max = 120): string {
  // 小标题（「## 完成」）在一句话的提醒里没有信息量：正文之外还有别的内容时去掉
  const lines = md.replace(/```[\s\S]*?```/g, ' ').split('\n')
  const body = lines.filter((l) => !/^\s{0,3}#{1,6}\s/.test(l))
  const s = (body.some((l) => l.trim()) ? body : lines).join('\n')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/(\*\*|__|\*|_|~~)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const chars = [...s]
  return chars.length > max ? chars.slice(0, max).join('') + '…' : s
}
