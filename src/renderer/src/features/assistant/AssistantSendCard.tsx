// 个人助理对话里的代发确认卡（第 3 份，设计 §2.3；版式同提醒卡 AssistantReminder.tsx，对话卡片家族 .chat-card）：
//   第一行：左「代发」眉标，右状态胶囊（这张卡自己的状态）；标题 = 目标对话名；
//   卡内子块「标签 · 值」：发到 / 此刻 / 上次活动；原文默认只读常驻、整段摊开（审查 I1），「改一下」才变成随内容长高的输入框，「改好了」后显示的就是要发的草稿（审查 I2）；
//   动作行：左「不发」，右「打开对话」「发送」。点了就由主进程先到先得地结算，这里只防连点（busy）。
// 数据以主进程为准（按卡 id 找），找不到（应用重启过）画成「已作废」安静卡。
import { useEffect, useRef, useState } from 'react'
import { useT } from '../../i18n.ts'
import { SendIcon } from '../../ui/Icons'
import { isTerminalState } from '../../../../shared/assistantSend.ts'
import { validateSendText, type SendTextRefusal } from '../../../../shared/assistantMention.ts'
import { sendCardFacts, sendCardStatus } from './sendCardFacts.ts'
import { DRAFT0, draftBlocked, sendPayload, shownText, toggleEditing, typeDraft, type DraftState } from './sendCardDraft.ts'
import { useSendCardState } from './useSendCards.ts'
import './assistant.css'

/** 改过的原文过不了校验时卡上那句提示（每个原因一句，中英） */
const SEND_REFUSAL_KEY = {
  empty: 'assistant.send.err', 'too-long': 'assistant.send.errLong', 'too-many-lines': 'assistant.send.errLines',
  'host-marker': 'assistant.send.errMarker', 'hidden-chars': 'assistant.send.errHidden'
} as const satisfies Record<SendTextRefusal, string>

export function AssistantSendCard({ cardId }: { cardId: string }): JSX.Element | null {
  const t = useT()
  const { cards, loaded } = useSendCardState()
  const view = cards.find((c) => c.id === cardId) ?? null
  // 编辑开关和改过的字分开存（审查 I2）：「改好了」只收输入框，草稿留着，发送时带上
  const [d, setD] = useState<DraftState>(DRAFT0)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  // 点系统通知回来：定位到这张卡
  useEffect(() => window.api.assistant.onOpenSendCard((id) => { if (id === cardId) ref.current?.scrollIntoView({ block: 'center' }) }), [cardId])
  const eyebrow = <span className="chat-card-eyebrow"><SendIcon size={14} /><span className="chat-card-eyebrow-text">{t('assistant.send.kind')}</span></span>
  if (!loaded) return null // 第一次拉取还没回来
  if (!view) {
    return (
      <div className="chat-card is-quiet asst-send is-gone" data-send={cardId}>
        <div className="chat-card-top">{eyebrow}<span className="chat-card-status" data-status="hollow"><i aria-hidden="true" />{t('assistant.send.state.voided')}</span></div>
        <p className="asst-remind-gone">{t('assistant.send.gone')}</p>
      </div>
    )
  }
  const done = isTerminalState(view.state)
  const badge = sendCardStatus(view)
  const canAct = view.state === 'awaiting' && !busy
  const startsIt = view.now === 'notStarted' || view.now === 'ended'
  const act = async (action: 'send' | 'dismiss'): Promise<void> => {
    let payload = action === 'send' ? sendPayload(d, view.text) : undefined
    if (payload !== undefined) {
      // 主进程同样会校验（不过就只回 ok:false）；这里先过一遍，好说清楚是哪里不行
      const v = validateSendText(payload)
      if (!v.ok) { setNote(t(SEND_REFUSAL_KEY[v.reason])); return }
      payload = v.text // 发规整过的那份：合法的一定在 IPC 的码元上限以内（复审 Minor 3），主进程再校验一遍结果不变
    }
    setBusy(true); setNote(null)
    try {
      const r = await window.api.assistant.decideSendCard(view.id, action, payload)
      if (!r.ok && action === 'send') setNote(t('assistant.send.err')); else setD(DRAFT0)
    } catch { setNote(t('assistant.send.err')) } finally { setBusy(false) }
  }
  const reason = view.reason ? t(`assistant.send.reason.${view.reason}` as Parameters<typeof t>[0]) : null
  return (
    <div ref={ref} className={'chat-card asst-send' + (done ? ' is-quiet' : '')} data-send={view.id} data-state={view.state}>
      <div className="chat-card-top">
        {eyebrow}
        <span className="chat-card-status" data-status={badge.tone}><i aria-hidden="true" />{t(badge.key)}</span>
      </div>
      <div className="chat-card-title asst-remind-name">{view.name}</div>
      <dl className="asst-facts">
        {!done && sendCardFacts(view, t).map((f) => (
          <div key={f.key} className="asst-fact" data-fact={f.key} data-warn={f.warn ? '' : undefined}><dt>{f.label}</dt><dd>{f.value}</dd></div>
        ))}
        <div className="asst-fact" data-fact="orig">
          <dt>{t('assistant.send.orig')}</dt>
          <dd className={done ? 'asst-send-text is-clamp' : 'asst-send-text'}>
            {d.editing && view.state === 'awaiting'
              ? <textarea className="ui-input asst-send-edit" value={d.draft ?? view.text} aria-label={t('assistant.send.orig')} rows={4} onChange={(e) => setD((s) => typeDraft(s, e.target.value))} />
              : done ? view.text : shownText(d, view.text)}
          </dd>
        </div>
      </dl>
      {reason && done && <p className="asst-remind-hint">{reason}</p>}
      {view.state === 'awaiting' && (
        <div className="asst-foot">
          <button type="button" className="chat-card-btn is-ghost" disabled={!canAct} onClick={() => void act('dismiss')}>{t('assistant.send.dismiss')}</button>
          <div className="asst-foot-r">
            <button type="button" className="chat-card-btn is-secondary" disabled={busy} onClick={() => void window.api.assistant.openSendTarget(view.id)}>{t('assistant.send.open')}</button>
            <button type="button" className="chat-card-btn is-secondary" disabled={!canAct} onClick={() => setD((s) => toggleEditing(s, view.text))}>{t(d.editing ? 'assistant.send.editDone' : 'assistant.send.edit')}</button>
            <button type="button" className="chat-card-btn is-primary" disabled={!canAct || draftBlocked(d)} onClick={() => void act('send')}>{t(startsIt ? 'assistant.send.sendStart' : 'assistant.send.send')}</button>
          </div>
        </div>
      )}
      {note && <div className="asst-err" role="alert">{note}</div>}
    </div>
  )
}
