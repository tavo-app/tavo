// 技能库 · 冲突（2026-12-21）：哪几个 skill 说着同一件事、怎么处理。估算在 shared/skillConflict.ts，处理与撤销在主进程。
// 三种处理都能撤销：只留这个 = 另一个改成点名才用；让 AI 改 = 往描述末尾各加一句分工；不用管 = 不再提醒这一对。
import { useEffect, useMemo, useState, useSyncExternalStore, type MouseEvent, type RefObject } from 'react'
import { useT } from '../../../i18n.ts'
import type { I18nKey } from '../../../../../shared/i18n/index.ts'
import { agentDisplayName } from '../../../../../shared/agentDisplayName'
import { CONFLICT_AGENTS, type ConflictAction, type ConflictAgent, type ConflictRecord, type ConflictSplit } from '../../../../../shared/skillConflictTypes.ts'
import { guessSkill, ownTerms, pairKey, type ConflictLevel, type SkillPair, type SkillTerm } from '../../../../../shared/skillConflict.ts'
import { skillDirName } from '../../../../../shared/skillExposure'
import type { CanvasMenuItem } from '../../../ui/CanvasContextMenu'
import { MotionDisclosure } from '../../../ui/motion/MotionDisclosure'
import { DUR_MED_MS } from '../../../ui/motion/durations.ts'
import { Segmented } from '../../../ui/Segmented'
import { CloseIcon } from '../../../ui/Icons'
import { Chev, Signal, Spin } from './bits'
import { alsoGone, verdictOf } from './conflictWorld.ts'
import { createConflictRun } from './conflictRun.ts'
import type { SkillLib } from './useSkillLibrary.ts'

const aiRun = createConflictRun(() => window.api.skillConflicts)
const LEVELS: ConflictLevel[] = ['high', 'mid', 'low']
const FIRST = 6
const EXAMPLES = ['1', '2', '3', '4', '5'] as const

export interface ConflictFocus { paths: string[]; seq: number }

function useAgents(): { agents: ConflictAgent[]; cli: ConflictAgent; setCli: (c: ConflictAgent) => void } {
  const [agents, setAgents] = useState<ConflictAgent[]>([...CONFLICT_AGENTS])
  const [picked, setPicked] = useState<ConflictAgent | null>(null)
  useEffect(() => {
    let alive = true
    void window.api.agentChat.listClis().then((l) => {
      const ok = CONFLICT_AGENTS.filter((id) => l.some((c) => c.id === id && c.available))
      if (alive && ok.length) setAgents(ok)
    }).catch(() => undefined) // 查不到就三家都列，点了再报哪家没装
    return () => { alive = false }
  }, [])
  return { agents, cli: picked && agents.includes(picked) ? picked : agents[0], setCli: setPicked }
}

export function SkillConflictTab({ lib, focus, clearFocus, openMenu, skillItems, bodyRef }: {
  lib: SkillLib
  /** 只看这几个 skill 的冲突（从列表 / 试一句话跳过来的） */
  focus: ConflictFocus | null
  clearFocus: () => void
  openMenu: (e: MouseEvent, items: CanvasMenuItem[]) => void
  skillItems: (path: string) => CanvasMenuItem[]
  bodyRef: RefObject<HTMLDivElement>
}): JSX.Element {
  const t = useT()
  const [view, setView] = useState<'fix' | 'say'>('fix')
  const [among, setAmong] = useState<string[] | null>(focus?.paths ?? null)
  const agents = useAgents()
  // 同一个 skill 再点一次也要跳回来，所以认 seq 不认内容
  useEffect(() => { if (focus) { setAmong(focus.paths); setView('fix') } }, [focus?.seq]) // eslint-disable-line react-hooks/exhaustive-deps
  const clear = (): void => { setAmong(null); clearFocus() }
  const word = (k: SkillTerm): string => t(`panels.skill.term.${k}` as I18nKey)
  const words = (l: readonly SkillTerm[]): string => l.map(word).join(t('panels.skill.cf.sep'))
  const shared = { t, lib, agents, words }
  return (
    <div className="sl-view">
      <div className="sl-tool">
        <Segmented label={t('panels.skill.cf.viewAria')} value={view} onPick={setView} options={[{ value: 'fix', label: t('panels.skill.cf.viewFix') }, { value: 'say', label: t('panels.skill.cf.viewSay') }]} />
      </div>
      <div className="sl-body" ref={bodyRef}>
        {view === 'fix'
          ? <Fix {...shared} among={among} clearAmong={clear} openMenu={openMenu} skillItems={skillItems} />
          : <Say {...shared} onFix={(l) => { setAmong(l); setView('fix') }} />}
      </div>
    </div>
  )
}

