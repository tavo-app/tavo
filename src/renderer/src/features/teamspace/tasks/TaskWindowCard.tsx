// 画布上的「成员任务窗口卡」：每位成员一张（最多 4 张，不占卡片上限），比材料卡片略宽、顶部一条细的人色带（人 = 颜色）。
// 三个计数（进行中 · 待验收 · 已完成）+ 下一条要处理的任务标题；有「等回复」或「待验收」时给小标记。
// 点卡片 = 打开右侧半屏面板（拖动位移 < 4px 才算点，由 TeamCardLayer 的拖动逻辑判定）；「待验收 n」徽标有独立点击区（D92）：打开该成员窗口并滚到第一条待验收。
import { memberNameOf } from '../teamViewModel.ts'
import { memo } from 'react'
import { useT } from '../../../i18n.ts'
import { Avatar } from '../TeamStack.tsx'
import { RoleChip, YouChip } from '../RoleChip.tsx'
import { TagGlyphIcon } from '../../../ui/Tag'
import type { TaskWindow } from './tasksModel.ts'
import { MarkTag } from './TaskMarks.tsx'
import { durationLabel, durationSince, STATE_KEY, stateGlyphOf, taskSinceAt, windowMarksOf } from './taskMarksModel.ts'
import './tasks.css'

export const TASK_WIN_W = 280
/** 估高：只用于自动找空位（真实高度由 DOM 决定） */
export const TASK_WIN_H = 150
export const taskWinPosId = (memberId: string): string => `tw:${memberId}`

export interface TaskWindowCardProps {
  win: TaskWindow
  mini: boolean
  x: number
  y: number
  /** 右侧面板正显示这位成员的窗口 */
  linked: boolean
  onDragStart: (e: React.PointerEvent, win: TaskWindow) => void
  onOpen: (win: TaskWindow) => void
  onOpenReview: (win: TaskWindow) => void
}

function TaskWindowCardInner(p: TaskWindowCardProps): JSX.Element {
  const { win } = p
  const t = useT()
  const name = memberNameOf(win, t)
  const stop = (e: React.PointerEvent): void => e.stopPropagation()
  const nextDur = win.next ? durationLabel(durationSince(taskSinceAt(win.next), Date.now())) : null
  return (
    <article
      className={`ui-card ui-card--compact ui-card--raised tk-win ts-c-${win.color}${p.mini ? ' is-mini' : ''}${p.linked ? ' is-linked' : ''}`}
      data-tk-win={win.memberId} data-tk-keep role="group"
      aria-label={t('teamTasks.window.aria', { name })}
      style={{ left: p.x, top: p.y, width: TASK_WIN_W }}
      onPointerDown={(e) => { if (e.button === 0 && !(e.target as HTMLElement).closest('.tk-w-rev')) p.onDragStart(e, win) }}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation() }}
    >
      {/* 覆盖整张卡的真实按钮：键盘 Enter / Space 原生激活（detail===0）；鼠标点击由拖动逻辑按位移 < 4px 判定，这里不重复打开 */}
      <button type="button" className="tk-w-open" aria-label={t('teamTasks.window.aria', { name })}
        onClick={(e) => { if (e.detail === 0) p.onOpen(win) }} />
      <header className="tk-w-top">
        <Avatar m={{ name: win.name, nameKey: win.nameKey, color: win.color, online: win.online }} size="md" presence={false} />
        <span className="tk-w-nm">
          <b>{name}</b>
          {/* 身份 + 「你」都是芯片（RoleChip / YouChip），不再拼成「房主 · 你」一行灰字 */}
          <span className="tk-w-sub"><RoleChip role={win.role} />{win.you && <YouChip />}</span>
        </span>
      </header>
      <div className="tk-w-cnt">
        <b>{win.doing}</b><span>{t('teamTasks.cnt.doing')}</span><i className="sep">·</i>
        <b>{win.review}</b><span>{t('teamTasks.cnt.review')}</span><i className="sep">·</i>
        <b>{win.done}</b><span>{t('teamTasks.cnt.done')}</span>
      </div>
      {/* 「下一条」是卡里的一小格（精简 xs 档）；没有在途任务 / 观众时不套子块，只留一行弱字（卡片审计批 3）。
          第二行摘要只给「状态 · 持续时长」，不重复卡头已经显示过的本人名字（2026-11-12 任务卡改版） */}
      {win.next && nextDur
        ? (
          <div className="ui-card ui-card--sub ui-card--xs tk-w-next">
            <span className="lb">{t('teamTasks.window.next')}</span><span className="tt"><TagGlyphIcon {...stateGlyphOf(win.next.state)} /> {win.next.title}</span>
            <span className="who">{t('teamTasks.window.nextWho', { state: t(STATE_KEY[win.next.state]), duration: t(nextDur.key, nextDur.params) })}</span>
          </div>
        )
        : <span className="tk-w-none">{t(win.role === 'viewer' ? 'teamTasks.win.viewer' : 'teamTasks.window.none')}</span>}
      {(win.ask > 0 || win.review > 0) && (
        <div className="tk-c-marks">
          {windowMarksOf(win).map((m) => (m.kind === 'reviewN'
            ? <MarkTag key={m.kind} m={m} onPointerDown={stop} onClick={(e) => { e.stopPropagation(); p.onOpenReview(win) }} />
            : <MarkTag key={m.kind} m={m} />))}
        </div>
      )}
    </article>
  )
}

export const TaskWindowCard = memo(TaskWindowCardInner)
