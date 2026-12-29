// 技能库 · 列表：自己的分类 + 自动分组（2026-12-21）。分组规则在 skillGroups.ts；动作与菜单由面板给。
import { useMemo, useRef, useState, type MouseEvent } from 'react'
import { useT } from '../../../i18n.ts'
import { MotionDisclosure } from '../../../ui/motion/MotionDisclosure'
import { Switch } from '../../../ui/Switch'
import type { CanvasMenuItem } from '../../../ui/CanvasContextMenu'
import { MoreIcon, PlusIcon } from '../../../ui/Icons'
import { FileTree } from '../../files/FileTree'
import type { useOpenInCanvas } from '../useOpenInCanvas'
import { rankSkills } from '../skillSearch'
import { Chev, NameForm, PickRow, plain, SearchBox, Signal, toggled } from './bits'
import { planSkillGroups, type LibSkill, type SkillGroup } from './skillGroups.ts'
import type { SkillLib } from './useSkillLibrary.ts'

/** 正在新建（assign = 建好后把谁放进去）/ 正在改名 */
export type CatEdit = { mode: 'new'; assign?: string } | { mode: 'rename'; name: string } | null

export function SkillListTab({ lib, edit, setEdit, openMenu, skillItems, onFile, onHits, startFileDrag }: {
  lib: SkillLib
  edit: CatEdit
  setEdit: (e: CatEdit) => void
  openMenu: (e: MouseEvent, items: CanvasMenuItem[]) => void
  skillItems: (s: LibSkill) => CanvasMenuItem[]
  onFile: (file: string) => void
  onHits: (path: string) => void
  startFileDrag: ReturnType<typeof useOpenInCanvas>['startFileDrag']
}): JSX.Element {
  const t = useT()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set())
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const [pick, setPick] = useState<{ cat: string; set: ReadonlySet<string> } | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const projectSec = lib.sections.find((s) => s.scope === 'project') ?? null
  const globalSec = lib.sections.find((s) => s.scope === 'global') ?? null
  const searching = !!q.trim()

  const groups = useMemo(
    () => planSkillGroups({ skills: lib.skills, categoryNames: lib.categories, projectDir: projectSec?.path ?? null, exposed: lib.exposed, uses: lib.uses, query: q }),
    [lib.skills, lib.categories, lib.exposed, lib.uses, projectSec?.path, q]
  )
  const autoName = { project: projectSec?.label ?? '', recent: t('panels.skill.lib.recent'), rest: t('panels.skill.lib.rest'), named: t('panels.skill.needNameTag') }
  const top = (): void => { body.current?.scrollTo({ top: 0 }) }
  const startNew = (): void => { setAsking(null); setQ(''); setEdit({ mode: 'new' }); top() }
  const startPick = (cat: string): void => { setAsking(null); setEdit(null); setQ(''); setPick({ cat, set: new Set() }); top() }

  const submitName = async (name: string): Promise<void> => {
    // 和自动分组同名的话两组长得一样，分不清哪个是自己的
    if (Object.values(autoName).includes(name)) return lib.say(t('errCore.skillLib.catReserved', { name }), true)
    if (edit?.mode === 'rename') { if (name === edit.name || await lib.act.renameCategory(edit.name, name)) setEdit(null); return }
    if (!await lib.act.addCategory(name)) return
    if (edit?.assign) await lib.act.assign(edit.assign, name)
    setEdit(null)
  }

  const pasteItems = (): CanvasMenuItem[] => {
    const none = { label: t('panels.skill.paste'), hint: t('panels.skill.nothingCopied'), disabled: true, onClick: () => undefined }
    if (!lib.clip) return [none]
    // 两处都能放时把落点写清楚：「粘到当前目录」在两段并存时不是一个明确的说法
    return lib.sections.map((s) => ({ label: t('panels.skill.pasteNamed', { name: lib.clip!.name }), hint: t('panels.skill.copyTo', { tag: s.tag, label: s.label }), testId: `paste-${s.scope}`, onClick: () => void lib.act.paste(s.path) }))
  }
  const blankMenu = (): CanvasMenuItem[] => [
    { label: t('panels.skill.lib.newCat'), testId: 'cat-new', onClick: startNew },
    ...pasteItems(),
    { sep: true, label: '', onClick: () => undefined },
    { label: t('panels.skill.lib.foldAll'), onClick: () => setShut(new Set(groups.map((g) => g.key))) },
    { label: t('panels.skill.lib.unfoldAll'), onClick: () => setShut(new Set()) }
  ]
  const catMenu = (g: SkillGroup): CanvasMenuItem[] => [
    { label: t('panels.skill.lib.addSkill'), testId: 'cat-add', onClick: () => startPick(g.own!) },
    { label: t('panels.skill.lib.rename'), testId: 'cat-rename', onClick: () => { setAsking(null); setEdit({ mode: 'rename', name: g.own! }) } },
    { label: shut.has(g.key) ? t('panels.skill.lib.unfold') : t('panels.skill.lib.fold'), onClick: () => setShut((s) => toggled(s, g.key)) },
    { sep: true, label: '', onClick: () => undefined },
    { label: t('panels.skill.lib.catDelete'), hint: t('panels.skill.lib.catDeleteHint'), danger: true, testId: 'cat-delete', onClick: () => { setEdit(null); setAsking(g.own) } }
  ]

  const row = (s: LibSkill): JSX.Element => {
    const isOpen = open === s.path
    const hits = lib.world.hits.get(s.path) ?? 0
    return (
      <div className={`sl-item${s.disabled ? ' is-off' : ''}${drag === s.path ? ' is-drag' : ''}`} key={s.path} data-skill={s.name} onContextMenu={(e) => openMenu(e, skillItems(s))}>
        {/* 拖的是这一行，不是整块：展开后里面挂着文件树，那棵树自己也要拖（拖文件到画布） */}
        <button type="button" className="sl-row" aria-expanded={isOpen} aria-controls={`sl-body-${encodeURIComponent(s.path)}`} draggable
          onDragStart={(e) => { setDrag(s.path); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', s.path) }}
          onDragEnd={() => { setDrag(null); setOver(null) }}
          onClick={() => setOpen(isOpen ? null : s.path)}>
          <span className="sl-l1">
            <b>{s.name}</b>
            {s.dir === projectSec?.path && !!s.category && <span className="ui-chip">{t('panels.skill.tagProject')}</span>}
            {s.disabled && <span className="ui-chip" data-tip={t('panels.skill.usage.disTip')}>{t('panels.skill.disabledTag')}</span>}
            {!lib.exposed(s.path) && <span className="ui-chip" data-tip={t('panels.skill.needNameTip')}>{t('panels.skill.needNameTag')}</span>}
            <span className="sl-r">{hits > 0 && <span className="sl-hit-room" />}<Chev /></span>
          </span>
          <span className="sl-l2">{plain(s.description)}</span>
        </button>
        {hits > 0 && (
          <button type="button" className="sl-hit" data-tip={t('panels.skill.lib.hitTip', { n: hits })} aria-label={t('panels.skill.lib.hitAria', { name: s.name, n: hits })} onClick={() => onHits(s.path)}>
            <Signal level="high" />{hits}
          </button>
        )}
        <MotionDisclosure open={isOpen} id={`sl-body-${encodeURIComponent(s.path)}`}>{() => (
          <div className="sl-fold">
            <label className="sl-move">{t('panels.skill.lib.category')}
              <select className="ui-input" value={s.category ?? ''} onChange={(e) => void lib.act.assign(s.path, e.target.value || null)}>
                <option value="">{t('panels.skill.lib.noCat')}</option>
                {lib.categories.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            {!!s.description && <p>{plain(s.description)}</p>}
            <div className="sl-sub sl-tree"
              onMouseDown={(e) => {
                // 拖文件到画布上编辑；没拖动、只是点了一下就进灯箱。目录行不给拖
                if ((e.target as HTMLElement).closest('input')) return
                const it = (e.target as HTMLElement).closest('.tree-item') as HTMLElement | null
                const fp = it?.dataset.path
                if (fp && !it?.dataset.dir) startFileDrag(fp, e, () => onFile(fp))
              }}>
              <FileTree key={s.path} rootPath={s.path} refreshKey={0} viewOnly />
            </div>
          </div>
        )}</MotionDisclosure>
      </div>
    )
  }

  const section = (g: SkillGroup): JSX.Element => {
    const isOpen = searching || !shut.has(g.key)
    const name = g.own ?? autoName[g.auto!]
    return (
      <section className={`sl-grp${over === g.key ? ' is-over' : ''}`} key={g.key} data-group={g.own ?? g.auto}
        onDragOver={(e) => { if (!drag) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(g.key) }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((k) => (k === g.key ? null : k)) }}
        onDrop={(e) => {
          if (!drag) return
          e.preventDefault(); setOver(null); setDrag(null)
          if ((lib.byPath.get(drag)?.category ?? null) !== g.own) void lib.act.assign(drag, g.own)
        }}>
        {edit?.mode === 'rename' && edit.name === g.own
          ? <NameForm initial={g.own} label={t('panels.skill.lib.catName')} ok={t('panels.skill.lib.renamed')} onSubmit={(v) => void submitName(v)} onCancel={() => setEdit(null)} />
          : (
            <div className="sl-ghr" onContextMenu={g.own === null ? undefined : (e) => openMenu(e, catMenu(g))}>
              <button type="button" className="sl-gh" aria-expanded={isOpen} data-tip={g.auto === 'project' ? projectSec?.path : undefined} onClick={() => setShut((s) => toggled(s, g.key))}>
                <Chev /><span className="sl-gh-name">{name}</span>{g.auto === 'project' && <span className="ui-chip">{t('panels.skill.tagProject')}</span>}<i>{g.skills.length}</i>
              </button>
              {g.own !== null && <>
                <button type="button" className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--sm" aria-label={t('panels.skill.lib.addTo', { name })} data-tip={t('panels.skill.lib.addSkill')} onClick={() => startPick(g.own!)}><PlusIcon size={12} /></button>
                <button type="button" className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--sm" aria-label={t('panels.skill.lib.moreOf', { name })} data-tip={t('panels.skill.lib.more')} onClick={(e) => openMenu(e, catMenu(g))}><MoreIcon size={12} /></button>
              </>}
            </div>
          )}
        {asking !== null && asking === g.own && (
          <div className="sl-box sl-ask-row" role="group">
            <span>{t('panels.skill.lib.catDeleteSure')}</span>
            <button type="button" className="ui-btn ui-btn--sm ui-btn--danger-solid" onClick={() => { setAsking(null); void lib.act.removeCategory(g.own!) }}>{t('panels.skill.usage.delYes')}</button>
            <button type="button" className="ui-btn ui-btn--sm" autoFocus onClick={() => setAsking(null)}>{t('panels.skill.usage.no')}</button>
          </div>
        )}
        <MotionDisclosure open={isOpen} id={`sl-grp-${encodeURIComponent(g.key)}`} className="sl-bleed">{() =>
          g.skills.length
            ? <div className="sl-box">{g.skills.map(row)}</div>
            : <div className="sl-box sl-empty"><span>{t('panels.skill.lib.dropHere')}</span><button type="button" className="ui-btn ui-btn--sm" onClick={() => startPick(g.own!)}>{t('panels.skill.lib.pickSome')}</button></div>
        }</MotionDisclosure>
      </section>
    )
  }

  if (pick) {
    const list = rankSkills([...lib.skills].filter((s) => s.category !== pick.cat).sort((a, b) => lib.uses(b.name) - lib.uses(a.name) || a.name.localeCompare(b.name)), q)
    const done = (): void => { setPick(null); setQ(''); top() }
    return (
      <div className="sl-view" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); done() } }}>
        <div className="sl-tool"><SearchBox value={q} onChange={setQ} placeholder={t('panels.skill.lib.search')} /></div>
        <div className="sl-body" ref={body}>
          <section className="sl-grp">
            <h3 className="sl-gh">{t('panels.skill.lib.pickTitle', { name: pick.cat })}</h3>
            <div className="sl-box">
              {list.map((s) => <PickRow key={s.path} name={s.name} desc={s.description} note={s.category ? t('panels.skill.lib.nowIn', { name: s.category }) : undefined} checked={pick.set.has(s.path)} onToggle={() => setPick({ ...pick, set: toggled(pick.set, s.path) })} />)}
              {!list.length && <div className="sl-empty">{t('panels.skill.lib.noMatch', { q: q.trim() })}</div>}
            </div>
          </section>
        </div>
        <div className="sl-foot">
          <span className="sl-grow">{pick.set.size ? t('panels.skill.lib.pickedN', { n: pick.set.size }) : t('panels.skill.lib.pickedNone')}</span>
          <button type="button" className="ui-btn ui-btn--ghost" onClick={done}>{t('panels.skill.usage.no')}</button>
          <button type="button" className="ui-btn ui-btn--primary" disabled={!pick.set.size} onClick={() => { void lib.act.assign([...pick.set], pick.cat); done() }}>{t('panels.skill.lib.putInOk')}</button>
        </div>
      </div>
    )
  }

  const dirInfo = lib.snap?.dirs.find((d) => d.path === globalSec?.path)
  const badDir = dirInfo && !dirInfo.ok && !dirInfo.missing ? dirInfo : null
  const nothing = !groups.some((g) => g.skills.length)
  return (
    <div className="sl-view">
      <div className="sl-tool">
        <SearchBox value={q} onChange={setQ} placeholder={t('panels.skill.lib.search')} />
        <button type="button" className="ui-btn" data-testid="skill-new-cat" onClick={startNew}>{t('panels.skill.lib.newCat')}</button>
      </div>
      <div className="sl-body" ref={body} onContextMenu={(e) => openMenu(e, blankMenu())}>
        {!searching && (
          <label className="sl-box sl-set" data-tip={t('panels.skill.exposeTip')}>
            <b>{t('panels.skill.exposeLabel')}</b><span className="sl-dim sl-grow">{t('panels.skill.lib.exposeSub')}</span>
            <Switch checked={lib.expo?.exposeByDefault !== false} disabled={!lib.expo} aria-label={t('panels.skill.exposeTitle')} onChange={(e) => void lib.act.exposeAll(e.target.checked)} />
          </label>
        )}
        {!!lib.clip && (
          <div className="sl-box sl-set"><span className="sl-grow">{t('panels.skill.lib.copied', { name: lib.clip.name })}</span>
            <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={() => lib.setClip(null)}>{t('panels.skill.clearClip')}</button></div>
        )}
        {edit?.mode === 'new' && <NameForm label={t('panels.skill.lib.catName')} ok={t('panels.skill.lib.created')} onSubmit={(v) => void submitName(v)} onCancel={() => setEdit(null)} />}
        {badDir && <div className="sl-box sl-note" role="alert"><b>{t('panels.skill.noticeReadFailTitle')}</b><span>{badDir.error}</span><span className="sl-dim">{badDir.path}</span></div>}
        {groups.map(section)}
        {nothing && !badDir && <p className="sl-none">{searching ? t('panels.skill.lib.noMatch', { q: q.trim() }) : <>{t('panels.skill.emptyDir')}<br />{globalSec?.path}</>}</p>}
      </div>
    </div>
  )
}
