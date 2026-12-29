// 技能库 · 地图（2026-12-21，取代可平移缩放的大图）：先看 8 个能力域，点进去看 场景 → 能力 → skill。
// 数据与高亮规则在 skillMapModel.ts；颜色只给点和线，文字和卡片用中性色。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type RefObject } from 'react'
import { useT } from '../../../i18n.ts'
import { REMOTE_SKILL_CATALOG } from '../../../../../shared/remoteSkillCatalog.ts'
import type { CanvasMenuItem } from '../../../ui/CanvasContextMenu'
import { ChevronLeftIcon } from '../../../ui/Icons'
import { Switch } from '../../../ui/Switch'
import { copyInstallCommand } from '../copyInstall.ts'
import { licenseOf, plain, SearchBox, starsText, toggled } from './bits'
import { buildSkillMap, domainsOfScene, DOMAIN_LINKS, litBy, sameSel, searchMap, type DomainNode, type MapSel } from './skillMapModel.ts'
import type { SkillLib } from './useSkillLibrary.ts'

const SHOW = 5
const nodeKey = (s: MapSel): string => `${s.t}:${s.id}`
const Dot = ({ d, open }: { d?: string; open?: boolean }): JSX.Element => <span className={`sl-dot${open ? ' is-open' : ''}`} data-d={d} aria-hidden="true" />

/** 元素在容器里的位置。沿 offsetParent 量，不受进场缩放动画影响 */
function at(el: HTMLElement, root: HTMLElement): { x: number; y: number; w: number; h: number } {
  let x = 0, y = 0
  for (let n: HTMLElement | null = el; n && n !== root; n = n.offsetParent as HTMLElement | null) { x += n.offsetLeft; y += n.offsetTop }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight }
}
/** 连线跟着版面走：内容变了、宽度变了都重量一遍 */
function useWires(root: RefObject<HTMLElement>, draw: (el: HTMLElement) => string[], deps: unknown[]): string[] {
  const [lines, setLines] = useState<string[]>([])
  const run = useCallback(() => { if (root.current?.offsetWidth) setLines(draw(root.current)) }, deps) // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(run, [run])
  useEffect(() => {
    if (!root.current) return
    const o = new ResizeObserver(run)
    o.observe(root.current)
    return () => o.disconnect()
  }, [run]) // eslint-disable-line react-hooks/exhaustive-deps
  return lines
}

interface View { dom: string | null; sel: MapSel | null; dir: 'in' | 'out' | ''; ox: string; oy: string }

