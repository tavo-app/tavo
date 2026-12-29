// Jev 就地判断浮层（计划 docs/superpowers/plans/2026-10-07-jev-inplace.md · T3）。
// 终端 / AI 回复右键「用 Jev 判断…」→ store.jevJudge → App 顶层的 JevJudgeHost 在选区处弹出这里。
//
// 不能松的几条（逻辑都在 jevPopoverModel.ts，有单测）：
// · 发送只走 window.api.jev.judge —— 原生确认框、16KB、generation 都在主进程（approveJevDecision），这里不另做确认
// · 有疑似密钥、超长（字数或整包字节）未处理、题目不合法 → 「判断」禁用；超长绝不静默截断，只有用户点了
//   「只发开头 / 只发结尾」才裁，并显示裁掉多少
// · 结果只展示，不触发任何后续操作
// · 关闭：点浮层外 / Esc（浮层里的输入框按 Esc 先失焦）。**不用 useDismiss**：它在窗口 blur 时关闭，
//   而点「判断」后主进程弹的原生确认框正会让窗口失焦 —— 用它的话浮层会在确认框弹出的瞬间被关掉、结果无处显示
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useMenuAnchor } from '../../ui/CanvasContextMenu'
import { useStore } from '../../store'
import type { JevJudgeOpen } from '../../store/uiSlice'
import type { PluginInfo } from '../../../../shared/types'
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import { useT } from '../../i18n.ts'
import { PluginDrawerPopup } from '../canvas/PluginDrawerPopup'
import { jevEn } from '../../../../shared/i18n/dict/jev.en.ts'
import {
  cleanMaterial, defaultTemplateFor, MATERIAL_LIMIT, JEV_APPROVAL_BYTE_LIMIT,
  type JevJudgeFailCode, type JevJudgeResult, type JevQuestion, type SourceHeaderOpts
} from '../../../../shared/jevInplace.ts'
import {
  addOption, addQuestion, builtinTemplatesFor, checkSend, draftFromTemplate, draftFromUser, failAction,
  loadUserTemplates, maskHit, pct, removeHit, removeOption, removeQuestion, resultRows, saveUserTemplate,
  segments, setInstructions, setOption, setType, toQuestions, toDisplayQuestions, presetLabels, sendsOriginal,
  type Draft, type FitMode, type QType, type ResultRow, type UserTemplate
} from './jevPopoverModel.ts'
import './jev.css'
import { isCommitEnter, isImeComposing } from '../../ui/imeEnter.ts'
import { PopExit } from '../../ui/PopExit'

const JEV_PLUGIN_ID = 'eas:jev'
/** 发送用的英文原文（与界面语言无关） */
const sendLabels = presetLabels((k) => (jevEn as Record<string, string>)[k] ?? k)
const storage = (): Storage | null => {
  try { return window.localStorage } catch { return null }
}

/** App 顶层挂一次（与 SecretRequestHost 同层）。平时不渲染。 */
export function JevJudgeHost(): JSX.Element | null {
  const open = useStore((s) => s.jevJudge)
  const setOpen = useStore((s) => s.setJevJudge)
  const [settings, setSettings] = useState<PluginInfo | null>(null)
  const returnFocus = useRef<HTMLButtonElement>(null)
  const openJev = async (): Promise<void> => {
    const plugin = (await window.api.plugins.list().catch(() => [] as PluginInfo[])).find((p) => p.id === JEV_PLUGIN_ID)
    setOpen(null)
    if (plugin) setSettings(plugin)
  }
  return (
    <>
      {open && <JevJudgePopover key={open.seq} open={open} onClose={() => setOpen(null)} onOpenJev={() => void openJev()} />}
      {settings && <PluginDrawerPopup plugin={settings} returnFocus={returnFocus} onClose={() => setSettings(null)} />}
    </>
  )
}

type Fail = { code: JevJudgeFailCode | 'bad-result'; message?: string }

