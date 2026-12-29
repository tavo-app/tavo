import { useEffect, useId, useMemo, useState } from 'react'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { MEMORY_BUDGET, MEMORY_TYPES, reads30, type MemoryEntry, type MemoryScope, type MemoryType } from '../../../../shared/assistantMemory.ts'
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import type { CanvasMenuItem, MenuPoint } from '../../ui/CanvasContextMenu'
import { Menu, useMenuTrigger } from '../../ui/Menu'
import { CheckIcon, FileIcon, FilterIcon, FolderOpenIcon, MoreIcon, PinIcon, PlusIcon, WarnIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { Segmented } from '../../ui/Segmented'
import { useAssistantOverview, useMemoryEpisodes } from './assistantData.ts'
import { claimFocus, episodeFocusState, isFocusedEpisode, type MemoryFocus } from '../memory/memoryFocus.ts'
import { isEpisodeSlug } from '../../../../shared/memoryUsed.ts'
import { EpisodeList } from '../memory/EpisodeList'
import { indexUse, startTab, type MemoryTab } from '../memory/episodeRows.ts'
import { ipcScope } from '../memory/memoryHost.ts'
import '../memory/memory.css'
import { MEMORY_FILTERS, attentionRows, buildRows, countsByFilter, daysSince, recentRows, type MemoryFilter, type MemoryRow } from './memoryRows.ts'

type ActionResult = { ok: boolean; code?: string; message?: string }

/** 引用进输入框的原文：发给 AI 的，保持中文 */
const quoteText = (title: string, body: string): string => `参考记忆「${title}」：${body}` // i18n-allow: 插入输入框发给 AI 的原文

const EMPTY: { type: MemoryType; title: string; body: string } = { type: 'reference', title: '', body: '' }

/** 开菜单的图标按钮（筛选 / ⋯） */
function IconMenu({ of, label, icon, items, on = false }: { of: 'page' | 'filter' | 'row'; label: string; icon: JSX.Element; items: CanvasMenuItem[]; on?: boolean }): JSX.Element {
  const [at, setAt] = useState<MenuPoint | null>(null)
  const { ref: button, props, intent, pointOf } = useMenuTrigger(!!at)
  return (
    <>
      <button type="button" ref={button} {...props} className={`ui-btn ui-btn--icon ui-btn--ghost ui-btn--sm${on ? ' is-selected' : ''}`} data-mem-menu={of} aria-label={label} data-tip={label}
        onClick={(ev) => setAt(intent(ev) === 'open' ? pointOf(ev.currentTarget) : null)}>{icon}</button>
      {at && <Menu {...at} ariaLabel={label} items={items} returnFocusTo={button} onClose={() => setAt(null)} />}
    </>
  )
}

export function MemoryPage({ active, scope, onQuote, focus, add }: { active: boolean; scope?: MemoryScope; onQuote?: (text: string) => void; focus?: MemoryFocus | null; add?: { open: boolean; set: (open: boolean) => void } }): JSX.Element {
  const tr = useT()
  const uid = useId()
  const requestConfirm = useStore((s) => s.requestConfirm)
  const { overview, failed, reload } = useAssistantOverview(active, scope)
  const { episodes, failed: episodesFailed } = useMemoryEpisodes(active, scope)
  const isBot = scope?.kind === 'bot'
  /** Bot 的记忆页换说法（「助理」→「Bot」）：有 .bot 版的键就用它 */
  const said = (key: I18nKey, p?: Record<string, string | number>): string => tr((isBot ? `${key}.bot` : key) as I18nKey, p)
  const [focusEp, setFocusEp] = useState<string | null>(null)
  // 打开先落在哪一页等两份数据都到了才定，定了就不跟着数据变（处理完最后一条待确认，页面不能自己跳走）
  const [tab, setTab] = useState<MemoryTab | null>(null)
  /** 展开着的那条经历；undefined = 没动过手，跟着定位请求走 */
  const [openEp, setOpenEp] = useState<string | null>()
  const [filter, setFilter] = useState<MemoryFilter>('all')
  const [sel, setSel] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ title: string; body: string } | null>(null)
  const [adding, setAdding] = useState<{ type: MemoryType; title: string; body: string }>(EMPTY)
  const [ownAdd, setOwnAdd] = useState(false)
  const addOpen = add?.open ?? ownAdd, setAddOpen = add?.set ?? setOwnAdd
  const [err, setErr] = useState<string | null>(null)
  const rows = useMemo(() => (overview ? buildRows(overview, filter) : []), [overview, filter])
  const attention = useMemo(() => (overview ? attentionRows(overview) : []), [overview])
  /** 出处找不到、暂停参考的条目：也要你核对，和待确认的一起亮页签上的点 */
  const staleCount = overview ? overview.entries.filter((e) => e.entry.stale).length : 0
  const now = Date.now()
  /** 7 天内助理 / Bot 自己记的：点开多一个「撤销」 */
  const recent = new Set(overview ? recentRows(overview, now).map((r) => r.key) : [])
  const counts = useMemo(() => (overview ? countsByFilter(overview) : null), [overview])
  if (tab === null && overview && episodes) setTab(startTab({ attention: attention.length + staleCount, episodes: episodes.length, entries: overview.entries.length }))

  const errText = (r: ActionResult): string => {
    const key = `assistant.err.${r.code ?? 'default'}` as I18nKey
    const text = r.code === 'not-ready' ? said(key) : tr(key)
    return text === key ? tr('assistant.err.default') : text
  }
  /** 跑一个操作：失败显示一句人话（按错误码走词典，显示在刚点的那张卡 / 那行详情里），成功刷新并回调 */
  const run = async (key: string | null, p: Promise<ActionResult>, after?: () => void): Promise<void> => {
    setErr(null)
    setSel(key)
    try {
      const r = await p
      if (!r.ok) { setErr(errText(r)); return }
      after?.()
      reload()
    } catch { setErr(tr('assistant.err.default')) }
  }
  // 所有写操作带上范围：助理不带（老调用原样），Bot 带上
  const sc = scope ? ipcScope(scope) : undefined
  const A = window.api.assistant
  const api = {
    approve: (id: string, patch?: { title: string; body: string }) => A.approve(id, patch, sc),
    discard: (id: string) => A.discard(id, sc),
    forget: (slug: string, mode: 'archive' | 'purge') => A.forget(slug, mode, sc),
    restore: (slug: string) => A.restore(slug, sc),
    pin: (slug: string, pinned: boolean) => A.pin(slug, pinned, sc),
    update: (slug: string, patch: { title: string; body: string }) => A.update(slug, patch, sc),
    add: (input: { type: MemoryType; title: string; body: string }) => A.add(input, sc),
    reveal: () => A.reveal()
  }
  // 从对话里点进来：条目 → 「记住的」、切回「全部」并展开那一条；是召回库经历的 id → 「经历」里展开
  // 每个请求只用一次（claimFocus）：重新挂载不重放旧请求
  useEffect(() => {
    if (!claimFocus(focus)) return
    setFilter('all'); setEditing(null); setErr(null); setSel(focus.slug); setOpenEp(undefined); setTab(isEpisodeSlug(focus.slug) ? 'ep' : 'mem')
    setFocusEp(isEpisodeSlug(focus.slug) ? focus.slug : null)
    if (!isEpisodeSlug(focus.slug)) requestAnimationFrame(() => document.querySelector(`[data-mem-key="${CSS.escape(focus.slug)}"]`)?.scrollIntoView({ block: 'nearest' }))
  }, [focus?.n]) // eslint-disable-line react-hooks/exhaustive-deps
  // 经历要等载入：展开并滚到那一条；更早、不在最近 N 条里 → 在页顶说一句（不是静默什么都不做）
  const epState = episodeFocusState(focusEp, episodes, episodesFailed)
  useEffect(() => {
    if (!overview || epState === 'none' || epState === 'wait') return
    const sel = epState === 'found' ? `[data-mem-key="${CSS.escape(focusEp!)}"]` : '[data-mem-episodes]'
    requestAnimationFrame(() => document.querySelector(sel)?.scrollIntoView({ block: 'nearest' }))
  }, [epState, focusEp, !overview]) // eslint-disable-line react-hooks/exhaustive-deps

  // 新增表单在「记住的」里：开着就给那一页
  const shown: MemoryTab | null = addOpen ? 'mem' : tab
  if (!overview || shown === null) {
    return <div className="asst-memory" data-memory-page={isBot ? 'bot' : 'assistant'}><div className="asst-empty">{failed ? said('assistant.mem.failed') : tr('assistant.mem.loading')}</div></div>
  }

  const max = { bytes: MEMORY_BUDGET.indexBytes, lines: MEMORY_BUDGET.indexLines }
  const use = indexUse(overview.index, max)
  const useTip = tr(use.tight ? 'assistant.mem.capTight' : 'assistant.mem.capUsed', { pct: use.pct, kb: (overview.index.bytes / 1024).toFixed(1), max: max.bytes / 1024, lines: overview.index.lines, maxLines: max.lines })
  const usedLabel = (iso: string | null): string => {
    const d = daysSince(iso, now)
    return d === null ? tr('assistant.mem.never') : d === 0 ? tr('assistant.mem.today') : tr('assistant.mem.daysAgo', { n: d })
  }
  const sourceLabel = (s: string): string => (s === 'user' ? tr('assistant.mem.src.user') : tr('assistant.mem.src.cli', { cli: s.split(':')[0] || s }))
  const typeName = (t: MemoryType): string => tr(`assistant.mem.t.${t}` as I18nKey)
  const title = (r: MemoryRow): string => (r.cand?.kind === 'forget' ? tr('assistant.mem.forgetTarget', { title: overview.entries.find((x) => x.entry.slug === r.cand?.slug)?.entry.title ?? r.cand?.slug ?? '' }) : r.title)
  const errLine = (key: string): JSX.Element | null => (err && sel === key ? <div className="asst-err" role="alert">{err}</div> : null)

  const purge = (slug: string): void => requestConfirm({
    message: tr('assistant.mem.confirmPurge'), confirmLabel: tr('assistant.mem.confirmPurgeLabel'), danger: true,
    onConfirm: () => { void run(slug, api.forget(slug, 'purge'), () => setSel(null)) }
  })

  /** 「要你看一眼」的那句原因（短句、警示色；长的解释在悬停里，X7） */
  const reasonOf = (r: MemoryRow): { short: string; long: string | null } => {
    const c = r.cand!
    if (r.kind === 'inbox') return { short: tr('assistant.mem.inboxNote'), long: null }
    if (c.kind === 'forget') return { short: said('assistant.mem.reason.forget'), long: said('assistant.mem.why.forget', { reason: c.body || '—' }) }
    const reason = c.reason === 'external' || c.reason === 'sensitive' || c.reason === 'preference' || c.reason === 'legacy' || c.reason === 'uncited' || c.reason === 'conflict' || c.reason === 'delivery' ? c.reason : 'external'
    return { short: tr(`assistant.mem.reason.${reason}`), long: tr(`assistant.mem.why.${reason}`) }
  }

  /** 编辑框：左边取消、右边保存 */
  const editor = (onSave: () => void, saveLabel: string): JSX.Element => (
    <div className="asst-edit">
      <input className="ui-input asst-input" value={editing!.title} aria-label={tr('assistant.mem.add.title')} onChange={(ev) => setEditing({ ...editing!, title: ev.target.value })} />
      <textarea className="ui-input asst-textarea" rows={4} value={editing!.body} aria-label={tr('assistant.mem.add.body')} onChange={(ev) => setEditing({ ...editing!, body: ev.target.value })} />
      <div className="mem-act">
        <button className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => { setEditing(null); setErr(null) }}>{tr('assistant.mem.a.cancel')}</button>
        <span className="mem-gap" />
        <button className="ui-btn ui-btn--primary ui-btn--sm" onClick={onSave}>{saveLabel}</button>
      </div>
    </div>
  )

  /** 要你确认的一条：不折叠，标题、正文、一句原因（长的在悬停里）和按钮直接摆着：左丢掉 / 右改一下 · 保留。
   *  「改一下」= 改完直接保留（主进程 store.approve 过同一道闸门） */
  const attentionItem = (r: MemoryRow): JSX.Element => {
    const c = r.cand!
    const why = reasonOf(r)
    return (
      <div key={`${r.kind}:${r.key}`} className="mem-item" data-open data-att={r.key}>
        <div className="mem-row is-static">
          <span className="mem-ic" data-tone="bad" role="img" aria-label={typeName(r.type)} data-tip={typeName(r.type)}><WarnIcon size={14} /></span>
          <span className="mem-line is-title" dir="auto">{title(r)}</span>
          <span className="mem-meta is-warn">{tr('assistant.mem.st.review')}</span>
        </div>
        <div className="mem-full">
          {sel === r.key && editing ? editor(() => void run(r.key, api.approve(c.id, editing), () => { setEditing(null); setSel(null) }), tr('assistant.mem.a.saveKeep')) : (
            <>
              {c.kind === 'note' && r.body !== r.title && <p className="mem-text" dir="auto">{r.body}</p>}
              <p className="mem-why" data-mem-reason data-tip={why.long ?? undefined}>{why.short}</p>
              <div className="mem-act">
                {c.kind === 'forget' ? (
                  <>
                    <button className="ui-btn ui-btn--sm ui-btn--ghost" onClick={() => void run(r.key, api.discard(c.id), () => setSel(null))}>{tr('assistant.mem.a.rejectForget')}</button>
                    <span className="mem-gap" />
                    <button className="ui-btn ui-btn--sm ui-btn--danger" onClick={() => void run(r.key, api.approve(c.id), () => setSel(null))}>{tr('assistant.mem.a.approveForget')}</button>
                  </>
                ) : (
                  <>
                    <button className="ui-btn ui-btn--sm ui-btn--ghost" data-mem-drop onClick={() => void run(r.key, api.discard(c.id), () => setSel(null))}>{tr('assistant.mem.a.drop')}</button>
                    <span className="mem-gap" />
                    <button className="ui-btn ui-btn--sm" onClick={() => { setErr(null); setSel(r.key); setEditing({ title: c.title, body: c.body }) }}>{tr('assistant.mem.a.editKeep')}</button>
                    <button className="ui-btn ui-btn--sm ui-btn--primary" data-mem-keep onClick={() => void run(r.key, api.approve(c.id), () => setSel(null))}>{tr('assistant.mem.a.keep')}</button>
                  </>
                )}
              </div>
            </>
          )}
          {errLine(r.key)}
        </div>
      </div>
    )
  }

  const rowMenu = (e: MemoryEntry): CanvasMenuItem[] => [
    ...(onQuote ? [{ label: tr('assistant.mem.a.quote'), testId: 'mem-quote', onClick: () => onQuote(quoteText(e.title, e.body)) }] : []),
    { label: tr('assistant.mem.a.forget'), testId: 'mem-archive', onClick: () => void run(e.slug, api.forget(e.slug, 'archive'), () => setSel(null)) },
    { label: tr('assistant.mem.a.purge'), testId: 'mem-purge', danger: true, onClick: () => purge(e.slug) }
  ]

  /** 点开一条：正文、来源与最近使用（创建日期、读取次数在悬停里）、动作。低频的（引用、归档、彻底忘记）在 ⋯ 里 */
  const detail = (r: MemoryRow): JSX.Element => {
    const e = r.entry!
    return (
      <div className="mem-full">
        {sel === r.key && editing ? editor(() => void run(r.key, api.update(e.slug, editing), () => setEditing(null)), tr('assistant.mem.a.save')) : (
          <>
            <p className="mem-text" dir="auto">{r.body}</p>
            <p className="mem-why"><span data-tip={tr('assistant.mem.metaTip', { created: e.created.slice(0, 10), n: reads30(e, now) })}>{tr('assistant.mem.meta', { source: sourceLabel(e.source), used: usedLabel(e.lastUsed) })}</span></p>
            <div className="mem-act">
              {r.kind === 'entry' ? (
                <>
                  {/* 出处失效待复核：「仍然有效」= 原样保存一次（store.update 清 stale，裁定 R13），不另开通道 */}
                  {e.stale && <button className="ui-btn ui-btn--primary ui-btn--sm" data-mem-still-valid onClick={() => void run(r.key, api.update(e.slug, { title: e.title, body: e.body }))}>{tr('assistant.mem.a.stillValid')}</button>}
                  <button className="ui-btn ui-btn--sm" data-mem-edit onClick={() => setEditing({ title: e.title, body: e.body })}>{tr('assistant.mem.a.edit')}</button>
                  <button className="ui-btn ui-btn--sm" data-mem-pin onClick={() => void run(r.key, api.pin(e.slug, !e.pinned))}>{tr(e.pinned ? 'assistant.mem.a.unpin' : 'assistant.mem.a.pin')}</button>
                  {/* 撤销刚记下的 = 彻底忘记，连本地 git 历史；同对话里标记上的撤销，不再二次确认 */}
                  {recent.has(r.key) && <button className="ui-btn ui-btn--sm ui-btn--ghost" data-mem-undo onClick={() => void run(r.key, api.forget(e.slug, 'purge'), () => setSel(null))}>{tr('assistant.mem.a.undo')}</button>}
                  <span className="mem-gap" />
                  <IconMenu of="row" label={tr('assistant.mem.more')} icon={<MoreIcon size={16} />} items={rowMenu(e)} />
                </>
              ) : (
                <>
                  <button className="ui-btn ui-btn--sm" onClick={() => void run(r.key, api.restore(e.slug), () => setSel(null))}>{tr('assistant.mem.a.restore')}</button>
                  <span className="mem-gap" />
                  <button className="ui-btn ui-btn--danger ui-btn--sm" onClick={() => purge(e.slug)}>{tr('assistant.mem.a.purge')}</button>
                </>
              )}
            </div>
          </>
        )}
        {/* 操作失败的那句人话放在这一条里，跟着刚点的按钮，不在页顶 */}
        {errLine(r.key)}
      </div>
    )
  }

  const pageMenu: CanvasMenuItem[] = [{ label: tr('assistant.mem.a.reveal'), leadingIcon: <FolderOpenIcon size={14} />, testId: 'asst-reveal', onClick: () => { void api.reveal() } }]
  const filterMenu: CanvasMenuItem[] = MEMORY_FILTERS.map((f) => ({
    label: tr(`assistant.mem.f.${f}` as I18nKey), testId: `mem-filter-${f}`, checked: filter === f, meta: String(counts![f]), icon: filter === f ? <CheckIcon size={14} /> : undefined,
    disabled: counts![f] === 0 && filter !== f && f !== 'all', onClick: () => { setFilter(f); setSel(null); setEditing(null); setErr(null) }
  }))
  const toTab = (v: MemoryTab): void => { setTab(v); if (v === 'ep') setAddOpen(false); setEditing(null); setErr(null) }
  const addLabel = tr('assistant.mem.a.add')
  const addBtn = (
    <button type="button" className="ui-btn ui-btn--icon ui-btn--ghost ui-btn--sm" data-mem-add aria-label={addLabel} data-tip={addLabel} aria-expanded={addOpen}
      onClick={() => setAddOpen(!addOpen)}><PlusIcon size={16} /></button>
  )
  const tabName = (name: string, n: number, wait = false, tip?: string): JSX.Element => (
    <><span data-tip={tip}>{name}</span>{n > 0 && <small className="mem-n">{n}</small>}{wait && <i className="mem-dot" role="img" aria-label={tr('assistant.mem.st.review')} data-tip={tr('assistant.mem.st.review')} />}</>
  )

  return (
    <div className="asst-memory" data-memory-page={isBot ? 'bot' : 'assistant'}>
      <div className="mem-top">
        <Segmented label={tr('assistant.mem.tabs')} value={shown} onPick={toTab} options={[
          { value: 'ep', label: tabName(tr('assistant.mem.sec.episodes'), episodes?.length ?? 0, false, said('assistant.mem.episodesHint')) },
          { value: 'mem', label: tabName(tr('assistant.mem.sec.kept'), overview.entries.length + attention.length, attention.length + staleCount > 0) }
        ]} />
        <span className="mem-gap" />
        {shown === 'mem' && (
          <>
            <span className="mem-use" role="progressbar" tabIndex={0} aria-label={useTip} aria-valuenow={use.pct} aria-valuemin={0} aria-valuemax={100} data-tip={useTip} data-tight={use.tight || undefined}>
              <i style={{ '--mem-pct': `${Math.max(use.pct, 4)}%` } as React.CSSProperties} />
            </span>
            <IconMenu of="filter" items={filterMenu} on={filter !== 'all'} icon={<FilterIcon size={16} />} label={filter === 'all' ? tr('assistant.mem.filterAria') : `${tr('assistant.mem.filterAria')} · ${tr(`assistant.mem.f.${filter}` as I18nKey)}`} />
          </>
        )}
        {!add && addBtn}
        {/* 低频操作进「⋯」（15a L2）：在文件夹里显示。Bot 的记忆在主进程私有分区里，不给路径、不放这个菜单 */}
        {!isBot && <IconMenu of="page" label={tr('assistant.mem.more')} icon={<MoreIcon size={16} />} items={pageMenu} />}
      </div>


      {shown === 'ep' ? (
        <div data-mem-episodes aria-label={tr('assistant.mem.sec.episodes')} role="group">
          {epState === 'failed' && <p className="mem-why is-note" role="alert" data-mem-episode-failed>{tr('assistant.mem.episodesFailed')}</p>}
          {epState === 'missing' && <p className="mem-why is-note" role="status" data-mem-episode-missing>{tr('assistant.mem.episodeNotRecent', { n: episodes?.length ?? 0 })}</p>}
          {episodes?.length ? <EpisodeList episodes={episodes} now={now} open={openEp === undefined ? episodes.find((e) => isFocusedEpisode(e, focusEp))?.key ?? null : openEp} onOpen={setOpenEp} />
            : epState !== 'failed' && <div className="asst-empty">{episodesFailed ? tr('assistant.mem.episodesFailed') : said('assistant.mem.emptyEp')}</div>}
        </div>
      ) : (
        <div className="mem-kept" role="group" aria-label={tr('assistant.mem.sec.kept')}>
          <MotionDisclosure open={addOpen} id={`${uid}-add`}>
            <div className="asst-add">
              <select className="ui-input asst-input" value={adding.type} aria-label={tr('assistant.mem.add.type')} onChange={(ev) => setAdding({ ...adding, type: ev.target.value as MemoryType })}>
                {MEMORY_TYPES.map((t) => <option key={t} value={t}>{typeName(t)}</option>)}
              </select>
              <input className="ui-input asst-input" data-mem-add-title placeholder={tr('assistant.mem.add.title')} value={adding.title} onChange={(ev) => setAdding({ ...adding, title: ev.target.value })} />
              <textarea className="ui-input asst-textarea" rows={3} data-mem-add-body placeholder={tr('assistant.mem.add.body')} value={adding.body} onChange={(ev) => setAdding({ ...adding, body: ev.target.value })} />
              <div className="mem-act">
                <button className="ui-btn ui-btn--sm ui-btn--ghost" onClick={() => { toTab('mem'); setAddOpen(false); setAdding(EMPTY) }}>{tr('assistant.mem.a.cancel')}</button>
                <span className="mem-gap" />
                <button className="ui-btn ui-btn--sm ui-btn--primary" data-mem-add-save onClick={() => void run('add', api.add(adding), () => { toTab('mem'); setAddOpen(false); setAdding(EMPTY) })}>{tr('assistant.mem.a.save')}</button>
              </div>
              {errLine('add')}
            </div>
          </MotionDisclosure>
          {attention.length > 0 && <div className="mem-list" role="group" aria-label={tr('assistant.mem.sec.attention')}>{attention.map(attentionItem)}</div>}
          <div className="mem-list" data-mem-rows>
            {rows.length === 0 && (filter !== 'all' || attention.length === 0) && <div className="asst-empty">{filter === 'all' ? said('assistant.mem.emptyAll') : tr('assistant.mem.empty')}</div>}
            {rows.map((r) => {
              const on = sel === r.key, stale = r.entry?.stale && r.kind === 'entry', panel = `${uid}-${r.key}`, pinned = !!r.entry?.pinned
              return (
                <div key={`${r.kind}:${r.key}`} className={`mem-item${r.kind === 'archived' ? ' is-dim' : ''}`} data-open={on || undefined} data-mem-key={r.key}>
                  <button type="button" className="mem-row" aria-expanded={on} aria-controls={panel} onClick={() => { setSel(on ? null : r.key); setEditing(null); setErr(null) }}>
                    <span className="mem-ic" role="img" data-mem-pinned={pinned || undefined} aria-label={typeName(r.type)} data-tip={typeName(r.type)}>{pinned ? <PinIcon size={14} /> : <FileIcon size={14} />}</span>
                    <span className="mem-line is-title" dir="auto">{r.title}</span>
                    {stale && <span className="mem-meta is-warn" data-mem-stale data-tip={tr('assistant.mem.staleHint')}>{tr('assistant.mem.stale')}</span>}
                    {r.tier && <span className="mem-meta">{tr(`assistant.mem.f.${r.tier === 'archive' ? 'arch' : r.tier}` as I18nKey)}</span>}
                  </button>
                  <MotionDisclosure open={on} id={panel}>{() => detail(r)}</MotionDisclosure>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
