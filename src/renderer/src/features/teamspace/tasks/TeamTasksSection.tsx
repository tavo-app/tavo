// 团队面板里的「任务」一节（成员名单、内容之后）：退化为索引——顶部一行「我的待办 n」直达我自己的窗口，其后每位成员一行（头像、名字、三个计数），
// 点一行 = 打开他的任务窗口（右侧半屏面板）；接活人已离开的任务折成「已离开」一组（D78）；标题行「＋ 派活」。
// 点任何一行都先收起团队面板再开半屏面板：同时开着两层会互相挡。
import { memberNameOf } from '../teamViewModel.ts'
import { useMemo } from 'react'
import { useStore } from '../../../store'
import { useT } from '../../../i18n.ts'
import { PlusIcon } from '../../../ui/Icons'
import { useRoomStatusSnapshot } from '../roomStatusStore.ts'
import { teamViewOf } from '../teamViewModel.ts'
import { Avatar } from '../TeamStack.tsx'
import { DEPARTED_ID } from './TaskPanel.tsx'
import { openAssignForm, openTaskWindow } from './taskPanelActions.ts'
import { useTeamTasks } from './tasksStore.ts'
import { canWriteTasks, canWriteTasksNow, departedTasks, myOpenCount, needsMe, taskMembersOf, taskPerspectiveOf, taskWindows, youSuffix } from './tasksModel.ts'
import './tasks.css'

export function TeamTasksSection({ spaceId, onClose }: { spaceId: string; onClose: () => void }): JSX.Element | null {
  const t = useT()
  const space = useStore((s) => s.spaces.find((x) => x.id === spaceId))
  const st = useRoomStatusSnapshot()
  const view = useMemo(() => (space && st ? teamViewOf(space, st, Date.now(), { selfName: t('teamspace.self') }) : null), [space, st, t])
  const snap = useTeamTasks(view ? spaceId : null)
  const members = useMemo(() => taskMembersOf(view), [view])
  const persp = useMemo(() => taskPerspectiveOf(view, snap), [view, snap])
  const windows = useMemo(() => (persp ? taskWindows(members, snap.tasks, persp.me) : []), [members, snap.tasks, persp])
  if (!persp) return null
  const mineN = myOpenCount(snap.tasks, persp.me)
  const mineNeeds = snap.tasks.some((x) => x.assignee === persp.me && needsMe(x, persp.me))
  const gone = departedTasks(snap.tasks, members)
  const open = (memberId: string | null): void => { onClose(); void openTaskWindow(spaceId, memberId) }
  return (
    <>
      <div className="ts-eyebrow ts-content-h" data-team-tasks>
        <span>{t('teamTasks.section')}</span>
        {canWriteTasks(persp) && (
          <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" disabled={!canWriteTasksNow(persp)} data-team-action="assign"
            title={canWriteTasksNow(persp) ? undefined : t('teamTasks.offline')} onClick={() => { onClose(); void openAssignForm(spaceId) }}>
            <PlusIcon size={12} />{t('teamTasks.section.assign')}
          </button>
        )}
      </div>
      {!(persp.role === 'viewer' && mineN === 0) && <button type="button" className="sp-row tk-mytodo" data-team-task-mine onClick={() => open(persp.me)}>
        <span className="sp-row-main">
          <span className="sp-row-name">{t('teamTasks.section.mine', { n: String(mineN) })}</span>
        </span>
        {mineNeeds && <i className="tk-need" role="img" aria-label={t('teamTasks.needsYou')} />}
      </button>}
      {windows.map((w) => (
        <button key={w.memberId} type="button" className="sp-row" data-team-task-member={w.memberId} onClick={() => open(w.memberId)}>
          <Avatar m={{ name: w.name, nameKey: w.nameKey, color: w.color, online: w.online }} size="sm" presence={false} />
          <span className="sp-row-main">
            <span className="sp-row-name">{memberNameOf(w, t)}{youSuffix(memberNameOf(w, t), w.you, t('teamspace.self'), t('teamTasks.you'))}</span>
            <span className="sp-row-sub">{t('teamTasks.section.counts', { a: String(w.doing), b: String(w.review), c: String(w.done) })}</span>
          </span>
        </button>
      ))}
      {gone.length > 0 && (
        <button type="button" className="sp-row" data-team-task-departed onClick={() => open(DEPARTED_ID)}>
          <span className="sp-row-main">
            <span className="sp-row-name">{t('teamTasks.departed')}</span>
            <span className="sp-row-sub">{t('teamTasks.section.departedN', { n: String(gone.length) })}</span>
          </span>
        </button>
      )}
    </>
  )
}