type Shared = { t: ReturnType<typeof useT>; lib: SkillLib; agents: ReturnType<typeof useAgents>; words: (l: readonly SkillTerm[]) => string }

function AgentPick({ agents, t, disabled }: Pick<Shared, 'agents' | 't'> & { disabled?: boolean }): JSX.Element {
  return (
    <label className="sl-agent"><span className="sl-dim">{t('panels.skill.cf.with')}</span>
      <select className="ui-input" aria-label={t('panels.skill.cf.agentAria')} disabled={disabled} value={agents.cli} onChange={(e) => agents.setCli(e.target.value as ConflictAgent)}>
        {agents.agents.map((a) => <option key={a} value={a}>{agentDisplayName(a)}</option>)}
      </select>
    </label>
  )
}

function Fix({ t, lib, agents, words, among, clearAmong, openMenu, skillItems }: Shared & {
  among: string[] | null; clearAmong: () => void
  openMenu: (e: MouseEvent, items: CanvasMenuItem[]) => void; skillItems: (path: string) => CanvasMenuItem[]
}): JSX.Element {
  const ai = useSyncExternalStore(aiRun.subscribe, aiRun.get)
  const [level, setLevel] = useState<ConflictLevel>('high')
  const [term, setTerm] = useState<SkillTerm | null>(null)
  const [limit, setLimit] = useState(FIRST)
  const [ask, setAsk] = useState<{ key: string; win: string; lose: string } | null>(null)
  const [going, setGoing] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const { world } = lib
  const nameOf = (p: string): string => lib.byPath.get(p)?.name ?? lib.plugins.get(p)?.name ?? skillDirName(p)
  const two = (a: string, b: string): string => t('panels.skill.cf.two', { a: nameOf(a), b: nameOf(b) })

  const inScope = useMemo(() => world.open.filter((p) => !among || (among.length === 1 ? p.a === among[0] || p.b === among[0] : among.includes(p.a) && among.includes(p.b))), [world, among])
  // 从别处跳过来时停在有东西的那一档
  useEffect(() => {
    setAsk(null); setTerm(null); setLimit(among ? 20 : FIRST)
    if (among) setLevel(LEVELS.find((l) => inScope.some((p) => p.level === l)) ?? 'high')
  }, [among]) // eslint-disable-line react-hooks/exhaustive-deps

  const byTerm = inScope.filter((p) => !term || p.shared.slice(0, 4).includes(term))
  const hot = useMemo(() => {
    const n = new Map<SkillTerm, number>()
    if (!among) for (const p of world.open) if (p.level === level) for (const k of p.shared.slice(0, 4)) n.set(k, (n.get(k) ?? 0) + 1)
    return [...n].sort((a, b) => b[1] - a[1]).slice(0, 6)
  }, [world, level, among])
  const shown = byTerm.filter((p) => p.level === level)
  const high = world.open.filter((p) => p.level === 'high')
  const drafted = high.map((p) => ai.drafts[pairKey(p.a, p.b)]).filter((d): d is ConflictSplit => !!d)

  const doIt = async (a: ConflictAction, keys: string[]): Promise<void> => {
    if (busy) return
    setBusy(true)
    const commit = await lib.act.resolve(a)
    if (!commit) { setBusy(false); return }
    setAsk(null); setGoing(new Set(keys))
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.setTimeout(() => { commit(); aiRun.drop(keys); setGoing(new Set()); setBusy(false) }, still ? 0 : DUR_MED_MS)
  }
  const doneText = (r: ConflictRecord): string =>
    r.t === 'pick' ? t('panels.skill.cf.donePick', { win: nameOf(r.win), lose: nameOf(r.lose) })
      : r.t === 'skip' ? t('panels.skill.cf.doneSkip', { two: two(r.a, r.b) })
        : r.splits.length > 1 ? t('panels.skill.cf.doneAiN', { n: r.splits.length }) : t('panels.skill.cf.doneAi', { two: two(r.splits[0].a, r.splits[0].b) })

  const card = (p: SkillPair): JSX.Element => {
    const key = pairKey(p.a, p.b)
    const draft = ai.drafts[key]
    const err = ai.errors[key]
    const who = (me: string, other: string): JSX.Element => {
      const n = lib.uses(nameOf(me))
      const canOnly = !lib.locked(other)
      const better = canOnly && n >= 3 && lib.uses(nameOf(other)) === 0
      return (
        <div className="sl-who1" onContextMenu={(e) => openMenu(e, skillItems(me))}>
          <span className="sl-grow">
            <b>{nameOf(me)}</b>
            <span className="sl-dim">{[lib.plugins.has(me) ? t('panels.skill.cf.fromPlugin') : '', n ? t('panels.skill.cf.usedN', { n }) : t('panels.skill.cf.unused')].filter(Boolean).join(' · ')}</span>
            {better && <span className="sl-dim">{p.twin ? t('panels.skill.cf.keepThis') : t('panels.skill.cf.keepIf')}</span>}
          </span>
          {canOnly && <button type="button" className={`ui-btn ui-btn--sm${p.twin ? '' : ' ui-btn--ghost'}`} aria-pressed={ask?.key === key && ask.win === me}
            onClick={() => setAsk(ask?.key === key && ask.win === me ? null : { key, win: me, lose: other })}>{t('panels.skill.cf.only')}</button>}
        </div>
      )
    }
    const aiBtn = <button type="button" className="ui-btn ui-btn--sm" onClick={() => { setAsk(null); void aiRun.propose(p.a, p.b, agents.cli) }}>{err ? t('panels.skill.cf.again') : t('panels.skill.cf.ai')}</button>
    return (
      <MotionDisclosure key={key} open={!going.has(key)} id={`sl-cf-${encodeURIComponent(key)}`} className="sl-bleed">{() => (
        <article className="sl-box sl-cf" data-pair={`${nameOf(p.a)}|${nameOf(p.b)}`}>
          <div className="sl-cf-t"><Signal level={p.level} /><b>{p.shared.length ? t('panels.skill.cf.clash', { words: words(p.shared.slice(0, 4)) }) : t('panels.skill.cf.clashSaid', { said: p.said[0] })}</b><span className="sl-dim">{t('panels.skill.cf.overlap', { n: Math.round(p.score * 100) })}</span></div>
          <div>{who(p.a, p.b)}{who(p.b, p.a)}</div>
          {ask?.key === key ? <OnlyBox t={t} words={words} lib={lib} p={p} ask={ask} nameOf={nameOf} busy={busy} aiBtn={aiBtn} onCancel={() => setAsk(null)} onOk={() => void doIt({ t: 'pick', win: ask.win, lose: ask.lose }, [key])} />
            : ai.busy[key] ? <div className="sl-ft" aria-live="polite"><Spin /><span>{t('panels.skill.cf.writing', { who: agentDisplayName(agents.cli) })}</span></div>
              : draft ? <DraftBox t={t} d={draft} nameOf={nameOf} busy={busy} err={err ? t(`panels.skill.cf.code.${err}` as I18nKey) : ''} onTake={() => void doIt({ t: 'ai', splits: [draft] }, [key])} onDrop={() => aiRun.drop([key])} onNote={(n) => void aiRun.propose(p.a, p.b, agents.cli, n)} />
                : <>
                    <p className="sl-tip" role={err ? 'alert' : undefined}>{err ? t(`panels.skill.cf.code.${err}` as I18nKey) : p.twin ? t('panels.skill.cf.tipTwin') : t('panels.skill.cf.tip')}</p>
                    <div className="sl-ft">{aiBtn}<button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" disabled={busy} onClick={() => void doIt({ t: 'skip', a: p.a, b: p.b }, [key])}>{t('panels.skill.cf.skip')}</button></div>
                  </>}
        </article>
      )}</MotionDisclosure>
    )
  }

  return (
    <>
      <section className="sl-box sl-pad" data-testid="cf-sum">
        <h3 className="sl-big" aria-live="polite">{world.high ? t('panels.skill.cf.left', { n: world.high }) : world.start ? t('panels.skill.cf.allDone') : t('panels.skill.cf.none')}</h3>
        {world.start > 0 && <div className="sl-track"><b style={{ width: `${((world.start - world.high) / world.start) * 100}%` }} /></div>}
        <span className="sl-dim">{[world.high < world.start ? t('panels.skill.cf.start', { n: world.start }) : '', world.stuck ? t('panels.skill.cf.stuck', { n: world.stuck }) : ''].filter(Boolean).join(' ')}</span>
        {ai.run ? (
          <div className="sl-ft"><Spin /><span className="sl-tip" aria-live="polite">{t('panels.skill.cf.running', { who: agentDisplayName(agents.cli), done: ai.run.done, n: ai.run.n })}</span><button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={aiRun.stop}>{t('panels.skill.cf.stop')}</button></div>
        ) : drafted.length > 1 || (drafted.length > 0 && drafted.length === high.length) ? (
          <div className="sl-ft">
            <button type="button" className="ui-btn ui-btn--primary" disabled={busy} onClick={() => void doIt({ t: 'ai', splits: drafted }, drafted.map((d) => pairKey(d.a, d.b)))}>{t('panels.skill.cf.takeN', { n: drafted.length })}</button>
            <button type="button" className="ui-btn ui-btn--ghost" onClick={() => aiRun.drop(drafted.map((d) => pairKey(d.a, d.b)))}>{t('panels.skill.cf.dropAll')}</button>
            {drafted.length > 1 && <span className="sl-tip">{t('panels.skill.cf.takeTip')}</span>}
          </div>
        ) : high.length > 0 && (
          <div className="sl-ft">
            <button type="button" className="ui-btn ui-btn--primary" onClick={() => { clearAmong(); setTerm(null); setLevel('high'); setAsk(null); void aiRun.all(high, agents.cli) }}>{t('panels.skill.cf.aiAll')}</button>
            <AgentPick t={t} agents={agents} />
          </div>
        )}
      </section>

      {lib.records.length > 0 && (
        <section className="sl-box sl-pad" data-testid="cf-done">
          <div className="sl-hd"><h3>{t('panels.skill.cf.doneTitle')}</h3><button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={() => void lib.act.undo(null)}>{t('panels.skill.cf.undoAll')}</button></div>
          {[...lib.records].reverse().map((r) => <div className="sl-done" key={r.id}><span className="sl-grow">{doneText(r)}</span><button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={() => void lib.act.undo(r.id)}>{t('panels.skill.cf.undo')}</button></div>)}
        </section>
      )}

      <section className="sl-list">
        <div className="sl-ft" role="group" aria-label={t('panels.skill.cf.levelAria')}>
          {LEVELS.map((l) => <button key={l} type="button" className="ui-btn ui-btn--sm" aria-pressed={level === l} onClick={() => { setLevel(l); setTerm(null); setAsk(null); setLimit(FIRST) }}><Signal level={l} />{t(`panels.skill.cf.level.${l}` as I18nKey)} {byTerm.filter((p) => p.level === l).length}</button>)}
        </div>
        <div className="sl-ft" role="group" aria-label={t('panels.skill.cf.termAria')}>
          {among && <button type="button" className="ui-btn ui-btn--sm" aria-pressed onClick={clearAmong}>{among.length === 1 ? t('panels.skill.cf.onlyOne', { name: nameOf(among[0]) }) : t('panels.skill.cf.onlyThese', { n: among.length })}<CloseIcon size={10} /></button>}
          {hot.map(([k, n]) => <button key={k} type="button" className="ui-btn ui-btn--sm ui-btn--ghost" aria-pressed={term === k} onClick={() => { setTerm(term === k ? null : k); setAsk(null); setLimit(FIRST) }}>{words([k])} {n}</button>)}
        </div>
        {shown.slice(0, limit).map(card)}
        {!shown.length && <p className="sl-none">{among || term ? t('panels.skill.cf.emptyHere') : t('panels.skill.cf.empty')}</p>}
        {shown.length > limit && <button type="button" className="ui-btn ui-btn--sm" onClick={() => setLimit(limit + 10)}>{t('panels.skill.cf.more', { n: Math.min(10, shown.length - limit), all: shown.length })}</button>}
      </section>
    </>
  )
}

