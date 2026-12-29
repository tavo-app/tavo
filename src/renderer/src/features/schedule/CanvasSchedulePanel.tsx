// 「更多」抽屉里的定时任务页：列表、启停、立即运行、运行记录、删除。设计稿 docs/prototypes/schedule-tasks-v2.html。
// 页面只读主进程推来的视图；每个动作是一次 IPC，状态变化由主进程再推回来（这里不自己改任务）。
import { useState } from 'react'
import type { TaskView } from '../../../../shared/schedule.ts'
import { useT } from '../../i18n.ts'
import { ChevronDownIcon, PlayIcon, PlusIcon } from '../../ui/Icons'
import { Details, PrimaryControl, RunHistory, StateDot, Summary, TaskMenu, useTaskActions } from './ScheduleParts'
import { newScheduleChat } from './newScheduleChat'
import { useScheduleView } from './scheduleStore'

function Row({ task }: { task: TaskView }): JSX.Element {
  const tr = useT()
  const act = useTaskActions(task)
  const [open, setOpen] = useState(false)
  const [runs, setRuns] = useState(false)
  return (
    <div className={`sch-row${task.state === 'active' ? ' is-on' : ''}`} data-state={task.state}>
      <div className="sch-row-top">
        <button type="button" className="sch-row-name" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <span className="sch-row-title">{task.name}</span>
          <ChevronDownIcon size={12} className={`sch-chev${open ? ' open' : ''}`} />
        </button>
        <StateDot task={task} />
        <span className="sch-grow" />
        <button type="button" className="sch-icon-btn ui-btn ui-btn--icon ui-btn--sm sch-row-play" data-tip={tr('schedule.act.runNow')} disabled={act.busy || task.running} onClick={act.runNow}><PlayIcon size={12} /></button>
        <TaskMenu task={task} act={act} trigger="icon" onRuns={() => { setRuns((v) => !v); setOpen(true) }} />
        <PrimaryControl task={task} act={act} compact />
      </div>
      <div className="sch-row-sum"><Summary task={task} /></div>
      {act.note && <div className="sch-note is-bad">{act.note}</div>}
      {open && <Details task={task} />}
      {runs && <RunHistory task={task} />}
    </div>
  )
}

export function CanvasSchedulePanel(): JSX.Element {
  const tr = useT()
  const view = useScheduleView()
  const [msg, setMsg] = useState<string | null>(null)
  const add = (): void => {
    void newScheduleChat().then((r) => { setMsg(r === 'noFrame' ? tr('schedule.noFrame') : null) })
  }
  const tasks = view?.tasks ?? []
  return (
    <div className="sch-panel">
      <div className="sch-head">
        <div className="sch-title">{tr('schedule.title')}</div>
        <p className="sch-desc">{tr('schedule.desc')}</p>
        <button type="button" className="sch-add ui-btn ui-btn--lg ui-btn--block" data-tip={tr('schedule.addTip')} onClick={add}><PlusIcon size={14} />{tr('schedule.add')}</button>
        {msg && <div className="sch-note is-bad">{msg}</div>}
        {view && !view.enabled && <div className="sch-note is-bad">{tr('schedule.off')}</div>}
      </div>
      {tasks.length > 0 && <div className="sch-count">{tr('schedule.count', { n: tasks.length })}</div>}
      <div className="sch-list">
        {tasks.map((t) => <Row key={t.id} task={t} />)}
        {view && tasks.length === 0 && <div className="sch-empty">{tr('schedule.empty')}</div>}
      </div>
      <div className="sch-foot">
        <div>{tr('schedule.foot.onlyOpen')}</div>
        {view && <div>{tr('schedule.foot.today', { n: view.runsToday, cap: view.globalCap, m: view.maxConcurrent })}</div>}
      </div>
    </div>
  )
}
