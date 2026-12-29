// 一个项目的日程行：斜纹条（记录是实心条），状态只用左侧小图标表达 —— 色只给图标，条本身保持中性。
// 四态用设计系统标签的四个 glyph（ui/Tag）：形状各不相同，不靠颜色也分得清。
import type { GanttPlan } from '../../../../../shared/ganttPlan'
import { useLang, useT } from '../../../i18n.ts'
import { TagGlyphIcon } from '../../../ui/Tag'
import type { TagGlyph, TagTone } from '../../../ui/tagModel.ts'
import { MIN_PLAN_PX, planRangeText, planState, type DragMode, type Placed, type PlanState } from './planModel'

export const PLAN_GLYPH: Record<PlanState, { glyph: TagGlyph; tone: TagTone }> = {
  todo: { glyph: 'ring0', tone: 'muted' },
  doing: { glyph: 'ring50', tone: 'run' },
  done: { glyph: 'check', tone: 'ok' },
  late: { glyph: 'clockAlert', tone: 'warn' }
}

export function PlanLanes(p: {
  rows: Placed[][]
  projectId: string
  now: number
  /** 正在编辑 / 新建的那条：实底、没有斜纹 */
  activeId: string | null
  /** 正在新建的那条：还没有状态可言，不画图标 */
  draftId: string | null
  onBarDown: (e: React.MouseEvent<HTMLElement>, plan: GanttPlan, mode: DragMode) => void
  onLaneDown: (e: React.MouseEvent<HTMLElement>, projectId: string) => void
  onHover: (plan: GanttPlan, e: React.MouseEvent<HTMLElement>) => void
  onLeave: () => void
  onKey: (e: React.KeyboardEvent<HTMLElement>, plan: GanttPlan) => void
}): JSX.Element {
  const tr = useT()
  const lang = useLang()
  return (
    <>
      {p.rows.map((row, i) => (
        <div
          className="gantt-lane gantt-plan-lane"
          key={i}
          onMouseDown={(e) => { if (e.target === e.currentTarget) p.onLaneDown(e, p.projectId) }}
        >
          {row.map((x) => {
            const plan = x.plan
            const state = planState(plan, p.now)
            const draft = plan.id === p.draftId
            const title = plan.title || tr('gantt.plan.untitled')
            const range = planRangeText(plan, lang) + (plan.allDay ? ` ${tr('gantt.plan.allDay')}` : '')
            const cls = [
              'gantt-plan', `is-${state}`,
              plan.id === p.activeId ? 'is-active' : '',
              x.narrow ? 'is-narrow' : '', x.flip ? 'is-flip' : '',
              x.cutL ? 'cut-l' : '', x.cutR ? 'cut-r' : ''
            ].filter(Boolean).join(' ')
            return (
              <div
                key={plan.id}
                className={cls}
                role="button"
                tabIndex={0}
                data-plan-id={plan.id}
                data-plan-state={state}
                aria-label={tr('gantt.plan.aria', { title, range, state: tr(`gantt.plan.state.${state}`) })}
                style={{ left: `${x.left}%`, width: `max(${MIN_PLAN_PX}px, ${x.width}%)` }}
                onMouseDown={(e) => {
                  if (e.button !== 0) return
                  const rz = (e.target as HTMLElement).closest<HTMLElement>('[data-rz]')?.dataset.rz
                  p.onBarDown(e, plan, rz === 'start' || rz === 'end' ? rz : 'move')
                }}
                onMouseEnter={(e) => p.onHover(plan, e)}
                onMouseLeave={p.onLeave}
                onKeyDown={(e) => p.onKey(e, plan)}
              >
                {!draft && <TagGlyphIcon glyph={PLAN_GLYPH[state].glyph} tone={PLAN_GLYPH[state].tone} />}
                <span className="gantt-plan-label">{title}</span>
                {!x.tiny && !x.cutL && <i className="gantt-plan-rz start" data-rz="start" />}
                {!x.tiny && !x.cutR && <i className="gantt-plan-rz end" data-rz="end" />}
              </div>
            )
          })}
        </div>
      ))}
    </>
  )
}
