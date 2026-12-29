// src/renderer/src/features/spaces/SpacePickMenu.tsx
// 时间线「选择空间…」：多选勾选，至少留一个。
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { spaceName } from '../../store/spacesSlice'
import { usePopover } from './usePopover'
import './spaces.css'

export function SpacePickMenu({
  anchor,
  selected,
  onChange,
  onClose
}: {
  anchor: React.RefObject<HTMLElement>
  selected: string[]
  onChange: (ids: string[]) => void
  onClose: () => void
}): JSX.Element {
  const tr = useT()
  const spaces = useStore((s) => s.spaces)
  const { ref, style } = usePopover(anchor, onClose, 240)
  const toggle = (id: string): void => {
    if (selected.includes(id)) {
      if (selected.length <= 1) return // 至少保留一个
      onChange(selected.filter((x) => x !== id))
    } else {
      onChange(spaces.filter((s) => s.id === id || selected.includes(s.id)).map((s) => s.id))
    }
  }
  return (
    <div className="sp-pop" ref={ref} style={{ ...style, minWidth: 240 }} role="menu">
      <div className="sp-pop-h">{tr('spaces.pickTitle')}</div>
      {spaces.map((s) => {
        const on = selected.includes(s.id)
        return (
          <button key={s.id} role="menuitemcheckbox" aria-checked={on} className={`sp-row${on ? ' cur' : ''}`} onClick={() => toggle(s.id)}>
            <span className="sp-row-mark">{on ? '✓' : <i className="sp-swatch" style={{ background: s.color ?? 'var(--t-3)' }} />}</span>
            <span className="sp-row-main"><span className="sp-row-name">{spaceName(s)}</span></span>
          </button>
        )
      })}
    </div>
  )
}
