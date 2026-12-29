// 重查看器的「进行中」块（文件预览适配器 Task 7）：检查查看器 → 需要下载（约 N MB + 「下载查看器」）→ 下载中（进度条 + 百分比 + 「取消」）
// → 下载失败（原因 + 「重试」）→ 正在打开…；就绪后淡出（CSS 按 .fp-root[data-state='ready'] 收掉）。
// 文案整句换用 SwapText（只有数字变时数字自己滚：下载百分比走的就是这条，SwapText 里面是 RollingNumber）；进度条宽度用 transform 过渡。
// 下载状态来自窗口内共享的 viewerDepStore：同一窗口几个闸一起走进度；任何窗口点「取消」所有加入者都停（主进程同一个任务）。
import { useT } from '../../i18n.ts'
import { CubeIcon, FileIcon } from '../../ui/Icons'
import { SwapText } from '../../ui/motion/SwapText'
import { baseName } from '../../../../shared/baseName.ts'
import { pctOf, type DepState } from './viewerDepStore.ts'
import type { HeavyViewerKind } from './heavyPhase.ts'

export function ViewerGate({ path, viewer, dep, text, onDownload, onCancel }: {
  path: string
  viewer: HeavyViewerKind
  /** 下载闸那一步的状态；问闸 / 打开中 / 就绪时为 null（只显示文案） */
  dep: DepState | null
  text: string
  onDownload: () => void
  onCancel: () => void
}): JSX.Element {
  const tr = useT()
  const pct = dep ? pctOf(dep) : 0
  const Icon = viewer === 'model' ? CubeIcon : FileIcon
  return (
    <div className="fp-gate" role="status">
      <span className="fp-gate-icon"><Icon size={28} /></span>
      <div className="fp-gate-name" title={path}>{baseName(path)}</div>
      <div className="fp-gate-text"><SwapText text={text} /></div>
      {dep?.k === 'downloading' && (
        <div className="fp-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={tr('viewer.preview.download')}>
          <div className="fp-bar-fill" style={{ '--p': pct / 100 } as React.CSSProperties} />
        </div>
      )}
      <div className="fp-gate-acts">
        {dep?.k === 'missing' && (
          <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" data-fp-act="download" onClick={onDownload}>{tr('viewer.preview.download')}</button>
        )}
        {dep?.k === 'downloading' && (
          <button type="button" className="ui-btn ui-btn--sm" data-fp-act="cancel" onClick={onCancel}>{tr('viewer.preview.cancel')}</button>
        )}
        {dep?.k === 'failed' && (
          <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" data-fp-act="retry" onClick={onDownload}>{tr('viewer.preview.retry')}</button>
        )}
      </div>
    </div>
  )
}
