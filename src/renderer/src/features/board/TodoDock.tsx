// 看板 / 时间线底部的待办条：画布上待办清单里还没做、也没交出去的那些。拖到一段对话 = 写进它的输入框；拖到项目 / 格子 = 新开一段。
import { useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { PlusIcon } from '../../ui/Icons'
import { isCommitEnter } from '../../ui/imeEnter.ts'
import { resolveSpaceId } from '../../../../shared/spaces.ts'
import type { DockTodo } from './boardActions.ts'

export function TodoDock({ spaceIds, onGrab }: {
  spaceIds: ReadonlySet<string>
  onGrab: (e: ReactPointerEvent, t: DockTodo) => void
}): JSX.Element {
  const tr = useT(), boards = useStore((s) => s.canvas.todos), spaces = useStore((s) => s.spaces)
  const input = useRef<HTMLInputElement>(null)
  const list = boards.filter((b) => spaceIds.has(resolveSpaceId(b.spaceId, spaces)))
    .flatMap((b) => b.items.filter((it) => !it.done && !it.placed && (it.title.trim() || it.body?.trim())).map((item): DockTodo => ({ boardId: b.id, item })))

  const add = (text: string): void => {
    const here = (): string | undefined => {
      const s = useStore.getState()
      return s.canvas.todos.find((b) => resolveSpaceId(b.spaceId, s.spaces) === resolveSpaceId(s.canvas.activeSpaceId, s.spaces))?.id
    }
    const s = useStore.getState()
    if (!here()) {
      // 当前空间还没有待办清单：在画布此刻看得见的地方放一张
      const v = s.canvas.viewport
      s.addTodoBoard((120 - v.x) / v.scale, (120 - v.y) / v.scale)
    }
    const boardId = here()
    if (boardId) s.updateTodoItem(boardId, s.addTodoItem(boardId), { title: text })
  }

  return (
    <div className="board-dock" data-keep-open="">
      <label className="board-dock-add">
        <PlusIcon size={14} />
        <input
          ref={input} className="ui-input" placeholder={tr('board.todo.add')} aria-label={tr('board.todo.add')}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { e.currentTarget.blur(); return }
            const text = e.currentTarget.value.trim()
            if (!isCommitEnter(e) || !text) return
            add(text)
            e.currentTarget.value = ''
          }}
        />
      </label>
      {list.map((t) => (
        <div key={t.item.id} className="board-todo" data-tip={tr('board.todo.tip')} onPointerDown={(e) => onGrab(e, t)}>
          <span>{t.item.title.trim() || t.item.body?.trim()}</span>
        </div>
      ))}
    </div>
  )
}
