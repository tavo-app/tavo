import { Fragment, useMemo, useState } from 'react'
import { useLang, useT } from '../../../i18n.ts'
import { useRequest } from '../../../ui/effects.ts'
import type { DictDomain } from '../dictViews'
import { searchTerms } from '../search.ts'
import { loadDomain, type Domain, type DomainZone, type UnitStep } from './index.ts'
import { Segmented } from '../../../ui/Segmented'
import { ChevronRightIcon } from '../../../ui/Icons'
import { initial, quoteLines, type LabState } from './lab.ts'
import { UnitLab } from './UnitLab'
import { UnitPairs } from './UnitPairs'
import { Motion } from './Motion'
import { playHit } from './hitSound.ts'
import { C, H, W, wrap, type Kit } from './kit.ts'
import './domains.css'

export interface DomainPick { id: string; zh: string; en: string; keywords: string[]; logic: string; prompt: string }
interface Props { domain: Exclude<DictDomain, 'ui'>; query: string; flashId: string | null; onPick: (t: DomainPick) => void }

type Box = NonNullable<DomainZone['boxes']>[number]
const pct = ([x, y, w, h]: Box): React.CSSProperties => ({ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%`, width: `${(w / W) * 100}%`, height: `${(h / H) * 100}%` })
/** 镜头推到这一块：放大到占画面八成左右，最多 3 倍，不露出画面外 */
const zoomTo = (b: Box | undefined): string => {
  if (!b) return 'none'
  const s = Math.max(1, Math.min(3, (W / b[2]) * 0.8, (H / b[3]) * 0.8))
  const shift = (mid: number): number => Math.min(0, Math.max(100 - 100 * s, 50 - mid * 100 * s))
  return `translate(${shift((b[0] + b[2] / 2) / W)}%, ${shift((b[1] + b[3] / 2) / H)}%) scale(${s})`
}
const holds = (b: Box, s: Box): boolean => s[0] + s[2] / 2 >= b[0] && s[0] + s[2] / 2 <= b[0] + b[2] && s[1] + s[3] / 2 >= b[1] && s[1] + s[3] / 2 <= b[1] + b[3]

function Body({ data, domain, query, flashId, onPick }: Props & { data: Domain }): JSX.Element {
  const tr = useT()
  const lang = useLang()
  const { pack, demos, overview, labs, pairs } = data
  /** 走到哪了：第几幅画面 → 哪个分区（at = 从它的哪一处点进去的，镜头推到那里） */
  const [sceneId, setSceneId] = useState(pack.scenes[0].id)
  const [inside, setInside] = useState<{ zone: string; at: number } | null>(null)
  /** 走进了哪个单元，看的是样式还是做法 */
  const [unitId, setUnitId] = useState<string | null>(null)
  const [page, setPage] = useState<'styles' | 'how'>('styles')
  /** 每个单元调成了什么样；切去看样式再回来还在 */
  const [tuned, setTuned] = useState<Record<string, LabState>>({})
  /** 指着的分区（大画面上）/ 指着的词（右边列表：放它的演示）/ 指着画面里的哪个词（只说名字） */
  const [zoneOver, setZoneOver] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [spot, setSpot] = useState<string | null>(null)

  const scene = pack.scenes.find((s) => s.id === sceneId) ?? pack.scenes[0]
  const zone = scene.zones.find((z) => z.id === inside?.zone) ?? null
  const unit = (unitId && pack.units?.[unitId]) || null
  const all = useMemo(() => pack.terms.map((t) => ({
    ...t, keywords: [...t.alias, t.plain], category: '', logic: t.say[lang], prompt: t.def[lang]
  })), [pack, lang])
  const searching = query.trim() !== ''
  const list = searching ? searchTerms(all, query).map((r) => r.item) : (unit ? [...unit.styles, ...unit.parts] : zone?.terms ?? []).flatMap((id) => all.find((t) => t.id === id) ?? [])
  const listing = searching || !!zone
  const how = !searching && !!unit && page === 'how'
  const box = searching || unit ? undefined : zone?.boxes?.[inside?.at ?? 0]
  // 列表一变，鼠标底下那行可能已经没了（元素被拆掉不会发 mouseleave），所以只认还在列表里的；
  // 搜索结果、和「不是画面里一块」的分区没有画面可看，默认放第一条的演示
  const shownId = list.find((t) => t.id === over)?.id ?? (listing && !box ? list[0]?.id ?? null : null)
  const term = list.find((t) => t.id === (shownId ?? spot)) ?? null
  const hinted = listing ? null : scene.zones.find((z) => z.id === zoneOver) ?? null

  const kit = useMemo((): Kit => ({ p: 'dom-', L: (key: string): string => pack.labels[key]?.[lang === 'en' ? 1 : 0] ?? '', up: lang === 'en' ? C.green : C.red, dn: lang === 'en' ? C.red : C.green }), [pack, lang])
  const [base, demo] = useMemo(() => {
    const w = { ...kit, p: 'dom-w-' }
    return [wrap(kit, overview[sceneId](kit)), shownId ? wrap(w, demos[shownId].draw(w)) : null]
  }, [kit, demos, overview, shownId, sceneId])

  const clear = (): void => { setZoneOver(null); setOver(null); setSpot(null) }
  const enter = (z: DomainZone, at = 0): void => { clear(); if (z.scene) setSceneId(z.scene); else setInside({ zone: z.id, at }) }
  const enterUnit = (id: string): void => { clear(); setPage('styles'); setUnitId(id) }
  const back = (): void => { clear(); if (unitId) setUnitId(null); else if (inside) setInside(null); else setSceneId(pack.scenes[0].id) }
  const count = (z: DomainZone): number => z.terms?.length ?? pack.scenes.find((s) => s.id === z.scene)!.zones.reduce((n, x) => n + (x.terms?.length ?? 0), 0)
  const pick = (t: (typeof all)[number]): void => onPick({ id: `${domain}-${t.id}`, zh: t.zh, en: t.en, keywords: t.keywords, logic: t.logic, prompt: t.prompt })
  /** 分区里点词：单元就再钻一层，其余直接引用。搜索结果里一律引用 */
  const open = (t: (typeof all)[number]): void => (!searching && !unit && pack.units?.[t.id] ? enterUnit(t.id) : pick(t))
  const unitTerm = all.find((t) => t.id === unitId)
  const cite = (s: UnitStep): string => `${s[lang]} (${s.src[lang === 'zh' ? 0 : 1]}: ${s.url})`
  /** 调好的这一套，加上没有旋钮的那几条做法（带出处） */
  const pickHow = (): void => {
    if (!unit || !unitTerm) return
    const { lab } = unit
    const rest = unit.steps.filter((_, i) => !lab?.controls.some((c) => c.step === i))
    const lines = [...(lab ? quoteLines(lab, tuned[unitTerm.id] ?? initial(lab), lang, labs[unitTerm.id].measure) : []), ...rest.map(cite)].map((s) => `- ${s}`)
    const name = `${unitTerm[lang]} · ${tr('dictUi.dom.how')}`
    onPick({ id: `${domain}-${unitTerm.id}-how`, zh: name, en: name, keywords: [], logic: unitTerm.logic, prompt: [name, ...lines].join('\n') })
  }
  const pickStep = (s: UnitStep, i: number): void => {
    const name = `${unitTerm![lang]} · ${s.name![lang]}`
    onPick({ id: `${domain}-${unitId}-how-${i}`, zh: name, en: name, keywords: [], logic: s[lang], prompt: cite(s) })
  }
  const path = [pack.scenes[0], ...(scene === pack.scenes[0] ? [] : [scene]), ...(zone ? [zone] : []), ...(unitTerm ? [unitTerm] : [])]

  return (
    <>
      <div className="dom-path">
        {!searching && path.length > 1 && <button className="ui-btn ui-btn--sm" onClick={back}>{tr('dictUi.dom.back')}</button>}
        {!searching && <span>{path.map((p) => p[lang]).join(' › ')}</span>}
        {how && <button className="ui-btn ui-btn--sm ui-btn--primary dom-quote" onClick={pickHow}>{tr('dictUi.dom.quoteHow')}</button>}
        {!searching && unit && <Segmented className="dom-page" label={unitTerm?.[lang] ?? ''} value={page} onPick={(p) => { clear(); setPage(p) }}
          options={[{ value: 'styles', label: tr('dictUi.dom.styles') }, { value: 'how', label: tr('dictUi.dom.how') }]} />}
      </div>
      {how && unit?.lab && unitId ? <UnitLab key={unitId} steps={unit.steps} spec={unit.lab} lab={labs[unitId]} kit={kit} state={tuned[unitId] ?? initial(unit.lab)} onState={(s) => setTuned({ ...tuned, [unitId]: s })} />
        : how && unit ? <UnitPairs key={unitId} unit={unit} pairs={pairs} kit={kit} onPick={pickStep} /> : <div className="dom-body">
        <div className="dom-left">
          <div className="dom-stage">
            <div key={`${lang}-${sceneId}`} className="dom-zoom" style={{ transform: zoomTo(box) }}>
              <Motion svg={base} still={1.2} />
              {!listing && scene.zones.flatMap((z) => (z.boxes ?? []).map((b, i) => (
                <button key={`${z.id}${i}`} type="button" className={`dom-spot${zoneOver === z.id ? ' on' : ''}`} aria-label={z[lang]} style={pct(b)}
                  onMouseEnter={() => setZoneOver(z.id)} onMouseLeave={() => setZoneOver(null)} onFocus={() => setZoneOver(z.id)} onBlur={() => setZoneOver(null)}
                  onClick={() => enter(z, i)} />
              )))}
              {box && list.filter((t) => t.spot && holds(box, t.spot)).map((t) => (
                <button key={t.id} type="button" className={`dom-spot${spot === t.id ? ' on' : ''}`} aria-label={t[lang]} style={pct(t.spot!)}
                  onMouseEnter={() => setSpot(t.id)} onMouseLeave={() => setSpot(null)} onFocus={() => setSpot(t.id)} onBlur={() => setSpot(null)}
                  onClick={() => open(t)} />
              ))}
            </div>
            {demo && <div key={`${lang}-${shownId}`} className="dom-demo"><Motion svg={demo} still={demos[shownId!].key} /></div>}
          </div>
          <div className="dom-cap" aria-live="polite">
            {term ? <>
              <div className="dom-cap-head">
                <strong>{term[lang]}</strong>
                {lang === 'zh' && term.en !== term.zh && <span>{term.en}</span>}
              </div>
              <p className="dom-say">{term.say[lang]}</p>
              <p className="dom-def">{term.def[lang]}</p>
            </> : hinted ? <>
              <div className="dom-cap-head"><strong>{hinted[lang]}</strong><span>{tr('dictUi.dom.n', { n: count(hinted) })}</span></div>
              <p className="dom-def">{(hinted.terms ?? pack.scenes.find((s) => s.id === hinted.scene)?.zones.map((z) => z.id) ?? []).map((id) => (pack.terms.find((t) => t.id === id) ?? pack.scenes.flatMap((s) => s.zones).find((z) => z.id === id))?.[lang]).join(lang === 'zh' ? '、' : ', ')}</p>
            </> : <p className="dom-def">{tr(listing ? 'dictUi.dom.pick' : 'dictUi.dom.hint')}</p>}
          </div>
        </div>
        <div key={`${sceneId}-${inside?.zone ?? ''}-${unitId ?? ''}`} className="dom-list" onMouseLeave={() => setOver(null)}>
          {!listing && scene.zones.map((z) => (
            <button key={z.id} className={`dict-pill dom-zone${zoneOver === z.id ? ' on' : ''}`} onMouseEnter={() => setZoneOver(z.id)} onMouseLeave={() => setZoneOver(null)}
              onFocus={() => setZoneOver(z.id)} onBlur={() => setZoneOver(null)} onClick={() => enter(z)}>
              <span className="dict-pill-zh">{z[lang]}</span>
              <span className="dom-n">{count(z)}</span>
              <ChevronRightIcon size={12} />
            </button>
          ))}
          {listing && list.length === 0 && <div className="git-empty">{tr('dictUi.noMatch')}</div>}
          {list.map((t, i) => <Fragment key={t.id}>
            {!searching && unit && (i === 0 || i === unit.styles.length) && <h4 className="dom-sec">{tr(i === 0 ? 'dictUi.dom.stylePick' : 'dictUi.dom.parts')}</h4>}
            <div className="dom-row" onMouseEnter={() => setOver(t.id)}>
              <button className={`dict-pill${spot === t.id ? ' on' : ''}${flashId === `${domain}-${t.id}` ? ' flash' : ''}`} onFocus={() => setOver(t.id)} onBlur={() => setOver(null)} onClick={() => open(t)}>
                <span className="dict-pill-zh">{t[lang]}</span>
                {!searching && !unit && pack.units?.[t.id] && <><span className="dom-n">{pack.units[t.id].styles.length + pack.units[t.id].parts.length}</span><ChevronRightIcon size={12} /></>}
              </button>
              {demos[t.id].sound && <button className="ui-btn ui-btn--sm" onClick={playHit}>{tr('dictUi.dom.listen')}</button>}
            </div>
          </Fragment>)}
        </div>
      </div>}
    </>
  )
}

export function DomainPanel(props: Props): JSX.Element {
  const tr = useT()
  const req = useRequest(props.domain, () => loadDomain(props.domain))
  if (req.data) return <Body {...props} data={req.data} />
  return <div className="git-empty">{req.error ? <button className="ui-btn ui-btn--sm" onClick={() => req.reload()}>{tr('dictUi.dom.retry')}</button> : tr('dictUi.dom.loading')}</div>
}