function JevJudgePopover({ open, onClose, onOpenJev }: { open: JevJudgeOpen; onClose: () => void; onOpenJev: () => void }): JSX.Element {
  const t = useT()
  const tk = (k: string, p?: Record<string, string | number>): string => t(k as I18nKey, p)
  // 英文单复数：n === 1 用 `…One` 键（中文两条同文）；词典没有通用复数机制，只在带数量的几条上分
  const tn = (k: 'jev.chip.chars' | 'jev.over.chars' | 'jev.over.bytes' | 'jev.fit.cut', n: number, p?: Record<string, string | number>): string =>
    t((n === 1 ? `${k}One` : k) as I18nKey, { n, ...p })
  const ref = useRef<HTMLDivElement>(null)
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])

  // 预设题：界面按语言显示（labels），没改过的题发送英文原文（sendLabels，取英文词典）
  const labels = useMemo(
    () => presetLabels((k) => tk(k)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t]
  )
  const header: SourceHeaderOpts = {
    source: open.source,
    projectName: open.projectName || t('jev.noProject'),
    sourceName: t(open.source === 'terminal' ? 'jev.source.terminal' : 'jev.source.ai'),
    template: t('jev.sourceHeader')
  }
  const placeholders = [labels['evidence.claim'], labels['review.criteria']]

  const [body, setBody] = useState(() => cleanMaterial(open.raw, open.source))
  const [fit, setFit] = useState<FitMode>(null)
  const [draft, setDraft] = useState<Draft>(() => draftFromTemplate(defaultTemplateFor(open.source), labels, sendLabels))
  const [userTpls, setUserTpls] = useState<UserTemplate[]>(() => loadUserTemplates(storage()))
  const [naming, setNaming] = useState<string | null>(null)
  const [saveNote, setSaveNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState<Fail | null>(null)
  const [result, setResult] = useState<ResultRow[] | null>(null)

  const check = checkSend(body, header, fit, draft, busy, placeholders)
  const builtins = builtinTemplatesFor(open.source)

  // ── 关闭：点外部 / Esc（输入框里 Esc 先失焦）──
  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || isImeComposing(e)) return
      const el = document.activeElement as HTMLElement | null
      if (el && ref.current?.contains(el) && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) {
        e.preventDefault()
        e.stopPropagation()
        el.blur()
        ref.current?.focus({ preventScroll: true })
        return
      }
      e.preventDefault()
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [onClose])

  // 打开即把焦点拿过来：否则键盘还落在终端里，打字会进 PTY
  useEffect(() => { ref.current?.focus({ preventScroll: true }) }, [])

  const pos = useMenuAnchor(open.x, open.y, ref)

  // 结果 / 失败出现在滚动区底部：滚过去，免得用户以为点了没反应
  const outcomeRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (result || fail) outcomeRef.current?.scrollIntoView({ block: 'nearest' }) }, [result, fail])

  const pickTemplate = (id: string): void => {
    setResult(null)
    setFail(null)
    if (id.startsWith('user:')) {
      const u = userTpls.find((x) => 'user:' + x.id === id)
      if (u) setDraft(draftFromUser(u, labels, sendLabels))
      return
    }
    const b = builtins.find((x) => x.id === id)
    if (b) setDraft(draftFromTemplate(b, labels, sendLabels))
  }

  const edit = (next: Draft): void => {
    setDraft(next)
    setResult(null)
  }

  const save = (): void => {
    const list = saveUserTemplate(storage(), naming ?? '', draft)
    if (!list) { setSaveNote(t('jev.saveFail')); return }
    const name = (naming ?? '').trim().slice(0, 60)
    setUserTpls(list)
    const saved = list.find((x) => x.name === name)
    if (saved) setDraft((d) => ({ ...d, templateId: 'user:' + saved.id }))
    setNaming(null)
    setSaveNote(t('jev.saved', { name }))
  }

  const judge = async (): Promise<void> => {
    if (check.block) return
    const questions: Record<string, JevQuestion> = toQuestions(draft)
    // 结果区按界面上的题目显示（本地化或用户原文），结构与发送版一致
    const shown = toDisplayQuestions(draft)
    setBusy(true)
    setFail(null)
    setResult(null)
    const r = await window.api.jev
      .judge({ capability: draft.capability, state: check.state, questions })
      .catch((): JevJudgeResult => ({ ok: false, code: 'failed' }))
    if (!alive.current) return
    setBusy(false)
    if (r.ok) {
      const rows = resultRows(r.data, shown)
      if (rows) setResult(rows)
      else setFail({ code: 'bad-result' })
    } else setFail({ code: r.code, message: r.message })
  }

  const blockText: Record<string, I18nKey> = {
    empty: 'jev.block.empty', invalid: 'jev.block.invalid', placeholder: 'jev.block.placeholder',
    secret: 'jev.block.secret', 'too-long': 'jev.block.tooLong', 'too-many-bytes': 'jev.block.tooManyBytes'
  }
  const capName = t(`jev.cap.${draft.capability}` as I18nKey)
  const over = check.overChars > 0 || check.overBytes > 0

  return createPortal(
    <PopExit><div
      ref={ref}
      className="jev-pop"
      role="dialog"
      aria-label={t('jev.title')}
      tabIndex={-1}
      style={{ left: pos?.x ?? open.x, top: pos?.y ?? open.y, visibility: pos ? 'visible' : 'hidden' }}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header className="jev-head">
        <strong>{t('jev.title')}</strong>
        <span className="jev-chip">{header.sourceName}</span>
        <span className="jev-chip" title={header.projectName}>{header.projectName}</span>
        <span className="jev-chip">{tn('jev.chip.chars', body.length)}</span>
        <button type="button" className="jev-x ui-btn ui-btn--icon ui-btn--sm" aria-label={t('jev.close')} onClick={onClose}>×</button>
      </header>

      <div className="jev-scroll">
        <section className="jev-sec">
          <div className="jev-label">{t('jev.material')}<small>{t('jev.materialHint')}</small></div>
          <pre className="jev-material">
            {segments(body, check.hits).map((s, i) => (s.hit === null ? <span key={i}>{s.text}</span> : <mark key={i} className="jev-hit">{s.text}</mark>))}
          </pre>
          {check.hits.length > 0 && (
            <div className="jev-secrets">
              <div className="jev-warn-title">{t('jev.secret.title', { n: check.hits.length })}</div>
              {check.hits.map((h, i) => (
                <div key={`${h.start}-${i}`} className="jev-secret-row">
                  <span className="jev-secret-kind">{tk('jev.secretKind.' + h.kind)}</span>
                  <code>{maskHit(body, h)}</code>
                  <button type="button" className="jev-link" onClick={() => { setBody(removeHit(body, h)); setResult(null) }}>{t('jev.secret.remove')}</button>
                </div>
              ))}
            </div>
          )}
          {over && (
            <div className="jev-over">
              {check.overChars > 0 && <div className="jev-warn-title">{tn('jev.over.chars', check.overChars, { limit: MATERIAL_LIMIT })}</div>}
              {check.overBytes > 0 && <div className="jev-warn-title">{tn('jev.over.bytes', check.overBytes, { limit: JEV_APPROVAL_BYTE_LIMIT })}</div>}
              <div className="jev-hint">{t('jev.over.hint')}</div>
              <div className="jev-seg" role="radiogroup">
                {([null, 'head', 'tail'] as FitMode[]).map((m) => (
                  <button key={String(m)} type="button" role="radio" aria-checked={fit === m} className={fit === m ? 'on' : ''} onClick={() => setFit(m)}>
                    {t(m === 'head' ? 'jev.fit.head' : m === 'tail' ? 'jev.fit.tail' : 'jev.fit.none')}
                  </button>
                ))}
              </div>
              {fit && check.cutChars > 0 && <div className="jev-hint">{tn('jev.fit.cut', check.cutChars)}</div>}
            </div>
          )}
        </section>

        <section className="jev-sec">
          <div className="jev-tpl-row">
            <label className="jev-label" htmlFor="jev-tpl">{t('jev.templateLabel')}</label>
            <select id="jev-tpl" className="jev-input jev-select" value={draft.templateId} onChange={(e) => pickTemplate(e.target.value)}>
              <optgroup label={t('jev.template.builtin')}>
                {builtins.map((b) => <option key={b.id} value={b.id}>{tk('jev.' + b.labelKey)}</option>)}
              </optgroup>
              {userTpls.length > 0 && (
                <optgroup label={t('jev.template.mine')}>
                  {userTpls.map((u) => <option key={u.id} value={'user:' + u.id}>{u.name}</option>)}
                </optgroup>
              )}
            </select>
            {naming === null ? (
              <button type="button" className="jev-btn ui-btn ui-btn--sm" onClick={() => { setNaming(''); setSaveNote(null) }}>{t('jev.saveAs')}</button>
            ) : (
              <span className="jev-save">
                <input
                  autoFocus
                  className="jev-input"
                  placeholder={t('jev.saveName')}
                  value={naming}
                  maxLength={60}
                  onChange={(e) => setNaming(e.target.value)}
                  onKeyDown={(e) => { if (isCommitEnter(e)) save() }}
                />
                <button type="button" className="jev-btn ui-btn ui-btn--sm" disabled={!naming.trim()} onClick={save}>{t('jev.save')}</button>
                <button type="button" className="jev-btn ui-btn ui-btn--sm" onClick={() => setNaming(null)}>{t('jev.cancel')}</button>
              </span>
            )}
          </div>
          <div className="jev-hint">{t('jev.capability', { name: capName })}{saveNote ? ` · ${saveNote}` : ''}</div>

          {draft.questions.map((q, i) => (
            <div key={i} className="jev-q">
              <div className="jev-q-head">
                <span className="jev-q-title">{t('jev.question', { n: i + 1 })}</span>
                <div className="jev-seg" role="radiogroup">
                  {(['choice', 'score', 'noul'] as QType[]).map((ty) => (
                    <button key={ty} type="button" role="radio" aria-checked={q.type === ty} className={q.type === ty ? 'on' : ''} onClick={() => edit(setType(draft, i, ty))}>
                      {t(`jev.type.${ty}` as I18nKey)}
                    </button>
                  ))}
                </div>
                {draft.questions.length > 1 && (
                  <button type="button" className="jev-x ui-btn ui-btn--icon ui-btn--sm" aria-label={t('jev.question.remove')} data-tip={t('jev.question.remove')} onClick={() => edit(removeQuestion(draft, i))}>×</button>
                )}
              </div>
              <textarea
                className="jev-input jev-instr"
                rows={2}
                placeholder={t('jev.instructions')}
                aria-label={t('jev.instructions')}
                value={q.instructions}
                onChange={(e) => edit(setInstructions(draft, i, e.target.value))}
              />
              {sendsOriginal(q) && <div className="jev-hint">{t('jev.presetHint')}</div>}
              {q.type === 'noul' ? (
                <div className="jev-hint">{t('jev.noulHint')}</div>
              ) : (
                <div className="jev-opts">
                  {q.options.map((o, n) => (
                    <div key={n} className="jev-opt">
                      {q.type === 'choice' ? (
                        <input className="jev-input jev-key" aria-label={t('jev.option.key')} placeholder={t('jev.option.key')} value={o.key} onChange={(e) => edit(setOption(draft, i, n, { key: e.target.value }))} />
                      ) : (
                        <span className="jev-level">{n}</span>
                      )}
                      <input
                        className="jev-input jev-text"
                        aria-label={q.type === 'choice' ? t('jev.option.text') : t('jev.option.level', { n })}
                        placeholder={q.type === 'choice' ? t('jev.option.text') : t('jev.option.level', { n })}
                        value={o.text}
                        onChange={(e) => edit(setOption(draft, i, n, { text: e.target.value }))}
                      />
                      <button type="button" className="jev-x ui-btn ui-btn--icon ui-btn--sm" aria-label={t('jev.option.remove')} onClick={() => edit(removeOption(draft, i, n))}>×</button>
                    </div>
                  ))}
                  <button type="button" className="jev-link" disabled={q.type === 'score' && q.options.length >= 10} onClick={() => edit(addOption(draft, i))}>
                    {t(q.type === 'score' ? 'jev.option.addLevel' : 'jev.option.add')}
                  </button>
                </div>
              )}
            </div>
          ))}
          {draft.questions.length < 32 && (
            <button type="button" className="jev-link" onClick={() => edit(addQuestion(draft))}>{t('jev.question.add')}</button>
          )}
        </section>

        {result && (
          <section className="jev-sec jev-result" aria-live="polite">
            <div className="jev-label">{t('jev.result.title')}<small>{t('jev.result.note')}</small></div>
            {result.map((r) => <ResultView key={r.key} row={r} />)}
          </section>
        )}

        {fail && (
          <div className="jev-fail" role="alert">
            <div>{failText(fail, t, capName)}</div>
            {fail.message && <div className="jev-hint">{t('jev.fail.detail', { msg: fail.message })}</div>}
            <FailButton fail={fail} onOpenJev={onOpenJev} onRetry={() => void judge()} onEdit={() => setFail(null)} />
          </div>
        )}
        <div ref={outcomeRef} />
      </div>

      <footer className="jev-foot">
        <span className={check.block && check.block !== 'busy' ? 'jev-block' : 'jev-hint'}>
          {busy ? t('jev.judging') : check.block ? t(blockText[check.block]) : t('jev.confirmHint')}
        </span>
        <button type="button" className="jev-primary ui-btn ui-btn--primary" disabled={!!check.block} onClick={() => void judge()}>
          {t('jev.judge')}
        </button>
      </footer>
    </div></PopExit>,
    document.body
  )
}

