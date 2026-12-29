import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { panelAllowedInView } from '../../store/rightPanel.ts'

export function RightPanelButtons(): JSX.Element {
  const tr = useT()
  const view = useStore((s) => s.viewMode)
  const panel = useStore((s) => s.rightPanel)
  const toggle = useStore((s) => s.toggleRightPanel)
  const showToast = useStore((s) => s.showSpaceToast)
  const moreAllowed = panelAllowedInView(view, 'more')
  return (
    <>
      {view !== 'canvas' && <button
        className={`tb-item${panel === 'more' ? ' on' : ''}${moreAllowed ? '' : ' is-disabled'}`}
        data-tip={moreAllowed ? tr('shell.rightPanel.moreTip') : tr('shell.rightPanel.moreUnavailable')}
        aria-pressed={panel === 'more'}
        aria-disabled={!moreAllowed}
        // 按钮自己也算「右侧面板区域」：抽屉开着时点它，mousedown 阶段若被当成点外面会先把抽屉关掉，
        // 紧接着 click 再 toggle 就又打开了 —— 用户想关却关不掉（真机 verify-right-panel 10c 抓到）
        data-rp-region
        onClick={() => {
          if (moreAllowed) toggle('more', 'user')
          else showToast({ text: tr('shell.rightPanel.moreUnavailable'), actions: [] })
        }}
      >
        {tr('shell.rightPanel.more')}
      </button>}
    </>
  )
}
