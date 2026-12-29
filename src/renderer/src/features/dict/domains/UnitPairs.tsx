import { useMemo, useState } from 'react'
import { useLang, useT } from '../../../i18n.ts'
import type { DomainUnit, UnitStep } from './index.ts'
import { Motion } from './Motion'
import { wrap, type Demo, type Kit } from './kit.ts'

export function UnitPairs({ unit, pairs, kit, onPick }: { unit: DomainUnit; pairs: Record<string, Demo>; kit: Kit; onPick: (s: UnitStep, i: number) => void }): JSX.Element {
  const tr = useT()
  const lang = useLang()
  const [at, setAt] = useState(0)
  const step = unit.steps[at], demo = pairs[step.pair!]
  const svg = useMemo(() => wrap(kit, demo.draw(kit)), [kit, demo])
  return (
    <div className="dom-body dom-pairs">
      <div className="dom-left">
        <div className="dom-stage"><div key={`${lang}-${step.pair}`} className="dom-demo"><Motion svg={svg} still={demo.key} /></div></div>
        <div className="dom-cap" aria-live="polite">
          <div className="dom-cap-head"><strong>{step.name![lang]}</strong></div>
          <p className="dom-say">{step[lang]}</p>
          <p className="dom-def">{tr(`dictUi.dom.${step.kind}`)} · <button type="button" className="dom-src" onClick={() => void window.api.shell.openExternal(step.url)}>{step.src[lang === 'zh' ? 0 : 1]}</button></p>
        </div>
      </div>
      <div className="dom-list">
        {unit.steps.map((s, i) => (
          <div key={s.pair} className="dom-row" onMouseEnter={() => setAt(i)}>
            <button className={`dict-pill${i === at ? ' on' : ''}`} onFocus={() => setAt(i)} onClick={() => onPick(s, i)}><span className="dict-pill-zh">{s.name![lang]}</span></button>
          </div>
        ))}
      </div>
    </div>
  )
}
