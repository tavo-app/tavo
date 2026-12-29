// 对话征询卡的渲染（2026-10-14）。协议与校验：shared/chatCard.ts；视觉：chatCardV2.css（设计稿 docs/prototypes/chat-card-v2.html）。
//
// 卡片是宿主渲染的数据，不是 HTML：所有文本都当纯文本放进 React 节点，链接只认 https 且走 shell.openExternal 的白名单。
// 征询类（choose / confirm / form / slider）非阻塞：用户点完，onRespond 把回应交给对话（作为下一条用户消息发给 AI）；
// 回应的形状在这里再过一遍 validateAnswer——渲染层的状态不被信任，发出去的一定是契约里的形状。
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { brandVars } from '../../../../shared/cardBrand.ts'
import type { AttachKind } from '../../../../shared/attachEligibility.ts'
import { useT } from '../../i18n.ts'
import type { T } from '../../../../shared/i18n/index.ts'
import {
  validateAnswer, numberUsesSlider, snapToStep, isHttpsUrl, CARD_LIMITS, cardAnsweredSubKey,
  type CardAnswer, type CardFile, type ChatCard, type ChooseBody, type ConfirmBody, type FormBody, type FormField, type InfoBody, type ListBody, type Scalar, type SliderBody, type TeamBody
} from '../../../../shared/chatCard.ts'
import type { TurnOutput } from '../../../../shared/turnOutput.ts'
import { makeOutput } from '../../../../shared/turnOutputOps.ts'
import { cardResultText } from './cardHuman.ts'
import { OutputPreviewDialog } from './OutputPreviewDialog'
import { KIND_ICON } from './outputKindIcon.ts'
import { TeamCardContext } from './TeamCardContext.ts'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { HelpTip } from '../../ui/HelpTip'
import { ChevronDownIcon } from '../../ui/Icons'
import { isCommitEnter } from '../../ui/imeEnter.ts'
import { VoiceButton } from '../voice/VoiceButton'
import { insertVoiceAtSelection } from '../voice/voiceTarget.ts'
import { useCardClamp, type ClampState } from './cardClamp.ts'
import { useFitTips, segStacked, countShown } from './cardFit.ts'
import appIcon from '../../../../../build/icon.png'
import './chatCardV2.css'
import { PRODUCT_NAME } from '../../../../shared/brand.ts'

export type CardRespond = (card: ChatCard, status: 'answered' | 'cancelled', answer?: CardAnswer) => void

const fmtNum = (n: number): string => n.toLocaleString('en-US')

// ── 滑块 ─────────────────────────────────────────────────────────────────────
interface SliderProps {
  min: number; max: number; step: number
  value: number | [number, number]
  onChange: (v: number | [number, number]) => void
  disabled?: boolean
  label: string
  meta?: string
}
function CardSlider({ min, max, step, value, onChange, disabled, label, meta }: SliderProps): JSX.Element {
  const dual = Array.isArray(value)
  const trackRef = useRef<HTMLDivElement>(null)
  const drag = useRef<'a' | 'b' | null>(null)
  const pad = dual ? 15 : 18
  const [a, b] = dual ? (value as [number, number]) : [value as number, 0]
  const pct = (v: number): number => (max === min ? 0 : (v - min) / (max - min))
  const snap = (v: number): number => snapToStep(v, min, max, step)
  const valFrom = (x: number): number => {
    const rect = trackRef.current!.getBoundingClientRect()
    const p = (x - rect.left - pad) / Math.max(1, rect.width - pad * 2)
    return snap(min + Math.max(0, Math.min(1, p)) * (max - min))
  }
  const set = (which: 'a' | 'b', v: number): void => {
    if (!dual) { onChange(v); return }
    if (which === 'a') onChange([Math.min(v, b), b])
    else onChange([a, Math.max(v, a)])
  }
  const onDown = (e: React.PointerEvent): void => {
    if (disabled) return
    e.preventDefault()
    const v = valFrom(e.clientX)
    drag.current = !dual || Math.abs(v - a) <= Math.abs(v - b) ? 'a' : 'b'
    set(drag.current, v)
    trackRef.current?.setPointerCapture?.(e.pointerId)
  }
  const onMove = (e: React.PointerEvent): void => { if (drag.current) set(drag.current, valFrom(e.clientX)) }
  const onUp = (): void => { drag.current = null }
  const onKey = (which: 'a' | 'b') => (e: React.KeyboardEvent): void => {
    if (disabled) return
    const dir = ({ ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 } as Record<string, number>)[e.key]
    const cur = which === 'a' ? a : b
    if (e.key === 'Home') { e.preventDefault(); set(which, min) }
    else if (e.key === 'End') { e.preventDefault(); set(which, max) }
    else if (dir) { e.preventDefault(); set(which, snap(cur + dir * (e.shiftKey ? 10 : 1) * step)) }
  }
  const thumbLeft = (p: number): string => `calc(${pad}px + (100% - ${pad * 2}px) * ${p})`
  const fillStyle: React.CSSProperties = dual
    ? { left: thumbLeft(pct(a)), width: `calc((100% - ${pad * 2}px) * ${pct(b) - pct(a)})` }
    : { left: 0, width: `calc(${pad}px + (100% - ${pad * 2}px) * ${pct(a)} + ${pad}px)` }
  return (
    <div className="cc2-range">
      <div
        ref={trackRef}
        className="cc2-track"
        {...(dual ? { 'data-dual': '', role: 'group', 'aria-label': label } : { role: 'slider', tabIndex: disabled ? -1 : 0, 'aria-label': label, 'aria-valuemin': min, 'aria-valuemax': max, 'aria-valuenow': a, 'aria-disabled': disabled, onKeyDown: onKey('a') })}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <div className="cc2-fill" style={fillStyle} />
        <div
          className="cc2-thumb"
          style={{ left: thumbLeft(pct(a)) }}
          {...(dual ? { role: 'slider', tabIndex: disabled ? -1 : 0, 'aria-valuemin': min, 'aria-valuemax': b, 'aria-valuenow': a, onKeyDown: onKey('a') } : {})}
        >
          {!dual && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>}
        </div>
        {dual && (
          <div className="cc2-thumb" style={{ left: thumbLeft(pct(b)) }} role="slider" tabIndex={disabled ? -1 : 0} aria-valuemin={a} aria-valuemax={max} aria-valuenow={b} onKeyDown={onKey('b')} />
        )}
        {meta && <span className="cc2-tmeta">{meta}</span>}
      </div>
      <div className="cc2-ticks"><span>{fmtNum(min)}</span><span>{fmtNum(snap(min + (max - min) / 2))}</span><span>{fmtNum(max)}</span></div>
    </div>
  )
}

