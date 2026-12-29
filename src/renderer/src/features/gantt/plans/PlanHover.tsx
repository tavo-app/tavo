// 悬停日程时浮层里的内容（浮层本体、定位、宽限期都是 GanttStage 那一套 .gantt-pop，这里只管画）。
import type { GanttPlan } from '../../../../../shared/ganttPlan'
import type { GanttTask } from '../../../../../shared/types'
import { useLang, useT } from '../../../i18n.ts'
import { CheckIcon, TrashIcon } from '../../../ui/Icons'
import { Tag } from '../../../ui/Tag'
import { actualWithin, planDuration, planRangeText, planState } from './planModel'
import { PLAN_GLYPH } from './PlanLanes'

/** 毫秒 → 「1 小时 5 分钟」 */
export function useDurText(): (ms: number) => string {
  const tr = useT()
  return (ms) => {
    const min = Math.round(ms / 60_000)
    const h = Math.floor(min / 60)
    const m = min % 60
    if (!h) return tr('gantt.unit.min', { n: m })
    return m ? tr('gantt.unit.hourMin', { h, m }) : tr('gantt.unit.hour', { n: h })
  }
}

/** 起止 + 时长一行字：悬停卡和拖动提示共用，两处写法不许分家 */
export function usePlanText(): (p: { startAt: number; endAt: number; allDay?: true }) => { range: string; dur: string } {
  const tr = useT()
  const lang = useLang()
  const durText = useDurText()
  return (p) => {
    const d = planDuration(p)
    const days = d.d > 1 ? tr('gantt.unit.days', { n: d.d }) : ''
    return {
      range: planRangeText(p, lang),
      dur: p.allDay ? [tr('gantt.plan.allDay'), days].filter(Boolean).join(' · ') : durText(p.endAt - p.startAt)
    }
  }
}

export function PlanHover({ plan, readOnly, tasks, now, onToggleDone, onRemove }: {
  plan: GanttPlan
  /** 文件是更新版本写的：只看，不给按钮 */
  readOnly: boolean
  /** 图上画得出来的记录：数的就是看得到的那些（异常中断默认不画，也就不数；勾上「显示异常中断」才算条数） */
  tasks: readonly GanttTask[]
  now: number
  onToggleDone: () => void
  onRemove: () => void
}): JSX.Element {
  const tr = useT()
  const text = usePlanText()(plan)
  const durText = useDurText()
  const state = planState(plan, now)
  const actual = actualWithin(plan, plan.projectId, tasks, now)
  const done = plan.doneAt !== undefined
  return (
    <>
      <div className="gantt-pop-hd">
        <div className="gantt-pop-time">
          {text.range}
          <span className="gantt-pop-dur">{text.dur}</span>
        </div>
        {!readOnly && <div className="gantt-plan-acts">
          <button
            type="button"
            className="ui-btn ui-btn--icon ui-btn--sm"
            aria-label={tr(done ? 'gantt.plan.unmarkDone' : 'gantt.plan.markDone')}
            data-tip={tr(done ? 'gantt.plan.unmarkDone' : 'gantt.plan.markDone')}
            aria-pressed={done}
            onClick={onToggleDone}
          >
            <CheckIcon size={12} />
          </button>
          <button
            type="button"
            className="gantt-pop-del ui-btn ui-btn--icon ui-btn--sm"
            aria-label={tr('gantt.plan.delete')}
            data-tip={tr('gantt.plan.delete')}
            onClick={onRemove}
          >
            <TrashIcon size={12} />
          </button>
        </div>}
      </div>
      <div className="gantt-pop-text">{plan.title}</div>
      <div className="gantt-plan-tag">
        <Tag tier={state === 'done' ? 'terminal' : 'progress'} tone={PLAN_GLYPH[state].tone} glyph={PLAN_GLYPH[state].glyph} label={tr(`gantt.plan.state.${state}`)} />
      </div>
      {plan.note && <div className="gantt-plan-note">{plan.note}</div>}
      <div className="gantt-plan-actual">
        {plan.startAt > now
          ? tr('gantt.plan.actualFuture')
          : actual.count ? tr('gantt.plan.actual', { n: actual.count, dur: durText(actual.ms) }) : tr('gantt.plan.actualNone')}
      </div>
    </>
  )
}
