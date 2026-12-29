// 状态面板的「收起的通知」一页：右下角点过「稍后」的那几条（登记在 notify/noticeTray.ts）。
// 点一行把那张卡请回来；✕ 移走。行的样子沿用状态行（.sp-srow*）。
import { useState, type CSSProperties } from 'react'
import { useT } from '../../i18n.ts'
import { CloseIcon } from '../../ui/Icons'
import { DUR_MED_MS } from '../../ui/motion/durations.ts'
import { SwapIcon } from '../../ui/motion/SwapIcon'
import type { TrayNotice } from '../notify/noticeTray'

export function NoticeList({ items, onClose, onRemove }: { items: TrayNotice[]; onClose: () => void; onRemove: () => void }): JSX.Element {
  const tr = useT()
  /** 正在折起来的那几条：先收成 0 高，再真的移走 */
  const [shut, setShut] = useState<readonly string[]>([])
  const remove = (n: TrayNotice): void => {
    onRemove() // 焦点先挪出去，不留在要消失的行里
    setShut((s) => [...s, n.id])
    // 面板这会儿关掉也要移走，所以不随卸载取消
    window.setTimeout(() => { n.drop?.(); setShut((s) => s.filter((id) => id !== n.id)) }, DUR_MED_MS)
  }
  return (
    <div className="sp-status-list" data-testid="sp-notes">
      {items.map((n, i) => {
        const gone = shut.includes(n.id)
        return (
          <div key={n.id} className="sp-sgroup" data-shut={gone ? '' : undefined} ref={(el) => { if (el) el.inert = gone }}><div className="sp-sgroup-in">
            <div className="sp-srow-wrap" data-s="idle" data-pop-item style={{ '--i': i } as CSSProperties}>
              <i className="sp-fx" aria-hidden="true" />
              <button className="sp-srow" data-notice={n.id} data-kind={n.kind} onClick={() => { n.open(); onClose() }}>
                <span className="cliupd-ic" data-kind={n.kind}><SwapIcon id={n.kind}>{n.icon}</SwapIcon></span>
                <span className="sp-srow-tx">
                  <span className="sp-srow-l1"><span className="sp-srow-term">{n.title}</span></span>
                  {n.note && <span className="sp-srow-l2">{n.note}</span>}
                </span>
              </button>
              {n.drop && <button className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost sp-note-x" data-tip={tr('status.tray.drop')} aria-label={`${tr('status.tray.drop')} · ${n.title}`} onClick={() => remove(n)}><CloseIcon size={12} /></button>}
            </div>
          </div></div>
        )
      })}
    </div>
  )
}
