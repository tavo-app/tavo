import { useContext, type CSSProperties, type JSX } from 'react'

import { rollPieces, type RollCell } from './rollText.ts'
import { PlainInlineText } from './SmoothWidth.tsx'
import './rollText.css'

const cell = (c: RollCell): JSX.Element =>
  c.kind === 'digit'
    ? <span key={c.key} className="ui-roll-d" style={{ '--d': c.digit } as CSSProperties}>{c.digit}</span>
    : <span key={c.key}>{c.text}</span>

export function RollingNumber({ text, className }: { text: string; className?: string }): JSX.Element {
  if (useContext(PlainInlineText)) return <span className={className}>{text}</span>
  return (
    <span className={`ui-roll${className ? ' ' + className : ''}`}>
      {rollPieces(text).map((p) =>
        p.kind === 'word'
          ? <span key={p.key} className="ui-roll-w">{p.cells.map(cell)}</span>
          : <span key={p.key}>{p.text}</span>
      )}
    </span>
  )
}
