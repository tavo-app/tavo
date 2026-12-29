// 新建 / 编辑日程的浮层。
//
// 关法只有两种含义：**Esc = 放弃这次改动；其余（点外面、焦点离开、切走视图、退出应用）= 保存**。
// 写到一半点了一下别处就把字丢掉，比多存一条更糟；存错了有「撤销」。标题空着就拿备注第一句顶上，都空 = 当没建。
// 展开着日历 / 项目列表时，第一下 Esc 只收起那一段。切到别的应用不关（keepOnWindowBlur）：去别处抄个标题再回来是常事。
// 没存上：GanttStage 把它连内容摆回来（failed），这时「取消」总在，免得磁盘一直写不进去时关不掉。
//
// 时间和项目的改动立刻交给外面（onPreview），图上那条跟着动；标题和备注留在本地，免得每敲一个字整张图重画。
import { useEffect, useRef, useState, type RefObject } from 'react'
import { PLAN_LIMITS, withDays, type GanttPlan } from '../../../../../shared/ganttPlan'
import { useLang, useT } from '../../../i18n.ts'
import { ChevronDownIcon, ChevronRightIcon } from '../../../ui/Icons'
import { menuNavTarget } from '../../../ui/focusNav'
import { isCommitEnter } from '../../../ui/imeEnter'
import { Popover } from '../../../ui/Popover'
import { Switch } from '../../../ui/Switch'
import { InlineDateTime } from './InlineDateTime'
import { PICK_STEP_MS, hhmm, keepOnChart, pickEnd, pickStart, titleFromNote, toAllDay, toTimed, type Range } from './planModel'
import { DAY_MS, FUTURE_MAX_MS, PANORAMA_MS, addDay0, dayLabel } from './timeAxis'

export type PlanPatch = Partial<Pick<GanttPlan, 'projectId' | 'projectPath' | 'startAt' | 'endAt'>> & { allDay?: boolean }
/** 怎么走到「保存」的：close = 点保存 / 点外面；tab = Tab 走出末尾；leave = 切走视图，界面已经不在了 */
export type CommitHow = 'close' | 'tab' | 'leave'
type Section = 'project' | 'start' | 'end' | null

/** 项目多于这个数才给筛选框 */
const FILTER_FROM = 8

