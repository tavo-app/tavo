// 手上那个文件的小样：有缩略图画缩略图（主进程做好发来，页面没有路径），没有就画文件图标；多个时右上角带数
import type { DropView } from '../../shared/islandDrop.ts'
import { FileIcon, FolderIcon } from '../src/ui/Icons'

export function DropFile({ view }: { view: DropView }): JSX.Element {
  const f = view.files[0]
  return (
    <span className="isd-file" data-kind={f?.kind ?? 'file'} title={f?.name}>
      {f?.thumb ? <img src={f.thumb} alt="" draggable={false} /> : f?.kind === 'folder' ? <FolderIcon size={20} /> : <FileIcon size={20} />}
      {view.count > 1 && <i>{view.count > 99 ? '99+' : view.count}</i>}
    </span>
  )
}
