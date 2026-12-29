// 对话里的定时任务确认卡：AI 调 schedule_create / schedule_update 之后，流里出现的那张卡。
// 数据以主进程的视图为准（按工具返回里的任务 id 去找），不信工具输出里的文字——任务被删了、被人启用了，卡片会跟着变。
// 启用只在这里（和管理面板）由人点；AI 没有任何启用的入口。
// 信息精简：常驻只有 名称 + 状态点 + 一个主控件 + ··· / 一句话 + 详情；其余全折叠（设计稿 docs/prototypes/schedule-card-v3.html）。
import { useMemo, useState } from 'react'
import { useT } from '../../i18n.ts'
import { ChevronDownIcon, ClockIcon } from '../../ui/Icons'
import { Details, PrimaryControl, RunHistory, StateDot, Summary, TaskMenu, useTaskActions } from './ScheduleParts'
import { useScheduleView } from './scheduleStore'

/** 工具名可能带服务器前缀（mcp__eas-term__schedule_create）；只认 create / update 两个会产出任务的 */
export function isScheduleCardTool(name: string | undefined): boolean {
  return !!name && /(^|__)schedule_(create|update)$/.test(name)
}

/** 从工具输出里取任务 id。输出是 JSON 文本，可能被包了一层；取不到就返回 null（不画卡） */
export function taskIdOfOutput(output: string | undefined): string | null {
  if (!output) return null
  const m = /"id"\s*:\s*"([a-z0-9]{4,16})"/.exec(output)
  return m ? m[1] : null
}

export function ScheduleCard({ taskId }: { taskId: string }): JSX.Element | null {
  const tr = useT()
  const view = useScheduleView()
  const task = useMemo(() => view?.tasks.find((t) => t.id === taskId) ?? null, [view, taskId])
  const [details, setDetails] = useState(false)
  const [runs, setRuns] = useState(false)
  const act = useTaskActions(task ?? ({ id: taskId, state: 'draft' } as never))
  if (!view) return null
  if (!task) return <div className="ac-schedule-card ac-schedule-gone chat-card is-quiet">{tr('schedule.card.gone')}</div>
  return (
    <div className="ac-schedule-card chat-card" data-state={task.state} data-tone={task.state === 'broken' ? 'danger' : undefined}>
      <div className="sch-card-top">
        <ClockIcon size={14} />
        <h4 className="sch-card-title">{task.name}</h4>
        <StateDot task={task} />
        <span className="sch-grow" />
        <PrimaryControl task={task} act={act} />
        <TaskMenu task={task} act={act} onRuns={() => setRuns((v) => !v)} />
      </div>
      <div className="sch-card-sum">
        <Summary task={task} />
        <button type="button" className="sch-detail-btn" aria-expanded={details} onClick={() => setDetails((v) => !v)}>
          {tr(details ? 'schedule.act.hideDetails' : 'schedule.act.details')}
          <ChevronDownIcon size={12} className={`chat-card-chevron${details ? ' expanded' : ''}`} />
        </button>
      </div>
      {act.note && <div className="sch-note is-bad">{act.note}</div>}
      {details && <div className="sch-card-fold"><Details task={task} /></div>}
      {runs && <div className="sch-card-fold"><RunHistory task={task} /></div>}
    </div>
  )
}