function OnlyBox({ t, words, lib, p, ask, nameOf, busy, aiBtn, onOk, onCancel }: Pick<Shared, 't' | 'words' | 'lib'> & {
  p: SkillPair; ask: { win: string; lose: string }; nameOf: (p: string) => string; busy: boolean; aiBtn: JSX.Element; onOk: () => void; onCancel: () => void
}): JSX.Element {
  const lost = ownTerms(lib.world.model, ask.lose, p.shared)
  const also = alsoGone(lib.world, ask.win, ask.lose)
  return (
    <div className="sl-ask" role="group" aria-label={t('panels.skill.cf.onlyAria', { name: nameOf(ask.win) })}>
      <p>{t('panels.skill.cf.onlyWhat', { name: nameOf(ask.lose) })}</p>
      {lost.length > 0 && <p>{t('panels.skill.cf.onlyLost', { words: words(lost) })}</p>}
      {also > 0 && <p>{t('panels.skill.cf.onlyAlso', { n: also })}</p>}
      <div className="sl-ft"><button type="button" className="ui-btn ui-btn--sm ui-btn--primary" disabled={busy} onClick={onOk}>{t('panels.skill.cf.ok')}</button>{aiBtn}<button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={onCancel}>{t('panels.skill.usage.no')}</button></div>
    </div>
  )
}

