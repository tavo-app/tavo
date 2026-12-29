// 任务卡底部的分段进度条（2026-11-12 任务卡改版）：直接映射待开始/进行中/待验收/已完成 4 态状态机，不是百分比字段。
// 已关闭（取消/婉拒/放弃等）没有「进度」这个概念，progressStepsOf 对它返回 null，调用方该退回显示状态 Tag，不渲染这个组件。
import { useT } from '../../../i18n.ts'
import type { TaskState } from '../../../../../shared/roomTasks.ts'
import { progressStepsOf, STATE_KEY } from './taskMarksModel.ts'

export function TaskProgress({ state }: { state: TaskState }): JSX.Element | null {
  const t = useT()
  const steps = progressStepsOf(state)
  if (!steps) return null
  return (
    <div className="tk-progress" role="img" aria-label={t('teamTasks.card.progress', { state: t(STATE_KEY[state]) })}>
      {steps.map((s) => <span key={s.state} className={`tk-progress-seg is-${s.status} tk-progress-${s.state}`} />)}
    </div>
  )
}