// ── 集合区默认露 4 项（cardClamp.ts）：裁切高度 + 底部渐隐蒙层；是否可滚由 CSS 的 :hover 决定（指针在集合区上才接滚轮）──
const clampProps = (c: ClampState): { style?: CSSProperties; 'data-more'?: string } =>
  c.more ? { style: { maxHeight: c.maxHeight }, 'data-more': String(c.more) } : {}
function ClampMore({ clamp, tr }: { clamp: ClampState; tr: T }): JSX.Element | null {
  if (!clamp.more) return null
  return <p className="cc2-more cc2-sr">{tr('chat.cc.more', { n: clamp.more })}</p>
}

/** 输入框字数快到上限时的「已输 / 上限」（cardFit.countShown：到 80% 才出现） */
function CharCount({ len, max }: { len: number; max: number }): JSX.Element | null {
  if (!countShown(len, max)) return null
  return <span className={'cc2-count' + (len >= max ? ' full' : '')} aria-live="polite">{len}/{max}</span>
}

function DotNum({ text }: { text: string }): JSX.Element {
  return <span className={'cc2-dotnum' + (text.length > 9 ? ' is-plain' : '')} aria-label={text}>{text}</span>
}

// ── 展示类 ───────────────────────────────────────────────────────────────────
function FieldValue({ value, type }: { value: Scalar; type?: string }): JSX.Element {
  const text = typeof value === 'boolean' ? String(value) : String(value)
  if (type === 'link' && typeof value === 'string' && isHttpsUrl(value)) {
    return <button type="button" className="cc2-link" onClick={() => void window.api.shell.openExternal(value)}>{value}</button>
  }
  if (type === 'code') return <span className="cc2-code">{text}</span>
  if (type === 'badge') return <span className="cc2-badge"><i />{text}</span>
  return <>{text}</>
}

function InfoCardBody({ body }: { body: InfoBody }): JSX.Element {
  return (
    <>
      <div className="cc2-well">
        <dl className="cc2-kv">
          {body.fields.map((f, i) => (
            <div key={i}><dt>{f.label}</dt><dd className={f.type === 'number' ? 'big' : undefined}><FieldValue value={f.value} type={f.type} /></dd></div>
          ))}
        </dl>
      </div>
      {body.footer && (
        <p className="cc2-foot">
          {body.footer.url && isHttpsUrl(body.footer.url)
            ? <button type="button" className="cc2-link" onClick={() => void window.api.shell.openExternal(body.footer!.url!)}>{body.footer.text}</button>
            : body.footer.text}
        </p>
      )}
    </>
  )
}

function ListCardBody({ body, tr }: { body: ListBody; tr: T }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const clamp = useCardClamp(ref, 'tbody tr', body.rows.length)
  return (
    <div className="cc2-well">
      <div ref={ref} className="cc2-clamp cc2-list-wrap" {...clampProps(clamp)}>
      <table className="cc2-list">
        <thead><tr>{body.columns.map((c) => <th key={c.key}>{c.label}</th>)}</tr></thead>
        <tbody>
          {body.rows.map((r, i) => (
            <tr key={i}>{body.columns.map((c, j) => <td key={c.key} className={j > 0 && !c.type ? 'dim' : undefined}><FieldValue value={r[c.key] ?? ''} type={c.type} /></td>)}</tr>
          ))}
        </tbody>
      </table>
      </div>
      <ClampMore clamp={clamp} tr={tr} />
      {body.total !== undefined && body.total > body.rows.length && <p className="cc2-foot" style={{ marginTop: 8 }}>{tr('chat.cc.total', { n: body.total })}</p>}
    </div>
  )
}

// ── 征询类 ───────────────────────────────────────────────────────────────────
interface AskProps<B> { card: ChatCard; body: B; tr: T; disabled: boolean; submit: (answer: CardAnswer) => void; cancel: () => void; attachInfo?: (pluginId: string) => { name: string; kind: AttachKind } | undefined }

