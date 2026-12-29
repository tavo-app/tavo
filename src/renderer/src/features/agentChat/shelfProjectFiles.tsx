// 工作栏资产页的「+」：在整个项目里找一个文件开成页签（「目录」里只有这段对话交付过的）。个人对话与 Bot 对话共用。
// 列表就是双击画布「最近」用的那个扫描（window.api.fs.recentFiles，跳过依赖与隐藏目录）；先顶上一次的结果，后台刷新。
import { useState } from 'react'
import type { AssetItem } from '../../../../shared/assetTransfer'
import type { RecentFile } from '../../../../shared/types'
import { outputKindOf } from '../../../../shared/turnOutputOps'
import { createSwrCache } from '../../swrCache'
import { useT } from '../../i18n'
import { useRequest } from '../../ui/effects'
import { FilesIcon } from '../../ui/Icons'
import { KIND_ICON } from './outputKindIcon'
import { OutputPreviewBody } from './OutputPreviewDialog'
import type { FullOpen } from './shelfFullOpen'
import { ShelfNewTab } from './ShelfNewTab'
import { projectFileRows } from './shelfProjectFileRows.ts'

/** 从项目里直接打开的文件：没有交付记录，认路径 */
export type ProjectFile = { path: string; title: string; at: number }
export type ShelfFile = AssetItem | ProjectFile
export const isProjectFile = (f: ShelfFile): f is ProjectFile => 'path' in f
export const projectFileKey = (path: string): string => 'file:' + path

const SCAN_MAX = 20000
const cache = createSwrCache<RecentFile[]>({ max: 4, ttlMs: 10 * 60_000 })

export function ProjectFileStart({ cwd, active, onOpen }: { cwd: string; active: boolean; onOpen(f: ProjectFile): void }): JSX.Element {
  const tr = useT(),
    [q, setQ] = useState('')
  const req = useRequest(cwd, () => cache.fetch(cwd, () => window.api.fs.recentFiles(cwd, SCAN_MAX, false)))
  const files = req.data ?? cache.peek(cwd)?.value
  return (
    <ShelfNewTab
      kind="assets"
      icon={<FilesIcon size={12} />}
      placeholder={tr('chat.shelf.fileFind')}
      query={q}
      onQuery={setQ}
      active={active}
      groups={[
        {
          id: 'files',
          title: q.trim() ? undefined : tr('chat.shelf.fileRecent'),
          empty: tr(!files && !req.error ? 'chat.assetShelf.loading' : req.error ? 'chat.shelf.fileFail' : 'chat.shelf.fileNone'),
          rows: projectFileRows(files ?? [], q).map((f) => {
            const Icon = KIND_ICON[outputKindOf(f.path)]
            return {
              id: f.path,
              icon: <Icon size={16} />,
              name: f.name,
              detail: f.rel === f.name ? undefined : f.rel,
              run: () => onOpen({ path: f.path, title: f.name, at: Date.now() })
            }
          })
        }
      ]}
    />
  )
}

export function ProjectFilePage({ file, open }: { file: ProjectFile; open: FullOpen }): JSX.Element {
  const tr = useT()
  return (
    <div className="cs-file-page" data-shelf-file={file.title}>
      <div className="cs-file-bar">
        <button
          type="button"
          className="ui-btn ui-btn--sm"
          data-shelf-full=""
          onClick={() => open({ path: file.path, title: file.title, kind: outputKindOf(file.path) })}
        >
          {tr('chat.shelf.openFullShort')}
        </button>
      </div>
      <OutputPreviewBody output={file} />
    </div>
  )
}
