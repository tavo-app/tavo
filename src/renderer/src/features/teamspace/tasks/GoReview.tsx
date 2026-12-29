import { useT } from '../../../i18n.ts'
import { canGoReview, goReviewVariant } from './goReviewModel.ts'
import { reviewIntent } from './reviewModel.ts'
import { openTaskDetail } from './taskPanelActions.ts'
import type { Task } from '../../../../../shared/roomTasks.ts'
import type { TaskPerspective } from './tasksModel.ts'

export function GoReview({ spaceId, task, persp, compact, emphasize, attr, onOpen, onBeforeOpen }: {
  spaceId: string; task: Task; persp: TaskPerspective; compact?: boolean
  /** 只改外观成主色（2026-11-12 任务卡改版：底部条里的去验收要够醒目），不改 compact 带来的点击行为 / 钩子值 */
  emphasize?: boolean
  /** 列表行：进详情前先做的事（TaskRow 传「点开即已读」，与行主按钮同款，b1u） */
  onBeforeOpen?: () => void
  /** 详情里的位置：动作栏 data-tk-act / 末尾节点 data-tk-next-act（值都是 review）；列表行不传 */
  attr?: 'data-tk-act' | 'data-tk-next-act'
  /** 详情里点它：打开验收弹窗（TaskDetail 的 openReview） */
  onOpen?: () => void
}): JSX.Element | null {
  const t = useT() // hook 在提前 return 之前
  if (!canGoReview(task, { id: persp.me, role: persp.role })) return null
  const onClick = (e: React.MouseEvent<HTMLButtonElement>): void => {
    if (compact) {
      e.stopPropagation() // 列表行本身点了也会进详情：别让行的 onClick 再开一次
      onBeforeOpen?.()
      reviewIntent.request(spaceId, task.id, Date.now())
      if (!openTaskDetail(spaceId, task.id)) reviewIntent.take(spaceId, task.id, Date.now()) // 仲裁拒绝：清掉刚登记的意图，免得 3 秒内别的入口进详情时误弹
      return
    }
    onOpen?.()
  }
  return (
    <button type="button" className={`ui-btn ui-btn--sm${emphasize ? ' ui-btn--primary' : goReviewVariant(!!compact)} tk-go`}
      data-tk-go-review={compact ? 'row' : attr === 'data-tk-next-act' ? 'next' : 'bar'} {...(attr ? { [attr]: 'review' } : {})}
      aria-haspopup="dialog" onClick={onClick}>{t('teamTasks.go.review')}</button>
  )
}