function ChooseAsk({ card, body, tr, disabled, submit, cancel, attachInfo }: AskProps<ChooseBody>): JSX.Element {
  const [ids, setIds] = useState<string[]>(() => (body.multi ? [] : body.options.filter((o) => o.recommended).slice(0, 1).map((o) => o.id)))
  const [otherOn, setOtherOn] = useState(false)
  const [other, setOther] = useState('')
  const otherRef = useRef<HTMLTextAreaElement>(null)
  const editorId = useId()
  const [voiceBusy, setVoiceBusy] = useState(false)
  const [err, setErr] = useState('')
  const count = ids.length + (otherOn && other.trim() ? 1 : 0)
  const toggle = (id: string): void => {
    if (disabled) return
    setErr('')
    if (!body.multi) { setIds([id]); setOtherOn(false); return }
    setIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : cur.length + (otherOn ? 1 : 0) >= body.max ? cur : [...cur, id]))
  }
  const toggleOther = (): void => {
    if (disabled) return
    setErr('')
    if (!body.multi) { setIds([]); setOtherOn(true); return }
    setOtherOn((on) => (on ? false : ids.length >= body.max ? false : true))
  }
  const valid = body.multi ? count >= body.min && count <= body.max : count === 1
  // 多选卡里选中了插件：提交按钮写「接上 N 个并继续」。N 只数界面认得的（⇢ 会显示、点了真会去接的），没选中任何一个或不是多选卡照旧「确定」
  const attachCount = body.multi ? new Set(body.options.filter((o) => ids.includes(o.id) && o.attachPluginId && attachInfo?.(o.attachPluginId)).map((o) => o.attachPluginId)).size : 0
  const canSubmit = valid && !disabled && !(otherOn && voiceBusy)
  const doSubmit = (): void => {
    if (!canSubmit) return
    const r = validateAnswer({ kind: 'choose', body }, { ids, ...(otherOn && other.trim() ? { other: other.trim() } : {}) })
    if (!r.ok) { setErr(r.error); return }
    submit(r.value)
  }
  const onKey = (e: React.KeyboardEvent): void => {
    // 带修饰键的数字是全局快捷键（⌘1–⌘4 切视图等），不是选选项
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const n = parseInt(e.key, 10)
    if (n >= 1 && n <= body.options.length) { toggle(body.options[n - 1].id); return }
    if (n === body.options.length + 1 && body.allowOther) { toggleOther(); return }
    if (isCommitEnter(e) && !(e.target as HTMLElement).closest('[data-card-other-choice]') && canSubmit) { e.preventDefault(); doSubmit() }
  }
  const rows = [...body.options.map((o) => {
    const info = o.attachPluginId ? attachInfo?.(o.attachPluginId) : undefined
    return { id: o.id, label: o.label, desc: o.desc, rec: !!o.recommended, attach: info?.name, attachKind: info?.kind, other: false }
  })]
  if (body.allowOther) rows.push({ id: '__other', label: tr('chat.cc.other'), desc: undefined, rec: false, attach: undefined, attachKind: undefined, other: true })
  // 悬停 / 朗读提示：只有面板的插件说「打开面板」，不能承诺「接进对话」
  const hintOf = (o: { attach?: string; attachKind?: AttachKind }): string => o.attach ? tr(o.attachKind === 'panel' ? 'chat.cc.panelHint' : 'chat.cc.attachHint', { name: o.attach }) : ''
  const optsRef = useRef<HTMLDivElement>(null)
  const clamp = useCardClamp(optsRef, '.cc2-opt', rows.length)
  return (
    <>
      <div ref={optsRef} className={'cc2-opts cc2-clamp' + (body.multi ? ' multi' : '')} role={body.multi ? 'group' : 'radiogroup'} aria-label={tr('chat.cc.options')} onKeyDown={onKey} {...clampProps(clamp)}>
        {rows.map((o, i) => {
          const on = o.other ? otherOn : ids.includes(o.id)
          return (
            <button key={o.id} type="button" className="cc2-opt" role={body.multi ? 'checkbox' : 'radio'} aria-checked={on} disabled={disabled}
              {...(o.other ? { 'data-card-other-choice': '', 'aria-controls': otherOn ? editorId : undefined } : {})}
              {...(o.attach ? { 'aria-label': [o.label, o.desc, hintOf(o)].filter(Boolean).join(' · '), 'data-tip': hintOf(o) } : {})} onClick={() => (o.other ? toggleOther() : toggle(o.id))}>
              <span className="cc2-ind" />
              <span className="cc2-opt-label" data-fit>{o.label}</span>
              {o.desc && <span className="cc2-opt-desc" data-fit>{o.desc}</span>}
              <span className="cc2-opt-meta">{o.attach && <span className="cc2-rec" aria-hidden="true">⇢</span>}{o.rec && <span className="cc2-rec">{tr('chat.cc.recommended')}</span>}{i < 9 && <span className="cc2-kbd">{i + 1}</span>}</span>
            </button>
          )
        })}
      </div>
      <ClampMore clamp={clamp} tr={tr} />
      {otherOn && <div id={editorId} className="cc2-other-editor" data-card-other-editor>
        <textarea ref={otherRef} className="cc2-opt-other" rows={2} value={other} maxLength={CARD_LIMITS.other}
          aria-label={tr('chat.cc.other')} placeholder={tr('chat.cc.otherPlaceholder')} disabled={disabled} autoFocus
          onChange={e => { setOther(e.target.value); setErr('') }} />
        <div className="cc2-other-toolbar">
          <div className="cc2-other-meta">
            {voiceBusy && <span role="status">{tr('chat.cc.otherVoiceDraft')}</span>}
            <CharCount len={other.length} max={CARD_LIMITS.other} />
          </div>
          {!disabled && <VoiceButton inline strictEditorTarget editorRef={otherRef} ptyId={`card-other:${card.id}`}
            onCaptureBusyChange={setVoiceBusy}
            onText={text => { insertVoiceAtSelection(otherRef.current, text, setOther, CARD_LIMITS.other) }} />}
        </div>
      </div>}
      {err && <p className="cc2-err" role="alert">{err}</p>}
      <div className="cc2-actions">
        {body.multi ? <span className="cc2-foot">{body.min > 1 && count < body.min ? tr('chat.cc.pickedMin', { n: count, min: body.min }) : tr('chat.cc.picked', { n: count, max: body.max })}</span> : <button type="button" className="cc2-btn ghost" onClick={cancel} disabled={disabled}>{tr('chat.cc.cancel')}</button>}
        <span className="cc2-grow" />
        {body.multi && <button type="button" className="cc2-btn alt" onClick={cancel} disabled={disabled}>{tr('chat.cc.cancel')}</button>}
        <button type="button" className="cc2-btn pri" disabled={!canSubmit} onClick={doSubmit} data-card-submit>{attachCount > 0 ? tr('chat.cc.attachN', { n: attachCount }) : tr('chat.cc.submit')}</button>
      </div>
    </>
  )
}

