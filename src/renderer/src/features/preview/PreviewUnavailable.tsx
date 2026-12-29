// 「这个文件在这里预览不了」块：文件名 + 一句说明 + 两颗按钮（在文件夹中显示 / 用系统应用打开），可选一颗重试。
// 过渡期（Task 7 接上重查看器之前）非 glb 的 3D 与 PDF、以及 previewOf 判成 'none' 的文件都显示它；之后它也是重查看器出错时的落点。
//
// **只在用户点按钮时才打开东西**：自动拉起访达会把它抢到用户前台（验收脚本也绝不点这两颗）。
// 接线测试 filePreviewWiring.test.mjs 钉着：这两个调用只许出现在 onClick 里。
import { useT } from '../../i18n.ts'
import { FileIcon } from '../../ui/Icons'
import { baseName } from '../../../../shared/baseName.ts'

export function PreviewUnavailable({ path, message, retry }: {
  path: string
  message: string
  retry?: { label: string; onClick: () => void }
}): JSX.Element {
  const tr = useT()
  return (
    <div className="fp-fallback">
      <FileIcon size={28} />
      <div className="fp-fallback-name" title={path}>{baseName(path)}</div>
      <div className="fp-fallback-msg">{message}</div>
      <div className="fp-fallback-acts">
        {retry && (
          <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" data-fp-act="retry" onClick={retry.onClick}>{retry.label}</button>
        )}
        <button type="button" className="ui-btn ui-btn--sm" data-fp-act="folder" onClick={() => void window.api.fs.showInFolder(path)}>{tr('chat.out.reveal')}</button>
        <button type="button" className="ui-btn ui-btn--sm" data-fp-act="system" onClick={() => void window.api.fs.openPath(path)}>{tr('chat.out.openSys')}</button>
      </div>
    </div>
  )
}
