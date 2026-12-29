// 单元的「怎么做」：左边活画面 + 一句话依据，右边几个旋钮。文案和取值在 JSON，画法在各单元的 Lab。
import { useMemo, useRef, useState } from 'react'
import { useLang, useT } from '../../../i18n.ts'
import { Segmented } from '../../../ui/Segmented'
import { CheckIcon, WarnIcon } from '../../../ui/Icons'
import { useLatest, useOnElement } from '../../../ui/effects.ts'
import type { UnitStep } from './index.ts'
import { change, shownText, verdict, type Lab, type LabControl, type LabState, type UnitLab as LabSpec } from './lab.ts'
import { wrap, type Kit } from './kit.ts'

/** 活画面。走路的时钟放在循环里：重建画面、换选项都不会从头走；窗口在后台、系统减少动态时停住 */
function LabStage({ lab, kit, state }: { lab: Lab; kit: Kit; state: LabState }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const now = useLatest({ lab, state })
  const look = lab.look(state)
  const svg = useMemo(() => wrap(kit, lab.svg(kit, look)), [lab, kit, look])
  useOnElement(ref, (el) => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)')
    let raf = 0, last = 0, t = 4, geo: number[] | null = null, root: Element | null = null, nodes = new Map<string, SVGElement>()
    const draw = (stamp: number): void => {
      const { lab: l, state: s } = now.current, to = l.target(s)
      const hold = still.matches || document.documentElement.hasAttribute('data-visual-paused')
      const dt = last ? Math.min(0.05, (stamp - last) / 1000) : 0
      last = stamp
      if (!hold) t += dt
      const ease = hold || !geo ? 1 : 1 - Math.exp(-dt * 12)
      geo = to.map((v, i) => { const from = geo?.[i] ?? v; return Math.abs(v - from) < 0.001 ? v : from + (v - from) * ease })
      if (root !== el.firstElementChild) {
        root = el.firstElementChild
        nodes = new Map([...el.querySelectorAll<SVGElement>('[data-n]')].map((n) => [n.dataset.n!, n]))
      }
      l.frame((id) => nodes.get(id) ?? null, geo, s, t)
      raf = requestAnimationFrame(draw)
    }
    draw(0)
    return () => cancelAnimationFrame(raf)
  })
  return <div ref={ref} className="dom-motion" dangerouslySetInnerHTML={{ __html: svg }} />
}

function Control({ c, lab, state, onSet }: { c: LabControl; lab: Lab; state: LabState; onSet: (v: string | number) => void }): JSX.Element {
  const lang = useLang()
  const r = c.range
  const pos = (v: number): string => `${((v - r!.min) / (r!.max - r!.min)) * 100}%`
  const value = r ? `${shownText(c, state, lab.measure)}${r.unit}` : ''
  return <>
    <div className="dom-knob-name"><span>{c[lang]}</span><span>{value}</span></div>
    {r ? <div className="dom-range">
      {r.good && <span className="dom-range-good" style={{ left: pos(r.good[0]), right: `calc(100% - ${pos(r.good[1])})` }} />}
      <input type="range" min={r.min} max={r.max} step={r.step} value={Number(state[c.id])} aria-label={c[lang]} aria-valuetext={value} onChange={(e) => onSet(Number(e.target.value))} />
    </div> : <Segmented label={c[lang]} value={String(state[c.id])} options={(c.options ?? []).map((o) => ({ value: o.v, label: o[lang] }))} onPick={onSet} />}
  </>
}

export function UnitLab({ steps, spec, lab, kit, state, onState }: { steps: UnitStep[]; spec: LabSpec; lab: Lab; kit: Kit; state: LabState; onState: (s: LabState) => void }): JSX.Element {
  const tr = useT()
  const lang = useLang()
  const { controls } = spec
  const [focus, setFocus] = useState(controls[0].id)
  const c = controls.find((x) => x.id === focus) ?? controls[0]
  const { title, at } = verdict(c, state, lab.measure), src = steps[c.step]
  return (
    <div className="dom-body dom-lab">
      <div className="dom-left">
        <div className="dom-stage"><LabStage lab={lab} kit={kit} state={state} /></div>
        <div className="dom-cap" aria-live="polite">
          <div className="dom-cap-head">
            <strong>{title[lang]}</strong>
            {at.tag && <span className="dom-verdict">{at.ok ? <CheckIcon size={12} className="semantic-icon-teal" /> : <WarnIcon size={12} className="semantic-icon-amber" />}{at.tag[lang]}</span>}
          </div>
          <p className="dom-say">{at.say[lang]}</p>
          <p className="dom-def">{tr(`dictUi.dom.${src.kind}`)} · <button type="button" className="dom-src" onClick={() => void window.api.shell.openExternal(src.url)}>{src.src[lang === 'zh' ? 0 : 1]}</button></p>
        </div>
      </div>
      <div className="dom-list dom-knobs">
        {controls.map((x) => (
          <div key={x.id} className={`dom-knob${x.id === focus ? ' on' : ''}`} onFocus={() => setFocus(x.id)}>
            <Control c={x} lab={lab} state={state} onSet={(v) => { setFocus(x.id); onState(change(x, v, state)) }} />
          </div>
        ))}
      </div>
    </div>
  )
}
