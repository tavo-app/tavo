import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { formatDue } from '../../../../../shared/taskDue.ts'
import { useLang, useT } from '../../../i18n.ts'
import { ChevronLeftIcon, ChevronRightIcon, ClockIcon } from '../../../ui/Icons'
import { isCommitEnter, isImeComposing } from '../../../ui/imeEnter'
import {
  HOURS, addMonths, composeDue, isPastDay, minuteOptions, monthGrid, moveByKey, moveInList, nowDue, pickerInit, sameYmd, selectionPast, todayOf, weekStartOf, weekdayOrder,
  type PickerState, type Ymd
} from './dueModel.ts'
import { PopExit } from '../../../ui/PopExit'

const pad2 = (n: number): string => String(n).padStart(2, '0')
/** 视口边距（px）：弹层离窗口边缘至少这么远 */
const EDGE = 8

export function DueTimePicker({ value, onChange, dateOnly, invalid, labelId }: {
  value: string; onChange: (v: string) => void; dateOnly: boolean; invalid?: boolean; labelId?: string
}): JSX.Element {
  const t = useT()
  const lang = useLang()
  const [open, setOpen] = useState(false)
  const trigRef = useRef<HTMLButtonElement>(null)
  const vid = useId()
  const shown = value ? formatDue(value, Date.now(), lang) : null
  const close = (refocus: boolean): void => { setOpen(false); if (refocus) trigRef.current?.focus({ preventScroll: true }) }
  return (
    <>
      <button ref={trigRef} type="button" className={`ui-input tk-due-trig${shown ? '' : ' is-empty'}${invalid ? ' is-error' : ''}`} aria-haspopup="dialog" aria-expanded={open}
        aria-invalid={!!invalid} aria-labelledby={labelId ? `${labelId} ${vid}` : undefined} title={t('teamTasks.dueP.open')} data-tk-due-trigger
        onClick={() => setOpen((o) => !o)}>
        <ClockIcon size={14} aria-hidden="true" />
        <span id={vid}>{shown ?? t('teamTasks.dueP.unset')}</span>
      </button>
      {open && <DuePopover anchor={trigRef} value={value} dateOnly={dateOnly} lang={lang}
        onCommit={(v) => { onChange(v); close(true) }} onCancel={close} />}
    </>
  )
}

