// 泳道顶上的一列标题：双击改名、收进文件夹、更多菜单、拖着换位置。
import type { PointerEvent as ReactPointerEvent } from 'react'
import { useT } from '../../i18n.ts'
import { FolderIcon, MoreIcon } from '../../ui/Icons'
import { InlineNameInput } from '../../ui/InlineNameInput.tsx'

export function ColumnHead({ col, editing, onEdit, onRename, onFold, onMenu, onGrab }: {
  /** id = null：未分类，不能改名 / 收起 / 换位置 */
  col: { id: string | null; name: string; color?: string; count: number }
  editing: boolean
  onEdit: () => void; onRename: (name: string | null) => void; onFold: () => void
  onMenu: (at: { x: number; y: number }) => void; onGrab: (e: ReactPointerEvent) => void
}): JSX.Element {
  const tr = useT(), own = col.id !== null
  return (
    <div className="board-colh" data-col={col.id ?? ''} data-colbox={`head|${col.id ?? ''}`} data-drop="col"
      onPointerDown={(e) => { if (own && !(e.target as Element).closest('button, input')) onGrab(e) }}
      onDoubleClick={() => { if (own) onEdit() }}
      onContextMenu={(e) => { if (own) { e.preventDefault(); onMenu({ x: e.clientX, y: e.clientY }) } }}>
      <i className="board-dot" style={{ background: col.color }} />
      {editing && own
        ? <InlineNameInput className="ui-input board-colh-input" initial={col.name} max={24} selectAll aria-label={tr('board.col.rename')} onCommit={onRename} onCancel={() => onRename(null)} />
        : <span className="board-colh-name" {...(own ? { 'data-tip': tr('board.dblRename') } : { 'data-tip': tr('board.uncatHint') })}>{col.name}</span>}
      <span className="board-n">{col.count || ''}</span>
      {own && !editing && <span className="board-colh-acts" data-keep-open="">
        <button type="button" className="ui-btn ui-btn--icon ui-btn--sm" aria-label={tr('board.col.fold')} data-tip={tr('board.col.fold')} onClick={onFold}><FolderIcon size={14} /></button>
        <button type="button" className="ui-btn ui-btn--icon ui-btn--sm" aria-label={tr('board.col.more')} data-tip={tr('board.col.more')}
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onMenu({ x: r.left, y: r.bottom + 4 }) }}><MoreIcon size={14} /></button>
      </span>}
    </div>
  )
}
