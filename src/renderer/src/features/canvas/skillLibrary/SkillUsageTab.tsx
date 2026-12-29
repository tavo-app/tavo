// 技能库 · 用量（2026-12-21 从 SkillUsageView 改版）：每个 skill 用过几次、最近一次是什么时候、展开看是谁用的。
// 计数来自主进程 skillUsage，「谁用的」来自一键统计；行上的操作走五页共用的右键菜单。
import { useEffect, useMemo, useState, type MouseEvent } from 'react'
import { useStore } from '../../../store'
import { useT } from '../../../i18n.ts'
import { MotionDisclosure } from '../../../ui/motion/MotionDisclosure'
import { Segmented } from '../../../ui/Segmented'
import type { CanvasMenuItem } from '../../../ui/CanvasContextMenu'
import { barPercent, buildUsageRows, defaultUsageProject, pickTable, relativeTime, type UsageRow, type UsageScope } from '../skillUsageModel'
import { mergeWhoTable, whoLines } from '../skillWhoModel'
import { SkillWhoList } from '../SkillWhoList'
import { Chev } from './bits'
import type { SkillLib } from './useSkillLibrary.ts'

const skillsDir = (project: string): string => `${project.replace(/\/+$/, '')}/.claude/skills`

export function SkillUsageTab({ lib, openMenu, skillItems }: {
  lib: SkillLib
  openMenu: (e: MouseEvent, items: CanvasMenuItem[]) => void
  skillItems: (path: string) => CanvasMenuItem[]
}): JSX.Element {
  const t = useT()
  const projects = useStore((s) => s.projects)
  const { data, error, retry, clear } = lib.usage
  const { who, scanning, scan, reset } = lib.who
  const [openRow, setOpenRow] = useState<string | null>(null)
  const [scope, setScope] = useState<UsageScope>('global')
  const [projId, setProjId] = useState<string | null>(null)
  const [neverOpen, setNeverOpen] = useState(false)
  const [clearAsk, setClearAsk] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(id) }, [])

  const effProj = projId && projects.some((p) => p.id === projId) ? projId : data ? defaultUsageProject(projects, lib.project?.id ?? null, data) : null
  const view = useMemo(() => {
    if (!data || !lib.snap) return null
    const cur = projects.find((p) => p.id === effProj)
    const sc = scope === 'project'
      ? { projectDir: cur?.path ? skillsDir(cur.path) : null, otherProjectDirs: projects.filter((p) => p.id !== effProj).map((p) => skillsDir(p.path)) }
      : undefined
    return buildUsageRows(mergeWhoTable(pickTable(data, scope, effProj), who, scope, effProj), lib.all, lib.exposed, sc)
  }, [data, who, lib.snap, lib.all, lib.exposed, scope, effProj, projects])

  const runScan = async (): Promise<void> => {
    const d = await scan()
    setNow(Date.now())
    if (!d) lib.say(t('panels.skill.usage.scanFailed'), true)
    else if (d.failed) lib.say(t('panels.skill.usage.scanPartial', { n: d.failed }), true)
  }
  const timeText = (at: number): string => {
    const r = relativeTime(at, now)
    return r.unit === 'now' ? t('panels.skill.usage.timeNow') : r.unit === 'min' ? t('panels.skill.usage.timeMin', { n: r.n }) : r.unit === 'hour' ? t('panels.skill.usage.timeHour', { n: r.n }) : t('panels.skill.usage.timeDay', { n: r.n })
  }
  const rowMenu = (row: UsageRow): CanvasMenuItem[] => {
    if (!row.path) return [{ label: t('panels.skill.usage.open'), desc: t('panels.skill.usage.noFile'), disabled: true, onClick: () => undefined }]
    const items = skillItems(row.path)
    // 同名的有几份时说清楚操作的是哪一份
    return row.dupPaths.length > 1 ? [{ ...items[0], desc: t('panels.skill.usage.dupTip', { n: row.dupPaths.length, path: row.path }) }, ...items.slice(1)] : items
  }

  const max = view?.rows[0]?.n ?? 1
  const row = (r: UsageRow, i: number): JSX.Element => {
    const lines = whoLines(who, r.name, scope, effProj)
    const open = openRow === r.name && lines.length > 0
    const inner = <>
      <span className="sl-l1">
        <b>{r.name}</b>
        {r.disabled && <span className="ui-chip" data-tip={t('panels.skill.usage.disTip')}>{t('panels.skill.disabledTag')}</span>}
        {!r.exposed && <span className="ui-chip" data-tip={t('panels.skill.needNameTip')}>{t('panels.skill.needNameTag')}</span>}
        <span className="sl-r"><span className="sl-num" data-tip={r.approx ? t('panels.skill.usage.approxTip') : undefined}>{r.approx > 0 && '≈'}{r.n}</span>{lines.length > 0 ? <Chev /> : <span className="sl-chev" />}</span>
      </span>
      <span className="sl-meter"><b style={{ width: `${barPercent(r.n, max)}%` }} /></span>
      <span className="sl-l2">{t('panels.skill.usage.lastUsed', { time: timeText(r.last) })}</span>
    </>
    return (
      <div key={r.name} className={`sl-item${r.disabled ? ' is-off' : ''}`} data-skill={r.name} role="listitem" onContextMenu={(e) => openMenu(e, rowMenu(r))}>
        {lines.length > 0
          ? <button type="button" className="sl-row" aria-expanded={open} aria-controls={`sl-who-${i}`} onClick={() => setOpenRow(open ? null : r.name)}>{inner}</button>
          : <div className="sl-row" tabIndex={0}>{inner}</div>}
        <MotionDisclosure open={open} id={`sl-who-${i}`}>{() => <div className="sl-fold"><SkillWhoList lines={lines} chats={who?.chats ?? {}} timeText={timeText} /></div>}</MotionDisclosure>
      </div>
    )
  }

  return (
    <div className="sl-view">
      <div className="sl-tool">
        <Segmented label={t('panels.skill.usage.scopeAria')} value={scope} onPick={setScope} options={[{ value: 'global', label: t('panels.skill.usage.scopeGlobal') }, { value: 'project', label: t('panels.skill.usage.scopeProject') }]} />
        {scope === 'project'
          ? <select className="ui-input sl-grow" aria-label={t('panels.skill.usage.projectAria')} value={effProj ?? ''} onChange={(e) => setProjId(e.target.value)}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          : <span className="sl-grow" />}
        <button type="button" className="ui-btn" disabled={scanning} aria-busy={scanning} data-tip={t('panels.skill.usage.scanTip')} onClick={() => void runScan()}>{scanning ? t('panels.skill.usage.scanning') : t('panels.skill.usage.scan')}</button>
      </div>
      <div className="sl-body">
        {error ? (
          <div className="sl-box sl-empty"><span>{t('panels.skill.usage.loadFailed')}</span><button type="button" className="ui-btn ui-btn--sm" onClick={() => { retry(); void lib.reload() }}>{t('panels.skill.usage.retry')}</button></div>
        ) : !view ? <p className="sl-none">{t('panels.skill.usage.loading')}</p> : <>
          {view.rows.length === 0
            ? <p className="sl-none"><b>{scope === 'project' ? t('panels.skill.usage.emptyProject') : t('panels.skill.usage.emptyTitle')}</b><br />{t('panels.skill.usage.emptyDesc')}</p>
            : <section className="sl-grp">
                <h3 className="sl-gh"><span className="sl-gh-name">{t('panels.skill.usage.usedN', { n: view.kinds })}</span><i>{t('panels.skill.usage.totalN', { n: view.total })}</i></h3>
                <div className="sl-box" role="list">{view.rows.map(row)}</div>
              </section>}
          {view.never.length > 0 && (
            <section className="sl-grp">
              <button type="button" className="sl-gh" aria-expanded={neverOpen} aria-controls="sl-never" onClick={() => setNeverOpen(!neverOpen)}><Chev /><span className="sl-gh-name">{t('panels.skill.usage.neverUsed')}</span><i>{view.never.length}</i></button>
              <MotionDisclosure open={neverOpen} id="sl-never" className="sl-bleed">{() => (
                <div className="sl-box sl-chips">{view.never.map((n) => {
                  const s = lib.all.find((x) => x.name === n)
                  return <span key={n} className="ui-chip" onContextMenu={s && ((e) => openMenu(e, skillItems(s.path)))}>{n}</span>
                })}</div>
              )}</MotionDisclosure>
            </section>
          )}
        </>}
      </div>
      {data && (
        <div className="sl-foot">
          {clearAsk ? <>
            <span className="sl-grow">{t('panels.skill.usage.clearSure')}</span>
            <button type="button" className="ui-btn ui-btn--sm ui-btn--danger-solid" onClick={() => { void clear(); reset(); setClearAsk(false) }}>{t('panels.skill.usage.clearYes')}</button>
            <button type="button" className="ui-btn ui-btn--sm" autoFocus onClick={() => setClearAsk(false)}>{t('panels.skill.usage.no')}</button>
          </> : <>
            <span className="sl-grow">{who?.scannedAt ? t('panels.skill.usage.scannedAt', { time: timeText(who.scannedAt) }) : t('panels.skill.usage.since', { date: new Date(data.since).toLocaleDateString() })}</span>
            <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={() => setClearAsk(true)}>{t('panels.skill.usage.clear')}</button>
          </>}
        </div>
      )}
    </div>
  )
}