function DuePopover({ anchor, value, dateOnly, lang, onCommit, onCancel }: {
  anchor: React.RefObject<HTMLButtonElement>; value: string; dateOnly: boolean; lang: string
  onCommit: (v: string) => void; onCancel: (refocus: boolean) => void
}): JSX.Element {
  const t = useT()
  const [st, setSt] = useState<PickerState>(() => pickerInit(value, Date.now()))
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const focusDay = useRef(true) // 打开时 / 方向键移动后把焦点放到选中的那天
  const now = Date.now()
  const ws = weekStartOf(lang)
  const loc = lang === 'en' ? 'en-US' : 'zh-CN'
  const cells = useMemo(() => monthGrid(st.view.y, st.view.mo, ws), [st.view.y, st.view.mo, ws])
  const today = todayOf(now)
  const fmt = useMemo(() => ({
    month: new Intl.DateTimeFormat(loc, { year: 'numeric', month: 'long', timeZone: 'UTC' }),
    wd: new Intl.DateTimeFormat(loc, { weekday: lang === 'en' ? 'short' : 'narrow', timeZone: 'UTC' }),
    full: new Intl.DateTimeFormat(loc, { dateStyle: 'full', timeZone: 'UTC' })
  }), [loc, lang])
  const utc = (a: Ymd): Date => new Date(Date.UTC(a.y, a.mo - 1, a.d))
  const minutes = useMemo(() => minuteOptions(st.mi), [st.mi])
  const picked = composeDue(st, dateOnly)
  const past = selectionPast(st, now, dateOnly)

  const select = (sel: Ymd, focus = false): void => { focusDay.current = focus; setSt((s) => ({ ...s, sel, view: { y: sel.y, mo: sel.mo } })) }
  const flip = (n: number): void => setSt((s) => { const v = addMonths({ y: s.view.y, mo: s.view.mo, d: 1 }, n); return { ...s, view: { y: v.y, mo: v.mo } } })

  // 定位：先按触发钮下方放；放不下就翻到上方；上下都放不下就贴视口底（弹层自身 max-height + 滚动兜底）。水平夹在任务面板与视口里（420 宽的面板不溢出）
  useLayoutEffect(() => {
    const place = (): void => {
      const a = anchor.current?.getBoundingClientRect()
      const p = popRef.current
      if (!a || !p) return
      const w = p.offsetWidth
      const h = p.offsetHeight
      const vw = window.innerWidth
      const vh = window.innerHeight
      const sheet = anchor.current?.closest('[data-task-sheet]')?.getBoundingClientRect()
      const lo = Math.max(EDGE, (sheet?.left ?? 0) + EDGE)
      const hi = Math.min(vw, sheet?.right ?? vw) - EDGE - w
      const left = Math.max(EDGE, Math.min(Math.max(lo, a.left), hi))
      const top = a.bottom + EDGE / 2 + h <= vh - EDGE ? a.bottom + EDGE / 2 : a.top - EDGE / 2 - h >= EDGE ? a.top - EDGE / 2 - h : Math.max(EDGE, vh - EDGE - h)
      setPos((o) => (o && o.top === top && o.left === left ? o : { top, left }))
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [anchor, dateOnly])

  // 打开 / 键盘移动后：焦点跟着选中的那天（roving tabindex）
  useEffect(() => {
    if (!focusDay.current || !pos) return
    focusDay.current = false
    gridRef.current?.querySelector<HTMLButtonElement>('[data-sel="1"]')?.focus({ preventScroll: true })
  }, [st.sel, pos])

  // 点外面 = 取消（捕获阶段；点触发钮由触发钮自己的 onClick 收起，这里放过）
  useEffect(() => {
    const onDown = (e: PointerEvent): void => {
      const n = e.target as Node | null
      if (popRef.current?.contains(n) || anchor.current?.contains(n)) return
      cancelRef.current(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [anchor])

  // Esc 只关弹层：window 捕获阶段拦下（焦点可能已落到 body；React 合成事件会冒泡到表单把整张表单关掉，原生 stopPropagation 让它根本到不了 React 根）。
  // 面板自己的 window 捕获监听先注册、先跑，它看到 data-rp-portal 记下「弹层开着」，不会连带返回 / 关闭
  const cancelRef = useRef(onCancel)
  cancelRef.current = onCancel
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || isImeComposing(e)) return
      e.preventDefault()
      e.stopPropagation()
      cancelRef.current(true)
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [])
  const onGridKey = (e: React.KeyboardEvent): void => {
    if (isCommitEnter(e)) { e.preventDefault(); onCommit(picked); return }
    const n = moveByKey(st.sel, e.key, ws)
    if (!n) return
    e.preventDefault()
    select(n, true)
  }
  const confirmOnEnter = (e: React.KeyboardEvent): void => { if (isCommitEnter(e)) { e.preventDefault(); onCommit(picked) } }

  return createPortal(
    <PopExit><div ref={popRef} className="tk-due-pop" role="dialog" aria-label={t('teamTasks.dueP.dialog')} data-rp-portal data-tk-keep data-tk-due-pop
      style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden' }}
      onMouseDown={(e) => { if (!(e.target as Element).closest('button, [tabindex]')) e.preventDefault() /* 点空白处 / 预览字不把焦点丢到 body */ }}
      onBlur={(e) => { const n = e.relatedTarget as Node | null; if (n && !popRef.current?.contains(n) && !anchor.current?.contains(n)) onCancel(false) }}>
      <div className={`tk-due-prev${past ? ' is-past' : ''}`} aria-live="polite" data-tk-due-preview={picked}>
        <b>{formatDue(picked, now, lang)}</b>
        {past && <span>{t('teamTasks.dueP.selPast')}</span>}
      </div>
      <div className="tk-due-mh">
        <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" aria-label={t('teamTasks.dueP.prevMonth')} data-tk-due-prev-month onClick={() => flip(-1)}><ChevronLeftIcon size={14} /></button>
        <span className="tk-due-mt" data-tk-due-month>{fmt.month.format(utc({ y: st.view.y, mo: st.view.mo, d: 1 }))}</span>
        <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" aria-label={t('teamTasks.dueP.nextMonth')} data-tk-due-next-month onClick={() => flip(1)}><ChevronRightIcon size={14} /></button>
      </div>
      <div className="tk-due-wk" aria-hidden="true">
        {weekdayOrder(ws).map((w) => <span key={w}>{fmt.wd.format(utc({ y: 2026, mo: 11, d: 1 + w }))}</span>)}
      </div>
      <div ref={gridRef} className="tk-due-grid" role="group" aria-label={fmt.month.format(utc({ y: st.view.y, mo: st.view.mo, d: 1 }))} onKeyDown={onGridKey}>
        {cells.map((c) => {
          const sel = sameYmd(c, st.sel)
          const isToday = sameYmd(c, today)
          const gone = isPastDay(c, now)
          const label = [fmt.full.format(utc(c)), isToday ? t('teamTasks.dueP.today') : '', gone ? t('teamTasks.dueP.past') : ''].filter(Boolean).join(' · ')
          return (
            <button key={`${c.y}-${c.mo}-${c.d}`} type="button" tabIndex={sel ? 0 : -1} aria-pressed={sel} aria-label={label} title={gone ? t('teamTasks.dueP.past') : undefined}
              className={`tk-due-day${c.inMonth ? '' : ' is-out'}${isToday ? ' is-today' : ''}${gone ? ' is-past' : ''}${sel ? ' is-selected' : ''}`}
              data-sel={sel ? '1' : undefined} data-tk-due-day={`${c.y}-${pad2(c.mo)}-${pad2(c.d)}`}
              onClick={() => select(c)}>{c.d}</button>
          )
        })}
      </div>
      <div className={`tk-due-time${dateOnly ? ' is-off' : ''}`}>
        <TimeColumn label={t('teamTasks.dueP.hour')} list={HOURS} cur={st.h} disabled={dateOnly} kind="h" onPick={(h) => setSt((s) => ({ ...s, h }))} onEnter={confirmOnEnter} />
        <TimeColumn label={t('teamTasks.dueP.minute')} list={minutes} cur={st.mi} disabled={dateOnly} kind="m" onPick={(mi) => setSt((s) => ({ ...s, mi }))} onEnter={confirmOnEnter} />
      </div>
      {dateOnly && <div className="tk-hint" role="note" data-tk-due-oldhost>{t('teamTasks.dueP.oldHost')}</div>}
      <div className="tk-due-foot">
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-tk-due-now onClick={() => onCommit(nowDue(Date.now(), dateOnly))}>{dateOnly ? t('teamTasks.dueP.today') : t('teamTasks.dueP.now')}</button>
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-tk-due-clear onClick={() => onCommit('')}>{t('teamTasks.dueP.clear')}</button>
        <span className="tk-grow" />
        <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" data-tk-due-ok onClick={() => onCommit(picked)}>{t('teamTasks.dueP.ok')}</button>
      </div>
    </div></PopExit>,
    document.body
  )
}

/** 小时 / 分钟一列：listbox + aria-activedescendant；选中项滚到列中间。disabled（旧房主）整列置灰、不可聚焦 */
function TimeColumn({ label, list, cur, disabled, kind, onPick, onEnter }: {
  label: string; list: readonly number[]; cur: number; disabled: boolean; kind: 'h' | 'm'; onPick: (n: number) => void; onEnter: (e: React.KeyboardEvent) => void
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const box = ref.current
    const opt = box?.querySelector<HTMLElement>('[aria-selected="true"]')
    // 按可视矩形算（offsetTop 相对的是最近的定位祖先 = 弹层，不是列表本身，验收量到过偏 145px）
    if (box && opt) box.scrollTop += opt.getBoundingClientRect().top - box.getBoundingClientRect().top - (box.clientHeight - opt.offsetHeight) / 2
  }, [cur])
  const id = (n: number): string => `tk-due-${kind}-${n}`
  return (
    <div className="tk-due-col">
      <span className="tk-due-cl">{label}</span>
      <div ref={ref} className="tk-due-list" role="listbox" aria-label={label} tabIndex={disabled ? -1 : 0} aria-disabled={disabled || undefined}
        aria-activedescendant={disabled ? undefined : id(cur)} data-tk-due-list={kind}
        onKeyDown={(e) => {
          if (disabled) return
          const n = moveInList(list, cur, e.key)
          if (n !== null) { e.preventDefault(); onPick(n); return }
          onEnter(e)
        }}>
        {list.map((n) => (
          <div key={n} id={id(n)} role="option" aria-selected={n === cur} className={`tk-due-opt${n === cur ? ' is-selected' : ''}`} data-tk-due-opt={`${kind}${n}`}
            onMouseDown={(e) => { e.preventDefault(); if (!disabled) ref.current?.focus({ preventScroll: true }) }}
            onClick={() => { if (!disabled) onPick(n) }}>{pad2(n)}</div>
        ))}
      </div>
    </div>
  )
}
