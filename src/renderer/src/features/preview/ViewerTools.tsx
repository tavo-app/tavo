// 重查看器的外层工具条（文件预览适配器 Task 7）：右下角浮层，只在「活跃 + 就绪」时淡入（CSS 按 data-shown 收放，看不见时不占焦点顺序）。
// 控件全在宿主 React 里（spec 4.3），命令经 HeavyViewer 的 send → executeJavaScript(commandScript(…)) 进查看器。
//   3D：复位视角（图标钮）。
//   PDF：缩小 / 「适应宽度」/ 放大 + 页码「3 / 12」（RollingNumber，读屏念「第 3 页，共 12 页」）。
import { useT } from '../../i18n.ts'
import { MinusIcon, PlusIcon, UndoIcon } from '../../ui/Icons'
import { RollingNumber } from '../../ui/motion/RollingNumber'
import type { ViewerCommand } from './viewerBridge.ts'
import type { HeavyViewerKind } from './heavyPhase.ts'

export function ViewerTools({ viewer, shown, page, onCommand }: {
  viewer: HeavyViewerKind
  shown: boolean
  page: { current: number; total: number } | null
  onCommand: (cmd: ViewerCommand) => void
}): JSX.Element {
  const tr = useT()
  return (
    <div className="fp-tools" data-shown={shown ? 'true' : 'false'} aria-hidden={!shown}>
      {viewer === 'model' ? (
        <button type="button" className="ui-btn ui-btn--sm ui-btn--icon ui-btn--ghost" data-fp-act="reset" data-tip={tr('viewer.preview.resetView')} aria-label={tr('viewer.preview.resetView')} onClick={() => onCommand({ type: 'reset' })}>
          <UndoIcon size={14} />
        </button>
      ) : (
        <>
          <button type="button" className="ui-btn ui-btn--sm ui-btn--icon ui-btn--ghost" data-fp-act="zoom-out" data-tip={tr('viewer.zoomOut')} aria-label={tr('viewer.zoomOut')} onClick={() => onCommand({ type: 'zoom', dir: 'out' })}>
            <MinusIcon size={14} />
          </button>
          <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-fp-act="fit" onClick={() => onCommand({ type: 'fitWidth' })}>{tr('viewer.preview.fitWidth')}</button>
          <button type="button" className="ui-btn ui-btn--sm ui-btn--icon ui-btn--ghost" data-fp-act="zoom-in" data-tip={tr('viewer.zoomIn')} aria-label={tr('viewer.zoomIn')} onClick={() => onCommand({ type: 'zoom', dir: 'in' })}>
            <PlusIcon size={14} />
          </button>
          {page && (
            <span className="fp-page" role="status" aria-label={tr('viewer.preview.pageOf', page)}>
              <RollingNumber text={`${page.current} / ${page.total}`} />
            </span>
          )}
        </>
      )}
    </div>
  )
}
