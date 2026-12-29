// 技能库 · 场景（2026-12-21 从 ScenarioBrowseView 改版）：想做一件事，手上有哪些 skill 能用。
// 分组与「场景 → 子域 → skill」的展开来自 shared/scenarioTaxonomy.ts + scenarioPacks:listDefault，这里只管显示。
import { useCallback, useEffect, useMemo, useState, type MouseEvent } from 'react'
import { useT } from '../../../i18n.ts'
import type { I18nKey } from '../../../../../shared/i18n/index.ts'
import { PHASES, SCENARIOS, type ScenarioPack } from '../../../../../shared/scenarioTaxonomy'
import { REMOTE_SKILL_CATALOG, type RemoteCatalogEntry } from '../../../../../shared/remoteSkillCatalog.ts'
import { skillDirName } from '../../../../../shared/skillExposure'
import type { CanvasMenuItem } from '../../../ui/CanvasContextMenu'
import { MotionDisclosure } from '../../../ui/motion/MotionDisclosure'
import { Switch } from '../../../ui/Switch'
import { PlusIcon } from '../../../ui/Icons'
import { copyInstallCommand } from '../copyInstall.ts'
import { ScenarioIcon } from '../scenarioIcon'
import { licenseOf, PickRow, plain, SearchBox, starsText, toggled } from './bits'
import type { SkillLib } from './useSkillLibrary.ts'

/** 一个场景最多列几条 GitHub 候选，再多去地图看 */
const REMOTE_ROWS = 4