function DraftBox({ t, d, nameOf, busy, err, onTake, onDrop, onNote }: { t: Shared['t']; d: ConflictSplit; nameOf: (p: string) => string; busy: boolean; err: string; onTake: () => void; onDrop: () => void; onNote: (n: string) => void }): JSX.Element {
  const [note, setNote] = useState('')
  const [more, setMore] = useState(false)
  return (
    <div className="sl-ask">
      <h4>{t('panels.skill.cf.splitTitle')}</h4>
      <dl><div><dt>{nameOf(d.a)}</dt><dd>{d.roleA}</dd></div><div><dt>{nameOf(d.b)}</dt><dd>{d.roleB}</dd></div></dl>
      <button type="button" className="sl-more" aria-expanded={more} aria-controls={`sl-add-${encodeURIComponent(d.a + d.b)}`} onClick={() => setMore(!more)}><Chev />{t('panels.skill.cf.seeAdds')}</button>
      <MotionDisclosure open={more} id={`sl-add-${encodeURIComponent(d.a + d.b)}`}>{() => d.adds.map((a) => <div className="sl-add" key={a.path}><p>{t('panels.skill.cf.addAt', { name: nameOf(a.path) })}</p><p className="sl-sub">{a.text}</p></div>)}</MotionDisclosure>
      <p className="sl-tip">{t('panels.skill.cf.takeNote')}</p>
      <div className="sl-ft"><button type="button" className="ui-btn ui-btn--sm ui-btn--primary" disabled={busy} onClick={onTake}>{t('panels.skill.cf.take')}</button><button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={onDrop}>{t('panels.skill.cf.drop')}</button></div>
      <form className="sl-name" onSubmit={(e) => { e.preventDefault(); if (note.trim()) onNote(note.trim()) }}>
        <input className="ui-input" value={note} maxLength={300} aria-label={t('panels.skill.cf.noteAria')} placeholder={t('panels.skill.cf.notePh')} onChange={(e) => setNote(e.target.value)} />
        <button className="ui-btn" disabled={!note.trim()}>{t('panels.skill.cf.rewrite')}</button>
      </form>
      {!!err && <p role="alert">{err}</p>}
    </div>
  )
}

