// 编辑日程时就地展开的日历 + 时分（不再叠第二层弹层：外层 Popover 会把焦点移到另一个 portal 当成「离开」而关掉）。
// 月历网格、键盘移动、分钟步进复用团队任务截止时间选择器的纯逻辑（teamspace/tasks/dueModel.ts），不另写一份。
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  HOURS, addMonths, minuteOptions, monthGrid, moveByKey, moveInList, sameYmd, todayOf, weekStartOf, weekdayOrder, type Ymd
} from '../../teamspace/tasks/dueModel.ts'
import { useLang, useT } from '../../../i18n.ts'
import { ChevronLeftIcon, ChevronRightIcon } from '../../../ui/Icons'

const two = (n: number): string => String(n).padStart(2, '0')
const ymdOf = (t: number): Ymd => { const d = new Date(t); return { y: d.getFullYear(), mo: d.getMonth() + 1, d: d.getDate() } }

export function InlineDateTime({ value, allDay, min, max, onPick }: {
  /** 毫秒。全天时传当天本地零点 */
  value: number
  allDay: boolean
  /** 整天都在这之前 / 之后的日子点不了：建出来图上画不出来，就看不到也删不掉 */
  min: number
  max: number
  onPick: (t: number) => void
}): JSX.Element {
  const tr = useT()
  const lang = useLang()
  const sel = ymdOf(value)
  const cur = new Date(value)
  const [view, setView] = useState({ y: sel.y, mo: sel.mo })
  const gridRef = useRef<HTMLDivElement>(null)
  const followFocus = useRef(false) // 键盘移动之后焦点跟着选中的那天走
  const ws = weekStartOf(lang)
  const loc = lang === 'en' ? 'en-US' : 'zh-CN'
  const fmt = useMemo(() => ({
    month: new Intl.DateTimeFormat(loc, { year: 'numeric', month: 'long', timeZone: 'UTC' }),
    wd: new Intl.DateTimeFormat(loc, { weekday: lang === 'en' ? 'short' : 'narrow', timeZone: 'UTC' }),
    full: new Intl.DateTimeFormat(loc, { dateStyle: 'full', timeZone: 'UTC' })
  }), [loc, lang])
  const utc = (a: Ymd): Date => new Date(Date.UTC(a.y, a.mo - 1, a.d))
  const cells = useMemo(() => monthGrid(view.y, view.mo, ws), [view.y, view.mo, ws])
  const today = todayOf(Date.now())
  const off = (a: Ymd): boolean => new Date(a.y, a.mo - 1, a.d + 1).getTime() <= min || new Date(a.y, a.mo - 1, a.d).getTime() >= max

  const pick = (a: Ymd, h = cur.getHours(), mi = cur.getMinutes()): void => {
    // 只拦「换到图外的日子」：已经在图外开始的长日程（10 天前开始、还没完），它自己那天的钟点照样能改
    if (off(a) && !sameYmd(a, sel)) return
    onPick(new Date(a.y, a.mo - 1, a.d, allDay ? 0 : h, allDay ? 0 : mi).getTime())
    setView({ y: a.y, mo: a.mo })
  }
  const flip = (n: number): void => setView((v) => { const x = addMonths({ ...v, d: 1 }, n); return { y: x.y, mo: x.mo } })

  useEffect(() => {
    if (!followFocus.current) return
    followFocus.current = false
    gridRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true })
  }, [value])

  return (
    <div className="gp-dt" data-gp-dt>
      <div className="gp-dt-head">
        <button type="button" className="ui-btn ui-btn--icon ui-btn--sm" aria-label={tr('gantt.plan.prevMonth')} onClick={() => flip(-1)}><ChevronLeftIcon size={14} /></button>
        <span className="gp-dt-month">{fmt.month.format(utc({ ...view, d: 1 }))}</span>
        <button type="button" className="ui-btn ui-btn--icon ui-btn--sm" aria-label={tr('gantt.plan.nextMonth')} onClick={() => flip(1)}><ChevronRightIcon size={14} /></button>
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={() => pick(today)}>{tr('gantt.plan.today')}</button>
      </div>
      <div className="gp-dt-week" aria-hidden="true">
        {weekdayOrder(ws).map((w) => <span key={w}>{fmt.wd.format(utc({ y: 2026, mo: 11, d: 1 + w }))}</span>)}
      </div>
      <div
        ref={gridRef}
        className="gp-dt-grid"
        role="group"
        aria-label={fmt.month.format(utc({ ...view, d: 1 }))}
        onKeyDown={(e) => {
          const n = moveByKey(sel, e.key, ws)
          if (!n) return
          e.preventDefault()
          if (off(n)) return
          followFocus.current = true
          pick(n)
        }}
      >
        {cells.map((c) => {
          const on = sameYmd(c, sel)
          return (
            <button
              key={`${c.y}-${c.mo}-${c.d}`}
              type="button"
              // 选中的那天不在这个月里时，1 号接住 Tab，别让整块日历进不去
              tabIndex={on || (c.inMonth && c.d === 1 && !(sel.y === view.y && sel.mo === view.mo)) ? 0 : -1}
              disabled={off(c) && !on}
              aria-pressed={on}
              aria-label={fmt.full.format(utc(c))}
              data-gp-day={`${c.y}-${two(c.mo)}-${two(c.d)}`}
              className={`gp-day${c.inMonth ? '' : ' is-out'}${sameYmd(c, today) ? ' is-today' : ''}${on ? ' is-selected' : ''}`}
              onClick={() => pick(c)}
            >
              {c.d}
            </button>
          )
        })}
      </div>
      {!allDay && (
        <div className="gp-dt-time">
          <Column label={tr('gantt.plan.hour')} list={HOURS} value={cur.getHours()} onPick={(h) => pick(sel, h)} />
          <Column label={tr('gantt.plan.minute')} list={minuteOptions(cur.getMinutes())} value={cur.getMinutes()} onPick={(m) => pick(sel, cur.getHours(), m)} />
        </div>
      )}
    </div>
  )
}

function Column({ label, list, value, onPick }: { label: string; list: readonly number[]; value: number; onPick: (n: number) => void }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const id = useId()
  // 选中项滚到列中间。按可视矩形算：offsetTop 相对的是最近的定位祖先，不一定是这一列
  useLayoutEffect(() => {
    const box = ref.current
    const opt = box?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (box && opt) box.scrollTop += opt.getBoundingClientRect().top - box.getBoundingClientRect().top - (box.clientHeight - opt.offsetHeight) / 2
  }, [value])
  return (
    <div className="gp-col">
      <span className="gp-col-label">{label}</span>
      <div
        ref={ref}
        className="gp-col-list"
        role="listbox"
        tabIndex={0}
        aria-label={label}
        aria-activedescendant={`${id}-${value}`}
        onKeyDown={(e) => {
          const n = moveInList(list, value, e.key)
          if (n === null) return
          e.preventDefault()
          onPick(n)
        }}
      >
        {list.map((n) => (
          <div key={n} id={`${id}-${n}`} role="option" aria-selected={n === value} className={`gp-opt${n === value ? ' is-selected' : ''}`} onClick={() => onPick(n)}>{two(n)}</div>
        ))}
      </div>
    </div>
  )
}