export function SkillMapTab({ lib, openMenu, skillItems, onFile, onHits }: {
  lib: SkillLib
  openMenu: (e: MouseEvent, items: CanvasMenuItem[]) => void
  skillItems: (path: string, map: boolean) => CanvasMenuItem[]
  onFile: (skillPath: string) => void
  onHits: (path: string) => void
}): JSX.Element {
  const t = useT()
  const body = useRef<HTMLDivElement>(null)
  const [q, setQ] = useState('')
  const [v, setV] = useState<View>({ dom: null, sel: null, dir: '', ox: '50%', oy: '30%' })
  const [all, setAll] = useState<ReadonlySet<string>>(new Set())
  const [cited, setCited] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => { void window.api.scenarioPacks.listReferencedRemote().then((l) => setCited(new Set(l))).catch(() => undefined) }, [])

  const map = useMemo(() => buildSkillMap([...lib.all, ...lib.plugins.values()], REMOTE_SKILL_CATALOG, lib.domains), [lib.all, lib.plugins, lib.domains])
  const dom = map.find((d) => d.key === v.dom) ?? null
  const label = (key: string): string => t(map.find((d) => d.key === key)!.label)
  const count = (d: DomainNode): string => [t('panels.skill.map.have', { n: d.skills.length }), d.remotes.length ? t('panels.skill.map.can', { n: d.remotes.length }) : ''].filter(Boolean).join(' · ')

  /** 从点的地方放大进去 */
  const enter = (key: string, sel: MapSel | null, from?: HTMLElement): void => {
    const m = body.current?.getBoundingClientRect()
    const r = from?.getBoundingClientRect()
    setV({ dom: key, sel, dir: 'in', ox: m && r ? `${((r.x + r.width / 2 - m.x) / m.width) * 100}%` : '50%', oy: m && r ? `${Math.max(0, r.y + r.height / 2 - m.y)}px` : '30%' })
  }
  const last = useRef<string | null>(null)
  const back = (): void => { last.current = v.dom; setV((x) => ({ ...x, dom: null, sel: null, dir: 'out' })) }
  useEffect(() => {
    body.current?.scrollTo({ top: 0 })
    if (v.dom) body.current?.querySelector('.sl-node[aria-pressed=true]')?.scrollIntoView({ block: 'center' })
    else if (last.current) body.current?.querySelector<HTMLElement>(`.sl-dom[data-d=${last.current}]`)?.focus({ preventScroll: true })
  }, [v.dom])

  const hits = !dom && q.trim() ? searchMap(map, q, (c) => t(c.name)) : null
  return (
    <div className="sl-view" onKeyDown={(e) => {
      if (e.key !== 'Escape' || !dom) return
      e.stopPropagation() // 先放下选中，再回全景，最后才轮到关抽屉
      if (v.sel) setV({ ...v, sel: null, dir: '' }); else back()
    }}>
      <div className="sl-tool">
        {dom ? <>
          <button type="button" className="ui-btn ui-btn--ghost" aria-label={t('panels.skill.map.backAria')} onClick={back}><ChevronLeftIcon size={12} />{t('panels.skill.map.back')}</button>
          <span className="sl-crumb"><Dot d={dom.key} />{t(dom.label)}</span><span className="sl-grow" /><span className="sl-dim">{count(dom)}</span>
        </> : <SearchBox value={q} onChange={setQ} placeholder={t('panels.skill.map.search')} />}
      </div>
      <div className="sl-body sl-map" ref={body} style={{ '--ox': v.ox, '--oy': v.oy } as CSSProperties}>
        {hits ? (hits.length
          ? <div className="sl-box">{hits.map((x) => <button type="button" className="sl-row" key={nodeKey(x.sel)} onClick={(e) => enter(x.domain, x.sel, e.currentTarget)}><span className="sl-l1"><Dot d={x.domain} open={x.sel.t === 'repo'} /><b>{x.title}</b><span className="sl-r sl-dim">{x.sel.t === 'scene' ? t('panels.skill.map.sceneIn', { domain: label(x.domain) }) : label(x.domain)}</span></span></button>)}</div>
          : <p className="sl-none">{t('panels.skill.map.noMatch', { q: q.trim() })}</p>)
          : dom ? <Domain key={dom.key} dom={dom} sel={v.sel} all={all} dir={v.dir} onMore={(id) => setAll(toggled(all, id))}
              onPick={(s) => setV({ ...v, sel: sameSel(v.sel, s) ? null : s, dir: '' })}
              onMenu={(e, path) => openMenu(e, skillItems(path, true))} />
            : <Overview map={map} dir={v.dir} count={count} onEnter={(k, el) => enter(k, null, el)} />}
      </div>
      {dom && v.sel && v.sel.t !== 'sub' && <Detail key={nodeKey(v.sel)} lib={lib} map={map} dom={dom} sel={v.sel} cited={cited} setCited={setCited} label={label} onFile={onFile} onHits={onHits} onJump={(k) => enter(k, v.sel)} />}
    </div>
  )
}

function Overview({ map, dir, count, onEnter }: { map: DomainNode[]; dir: string; count: (d: DomainNode) => string; onEnter: (key: string, el: HTMLElement) => void }): JSX.Element {
  const t = useT()
  const root = useRef<HTMLDivElement>(null)
  const lines = useWires(root, (el) => DOMAIN_LINKS.map(([p, q]) => {
    let [a, b] = [p, q].map((k) => at(el.querySelector<HTMLElement>(`.sl-dom[data-d=${k}]`)!, el))
    if (Math.abs(a.x - b.x) < 9) {
      if (a.y > b.y) [a, b] = [b, a]
      return `M${a.x + a.w / 2} ${a.y + a.h + 4}V${b.y - 4}`
    }
    if (a.x > b.x) [a, b] = [b, a]
    return `M${a.x + a.w + 4} ${a.y + a.h / 2}L${b.x - 4} ${b.y + b.h / 2}`
  }), [map])
  return <>
    <div className={`sl-over${dir ? ` is-${dir}` : ''}`} ref={root}>
      <svg aria-hidden="true">{lines.map((d) => <path key={d} d={d} />)}</svg>
      {map.map((d) => (
        <button type="button" className="sl-dom" data-d={d.key} key={d.key} onClick={(e) => onEnter(d.key, e.currentTarget)}>
          <b>{t(d.label)}</b>
          <span className="sl-dots">{d.skills.map((s) => <Dot key={s.path} />)}{d.remotes.map((r) => <Dot key={r.repo} open />)}</span>
          <small>{count(d)}</small>
        </button>
      ))}
    </div>
    <div className="sl-legend"><span><Dot />{t('panels.skill.map.lgHave')}</span><span><Dot open />{t('panels.skill.map.lgCan')}</span><span><i />{t('panels.skill.map.lgLink')}</span></div>
  </>
}