export function PlanEditor({ plan, isNew, failed, keepFocus, anchor, projects, onPreview, onCommit, onCancel, onRemove, onToggleDone }: {
  /** 工作副本 */
  plan: GanttPlan
  isNew: boolean
  /** 上一次没存上，连内容摆回来的 */
  failed: boolean
  /** 打开时别抢焦点：摆回来的时候人已经在别处打字了 */
  keepFocus: boolean
  /** 打开那一刻条所在的位置（GanttStage 放的一个空占位）。之后条会跟着时间变动而移动，浮层不跟着跑 */
  anchor: RefObject<HTMLElement>
  projects: readonly { id: string; name: string; path: string }[]
  onPreview: (patch: PlanPatch) => void
  /** 关掉并保存；标题为空时由外面当取消处理 */
  onCommit: (plan: GanttPlan, how: CommitHow) => void
  onCancel: () => void
  onRemove: () => void
  onToggleDone: (plan: GanttPlan) => void
}): JSX.Element {
  const tr = useT()
  const lang = useLang()
  const [title, setTitle] = useState(plan.title)
  const [note, setNote] = useState(plan.note ?? '')
  const [section, setSection] = useState<Section>(null)
  const [filter, setFilter] = useState('')
  const now = useRef(Date.now()).current
  /** 全天开了又关时，回到开之前的钟点 */
  const timed = useRef<Range | null>(null)

  const final = (): GanttPlan => {
    const { note: _old, ...rest } = plan
    const n = note.trim()
    return { ...rest, title: title.trim() || titleFromNote(note), ...(n ? { note: n } : {}) }
  }

  // 只收尾一次；切走视图导致卸载时也算「离开 = 保存」
  const settled = useRef(false)
  const path = projects.find((p) => p.id === plan.projectId)?.path ?? plan.projectPath
  const latest = useRef({ final, onCommit, title: plan.title, path })
  latest.current = { final, onCommit, title: plan.title, path }
  const commit = (how: CommitHow): void => { if (!settled.current) { settled.current = true; onCommit(final(), how) } }
  const cancel = (): void => { if (!settled.current) { settled.current = true; onCancel() } }
  useEffect(() => {
    // 退出应用 / 刷新：React 的卸载清理不会跑，同步存一次（同画布的 canvas:save-sync）
    const onUnload = (): void => {
      if (settled.current) return
      const p = latest.current.final()
      const name = p.title || latest.current.title // 标题被清空：改已有的保留原标题，新建的当没建
      if (name) window.api.gantt.planSaveSync(withDays({ ...p, title: name, projectPath: latest.current.path }))
    }
    window.addEventListener('beforeunload', onUnload)
    return () => {
      window.removeEventListener('beforeunload', onUnload)
      if (settled.current) return
      settled.current = true
      latest.current.onCommit(latest.current.final(), 'leave')
    }
  }, [])

  const setAllDay = (on: boolean): void => {
    if (on) timed.current = { startAt: plan.startAt, endAt: plan.endAt }
    onPreview({ ...(on ? toAllDay(plan) : keepOnChart(plan, toTimed(plan, timed.current ?? undefined), now, PICK_STEP_MS)), allDay: on })
  }
  /** 挑出来的起止落到图外就停在边上：整天整天的日历拦不住「7 天前那天的早上」 */
  const pick = (to: Range): void => onPreview(keepOnChart(plan, to, now, plan.allDay ? DAY_MS : PICK_STEP_MS))
  /** 收起展开的那一段。焦点原来就在里面才放回它的标题行：在标题框里打着字的话不许拽走 */
  const collapse = (): void => {
    const from = section
    const inside = !!document.activeElement?.closest('.gp-sec')
    setSection(null)
    if (inside) requestAnimationFrame(() => document.querySelector<HTMLElement>(`.gp-ed [data-gp-row="${from}"]`)?.focus({ preventScroll: true }))
  }
  const toggle = (s: Section): void => setSection((v) => (v === s ? null : s))
  const shown = (t: number): string => (plan.allDay ? dayLabel(t, lang) : `${dayLabel(t, lang)} ${hhmm(t)}`)
  const lastDay = plan.allDay ? addDay0(plan.endAt, -1) : plan.endAt
  const project = projects.find((p) => p.id === plan.projectId)
  const q = filter.trim().toLowerCase()
  const hits = q ? projects.filter((p) => p.name.toLowerCase().includes(q)) : projects

  const row = (s: Exclude<Section, null>, label: string, value: string): JSX.Element => (
    <button type="button" className="gp-row" data-gp-row={s} aria-expanded={section === s} onClick={() => toggle(s)}>
      <span className="gp-row-label">{label}</span>
      <span className="gp-row-value">{value}</span>
      {section === s ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
    </button>
  )
  const when = (s: 'start' | 'end', value: number, onPick: (t: number) => void): JSX.Element | false => section === s && (
    <div className="gp-sec">
      <InlineDateTime key={s} value={value} allDay={plan.allDay === true} min={now - PANORAMA_MS} max={now + FUTURE_MAX_MS} onPick={onPick} />
    </div>
  )

  return (
    <Popover
      anchor={anchor}
      open
      onClose={(why) => (why === 'escape' ? cancel() : commit(why === 'tab' ? 'tab' : 'close'))}
      onEscape={() => {
        if (section === null) return false
        collapse()
        return true
      }}
      returnFocus={false}
      keepOnWindowBlur
      initialFocus={keepFocus ? '' : '[data-gp-title]'}
      ariaLabel={tr(isNew ? 'gantt.plan.new' : 'gantt.plan.editTitle')}
      className="gp-ed"
      portalAttrs={{ 'data-gp-ed': isNew ? 'new' : 'edit' }}
    >
      <input
        className="ui-input"
        data-gp-title
        value={title}
        maxLength={PLAN_LIMITS.title}
        placeholder={tr('gantt.plan.titlePh')}
        aria-label={tr('gantt.plan.titlePh')}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => { if (isCommitEnter(e)) { e.preventDefault(); commit('close') } }}
      />
      <div className="gp-rows">
        {row('project', tr('gantt.plan.project'), project?.name ?? '')}
        {section === 'project' && (
          <div className="gp-sec">
            {projects.length > FILTER_FROM && (
              <input className="ui-input" value={filter} placeholder={tr('gantt.plan.findProject')} aria-label={tr('gantt.plan.findProject')} onChange={(e) => setFilter(e.target.value)} />
            )}
            <div
              className="gp-list"
              role="listbox"
              aria-label={tr('gantt.plan.project')}
              onKeyDown={(e) => {
                const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')]
                const to = menuNavTarget(e.key, all.indexOf(document.activeElement as HTMLElement), all.length)
                if (to === null) return
                e.preventDefault()
                all[to]?.focus()
              }}
            >
              {hits.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="option"
                  aria-selected={p.id === plan.projectId}
                  className={`gctx-item${p.id === plan.projectId ? ' on' : ''}`}
                  data-gp-project={p.id}
                  onClick={() => { onPreview({ projectId: p.id, projectPath: p.path }); collapse() }}
                >
                  <span className="gctx-label">{p.name}</span>
                </button>
              ))}
              {hits.length === 0 && <div className="gp-none">{tr('gantt.plan.noMatch')}</div>}
            </div>
          </div>
        )}
        <label className="gp-row gp-row--switch">
          <span className="gp-row-label">{tr('gantt.plan.allDay')}</span>
          <span className="gp-row-value" />
          <Switch size="sm" checked={plan.allDay === true} data-gp-allday onChange={(e) => setAllDay(e.target.checked)} />
        </label>
        {row('start', tr('gantt.plan.start'), shown(plan.startAt))}
        {when('start', plan.startAt, (t) => pick(pickStart(plan, t)))}
        {row('end', tr('gantt.plan.end'), shown(lastDay))}
        {when('end', lastDay, (t) => pick(pickEnd(plan, t)))}
      </div>
      <textarea
        className="ui-input gp-note"
        data-gp-note
        value={note}
        maxLength={PLAN_LIMITS.note}
        placeholder={tr('gantt.plan.notePh')}
        aria-label={tr('gantt.plan.notePh')}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => { if (isCommitEnter(e) && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commit('close') } }}
      />
      <div className="gp-foot">
        {!isNew && !failed && (
          <>
            <button type="button" className="ui-btn ui-btn--ghost" data-gp-done onClick={() => { settled.current = true; onToggleDone(final()) }}>
              {tr(plan.doneAt === undefined ? 'gantt.plan.markDone' : 'gantt.plan.unmarkDone')}
            </button>
            <button type="button" className="ui-btn ui-btn--ghost gp-del" data-gp-del onClick={() => { settled.current = true; onRemove() }}>{tr('gantt.plan.del')}</button>
          </>
        )}
        <span className="gp-grow" />
        {(isNew || failed) && <button type="button" className="ui-btn ui-btn--ghost" data-gp-cancel onClick={cancel}>{tr('gantt.plan.cancel')}</button>}
        <button type="button" className="ui-btn ui-btn--primary" data-gp-ok onClick={() => commit('close')}>{tr(isNew ? 'gantt.plan.create' : 'gantt.plan.save')}</button>
      </div>
    </Popover>
  )
}
