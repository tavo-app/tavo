// 「移到空间 ▸」子菜单。项目右键（侧栏 / 抽屉，经 projectMenu.ts）、画布 Frame 右键、看板卡片右键共用 ——
// 同一个动作三处措辞不一样，用户会怀疑它们干的不是同一件事（projectMenu.ts 开头那句）。
import { useStore } from '../../store'
import { t } from '../../i18n.ts'
import type { CanvasMenuItem } from '../../ui/CanvasContextMenu'
import { spaceName } from '../../store/spacesSlice'
import { spaceOfFrame, spaceOfProject } from '../../../../shared/spaces.ts'

function menu(current: string, move: (spaceId: string) => void): CanvasMenuItem {
  const s = useStore.getState()
  return {
    label: t('spaces.moveTo'),
    onClick: () => {},
    sub: [
      ...s.spaces.map((sp): CanvasMenuItem => ({
        label: spaceName(sp),
        hint: sp.id === current ? t('spaces.current') : undefined,
        disabled: sp.id === current,
        onClick: () => { if (sp.id !== current) move(sp.id) }
      })),
      { sep: true, label: '', onClick: () => {} },
      {
        label: t('spaces.moveToNew'),
        onClick: () => {
          void (async () => {
            const id = await useStore.getState().createSpace()
            if (id) move(id)
          })()
        }
      }
    ]
  }
}

export function projectSpaceMenu(projectId: string): CanvasMenuItem {
  const s = useStore.getState()
  const p = s.projects.find((x) => x.id === projectId)
  const current = p ? spaceOfProject(p, s.spaces) : s.spaces[0].id
  return menu(current, (id) => void useStore.getState().moveProjectsToSpace([projectId], id))
}

export function frameSpaceMenu(frameId: string): CanvasMenuItem {
  const s = useStore.getState()
  const current = spaceOfFrame(frameId, s.canvas.frames, s.projects, s.spaces)
  return menu(current, (id) => void useStore.getState().moveFrameToSpace(frameId, id))
}
