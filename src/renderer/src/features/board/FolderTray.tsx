// 收起来的列：看板底部的一排文件夹。点一下拿出来，把对话拖上去 = 移到那一列。过场在 folderFx.ts。
import { useT } from '../../i18n.ts'

export interface TrayFolder { id: string; name: string; color?: string; count: number }

export function FolderTray({ folders, onOpen }: { folders: TrayFolder[]; onOpen: (id: string) => void }): JSX.Element | null {
  const tr = useT()
  if (!folders.length) return null
  return (
    <div className="board-tray">
      {folders.map((f) => (
        <button key={f.id} type="button" className="board-folder" data-col={f.id} data-drop="col" aria-label={tr('board.folder.open', { name: f.name, n: f.count })} onClick={() => onOpen(f.id)}>
          <span className="board-folder-back" />
          {/* 最多露三张纸边：数量看数字，纸只说明「里面有东西」 */}
          {Array.from({ length: Math.min(3, f.count) }, (_, i) => <span key={i} className="board-folder-paper" data-i={i} />)}
          <span className="board-folder-lid">
            <i className="board-dot" style={{ background: f.color }} />
            <b className="board-folder-name">{f.name}</b>
            <span className="board-n">{f.count}</span>
          </span>
        </button>
      ))}
    </div>
  )
}
