import { useState } from 'react'
import { useStore } from '../../store'
import { t as tr } from '../../i18n'
import { CanvasContextMenu, menuBelow, type CanvasMenuItem, type MenuPoint } from '../../ui/CanvasContextMenu'
import { frameProjectState } from './frameProjectState'
import type { CanvasFrame } from '../../store/canvas/types'

/** 项目状态异常时，Frame 右键菜单与标题栏小标点开的菜单共用同一份动作（removed = 重新添加 / 移除 Frame；missing = 重新定位…）。
 *  ok 返回空数组。动作在点的那一刻现取 store，不捕获渲染态。 */
export function frameProjectNoticeItems(
  state: 'ok' | 'removed' | 'missing',
  frameId: string,
  projectId: string | null | undefined
): CanvasMenuItem[] {
  if (state === 'missing' && projectId) {
    return [{ label: tr('misc.project.relocate'), onClick: () => void useStore.getState().relocateProject(projectId) }]
  }
  if (state === 'removed') {
    return [
      { label: tr('canvas.frame.readd'), onClick: () => void useStore.getState().readdFrameProject(frameId) },
      { label: tr('canvas.frame.removeShell'), onClick: () => void useStore.getState().requestRemoveFrame(frameId) }
    ]
  }
  return []
}

/** Frame 标题栏上的项目状态：只画一个可点小标（项目已移除 / 找不到文件夹），点开菜单处理。正常状态什么都不画。
 *  标题栏里只有名字和这个小标可以缩（窄 Frame 放不下时不能把右边的图标按钮挤出框），所以小标自己带省略号。
 *  按下 / 双击必须 stopPropagation，否则会变成拖 Frame / 进改名。 */
export function FrameProjectNotice({ frame }: { frame: CanvasFrame }): JSX.Element | null {
  const projects = useStore((s) => s.projects)
  const missingIds = useStore((s) => s.missingProjectIds)
  const [at, setAt] = useState<MenuPoint | null>(null)
  const state = frameProjectState(frame, projects, missingIds)
  if (state === 'ok') return null
  const label = state === 'missing' ? tr('misc.project.missingBadge') : tr('canvas.frame.projectRemoved')
  return (
    <>
      <button
        className="ui-chip ui-chip--warn cframe-pnotice"
        data-tip={state === 'missing' ? tr('misc.project.missingTip') : undefined}
        aria-haspopup="menu"
        onMouseDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          setAt(menuBelow(e.currentTarget))
        }}
      >
        <span className="cframe-pnotice-text">{label}</span>
      </button>
      {at && (
        <CanvasContextMenu
          {...at}
          items={frameProjectNoticeItems(state, frame.id, frame.projectId)}
          onClose={() => setAt(null)}
        />
      )}
    </>
  )
}