function Domain({ dom, sel, all, dir, onMore, onPick, onMenu }: {
  dom: DomainNode; sel: MapSel | null; all: ReadonlySet<string>; dir: string
  onMore: (sub: string) => void; onPick: (s: MapSel) => void; onMenu: (e: MouseEvent, path: string) => void
}): JSX.Element {
  const t = useT()
  const root = useRef<HTMLDivElement>(null)
  const lit = useMemo(() => litBy(dom, sel), [dom, sel])
  const wires = useWires(root, (el) => {
    const by = new Map<string, HTMLElement>()
    el.querySelectorAll<HTMLElement>('[data-n]').forEach((x) => by.set(x.dataset.n!, x))
    const line = (from?: HTMLElement, to?: HTMLElement): string => {
      if (!from || !to) return ''
      const a = at(from, el), b = at(to, el)
      const x1 = a.x + a.w, y1 = a.y + a.h / 2, y2 = b.y + b.h / 2, c = (x1 + b.x) / 2
      return `${from.classList.contains('is-dim') || to.classList.contains('is-dim') ? '-' : ''}M${x1} ${y1}C${c} ${y1} ${c} ${y2} ${b.x} ${y2}`
    }
    return [
      ...dom.scenes.flatMap((c) => c.subdomainIds.map((s) => line(by.get(`scene:${c.id}`), by.get(`sub:${s}`)))),
      ...dom.subs.flatMap((s) => [...el.querySelectorAll<HTMLElement>(`[data-of="${s.id}"] [data-item]`)].map((k) => line(by.get(`sub:${s.id}`), k)))
    ].filter(Boolean)
  }, [dom, all, lit])

  const node = (s: MapSel, text: string, dim: boolean, extra: { dot?: 'have' | 'can'; of?: string } = {}): JSX.Element => (
    <button type="button" className={`sl-node${dim ? ' is-dim' : ''}${extra.dot === 'can' ? ' is-can' : ''}`} key={nodeKey(s)} data-n={extra.of ? undefined : nodeKey(s)} data-item={extra.of ? nodeKey(s) : undefined}
      aria-pressed={sameSel(sel, s)} onClick={() => onPick(s)} onContextMenu={s.t === 'skill' ? (e) => onMenu(e, s.id) : undefined}>
      {extra.dot && <Dot open={extra.dot === 'can'} />}<span>{text}</span>
    </button>
  )
  const none = (text: string): JSX.Element => <span className="sl-node is-none"><span>{text}</span></span>
  return (
    <div className={`sl-focus${dir ? ` is-${dir}` : ''}`} data-d={dom.key} ref={root}>
      <svg aria-hidden="true">{wires.map((d, i) => <path key={i} className={d[0] === '-' ? 'is-dim' : undefined} d={d.replace(/^-/, '')} />)}</svg>
      <div className="sl-scenes">{dom.scenes.length ? dom.scenes.map((c) => node({ t: 'scene', id: c.id }, t(c.name), !!lit && !lit.scenes.has(c.id))) : none(t('panels.skill.map.noScene'))}</div>
      <div className="sl-bands">
        {dom.subs.map((s) => {
          const items = [
            ...s.skills.map((k) => ({ sel: { t: 'skill', id: k.path } as MapSel, text: k.name.split(':').pop()!, dot: 'have' as const })),
            ...s.remotes.map((r) => ({ sel: { t: 'repo', id: r.repo } as MapSel, text: r.title, dot: 'can' as const }))
          ]
          const whole = all.has(s.id) || items.length <= SHOW + 1 || items.slice(SHOW).some((x) => sameSel(x.sel, sel))
          return (
            <div className="sl-band" key={s.id}>
              {node({ t: 'sub', id: s.id }, t(s.title), !!lit && !lit.subs.has(s.id))}
              <div className="sl-leaves" data-of={s.id}>
                {(whole ? items : items.slice(0, SHOW)).map((x) => node(x.sel, x.text, !!lit && !lit.items.has(x.sel.id), { dot: x.dot, of: s.id }))}
                {!items.length && none(t('panels.skill.scene.none'))}
                {!whole && <button type="button" className="sl-node is-can" onClick={() => onMore(s.id)}><span>{t('panels.skill.map.more', { n: items.length - SHOW })}</span></button>}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Detail({ lib, map, dom, sel, cited, setCited, label, onFile, onHits, onJump }: {
  lib: SkillLib; map: DomainNode[]; dom: DomainNode; sel: MapSel; cited: ReadonlySet<string>; setCited: (s: ReadonlySet<string>) => void
  label: (key: string) => string; onFile: (path: string) => void; onHits: (path: string) => void; onJump: (dom: string) => void
}): JSX.Element | null {
  const t = useT()
  const box = (title: string, meta: string, text: string, more?: JSX.Element): JSX.Element => (
    <section className="sl-detail" aria-label={title} data-testid="map-detail"><div className="sl-hd"><b>{title}</b><span className="sl-dim">{meta}</span></div>{!!text && <p>{text}</p>}{more}</section>
  )
  if (sel.t === 'skill') {
    const s = lib.byPath.get(sel.id) ?? lib.plugins.get(sel.id)
    if (!s) return null
    const plugin = lib.plugins.has(s.path)
    const n = lib.uses(s.name)
    const hits = lib.world.hits.get(s.path) ?? 0
    return box(s.name, [plugin ? t('panels.skill.cf.fromPlugin') : '', n ? t('panels.skill.cf.usedN', { n }) : t('panels.skill.cf.unused')].filter(Boolean).join(' · '), plain(s.description), (
      <div className="sl-ft">
        <button type="button" className="ui-btn ui-btn--sm" onClick={() => onFile(s.path)}>{t('panels.skill.usage.open')}</button>
        {hits > 0 && <button type="button" className="ui-btn ui-btn--sm" onClick={() => onHits(s.path)}>{t('panels.skill.map.fixN', { n: hits })}</button>}
        {!plugin && <label className="sl-auto" data-tip={lib.locked(s.path) ? t('panels.skill.exposeExempt') : t('panels.skill.needNameTip')}>{t('panels.skill.exposeLabel')}<Switch checked={lib.exposed(s.path)} disabled={lib.locked(s.path) || !lib.expo} onChange={(e) => void lib.act.expose(s, e.target.checked ? 'on' : 'off')} /></label>}
      </div>
    ))
  }
  if (sel.t === 'repo') {
    const e = REMOTE_SKILL_CATALOG.find((r) => r.repo === sel.id)
    if (!e) return null
    const lic = licenseOf(e, t)
    const on = cited.has(e.repo)
    const cite = async (): Promise<void> => {
      try { setCited(new Set(await window.api.scenarioPacks.toggleReferencedRemote(e.repo))) } catch { lib.say(t('panels.skill.opFail'), true) }
    }
    return box(e.title, [t('panels.skill.map.stars', { n: starsText(e.stars) }), lic.short].filter(Boolean).join(' · '), '', <>
      <p>{e.repo}<br />{t('panels.skill.map.notYet')} {t('panels.skill.map.snapshot', { date: e.snapshotAt.slice(0, 10) })}{lic.tip && <><br />{lic.tip}</>}{on && <><br />{t('scenarioPacks.remote.refScopeTip')}</>}</p>
      <div className="sl-ft">
        <button type="button" className="ui-btn ui-btn--sm" onClick={() => void copyInstallCommand(e.install, lib.say, t)}>{t('scenarioPacks.remote.copyInstall')}</button>
        <a className="ui-btn ui-btn--sm ui-btn--ghost" href={e.homepage} target="_blank" rel="noopener noreferrer">{t('scenarioPacks.remote.ghLink')}</a>
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" aria-pressed={on} onClick={() => void cite()}>{t('scenarioPacks.remote.reference')}</button>
      </div>
    </>)
  }
  const c = dom.scenes.find((x) => x.id === sel.id)
  if (!c) return null
  const others = domainsOfScene(c).filter((d) => d !== dom.key)
  const n = new Set(map.flatMap((d) => d.subs).filter((x) => c.subdomainIds.includes(x.id)).flatMap((x) => x.skills.map((k) => k.path))).size
  return box(t(c.name), n ? t('panels.skill.map.usable', { n }) : t('panels.skill.map.unusable'), t(c.desc), others.length ? <div className="sl-ft"><span className="sl-dim">{t('panels.skill.map.alsoUses')}</span>{others.map((d) => <button type="button" className="ui-btn ui-btn--sm" key={d} onClick={() => onJump(d)}><Dot d={d} />{label(d)}</button>)}</div> : undefined)
}