function failText(f: Fail, t: ReturnType<typeof useT>, capName: string): string {
  switch (f.code) {
    case 'unavailable': return t('jev.fail.unavailable')
    case 'paused': return t('jev.fail.paused')
    case 'disconnected': return t('jev.fail.disconnected')
    case 'capability-off': return t('jev.fail.capabilityOff', { name: capName })
    case 'secret': return t('jev.fail.secret')
    case 'too-long': return t('jev.fail.tooLong')
    case 'invalid': return t('jev.fail.invalid')
    case 'cancelled': return t('jev.fail.cancelled')
    case 'bad-result': return t('jev.result.bad')
    default: return t('jev.fail.failed')
  }
}

function FailButton({ fail, onOpenJev, onRetry, onEdit }: { fail: Fail; onOpenJev: () => void; onRetry: () => void; onEdit: () => void }): JSX.Element | null {
  const t = useT()
  const action = fail.code === 'bad-result' ? 'retry' : failAction(fail.code)
  if (action === 'open-jev') return <button type="button" className="jev-btn ui-btn ui-btn--sm" onClick={onOpenJev}>{t('jev.action.openJev')}</button>
  if (action === 'retry') return <button type="button" className="jev-btn ui-btn ui-btn--sm" onClick={onRetry}>{t('jev.action.retry')}</button>
  if (action === 'edit') return <button type="button" className="jev-btn ui-btn ui-btn--sm" onClick={onEdit}>{t('jev.action.edit')}</button>
  return null
}

