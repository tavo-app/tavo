// 用户回应的「人话」：既是用户消息的正文（AI 读），也是已回应卡片上显示的结果。
// 语言跟着界面走（t 由调用方传入，单测里可传假的）。标记行由 shared/chatCard.ts 的 cardReplyText 追加。
// 2026-10-21 从渲染层挪到 shared：手机回应征询卡时由主进程拼人话（phone/cards.ts、session.ts answerCardExternal），
// 和电脑上点卡必须是同一份文字（renderer 的 agentChat/cardHuman.ts 只剩转出）。
import type { T } from './i18n/index.ts'
import type { AttachKind } from './attachEligibility.ts'
import type { CardAnswer, CardSpec, ChatCard, ChooseBody, FormField, Scalar } from './chatCard.ts'

const num = (n: number): string => n.toLocaleString('en-US')
const unitOf = (u?: string): string => (u ? ` ${u}` : '')

function scalarText(v: Scalar | [number, number] | undefined, f: FormField | undefined, tr: T): string {
  if (Array.isArray(v)) return tr('chat.cc.reply.range', { lo: num(v[0]), hi: num(v[1]), unit: unitOf(f?.unit) })
  if (typeof v === 'boolean') return v ? tr('chat.cc.yes') : tr('chat.cc.no')
  if (typeof v === 'number') return num(v) + unitOf(f?.unit)
  if (f?.type === 'select') return f.options?.find((o) => o.id === v)?.label ?? String(v ?? '')
  return String(v ?? '')
}

export function cardHumanText(card: Pick<CardSpec, 'kind' | 'body'>, status: 'answered' | 'cancelled', answer: CardAnswer | undefined, tr: T): string {
  if (status === 'cancelled' || !answer) return tr('chat.cc.reply.cancelled')
  switch (card.kind) {
    case 'choose': {
      const a = answer as { ids: string[]; other?: string }
      const body = card.body as Extract<CardSpec, { kind: 'choose' }>['body']
      const labels = a.ids.map((id) => body.options.find((o) => o.id === id)?.label ?? id)
      if (a.other) labels.push(tr('chat.cc.reply.chooseOther', { text: a.other }))
      return tr('chat.cc.reply.choose', { labels: labels.join(tr('chat.cc.sep')) })
    }
    case 'confirm': {
      const a = answer as { accepted: boolean; note?: string; grantMinutes?: number }
      const pay = (card.body as Extract<CardSpec, { kind: 'confirm' }>['body']).pay
      const head = a.accepted && pay ? tr('chat.cc.reply.payYes', { amount: pay.amount, unit: pay.unit, item: pay.item, min: a.grantMinutes ?? 0 }) : a.accepted ? tr('chat.cc.reply.confirmYes') : tr('chat.cc.reply.confirmNo')
      return a.note ? `${head}\n${tr('chat.cc.reply.note', { note: a.note })}` : head
    }
    case 'slider': {
      const body = card.body as Extract<CardSpec, { kind: 'slider' }>['body']
      if ('range' in answer) return tr('chat.cc.reply.range', { lo: num(answer.range[0]), hi: num(answer.range[1]), unit: unitOf(body.unit) })
      if ('value' in answer) return tr('chat.cc.reply.value', { v: num(answer.value), unit: unitOf(body.unit) })
      return tr('chat.cc.reply.cancelled')
    }
    case 'form': {
      const body = card.body as Extract<CardSpec, { kind: 'form' }>['body']
      const values = (answer as { values: Record<string, Scalar | [number, number]> }).values ?? {}
      const items = body.fields.filter((f) => values[f.key] !== undefined).map((f) => `${f.label} ${scalarText(values[f.key], f, tr)}`)
      return tr('chat.cc.reply.form', { items: items.join(tr('chat.cc.sep2')) })
    }
    case 'team': {
      const action = (answer as { action?: string }).action
      return action === 'start' ? tr('chat.cc.reply.teamStart') : tr('chat.cc.reply.teamSelf')
    }
    default: return ''
  }
}

/** 已回应卡片上显示的结果文字（同一份人话，去掉「选择：」这类前缀不必要——直接复用，保持和用户消息一致） */
export const cardResultText = (card: ChatCard, tr: T): string =>
  card.status === 'answered' ? cardHumanText(card, 'answered', card.answer, tr) : ''

// ── 选中即接上插件（2026-10-16；P2 多选）：电脑上点卡（renderer cardAttach.ts 转出）与手机回应（主进程）共用 ──

/** 用户在卡上选中的插件 id（按选项顺序、去重；P2 带插件的卡可多选）；不是选择卡或没选插件 → [] */
export function pickedAttachIds(card: Pick<ChatCard, 'kind' | 'body'>, answer: CardAnswer | undefined): string[] {
  if (card.kind !== 'choose' || !answer || !('ids' in answer)) return []
  const ids = (card.body as ChooseBody).options.filter((o) => answer.ids.includes(o.id)).map((o) => o.attachPluginId).filter((x): x is string => !!x)
  return [...new Set(ids)]
}

/** 一个插件接没接上（名字是显示名；kind = 接入方式，只有面板的插件说「打开面板」） */
export interface AttachLineItem { id: string; ok: boolean; reason?: string; name: string; kind?: AttachKind }
type AttachTFn = (key: 'chat.cc.attached' | 'chat.cc.attachedMany' | 'chat.cc.attachPartial' | 'chat.cc.attachFailed' | 'chat.cc.panelOpened' | 'chat.cc.sep', params?: Record<string, string>) => string

export function attachLines(results: readonly AttachLineItem[], tr: AttachTFn): string {
  const ok = results.filter((r) => r.ok), bad = results.filter((r) => !r.ok)
  const names = (list: readonly AttachLineItem[]): string => list.map((r) => r.name).join(tr('chat.cc.sep'))
  if (!ok.length) return tr('chat.cc.attachFailed', { name: names(bad) })
  if (bad.length) return tr('chat.cc.attachPartial', { ok: names(ok), bad: names(bad) })
  if (ok.length === 1) return tr(ok[0].kind === 'panel' ? 'chat.cc.panelOpened' : 'chat.cc.attached', { name: ok[0].name })
  return tr('chat.cc.attachedMany', { names: names(ok) })
}