function ConfirmAsk({ body, tr, disabled, submit, cancel, card }: AskProps<ConfirmBody>): JSX.Element {
  if (body.pay) return <PayAsk body={body} pay={body.pay} tr={tr} disabled={disabled} submit={submit} cancel={cancel} card={card} />
  const answer = (accepted: boolean): void => submit({ accepted })
  return (
    <>
      <div className="cc2-well">
        <dl className="cc2-kv" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))' }}>
          {body.facts.map((f, i) => <div key={i}><dt>{f.label}</dt><dd>{String(f.value)}</dd></div>)}
        </dl>
      </div>
      <div className="cc2-actions">
        <button type="button" className="cc2-btn ghost" disabled={disabled} onClick={() => answer(false)}>{body.cancelLabel ?? tr('chat.cc.confirmNo')}</button>
        <HelpTip className="cc2-help" text={tr('chat.cc.confirmNote')} label={body.confirmLabel ?? tr('chat.cc.confirmOk')} />
        <span className="cc2-grow" />
        <button type="button" className={'cc2-btn pri' + (body.risk === 'danger' ? ' danger' : '')} disabled={disabled} onClick={() => answer(true)} data-card-submit>{body.confirmLabel ?? tr('chat.cc.confirmOk')}</button>
      </div>
    </>
  )
}

/** 花钱的确认：口令只送主进程校验（window.api.spendAuth），**不进回应 JSON、不进对话**；回应里只带授权时长。
 *  授权窗口还有效时不再问口令；没设过口令时先设一个（两次输入）。 */
const GRANTS = [5, 30, 120] as const
function PayAsk({ body, pay, tr, disabled, submit, cancel }: AskProps<ConfirmBody> & { pay: NonNullable<ConfirmBody['pay']> }): JSX.Element {
  const [st, setSt] = useState<{ configured: boolean; grantUntil: number | null; lockedMs: number } | null>(null)
  const [code, setCode] = useState('')
  const [code2, setCode2] = useState('')
  const [mins, setMins] = useState<number>(5)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  // 卡摆着的时候也隔几秒再问：授权可能是在另一张卡、另一段对话或手机上开的，也可能刚好到期
  useEffect(() => {
    let alive = true
    const read = (): void => { void window.api.spendAuth.status().then((v) => { if (alive) setSt(v) }).catch(() => undefined) }
    read()
    if (disabled) return () => { alive = false }
    const timer = setInterval(read, 5000)
    return () => { alive = false; clearInterval(timer) }
  }, [disabled])
  const granted = !!st?.grantUntil && st.grantUntil > Date.now()
  const left = granted ? Math.max(1, Math.ceil((st!.grantUntil! - Date.now()) / 60000)) : 0
  const setup = st ? !st.configured : false
  const confirm = async (): Promise<void> => {
    if (busy || !st) return
    setErr('')
    if (granted) { submit({ accepted: true, grantMinutes: GRANTS.find((g) => g >= left) ?? 120 }); return }
    if (code.length < 4 || code.length > 32) { setErr(tr('chat.cc.pay.invalid')); return }
    if (setup && code !== code2) { setErr(tr('chat.cc.pay.mismatch')); return }
    setBusy(true)
    try {
      if (setup) { const r = await window.api.spendAuth.setup(code); if (!r.ok) { setErr(tr('chat.cc.pay.invalid')); return } }
      const r = await window.api.spendAuth.authorize(code, mins)
      if (r.ok) { submit({ accepted: true, grantMinutes: mins }); return }
      setErr(r.reason === 'locked' || r.retryMs ? tr('chat.cc.pay.locked', { sec: Math.ceil((r.retryMs ?? 60000) / 1000) }) : r.reason === 'bad' ? tr('chat.cc.pay.bad') : tr('chat.cc.pay.invalid'))
    } catch { setErr(tr('chat.cc.pay.bad')) } finally { setBusy(false) }
  }
  const onKey = (e: React.KeyboardEvent): void => { if (isCommitEnter(e)) { e.preventDefault(); void confirm() } }
  return (
    <>
      <div className="cc2-well">
        <div className="cc2-pay-amt" aria-label={tr('chat.cc.pay.amount')}><small>{tr('chat.cc.pay.amount')}</small><b>{pay.amount}</b><span>{pay.unit}</span></div>
        <dl className="cc2-kv" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))' }}>
          <div><dt>{tr('chat.cc.pay.item')}</dt><dd>{pay.item}</dd></div>
          {body.facts.map((f, i) => <div key={i}><dt>{f.label}</dt><dd>{String(f.value)}</dd></div>)}
        </dl>
      </div>
      {granted
        ? <p className="cc2-foot cc2-pay-ok" role="status">{tr('chat.cc.pay.granted', { min: left })}</p>
        : (
          <div className="cc2-pay-auth">
            <p className="cc2-foot">{setup ? tr('chat.cc.pay.setupTitle') : tr('chat.cc.pay.codeLabel')}</p>
            <input className="cc2-input" type="password" autoComplete="off" value={code} maxLength={32} aria-label={tr('chat.cc.pay.codeLabel')} placeholder={tr('chat.cc.pay.codeLabel')} disabled={disabled || busy} onChange={(e) => { setCode(e.target.value); setErr('') }} onKeyDown={onKey} />
            {setup && <input className="cc2-input" type="password" autoComplete="off" value={code2} maxLength={32} aria-label={tr('chat.cc.pay.codeAgain')} placeholder={tr('chat.cc.pay.codeAgain')} disabled={disabled || busy} onChange={(e) => { setCode2(e.target.value); setErr('') }} onKeyDown={onKey} />}
            <div className="cc2-seg" role="group" aria-label={tr('chat.cc.pay.grant')}>
              {GRANTS.map((g) => <button key={g} type="button" aria-pressed={mins === g} disabled={disabled || busy} onClick={() => setMins(g)}>{tr(('chat.cc.pay.g' + g) as 'chat.cc.pay.g5')}</button>)}
            </div>
          </div>
        )}
      {err && <p className="cc2-err" role="alert">{err}</p>}
      <div className="cc2-actions">
        <button type="button" className="cc2-btn ghost" disabled={disabled || busy} onClick={() => submit({ accepted: false })}>{body.cancelLabel ?? tr('chat.cc.pay.no')}</button>
        <HelpTip className="cc2-help" text={tr('chat.cc.pay.note')} label={body.confirmLabel ?? tr('chat.cc.pay.ok')} />
        <span className="cc2-grow" />
        <button type="button" className="cc2-btn pri" disabled={disabled || busy || !st} onClick={() => void confirm()} data-card-submit>{body.confirmLabel ?? tr('chat.cc.pay.ok')}</button>
      </div>
    </>
  )
}