function Bar({ label, p, strong }: { label: string; p: number; strong?: boolean }): JSX.Element {
  return (
    <div className={`jev-bar${strong ? ' strong' : ''}`}>
      <span className="jev-bar-label">{label}</span>
      <span className="jev-bar-track"><span className="jev-bar-fill" style={{ transform: `scaleX(${p})` }} /></span>
      <span className="jev-bar-pct">{pct(p)}</span>
    </div>
  )
}

function ResultView({ row }: { row: ResultRow }): JSX.Element {
  const t = useT()
  return (
    <div className="jev-r">
      <div className="jev-r-q">{row.question}</div>
      {row.type === 'choice' && (
        <>
          <Bar label={row.top.label} p={row.top.p} strong />
          {row.others.map((b) => <Bar key={b.key} label={b.label} p={b.p} />)}
        </>
      )}
      {row.type === 'score' && (
        <>
          <div className="jev-r-main">{t('jev.result.score', { score: Math.round(row.score * 10) / 10, level: row.level })}</div>
          {row.bars.map((b) => <Bar key={b.key} label={`${b.key} · ${b.label}`} p={b.p} />)}
        </>
      )}
      {row.type === 'noul' && (
        <>
          <div className="jev-r-main">{t('jev.result.yes', { p: pct(row.yes) })}</div>
          <Bar label={row.label ?? t('jev.type.noul')} p={row.yes} strong />
        </>
      )}
    </div>
  )
}
