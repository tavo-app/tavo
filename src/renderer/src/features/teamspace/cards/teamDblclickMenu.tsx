// 团队空间里「双击画布空白」的插入菜单：读 store / 房间快照 → dblclickMenuModel（纯逻辑）→ CanvasMenuItem，
// 外加 TeamInsertMenu（CanvasContextMenu 套 role="menu"：打开即聚焦第一项可用条目、上下键 / Home / End 移动、Esc 与点空白关闭）。
// CanvasStage.onViewportDblClick 只调 teamDblclickItems：返回 null（个人空间 / 没有团队视角）就照旧弹个人项目菜单。
// 落点：卡片**左上角** = 双击点（与右键便签草稿 TeamNoteDraft、自动摆放 findFreeSlot 的锚点一致），
// 经 openComposer({ at }) 带过去，发布成功后由 publishCard 写进本机 teamspace-layout；位置只是本机偏好，不进房间。
// 选卡片项时先 skipFirstFit：空空间的第一张卡会触发 TeamCardLayer 的「首次装进视野」挪镜头，卡片在屏幕上就离开了双击处。
import { useEffect } from 'react'
import { isTeamSpace } from '../../../../../shared/spaces.ts'
import { t } from '../../../i18n.ts'
import { useStore } from '../../../store'
import { CanvasContextMenu, type CanvasMenuItem } from '../../../ui/CanvasContextMenu'
import { isImeComposing } from '../../../ui/imeEnter.ts'
import { getRoomStatusSnapshot } from '../roomStatusStore.ts'
import { teamViewOf } from '../teamViewModel.ts'
import { menuStep } from '../tasks/goReviewModel.ts'
import { openAssignForm } from '../tasks/taskPanelActions.ts'
import { canAssignTo, taskMembersOf, taskPerspectiveOf } from '../tasks/tasksModel.ts'
import { perspectiveOf } from './cardsModel.ts'
import { openComposer } from './composerStore.ts'
import { dblclickMenuModel } from './dblclickMenuModel.ts'
import { skipFirstFit } from './TeamCardLayer.tsx'

const noop = (): void => {}

/** 双击空白的团队菜单条目；null = 不是团队空间（或没有团队视角），调用方走原来的个人项目菜单。
 *  openProjects：「打开项目…」——由调用方排到下一个宏任务再开（CanvasContextMenu 在 onClick 之后一定 onClose） */
export function teamDblclickItems(spaceId: string, at: { wx: number; wy: number }, openProjects: () => void): CanvasMenuItem[] | null {
  const s = useStore.getState()
  const space = s.spaces.find((x) => x.id === spaceId)
  if (!space || !isTeamSpace(space)) return null
  const st = getRoomStatusSnapshot()
  const persp = perspectiveOf(spaceId, st)
  const view = st ? teamViewOf(space, st, Date.now(), { selfName: t('teamspace.self') }) : null
  const tp = taskPerspectiveOf(view, { gone: false })
  const model = dblclickMenuModel({
    isTeamSpace: true,
    role: persp?.role ?? null,
    online: persp?.online ?? false,
    closed: persp?.closed ?? false,
    hasAssignees: taskMembersOf(view).some((m) => canAssignTo(tp, m))
  })
  if (!model) return null
  return model.map((e): CanvasMenuItem => {
    switch (e.kind) {
      case 'sep': return { label: '', sep: true, onClick: noop }
      case 'info': return { label: t(e.labelKey), disabled: true, testId: `team-dbl-${e.id}`, onClick: noop }
      case 'card': return { label: t(e.labelKey), disabled: e.disabled, testId: `team-dbl-${e.id}`, onClick: () => { skipFirstFit(spaceId); openComposer({ spaceId, kind: e.id, at }) } }
      case 'assign': return { label: t(e.labelKey), disabled: e.disabled, hint: e.hintKey ? t(e.hintKey) : undefined, testId: 'team-dbl-assign', onClick: () => { void openAssignForm(spaceId) } }
      case 'project': return { label: t(e.labelKey), testId: 'team-dbl-openProject', onClick: openProjects }
    }
  })
}

/** 可用条目（禁用的说明行 / 置灰项不参与方向键）；按 testId 认，不和别的菜单混 */
const MENU_ITEMS = '.canvas-ctxmenu .cctx-item[data-testid^="team-dbl-"]:not(:disabled)'

/** 插入菜单：CanvasContextMenu（role="menu"）+ 键盘（同 GoReview 的小菜单：聚焦第一项、上下键 / Home / End、Esc 关闭） */
export function TeamInsertMenu({ x, y, items, onClose }: { x: number; y: number; items: CanvasMenuItem[]; onClose: () => void }): JSX.Element {
  useEffect(() => {
    // 菜单是 portal 出去的，双击之后画布会把焦点抢回去：排到下一帧再聚焦
    const list = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>(MENU_ITEMS))
    const id = requestAnimationFrame(() => list()[0]?.focus({ preventScroll: true }))
    const onKey = (e: KeyboardEvent): void => {
      if (isImeComposing(e)) return
      // Esc 的关闭由 CanvasContextMenu 的 useDismiss 负责；这里只拦掉默认，免得同一下 Esc 又把右侧面板 / 最大化一并退掉
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return }
      const els = list()
      const next = menuStep(els.indexOf(document.activeElement as HTMLElement), e.key, els.length)
      if (next == null) return
      e.preventDefault(); els[next].focus({ preventScroll: true })
    }
    window.addEventListener('keydown', onKey, true)
    return () => { cancelAnimationFrame(id); window.removeEventListener('keydown', onKey, true) }
  }, [onClose])
  return <CanvasContextMenu x={x} y={y} items={items} role="menu" ariaLabel={t('teamCards.dbl.menuAria')} onClose={onClose} />
}