type FormValue = Scalar | [number, number]
function initialValue(f: FormField): FormValue {
  switch (f.type) {
    case 'text': return typeof f.default === 'string' ? f.default : ''
    case 'number': return typeof f.default === 'number' ? f.default : f.min ?? 0
    case 'range': return Array.isArray(f.default) ? f.default : [f.min as number, f.max as number]
    case 'select': return typeof f.default === 'string' ? f.default : f.required ? f.options?.[0]?.id ?? '' : ''
    case 'bool': return f.default === true
    case 'date': return typeof f.default === 'string' ? f.default : ''
  }
}

function FormAsk({ body, tr, disabled, submit, cancel }: AskProps<FormBody>): JSX.Element {
  const [values, setValues] = useState<Record<string, FormValue>>(() => Object.fromEntries(body.fields.map((f) => [f.key, initialValue(f)])))
  const [err, setErr] = useState('')
  const uid = useId()
  const set = (key: string, v: FormValue): void => { setValues((cur) => ({ ...cur, [key]: v })); setErr('') }
  const doSubmit = (): void => {
    const r = validateAnswer({ kind: 'form', body }, { values })
    if (!r.ok) { setErr(r.error); return }
    submit(r.value)
  }
  const fieldsRef = useRef<HTMLDivElement>(null)
  const clamp = useCardClamp(fieldsRef, '.cc2-field', body.fields.length)
  return (
    <>
      <div ref={fieldsRef} className="cc2-fields cc2-clamp" {...clampProps(clamp)}>
        {body.fields.map((f) => {
          const id = `${uid}-${f.key}`
          const v = values[f.key]
          const head = <label htmlFor={id}>{f.label}{f.required && <em>{tr('chat.cc.required')}</em>}{(f.type === 'number' || f.type === 'range') && <em>{f.type === 'range' && Array.isArray(v) ? `${fmtNum(v[0])}–${fmtNum(v[1])}` : fmtNum(Number(v))}{f.unit ? ` ${f.unit}` : ''}</em>}</label>
          if (f.type === 'bool') {
            return (
              <div key={f.key} className="cc2-field cc2-switch">
                <label htmlFor={id} style={{ margin: 0 }}>{f.label}</label>
                <button id={id} type="button" className="cc2-sw" role="switch" aria-checked={v === true} disabled={disabled} onClick={() => set(f.key, v !== true)} />
              </div>
            )
          }
          return (
            <div key={f.key} className="cc2-field">
              {head}
              {f.type === 'text' && (f.multiline
                ? <textarea id={id} className="cc2-input" style={{ height: 76, padding: '8px 14px', resize: 'vertical' }} value={String(v)} maxLength={f.maxLength ?? CARD_LIMITS.text} placeholder={f.placeholder} disabled={disabled} onChange={(e) => set(f.key, e.target.value)} />
                : <input id={id} className="cc2-input" value={String(v)} maxLength={f.maxLength ?? CARD_LIMITS.text} placeholder={f.placeholder} disabled={disabled} onChange={(e) => set(f.key, e.target.value)} />)}
              {f.type === 'text' && <CharCount len={String(v).length} max={f.maxLength ?? CARD_LIMITS.text} />}
              {f.type === 'date' && <input id={id} type="date" className="cc2-input" value={String(v)} min={f.min !== undefined ? String(f.min) : undefined} max={f.max !== undefined ? String(f.max) : undefined} disabled={disabled} onChange={(e) => set(f.key, e.target.value)} />}
              {f.type === 'select' && (f.options!.length <= 4
                ? <div className={'cc2-seg' + (segStacked(f.options!.map((o) => o.label)) ? ' stack' : '')} role="radiogroup" aria-label={f.label}>{f.options!.map((o) => <button key={o.id} type="button" role="radio" aria-checked={v === o.id} aria-pressed={v === o.id} disabled={disabled} onClick={() => set(f.key, o.id)} data-fit>{o.label}</button>)}</div>
                : <select id={id} className="cc2-input" value={String(v)} disabled={disabled} onChange={(e) => set(f.key, e.target.value)}>{!f.required && <option value="" />}{f.options!.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>)}
              {f.type === 'number' && (numberUsesSlider(f)
                ? <CardSlider min={f.min as number} max={f.max as number} step={f.step ?? 1} value={Number(v)} disabled={disabled} label={f.label} onChange={(x) => set(f.key, x as number)} />
                : <input id={id} type="number" className="cc2-input" value={Number(v)} min={f.min} max={f.max} step={f.step} disabled={disabled} onChange={(e) => set(f.key, e.target.value === '' ? 0 : Number(e.target.value))} />)}
              {f.type === 'range' && <CardSlider min={f.min as number} max={f.max as number} step={f.step as number} value={v as [number, number]} disabled={disabled} label={f.label} onChange={(x) => set(f.key, x as [number, number])} />}
            </div>
          )
        })}
      </div>
      <ClampMore clamp={clamp} tr={tr} />
      {err && <p className="cc2-err" role="alert">{err}</p>}
      <div className="cc2-actions">
        <button type="button" className="cc2-btn ghost" onClick={cancel} disabled={disabled}>{tr('chat.cc.cancel')}</button>
        <span className="cc2-grow" />
        <button type="button" className="cc2-btn pri" disabled={disabled} onClick={doSubmit} data-card-submit>{tr('chat.cc.formSubmit')}</button>
      </div>
    </>
  )
}

function SliderAsk({ body, tr, disabled, submit, cancel }: AskProps<SliderBody>): JSX.Element {
  const dual = body.mode === 'range'
  const [value, setValue] = useState<number | [number, number]>(body.default)
  const text = Array.isArray(value) ? `${fmtNum(value[0])}–${fmtNum(value[1])}` : fmtNum(value)
  const unit = body.unit ? ` ${body.unit}` : ''
  const remain = !dual && typeof value === 'number' ? (body.remainLabel ? `${body.remainLabel} ${fmtNum(body.max - value)}${unit}` : tr('chat.cc.remain', { v: `${fmtNum(body.max - value)}${unit}` })) : undefined
  return (
    <>
      <div className="cc2-well" style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
        <DotNum text={text} />
        {body.unit && <span className="cc2-unit">{body.unit}</span>}
      </div>
      <CardSlider min={body.min} max={body.max} step={body.step} value={value} disabled={disabled} label={dual ? tr('chat.cc.eyebrow.sliderRange') : tr('chat.cc.eyebrow.slider')} meta={remain} onChange={setValue} />
      {body.quick.length > 0 && !dual && (
        <div className="cc2-quick">{body.quick.map((q) => <button key={q} type="button" className="cc2-chip" aria-pressed={value === q} disabled={disabled} onClick={() => setValue(q)}>{fmtNum(q)}{unit}</button>)}</div>
      )}
      <div className="cc2-actions">
        <button type="button" className="cc2-btn ghost" onClick={cancel} disabled={disabled}>{tr('chat.cc.cancel')}</button>
        <span className="cc2-grow" />
        <button type="button" className="cc2-btn pri" disabled={disabled} data-card-submit onClick={() => { const r = validateAnswer({ kind: 'slider', body }, Array.isArray(value) ? { range: value } : { value }); if (r.ok) submit(r.value) }}>{tr('chat.cc.submit')}</button>
      </div>
    </>
  )
}

// ── 外壳 ─────────────────────────────────────────────────────────────────────
const EYEBROW: Record<ChatCard['kind'], Parameters<T>[0]> = {
  info: 'chat.cc.eyebrow.info', list: 'chat.cc.eyebrow.list', choose: 'chat.cc.eyebrow.choose', confirm: 'chat.cc.eyebrow.confirm',
  form: 'chat.cc.eyebrow.form', slider: 'chat.cc.eyebrow.slider', team: 'chat.cc.eyebrow.team'
}

// ── 协作建议卡（card_team，团队面板 P1b）────────────────────────────────────
// 只是提议：点「开始协作」后 AI 才调 team_spawn，那里还有批次确认。开关关着时主按钮是「开启并开始协作」——
// 这一下是**用户亲手**打开团队开关（03a 闸 1），然后才回「开始」。不在项目 Frame 里只给「自己做」并说明原因。
function TeamAsk({ card, tr, disabled, submit }: { card: ChatCard; tr: T; disabled: boolean; submit: (a: CardAnswer) => void }): JSX.Element {
  const ctx = useContext(TeamCardContext)
  const body = card.body as TeamBody
  const openBot=ctx.mode==='open-bot'
  const label=tr(openBot?'botInspector.newEntry':ctx.mode==='continue-legacy'?'chat.cc.teamStart':'chat.cc.teamTurnOnStart')
  const start = (): void => { ctx.open(openBot?body.goal:undefined); if(!openBot)submit({ action: 'start' }) }
  return (
    <>
      <div className="cc2-well">
        <p className="cc2-team-goal">{body.goal}</p>
        <ul className="cc2-team-ppl">
          {body.agents.map((a) => (
            <li key={a.role}>
              {/* 指定了 CLI 才放品牌标；没指定（按本机情况挑）放一个中性圆点占位，别让兜底的终端图标被读成「用终端」 */}
              {a.cli ? <CliBrandIcon cliId={a.cli} size={14} /> : <i className="cc2-team-dot" aria-hidden="true" />}
              <b>{a.role}</b>
              {a.why && <span>{a.why}</span>}
            </li>
          ))}
        </ul>
        <p className="cc2-team-est">
          {body.estimateTokens ? tr('chat.cc.teamEstimate', { k: Math.round(body.estimateTokens / 1000) }) : tr('chat.cc.teamNoEstimate')}
        </p>
      </div>
      {!ctx.available && <p className="cc2-foot" data-testid="cc2-team-noproject">{tr('chat.cc.teamNoProject')}</p>}
      <div className="cc2-actions">
        <HelpTip className="cc2-help" text={tr(openBot?'botInspector.legacyHelp':ctx.mode==='continue-legacy'?'chat.cc.teamFootOn':'chat.cc.teamFootOff')} label={label} />
        <span className="cc2-grow" />
        <button type="button" className="cc2-btn ghost" data-testid="cc2-team-self" disabled={disabled} onClick={() => submit({ action: 'self' })}>{tr('chat.cc.teamSelf')}</button>
        {ctx.available && (
          <button type="button" className="cc2-btn pri" data-testid="cc2-team-start" data-card-submit={openBot?undefined:true} disabled={disabled} onClick={start}>
            {label}
          </button>
        )}
      </div>
    </>
  )
}

/** 品牌位：内置卡 = 产品图标 + 中性色；插件卡 = 插件的 logo / 名字 / 品牌色（按 pluginId 现查，查不到回退首字母，插件被卸载也不空） */
const brandCache = new Map<string, { icon?: string; color?: string; name: string }>()
function useCardBrand(b: ChatCard['brand'], light = false): { icon?: string; name: string; style?: CSSProperties } {
  const [info, setInfo] = useState(() => (b ? brandCache.get(b.pluginId) : undefined))
  useEffect(() => {
    if (!b || brandCache.has(b.pluginId)) { setInfo(b ? brandCache.get(b.pluginId) : undefined); return }
    let alive = true
    void window.api.plugins.list().then((all) => {
      const p = all.find((x) => x.id === b.pluginId)
      const v = { icon: p?.iconDataUrl, color: p?.brandColor, name: p?.displayName ?? b.name }
      brandCache.set(b.pluginId, v)
      if (alive) setInfo(v)
    }).catch(() => undefined)
    return () => { alive = false }
  }, [b])
  if (!b) return { icon: appIcon, name: PRODUCT_NAME }
  const v = brandVars(info?.color, light || document.documentElement.dataset.theme === 'light')
  return {
    icon: info?.icon, name: info?.name ?? b.name,
    style: v ? ({ '--b-rgb': v.rgb, '--b-hi': v.hi, '--b-ink': v.ink, '--cc2-halo-a': v.rgb, '--cc2-halo-b': v.rgb, '--cc2-halo-c': v.rgb } as CSSProperties) : undefined
  }
}

/** 征询卡「选中即接上插件」的界面信息（AgentChatView 给）：infoOf 解析到可接插件才回真实显示名 + 接入方式 kind（否则不显示 ⇢；
 *  kind 'panel' = 只有面板、选中只打开面板，提示文案据此不同）；attaching = 正在接插件的卡片 id（按钮置灰）。 */
export interface CardAttachInfo { infoOf: (pluginId: string) => { name: string; kind: AttachKind } | undefined; attaching: ReadonlySet<string> }

/** `files`（2026-11-19，看板待办）：AI 要用户先看了才好回答的文件（图片 / HTML 报告 / 文档）——卡片头下面一排快速打开按钮，省得用户自己去找。
 *  点开用和「本次产出」同一个预览弹窗（OutputPreviewDialog：只走画布 / 助理已有的安全读取通道，这里不新增文件 IPC）。
 *  路径在主进程摆卡前已解析成绝对路径、核对过文件在、不在凭证位置（main/cardFiles.ts），这里不再判；点开时文件被删了由弹窗里的查看器自己说。
 *  已回应 / 已过期的卡照样留着这一排——答完还想再看一眼的时候用得上。 */
function CardFiles({ files, at, leafId, tr }: { files: CardFile[]; at: number; leafId?: string; tr: T }): JSX.Element {
  const [preview, setPreview] = useState<TurnOutput | null>(null)
  // 预览开着时认领 Esc（同 TurnOutputLinks）：画布在 window 捕获阶段听 Esc 退出最大化，只给带 data-esc-claim 的弹层让路，
  // 不然 Esc 关预览的同时对话也退出最大化了；没预览时不挂监听（捕获阶段会吞掉整窗的 Esc）
  useEffect(() => {
    if (!preview) return
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); setPreview(null) } }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [preview])
  // 一律开预览框（同 TurnOutputLinks）：PDF / 3D / 预览不了的都由框里的 FilePreview 说清楚，不自动拉起访达
  const open = (o: TurnOutput): void => setPreview(o)
  return (
    <div className="cc2-files" role="group" aria-label={tr('chat.cc.files')} data-testid="card-files" {...(preview ? { 'data-esc-claim': 'true' } : {})}>
      <span className="cc2-files-label">{tr('chat.cc.files')}</span>
      {files.map((f) => {
        const o: TurnOutput = { ...makeOutput(f.path, {}, at), ...(f.label ? { title: f.label } : {}) }
        const Icon = KIND_ICON[o.kind]
        return (
          <button key={f.path} type="button" className="cc2-file" data-kind={o.kind} data-tip={f.path} onClick={() => open(o)}>
            <Icon size={14} /><span className="cc2-file-name">{o.title}</span>
          </button>
        )
      })}
      {preview && <OutputPreviewDialog output={preview} leafId={leafId} onClose={() => setPreview(null)} />}
    </div>
  )
}