export function SkillSceneTab({ lib, openMenu, skillItems, onFile }: {
  lib: SkillLib
  openMenu: (e: MouseEvent, items: CanvasMenuItem[]) => void
  skillItems: (path: string) => CanvasMenuItem[]
  onFile: (skillPath: string) => void
}): JSX.Element {
  const t = useT()
  const [packs, setPacks] = useState<{ base: ScenarioPack[]; own: ScenarioPack[] } | null>(null)
  const [bad, setBad] = useState(false)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const [make, setMake] = useState<{ name: string; set: ReadonlySet<string>; q: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    try {
      const [base, own] = await Promise.all([window.api.scenarioPacks.listDefault(), window.api.scenarioPacks.listCustom()])
      setPacks({ base, own }); setBad(false)
    } catch { setBad(true) }
  }, [])
  // 删了 / 粘贴了 skill 之后场景里的数也要跟着变
  useEffect(() => { void load() }, [load, lib.snap])

  // 默认包存的是词典键，自己建的存的是原文；查不到的键原样返回，所以走同一个口子
  const text = (s: string): string => t(s as I18nKey)
  const groups = useMemo(() => {
    if (!packs) return []
    const by = new Map(packs.base.map((p) => [p.id, p]))
    const k = q.trim().toLowerCase()
    const hit = (p: ScenarioPack): boolean => !k || `${text(p.name)} ${text(p.desc)}`.toLowerCase().includes(k)
    return [
      { key: 'own', title: t('panels.skill.scene.mine'), list: [...packs.own].reverse().filter(hit) },
      ...PHASES.map(([label, ids]) => ({ key: label as string, title: t(label).split(' · ')[0], list: ids.map((id) => by.get(id)).filter((p): p is ScenarioPack => !!p).filter(hit) }))
    ].filter((g) => g.list.length)
  }, [packs, q, t]) // eslint-disable-line react-hooks/exhaustive-deps

  const create = async (): Promise<void> => {
    if (!make || !make.name.trim() || !make.set.size || busy) return
    setBusy(true)
    try {
      const r = await window.api.scenarioPacks.create({ name: make.name.trim(), skillPaths: [...make.set] })
      if (!r.ok) return lib.say(r.error || t('panels.skill.opFail'), true)
      setPacks((p) => p && { ...p, own: [...p.own, r.pack] })
      setMake(null); setQ(''); setOpen(r.pack.id)
      lib.say(t('scenarioPacks.created', { name: r.pack.name }))
    } catch { lib.say(t('panels.skill.opFail'), true) } finally { setBusy(false) }
  }
  const remove = async (p: ScenarioPack): Promise<void> => {
    if (busy) return
    setBusy(true); setAsking(null)
    try {
      const own = await window.api.scenarioPacks.delete(p.id)
      setPacks((x) => x && { ...x, own })
      lib.say(t('scenarioPacks.deleted', { name: p.name }))
    } catch { lib.say(t('panels.skill.opFail'), true) } finally { setBusy(false) }
  }

  const remoteFor = (p: ScenarioPack): RemoteCatalogEntry[] => {
    const subs = p.source === 'default' ? SCENARIOS.find((s) => s.id === p.id)?.subdomainIds ?? [] : []
    return REMOTE_SKILL_CATALOG.filter((e) => subs.includes(e.subdomainId)).sort((a, b) => b.stars - a.stars)
  }
  const localRow = (path: string): JSX.Element => {
    const s = lib.byPath.get(path)
    const name = s?.name ?? (skillDirName(path) || path)
    return (
      <div className={`sl-fl${s?.disabled ? ' is-off' : ''}`} key={path} data-skill={name} onContextMenu={(e) => openMenu(e, skillItems(path))}>
        <button type="button" className="sl-open" data-tip={t('panels.skill.usage.open')} disabled={!s} onClick={() => onFile(path)}><b>{name}</b>{!!s?.description && <span className="sl-l2">{plain(s.description)}</span>}</button>
        {s?.disabled
          ? <span className="ui-chip" data-tip={t('panels.skill.usage.disTip')}>{t('panels.skill.disabledTag')}</span>
          : s && <span data-tip={lib.locked(path) ? t('panels.skill.exposeExempt') : t('panels.skill.exposeLabel')}><Switch checked={lib.exposed(path)} disabled={lib.locked(path) || !lib.expo} aria-label={t('panels.skill.scene.autoAria', { name })} onChange={(e) => void lib.act.expose(s, e.target.checked ? 'on' : 'off')} /></span>}
      </div>
    )
  }
  const remoteRow = (e: RemoteCatalogEntry): JSX.Element => {
    const lic = licenseOf(e, t)
    return (
      <div className="sl-fl" key={e.repo} data-repo={e.repo}>
        <span className="sl-grow"><b>{e.title}</b><span className="sl-l2">{e.repo}</span>
          <span className="sl-meta">{t('panels.skill.map.stars', { n: starsText(e.stars) })}{!!lic.short && <span className={`ui-chip${lic.warn ? ' ui-chip--warn' : ''}`} data-tip={lic.tip}>{lic.short}</span>}</span></span>
        <button type="button" className="ui-btn ui-btn--sm" onClick={() => void copyInstallCommand(e.install, lib.say, t)}>{t('panels.skill.scene.copyShort')}</button>
        <a className="ui-btn ui-btn--sm ui-btn--ghost" href={e.homepage} target="_blank" rel="noopener noreferrer">{t('scenarioPacks.remote.ghLink')}</a>
      </div>
    )
  }
  const detail = (p: ScenarioPack): JSX.Element => {
    if (p.skillPaths.length) return <div className="sl-sub">{p.skillPaths.map(localRow)}</div>
    const remote = remoteFor(p)
    if (!remote.length) return <p>{t('panels.skill.scene.noneAnywhere')}</p>
    return <>
      <p>{t('panels.skill.scene.noneLocal')}</p>
      <div className="sl-sub">{remote.slice(0, REMOTE_ROWS).map(remoteRow)}</div>
      <p className="sl-dim">{[remote.length > REMOTE_ROWS ? t('panels.skill.scene.moreInMap', { n: remote.length - REMOTE_ROWS }) : '', t('panels.skill.map.snapshot', { date: remote[0].snapshotAt.slice(0, 10) })].filter(Boolean).join(' ')}</p>
    </>
  }
  const packRow = (p: ScenarioPack): JSX.Element => {
    const isOpen = open === p.id
    const n = p.skillPaths.length
    const own = p.source === 'custom'
    return (
      <div className="sl-item" key={p.id} data-scene={p.id} onContextMenu={own ? (e) => openMenu(e, [{ label: t('scenarioPacks.delete'), danger: true, testId: 'pack-delete', onClick: () => { setOpen(p.id); setAsking(p.id) } }]) : undefined}>
        <button type="button" className={`sl-row sl-scene${n ? '' : ' is-zero'}`} aria-expanded={isOpen} aria-controls={`sl-scene-${p.id}`} onClick={() => { setOpen(isOpen ? null : p.id); setAsking(null) }}>
          <span className="sl-ico"><ScenarioIcon id={p.icon} size={16} /></span>
          <span className="sl-grow"><b>{text(p.name)}</b>{!!p.desc && <span className="sl-l2">{text(p.desc)}</span>}</span>
          <span className="sl-dim">{n ? t('panels.skill.scene.n', { n }) : t('panels.skill.scene.none')}</span>
        </button>
        <MotionDisclosure open={isOpen} id={`sl-scene-${p.id}`}>{() => (
          <div className="sl-fold">
            {detail(p)}
            {own && (asking === p.id
              ? <div className="sl-ft" role="group"><span className="sl-grow">{t('scenarioPacks.deleteSure', { name: p.name })}</span><button type="button" className="ui-btn ui-btn--sm ui-btn--danger-solid" disabled={busy} onClick={() => void remove(p)}>{t('scenarioPacks.deleteYes')}</button><button type="button" className="ui-btn ui-btn--sm" autoFocus onClick={() => setAsking(null)}>{t('panels.skill.usage.no')}</button></div>
              : <div className="sl-ft"><button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={() => setAsking(p.id)}>{t('scenarioPacks.delete')}</button></div>)}
          </div>
        )}</MotionDisclosure>
      </div>
    )
  }

  if (make) {
    const k = make.q.trim().toLowerCase()
    const list = [...lib.all].filter((s) => !k || `${s.name} ${s.description}`.toLowerCase().includes(k)).sort((a, b) => lib.uses(b.name) - lib.uses(a.name) || a.name.localeCompare(b.name))
    return (
      <div className="sl-view" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setMake(null) } }}>
        <div className="sl-tool"><input className="ui-input" autoFocus maxLength={40} value={make.name} aria-label={t('panels.skill.scene.packName')} placeholder={t('scenarioPacks.composerNamePlaceholder')} onChange={(e) => setMake({ ...make, name: e.target.value })} /></div>
        <div className="sl-body">
          <SearchBox value={make.q} onChange={(v) => setMake({ ...make, q: v })} placeholder={t('panels.skill.lib.search')} />
          <section className="sl-grp"><h3 className="sl-gh">{t('panels.skill.scene.pickTitle')}</h3>
            <div className="sl-box">{list.map((s) => <PickRow key={s.path} name={s.name} desc={s.description} checked={make.set.has(s.path)} onToggle={() => setMake({ ...make, set: toggled(make.set, s.path) })} />)}{!list.length && <div className="sl-empty">{t('panels.skill.lib.noMatch', { q: make.q.trim() })}</div>}</div></section>
        </div>
        <div className="sl-foot"><span className="sl-grow">{make.set.size ? t('panels.skill.lib.pickedN', { n: make.set.size }) : t('panels.skill.lib.pickedNone')}</span>
          <button type="button" className="ui-btn ui-btn--ghost" onClick={() => setMake(null)}>{t('panels.skill.usage.no')}</button>
          <button type="button" className="ui-btn ui-btn--primary" disabled={!make.name.trim() || !make.set.size || busy} onClick={() => void create()}>{t('panels.skill.lib.created')}</button></div>
      </div>
    )
  }
  return (
    <div className="sl-view">
      <div className="sl-tool"><SearchBox value={q} onChange={setQ} placeholder={t('panels.skill.scene.search')} />
        <button type="button" className="ui-btn ui-btn--icon" aria-label={t('scenarioPacks.composerTitle')} data-tip={t('scenarioPacks.composerTitle')} onClick={() => setMake({ name: '', set: new Set(), q: '' })}><PlusIcon size={14} /></button></div>
      <div className="sl-body">
        {bad ? <div className="sl-box sl-empty"><span>{t('scenarioPacks.loadFailed')}</span><button type="button" className="ui-btn ui-btn--sm" onClick={() => void load()}>{t('scenarioPacks.retry')}</button></div>
          : !packs ? <p className="sl-none">{t('panels.skill.loading')}</p>
            : groups.length ? groups.map((g) => <section className="sl-grp" key={g.key}><h3 className="sl-gh">{g.title}</h3><div className="sl-box">{g.list.map(packRow)}</div></section>)
              : <p className="sl-none">{t('panels.skill.scene.noMatch', { q: q.trim() })}</p>}
      </div>
    </div>
  )
}