const pct = (p: number): string => (p < 0.01 ? '<1%' : `${Math.round(p * 100)}%`)

function Say({ t, lib, agents, words, onFix }: Shared & { onFix: (paths: string[]) => void }): JSX.Element {
  const { world } = lib
  const [q, setQ] = useState(() => t('panels.skill.cf.eg1'))
  const [real, setReal] = useState<{ q: string; text: string; bad?: boolean } | 'busy' | null>(null)
  const guess = useMemo(() => guessSkill(world.model, q, world.off), [world, q])
  const v = verdictOf(guess)
  const rivals = guess.slice(0, v.rivals).map((x) => x.id)
  const between = world.open.filter((p) => rivals.includes(p.a) && rivals.includes(p.b)).length
  const nameOf = (p: string): string => world.model.entries.find((e) => e.id === p)?.name ?? p

  const askAi = async (): Promise<void> => {
    const text = q.trim()
    setReal('busy')
    const r = await window.api.skillConflicts.choose({ text, cli: agents.cli, paths: world.model.entries.filter((e) => !world.off.has(e.id)).map((e) => e.id) }).catch(() => ({ ok: false, code: 'other' }) as const)
    const who = agentDisplayName(agents.cli)
    setReal(!r.ok ? (r.code === 'cancelled' ? null : { q: text, text: t(`panels.skill.cf.code.${r.code}` as I18nKey), bad: true })
      : { q: text, text: r.path ? t('panels.skill.cf.realPick', { who, name: nameOf(r.path) }) : t('panels.skill.cf.realNone', { who }) })
  }

  return (
    <section className="sl-box sl-pad" data-testid="cf-say">
      <h3>{t('panels.skill.cf.sayTitle')}</h3>
      <input className="ui-input" type="text" value={q} maxLength={500} aria-label={t('panels.skill.cf.sayAria')} placeholder={t('panels.skill.cf.sayPh')} onChange={(e) => setQ(e.target.value)} />
      <div className="sl-ft">{EXAMPLES.map((k) => { const eg = t(`panels.skill.cf.eg${k}` as I18nKey); return <button key={k} type="button" className="ui-btn ui-btn--sm" aria-pressed={q.trim() === eg} onClick={() => setQ(eg)}>{eg}</button> })}</div>
      {!!q.trim() && (
        <div className="sl-verdict" aria-live="polite"><Signal level={v.level === 'mid' || v.level === 'high' ? v.level : null} />
          <span><b>{v.level === 'ok' ? t('panels.skill.cf.sayOk', { name: guess[0].name }) : t(`panels.skill.cf.say.${v.level}` as I18nKey)}</b>
            <small>{v.level === 'none' ? t('panels.skill.cf.sayNoneWhy') : v.level === 'ok' ? t('panels.skill.cf.sayOkWhy') : v.rivals > 1 ? t('panels.skill.cf.sayRivals', { n: v.rivals }) : t('panels.skill.cf.sayThin')}</small></span></div>
      )}
      {guess.slice(0, 5).map((x) => (
        <div className="sl-bar" key={x.id}><span>{x.name}</span><b>{pct(x.p)}</b><div className="sl-track"><b style={{ width: `${Math.max(1, x.p * 100)}%` }} /></div>
          <small>{t('panels.skill.cf.matched', { words: x.named ? t('panels.skill.cf.byName') : [...x.said, ...x.terms.map((k) => words([k]))].join(t('panels.skill.cf.sep')) })}</small></div>
      ))}
      {between > 0 && v.level !== 'ok' && <button type="button" className="ui-btn ui-btn--primary" onClick={() => onFix(rivals)}>{t('panels.skill.cf.fixBetween', { n: between })}</button>}
      <p className="sl-tip">{t('panels.skill.cf.sayNote')}</p>
      <div className="sl-ft"><button type="button" className="ui-btn ui-btn--sm" disabled={!q.trim() || real === 'busy'} aria-busy={real === 'busy'} onClick={() => void askAi()}>{t('panels.skill.cf.real')}</button><AgentPick t={t} agents={agents} disabled={real === 'busy'} /></div>
      {real === 'busy' ? <div className="sl-ft" aria-live="polite"><Spin /><span className="sl-tip">{t('panels.skill.cf.realBusy', { who: agentDisplayName(agents.cli) })}</span></div>
        : real && real.q === q.trim() && <p role={real.bad ? 'alert' : 'status'}>{real.text}</p>}
    </section>
  )
}
