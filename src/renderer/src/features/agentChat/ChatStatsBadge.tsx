import { useRef, useState } from 'react'
import { InfoIcon } from '../../ui/Icons'
import { useT } from '../../i18n.ts'

export function ChatStatsBadge({ segments }: { segments: readonly string[] }): JSX.Element | null {
  const tr = useT()
  const [pinned, setPinned] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  if (!segments.length) return null
  const label = tr('chat.stats.btn')
  return (
    <span
      ref={root}
      className={`ac-stats-badge${pinned ? ' pinned' : ''}`}
      onBlur={(e) => { if (!root.current?.contains(e.relatedTarget as Node | null)) setPinned(false) }}
      onKeyDown={(e) => { if (e.key === 'Escape' && pinned) { e.stopPropagation(); setPinned(false) } }}
    >
      <button type="button" className="ac-stats-btn" aria-label={label} aria-expanded={pinned} aria-describedby="ac-stats-pop" onClick={() => setPinned((v) => !v)}>
        <InfoIcon size={12} />
      </button>
      <span id="ac-stats-pop" role="tooltip" className="ac-stats-pop">
        {segments.map((seg) => <span key={seg} className="ac-stats-line">{seg}</span>)}
      </span>
    </span>
  )
}