export function CardSummary({ text, tr, className = 'cc2-sub plain' }: { text: string; tr: T; className?: string }): JSX.Element {
  const ref = useRef<HTMLParagraphElement>(null)
  const [open, setOpen] = useState(false)
  const [clipped, setClipped] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || open) return
    const sync = (): void => setClipped(el.scrollHeight > el.clientHeight + 1)
    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(el)
    return () => ro.disconnect()
  }, [text, open])
  const toggleable = clipped || open
  const toggle = (): void => { if (!window.getSelection()?.toString()) setOpen((v) => !v) }
  return (
    <div className="cc2-sumrow">
      <p ref={ref} className={`${className} cc2-sum${open ? ' is-open' : ''}${toggleable ? ' is-toggle' : ''}`} onClick={toggleable ? toggle : undefined}>
        {toggleable && (
          <button type="button" className="cc2-sum-more" aria-expanded={open} aria-label={tr(open ? 'chat.cc.sumLess' : 'chat.cc.sumMore')}><ChevronDownIcon size={12} /></button>
        )}
        {text}
      </p>
    </div>
  )
}

export function CardView({ card, onRespond, attach, leafId }: { card: ChatCard; onRespond?: CardRespond; attach?: CardAttachInfo; leafId?: string }): JSX.Element {
  const tr = useT()
  const pending = card.status === 'pending'
  const brand = useCardBrand(card.brand)
  const eyebrow = card.kind === 'choose' && (card.body as ChooseBody).multi ? tr('chat.cc.eyebrow.chooseMulti')
    : card.kind === 'slider' && (card.body as SliderBody).mode === 'range' ? tr('chat.cc.eyebrow.sliderRange')
    : tr(EYEBROW[card.kind])
  const disabled = !onRespond || !!attach?.attaching.has(card.id)
  const submit = (answer: CardAnswer): void => onRespond?.(card, 'answered', answer)
  const cancel = (): void => onRespond?.(card, 'cancelled')
  const ask = { card, tr, disabled, submit, cancel, attachInfo: attach?.infoOf }
  const shownOnly = card.kind === 'info' || card.kind === 'list'
  const finished = card.status === 'answered' || card.status === 'cancelled' || card.status === 'expired'
  const [focusIn, setFocusIn] = useState(false)
  // 长文本：被截断的选项 / 说明 / 回应结果才挂悬停全文（cardFit.ts）
  const rootRef = useRef<HTMLDivElement>(null)
  useFitTips(rootRef)
  return (
    <div ref={rootRef} className="cc2" style={brand.style} role="group" aria-label={card.title}
      onFocus={() => setFocusIn(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusIn(false) }}
      {...(focusIn ? { 'data-esc-claim': '' } : {})}
      data-kind={card.kind} data-state={card.status} data-tone={card.tone === 'normal' ? undefined : card.tone}>
      <div className="cc2-head">
        <div>
          {!finished && !shownOnly && <div className="cc2-eyebrow"><i />{eyebrow}</div>}
          <h4 className="cc2-title">{card.title}{card.kind === 'team' && <span className="cc2-beta">Beta</span>}</h4>
          {card.summary && <CardSummary text={card.summary} tr={tr} />}
        </div>
        <div className="cc2-brand">
          <div className={'cc2-logo' + (brand.icon ? ' is-image' : '')}>{brand.icon ? <img src={brand.icon} alt="" draggable={false} /> : brand.name.slice(0, 1).toUpperCase()}</div>
          <div className="cc2-brand-name">{brand.name}</div>
        </div>
      </div>
      {card.files?.length ? <CardFiles files={card.files} at={card.at} leafId={leafId} tr={tr} /> : null}
      {card.kind === 'info' && <InfoCardBody body={card.body as InfoBody} />}
      {card.kind === 'list' && <ListCardBody body={card.body as ListBody} tr={tr} />}
      {pending && card.kind === 'choose' && <ChooseAsk key={card.id} {...ask} body={card.body as ChooseBody} />}
      {pending && card.kind === 'confirm' && <ConfirmAsk {...ask} body={card.body as ConfirmBody} />}
      {pending && card.kind === 'form' && <FormAsk {...ask} body={card.body as FormBody} />}
      {pending && card.kind === 'slider' && <SliderAsk {...ask} body={card.body as SliderBody} />}
      {pending && card.kind === 'team' && <TeamAsk card={card} tr={tr} disabled={disabled} submit={submit} />}
      {finished && (
        <div className="cc2-done" role="status">
          <span className="cc2-done-mark">{card.status === 'answered' ? '✓' : card.status === 'cancelled' ? '–' : '·'}</span>
          <span className="cc2-done-text">
            <span className="cc2-done-main" data-fit>{card.status === 'answered' ? cardResultText(card, tr) : card.status === 'cancelled' ? tr('chat.cc.cancelledTitle') : tr('chat.cc.expired')}</span>
            <small>{card.status === 'answered' ? tr(cardAnsweredSubKey(card)) : card.status === 'cancelled' ? tr('chat.cc.cancelledSub') : tr('chat.cc.expiredSub')}</small>
          </span>
        </div>
      )}
    </div>
  )
}

export function CardList({ cards, onRespond, attach, leafId }: { cards?: ChatCard[]; onRespond?: CardRespond; attach?: CardAttachInfo; leafId?: string }): JSX.Element | null {
  if (!cards?.length) return null
  return <div className="cc2-stack">{cards.map((c) => <CardView key={c.id} card={c} onRespond={onRespond} attach={attach} leafId={leafId} />)}</div>
}
