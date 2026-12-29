import { useT } from '../../i18n.ts'
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import { PluginConfigurationControls } from './PluginConfigurationControls'
import { PluginInstallConsent, permLabel, type PendingInstall } from './PluginInstallConsent'
import { chatEligible } from './pluginDrawerGate'
import { openPluginChat } from './openPluginChat'
import { pluginUpdateAction } from '../../../../shared/pluginUpdate'
import { resolvePluginDetail } from '../../../../shared/pluginDetailBuiltins'
import { missingRequiredSecrets } from './pluginDrawerGate'
// 完整插件市场弹窗（「更多 › 插件」页点「查看完整插件市场」进来）。
// 左边智能分类、顶部搜索、卡片用真实品牌 logo + 名字 + 简介 + 安装。设计稿
// docs/prototype/2026-09-15-plugin-market-full.html。数据来自 registry（可装）+ 已装列表。
import { PluginAccountControls } from './PluginAccountControls'
import { useEffect, useState, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { PluginInfo, PluginRegistryEntry, PluginUnavailableEntry } from '../../../../shared/types'
import { MARKET_CATEGORIES, categoryIdOf, categoryName } from '../../../../shared/pluginCategories'
import { PluginLogo } from './pluginLogos'
import { pluginOrigin, originBadge, originSourceKey } from '../../pluginOrigin.ts'
import { groupPluginsBySource, excludeSystem } from '../../../../shared/pluginSourceGroups'
import { CategoryIcon } from './pluginCategoryIcons'
import { PlusIcon, CheckIcon, RefreshIcon, CloseIcon } from '../../ui/Icons'
import { isImeComposing } from '../../ui/imeEnter.ts'
import { PopExit } from '../../ui/PopExit'

/** 自建 / 被改过的小徽标（ui-chip，色相走 accent / warn）；其它来源没有徽标 */
function OriginBadge({ plugin, tr }: { plugin?: PluginInfo; tr: (k: I18nKey) => string }): JSX.Element | null {
  const b = originBadge(pluginOrigin(plugin))
  return b ? <span className={`ui-chip ui-chip--${b.tone} pm-origin-badge`} data-testid="pm-origin-badge">{tr(b.labelKey)}</span> : null
}
type Item = {
  name: string
  displayName: string
  description?: string
  brandColor?: string
  catId: string
  reason?: string
  installed: boolean
  reg?: PluginRegistryEntry
  cli?: string
  plugin?: PluginInfo
}

/** 「会花钱」标签：插件声明了付费工具（spends）就在卡片 / 详情标题旁露出，装之前就能看到。悬停说明哪些工具、AI 调用要付费授权 */
function SpendsTag({ spends }: { spends?: true | string[] }): JSX.Element | null {
  const tr = useT()
  if (!spends) return null
  const tip = spends === true ? tr('panels.mk.spendsAll') : tr('panels.mk.spendsSome', { tools: spends.join(', ') })
  return <span className="pm-spends" title={tip} aria-label={`${tr('panels.mk.spends')}. ${tip}`}>{tr('panels.mk.spends')}</span>
}

export function PluginMarketModal({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }): JSX.Element {
  const tr = useT()
  const PERM_LABEL = (p: string): string => permLabel(tr, p)
  const catName = (c: { id: string }): string => categoryName(c.id, tr)
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null)
  const [reg, setReg] = useState<{ entries: PluginRegistryEntry[]; unavailable: PluginUnavailableEntry[]; stale:boolean } | null | 'error'>(null)
  const [active, setActive] = useState<string>('featured')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<PendingInstall | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [sources,setSources]=useState<{id:string;name:string;url:string}[]>([])
  const [sourceId,setSourceId]=useState('')
  const [sourceForm,setSourceForm]=useState(false)
  const [sourceName,setSourceName]=useState('')
  const [sourceUrl,setSourceUrl]=useState('')
  const refreshGeneration=useRef(0)
  const [err, setErr] = useState<string | null>(null)
  const [setupPlugin, setSetupPlugin] = useState<PluginInfo | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const returnFocus = useRef<HTMLButtonElement | null>(null)
  const backToList = (): void => { setSelected(null); requestAnimationFrame(() => returnFocus.current?.focus()) }

  const reload = (): Promise<void> =>
    window.api.plugins
      .list()
      .then((l) => setPlugins(l))
      .catch(() => setPlugins([]))
  const refreshRegistry = async (): Promise<void> => {
    const generation=++refreshGeneration.current
    setRefreshing(true)
    setErr(null)
    try {
      await reload()
      const r = await window.api.plugins.registry(sourceId || undefined)
      if(generation!==refreshGeneration.current)return
      if(!r.ok)setErr(r.error)
      setReg(r.ok ? { entries:r.entries, unavailable:r.unavailable??[], stale:r.stale } : 'error')
    } catch { if(generation===refreshGeneration.current)setReg('error') }
    finally { if(generation===refreshGeneration.current)setRefreshing(false) }
  }
  useEffect(() => {
    setSelected(null); setReg(null); void refreshRegistry()
    return ()=>{refreshGeneration.current++}
  }, [sourceId])
  useEffect(()=>{void window.api.plugins.sources({action:'list'}).then(r=>{if(r.ok)setSources(r.sources);else setErr(r.error)}).catch(e=>setErr(String(e)))},[])
  const changeSources=async(action:'add'|'remove')=>{
    setBusy('source-management');setErr(null)
    try{const r=await window.api.plugins.sources(action==='add'?{action,name:sourceName,url:sourceUrl}:{action,id:sourceId});if(!r.ok){setErr(r.error);return}setSources(r.sources);setSourceForm(false);setSourceName('');setSourceUrl('');if(action==='remove')setSourceId('')}catch(e){setErr(String(e))}finally{setBusy(null)}
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !isImeComposing(e)) {
        if (confirm) { setConfirm(null); return }
        if (selected) { backToList(); return }
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, selected, confirm])

  // ── 合并 registry（可装）+ 已装，成统一条目，按名去重 ──
  const allItems: Item[] = (() => {
    const map = new Map<string, Item>()
    const installedEas = new Set((plugins ?? []).filter((p) => p.cli === 'eas').map((p) => p.name))
    if (reg && reg !== 'error') {
      for(const e of reg.unavailable){
        map.set(e.name,{name:e.name,displayName:e.displayName,description:e.description,brandColor:e.brandColor,catId:categoryIdOf(e.category),installed:installedEas.has(e.name),reason:e.reason})
      }
      for (const e of reg.entries) {
        map.set(e.name, {
          name: e.name,
          displayName: e.displayName,
          description: e.description,
          brandColor: e.brandColor,
          catId: categoryIdOf(e.category),
          installed: installedEas.has(e.name),
          reg: { ...e, detail: resolvePluginDetail(e) }
        })
      }
    }
    for (const p of plugins ?? []) {
      if (p.cli === 'eas' && map.has(p.name)) {
        map.get(p.name)!.installed = true
        map.get(p.name)!.plugin = p
        continue
      }
      map.set(p.cli === 'eas' ? p.name : p.id, {
        name: p.name,
        displayName: p.displayName,
        description: p.description,
        brandColor: p.brandColor,
        catId: categoryIdOf(p.category),
        installed: true,
        plugin: p,
        cli: p.cli
      })
    }
    return [...map.values()]
  })()

  // 「已安装」不列 system 内置能力（开关在设置 → MCP 接入 → 内置插件）；分组由 groupPluginsBySource 完成
  // system 内置能力在弹窗任何页都不出现（精选/分类/搜索/已安装/详情）；installed 标记已在 allItems 里算完
  const items = excludeSystem(allItems, (it) => it.plugin)
  const installedItems = items.filter((it) => it.installed)
  const kw = q.trim().toLowerCase()
  const selectedItem = items.find(it => (it.plugin?.id ?? it.name) === selected)
  const selectedSameSource = !selectedItem?.plugin || (selectedItem.plugin.marketSource?.id ?? 'official') === (sourceId || 'official')
  const selectedAction = selectedSameSource && selectedItem?.plugin && selectedItem.reg ? pluginUpdateAction(selectedItem.plugin, selectedItem.reg.version) : null
  const catCount = (id: string): number => items.filter((it) => it.catId === id).length

  const startInstall = async (name: string): Promise<void> => {
    setBusy(name)
    setErr(null)
    try {
      const r = await window.api.plugins.install(name,sourceId || undefined)
      if (!r.ok) setErr(r.error)
      else setConfirm(r)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }
  const commitInstall = async (): Promise<void> => {
    if (!confirm) return
    const { token, name } = confirm
    setConfirm(null)
    setBusy(name)
    setErr(null)
    try {
      const r = await window.api.plugins.installCommit(token)
      if (!r.ok) setErr(r.error)
      else {
        const updated = await window.api.plugins.list()
        setPlugins(updated)
        onChanged()
        const item = updated.find(p => p.cli === 'eas' && p.name === name)
        if (item?.config?.fields.some(field => field.required && field.type === 'secret')) {
          const status = await window.api.plugins.configuration('status', item.id)
          if (!status.ok || missingRequiredSecrets(item, status.configured).length) setSetupPlugin(item)
        }
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  const card = (it: Item): JSX.Element => {
    const working = busy === it.name
    const sameSource = !it.plugin || (it.plugin.marketSource?.id ?? 'official') === (sourceId || 'official')
    const action = sameSource && it.plugin && it.reg ? pluginUpdateAction(it.plugin,it.reg.version) : null
    const update = action === 'update'
    return (
      <div key={it.plugin?.id ?? it.name} className="pm-card ui-card ui-card--compact" onClick={e => {
        if (e.target instanceof Element && e.target.closest('button, a, input, select, textarea')) return
        returnFocus.current = e.currentTarget.querySelector('.pm-card-open')
        setSelected(it.plugin?.id ?? it.name)
      }}>
        <button className="pm-card-open" aria-label={tr('panels.mk.viewDetail',{name:it.displayName})} onClick={e => { returnFocus.current=e.currentTarget; setSelected(it.plugin?.id ?? it.name) }}>
        <PluginLogo name={it.name} brandColor={it.brandColor} iconDataUrl={it.plugin?.iconDataUrl ?? it.reg?.iconDataUrl} eas={it.plugin ? it.plugin.cli === 'eas' : !!it.reg} />
        <span className="pm-cb">
          <div className="pm-ct">
            <b>{it.displayName}</b>
            {it.cli && it.cli !== 'eas' && <span className="pm-src">{it.cli === 'claude' ? 'Claude' : 'Codex'}</span>}
            <OriginBadge plugin={it.plugin} tr={tr} />
            <SpendsTag spends={it.reg?.spends ?? it.plugin?.spends} />
          </div>
          <div className="pm-cd pm-card-description" title={it.description}>{it.description || tr('panels.mk.noDesc')}</div>
          <div className="pm-card-meta">
            <span className="pm-cd pm-card-status" title={it.plugin?.version ? tr('panels.mk.installedV',{v:it.plugin.version}) : undefined}>
              {!sameSource && it.reg ? tr('panels.mk.sourceMismatch') : it.reason ? tr('panels.mk.notOpen') : it.plugin?.cli === 'eas' ? `${it.plugin.version ? tr('panels.mk.installedV',{v:it.plugin.version}) : tr('panels.mk.installedNoVer')}${update ? ' · ' + tr('panels.mk.updateV',{v:it.reg!.version}) : ''}${it.plugin.builtin ? ' · ' + tr('panels.mk.builtinCopy') : ''}` : it.installed ? tr('panels.mk.installed') : tr('panels.mk.notInstalled')}
            </span>
          </div>
        </span>
        </button>
        <div className="pm-cact">
          {it.plugin?.config&&<PluginConfigurationControls plugin={it.plugin}/>}
          {it.plugin?.remote?.auth==='oauth'&&<PluginAccountControls id={it.plugin.id} title={it.displayName} enabled={it.plugin.enabled!==false}/>}
          {working ? (
            <span className="pm-spin"><RefreshIcon size={14} /></span>
          ) : action ? (
            <button className="cpk-btn ghost pm-update-action ui-btn ui-btn--lg" title={action === 'migrate' ? tr('panels.mk.migrateTip') : tr('panels.mk.updateTo',{v:it.reg!.version})} aria-label={tr(action === 'migrate' ? 'panels.mk.migrateAria' : 'panels.mk.updateAria',{name:it.displayName,v:it.reg!.version})} disabled={!!busy || !!confirm || refreshing} onClick={() => startInstall(it.name)}>
              <RefreshIcon size={14} /><span>{action === 'migrate' ? tr('panels.mk.migrate') : tr('panels.mk.update')}</span>
            </button>
          ) : it.installed ? (
            <span className="pm-done" title={tr('panels.mk.installed')}><CheckIcon size={14} /></span>
          ) : it.reg ? (
            <button className="pm-add ui-btn ui-btn--icon ui-btn--lg" title={tr('panels.mk.connect')} disabled={!!busy || !!confirm || refreshing} onClick={() => startInstall(it.name)}>
              <PlusIcon size={14} />
            </button>
          ) : null}
        </div>
      </div>
    )
  }

  // ── 主区渲染 ──
  let body: JSX.Element
  if (plugins === null || reg === null) {
    body = <div className="pm-empty">{tr('panels.market.loading')}</div>
  } else if (kw) {
    const hits = items.filter((it) => (it.displayName + (it.description ?? '')).toLowerCase().includes(kw))
    body = (
      <>
        <div className="pm-sech">
          {tr('panels.mk.searchHead',{q})}<span className="pm-n">{tr('panels.mk.countN',{n:hits.length})}</span>
        </div>
        {hits.length ? <div className="pm-grid">{hits.map(card)}</div> : <div className="pm-empty">{tr('panels.mk.noResults')}</div>}
      </>
    )
  } else if (active === 'featured') {
    body = (
      <>
        {MARKET_CATEGORIES.filter((c) => catCount(c.id)).map((c) => (
          <div key={c.id}>
            <div className="pm-sech">
              <CategoryIcon id={c.id} size={16} /> {catName(c)}
            </div>
            <div className="pm-grid">{items.filter((it) => it.catId === c.id).map(card)}</div>
          </div>
        ))}
        {!items.length && <div className="pm-empty">{tr('panels.mk.catalogSoon')}</div>}
      </>
    )
  } else if (active === 'installed') {
    const list = installedItems
    body = (
      <>
        <div className="pm-sech">
          {tr('panels.market.installed')} <span className="pm-n">{tr('panels.mk.countN',{n:list.length})}</span>
        </div>
        {groupPluginsBySource(list, (it) => ({ cli: it.plugin?.cli ?? 'eas', system: it.plugin?.system })).map((g) => (
          <div key={g.key} role="group" aria-label={tr(g.titleKey)}>
            <div className="pm-sech pm-sech-sub">{tr(g.titleKey)} <span className="pm-n">{tr('panels.mk.countN',{n:g.items.length})}</span></div>
            <div className="pm-grid">{g.items.map(card)}</div>
          </div>
        ))}
        {!list.length && <div className="pm-empty">{tr('panels.mk.noneInstalled')}</div>}
      </>
    )
  } else {
    const c = MARKET_CATEGORIES.find((x) => x.id === active)
    const list = items.filter((it) => it.catId === active)
    body = (
      <>
        <div className="pm-sech">
          {c && <CategoryIcon id={c.id} size={16} />} {c ? catName(c) : undefined} <span className="pm-n">{tr('panels.mk.countN',{n:list.length})}</span>
        </div>
        {list.length ? <div className="pm-grid">{list.map(card)}</div> : <div className="pm-empty">{tr('panels.mk.catEmpty')}</div>}
      </>
    )
  }

  return createPortal(
    <PopExit><div className="pm-back" onMouseDown={onClose}>
      <div className="pm-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="pm-side">
          <h1 className="pm-title">{tr('panels.mk.title')}</h1>
          <p className="pm-sub">{tr('panels.mk.subtitle')}</p>
          <nav className="pm-nav">
            <div className="pm-navg">{tr('panels.mk.browse')}</div>
            <button className={`pm-navb${active === 'featured' ? ' on' : ''}`} onClick={() => {setActive('featured');setSelected(null)}}>
              <span className="pm-ci">
                <CategoryIcon id="featured" />
              </span>
              <span className="pm-cn">{tr('panels.mk.featured')}</span>
              <span className="pm-cc">{items.length}</span>
            </button>
            <button className={`pm-navb${active === 'installed' ? ' on' : ''}`} onClick={() => {setActive('installed');setSelected(null)}}>
              <span className="pm-ci">
                <CategoryIcon id="installed" />
              </span>
              <span className="pm-cn">{tr('panels.market.installed')}</span>
              <span className="pm-cc">{installedItems.length}</span>
            </button>
            <div className="pm-navg">{tr('panels.mk.categories')}</div>
            {MARKET_CATEGORIES.map((c) => (
              <button key={c.id} className={`pm-navb${active === c.id ? ' on' : ''}`} onClick={() => {setActive(c.id);setSelected(null)}}>
                <span className="pm-ci">
                  <CategoryIcon id={c.id} />
                </span>
                <span className="pm-cn">{catName(c)}</span>
                <span className="pm-cc">{catCount(c.id)}</span>
              </button>
            ))}
          </nav>
        </div>
        <div className="pm-main">
          <div className="pm-head">
            <div className="pm-search">
              <span className="pm-mag">⌕</span>
              <input className="ui-input ui-input--lg" value={q} onChange={(e) => {setQ(e.target.value);setSelected(null)}} placeholder={tr('panels.mk.searchPh')} autoFocus />
            </div>
            <button className="cpk-btn ghost ui-btn ui-btn--lg" title={tr('panels.mk.checkTip')} aria-label={tr('panels.mk.checkUpdates')} disabled={refreshing || !!busy || !!confirm} onClick={() => void refreshRegistry()}>
              <RefreshIcon size={14} /><span>{refreshing ? tr('panels.mk.checking') : tr('panels.mk.checkUpdates')}</span>
            </button>
            <button className="pm-close ui-btn ui-btn--icon ui-btn--lg" title={tr('panels.mk.close')} onClick={onClose}>
              <CloseIcon size={16} />
            </button>
          </div>
          <div className="pm-sources">
            <label>{tr('panels.mk.sourceLabel')} <select aria-label={tr('panels.mk.sourceLabel')} value={sourceId} disabled={!!busy||!!confirm} onChange={e=>setSourceId(e.target.value)}><option value="">{tr('panels.mk.easOfficial')}</option>{sources.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            <button className="cpk-btn ghost ui-btn ui-btn--lg" disabled={!!busy||!!confirm} onClick={()=>setSourceForm(v=>!v)}>{tr('panels.mk.addSource')}</button>
            {sourceId&&<button className="cpk-btn ghost ui-btn ui-btn--lg" disabled={!!busy||!!confirm} onClick={()=>void changeSources('remove')}>{tr('panels.mk.removeSource')}</button>}
          </div>
          {sourceForm&&<section className="pm-source-form" aria-label={tr('panels.mk.addSource')}>
            <b>{tr('panels.mk.addCatalog')}</b>
            <p>{tr('panels.mk.sourceHelp')}</p>
            <input aria-label={tr('panels.mk.sourceName')} placeholder={tr('panels.mk.sourceName')} maxLength={80} value={sourceName} onChange={e=>setSourceName(e.target.value)}/>
            <input aria-label={tr('panels.mk.sourceUrlLabel')} placeholder="https://example.com/plugins/registry.json" value={sourceUrl} onChange={e=>setSourceUrl(e.target.value)}/>
            <button className="cpk-btn primary ui-btn ui-btn--lg ui-btn--primary" disabled={!!busy||!sourceName.trim()||!sourceUrl.trim()} onClick={()=>void changeSources('add')}>{tr('panels.mk.addSourceBtn')}</button>
          </section>}
          {err && <div className="pm-err">{err}</div>}
          {reg && reg !== 'error' && reg.stale && <div className="pm-err">{tr('panels.mk.staleWarn')}</div>}
          {/* 2026-10-04：统计是给排障看的，退到极弱一行，与上面「市场来源」同一条左边线 */}
          {reg && reg !== 'error' && <div className="pm-reg-summary">{tr('panels.mk.regSummary',{pub:reg.entries.length,pending:reg.unavailable.length})}</div>}
          {reg === 'error' && <div className="pm-err">{tr('panels.mk.regError')}</div>}
          <div className="pm-body" ref={listRef} hidden={!!selectedItem}>{body}</div>
          {selectedItem && <div className="pm-body pm-detail" role="region" aria-label={tr('panels.mk.detailAria',{name:selectedItem.displayName})}>
            <button className="pm-detail-back" onClick={backToList}>{tr('panels.mk.backToList')}</button>
            <div className="pm-detail-hero"><PluginLogo name={selectedItem.name} brandColor={selectedItem.brandColor} eas={selectedItem.plugin ? selectedItem.plugin.cli === 'eas' : !!selectedItem.reg} iconDataUrl={selectedItem.plugin?.iconDataUrl ?? selectedItem.reg?.iconDataUrl} /><div><div className="pm-detail-kicker">{tr('panels.mk.detailKicker',{v:selectedItem.reg?.version ? `v${selectedItem.reg.version}` : selectedItem.plugin?.version ? `v${selectedItem.plugin.version}` : tr('panels.mk.noVersion')})}</div><h2>{selectedItem.displayName}<OriginBadge plugin={selectedItem.plugin} tr={tr} /><SpendsTag spends={selectedItem.reg?.spends ?? selectedItem.plugin?.spends} /></h2><p>{selectedItem.reg?.detail?.summary ?? selectedItem.description ?? tr('panels.mk.noSummary')}</p></div>{selectedItem.reg && selectedSameSource && (!selectedItem.installed || selectedAction) && <button className="cpk-btn primary ui-btn ui-btn--lg ui-btn--primary pm-detail-action" disabled={!!busy || !!confirm || refreshing} onClick={() => void startInstall(selectedItem.name)}>{selectedAction === 'update' ? tr('panels.mk.updatePlugin') : selectedAction === 'migrate' ? tr('panels.mk.migrate') : tr('panels.mk.installPlugin')}</button>}</div>
            {selectedItem.reason && <div className="pm-detail-warning">{tr('panels.mk.notOpenReason',{reason:selectedItem.reason})}</div>}
            {!selectedSameSource && selectedItem.reg && <div className="pm-detail-warning">{tr('panels.mk.crossSource')}</div>}
            {selectedItem.plugin?.shadowedBuiltin && <div className="pm-detail-warning">{selectedItem.plugin.shadowedBuiltin}</div>}
            {selectedItem.plugin?.authoredNote && <div className="pm-detail-warning" data-testid="pm-authored-note">{selectedItem.plugin.authoredNote}</div>}
            <div className="pm-detail-grid">
              <section><h3>{tr('panels.mk.secScenarios')}</h3>{selectedItem.reg?.detail?.scenarios?.length ? <ul>{selectedItem.reg.detail.scenarios.map((x,i)=><li key={i}>{x}</li>)}</ul> : <p>{tr('panels.mk.noScenarios')}</p>}</section>
              <section><h3>{tr('panels.mk.secHowTo')}</h3>{selectedItem.reg?.detail?.steps?.length ? <ol>{selectedItem.reg.detail.steps.map((x,i)=><li key={i}>{x}</li>)}</ol> : <p>{tr('panels.mk.noSteps')}</p>}</section>
              <section className="pm-detail-wide"><h3>{tr('panels.mk.secCaps')}</h3>{selectedItem.reg?.detail?.capabilities?.length ? <div className="pm-detail-capabilities">{selectedItem.reg.detail.capabilities.map((x,i)=><div key={i}><b>{x.title}</b><span>{x.kind==='tool' ? tr('panels.mk.kindTool') : x.kind==='panel' ? tr('panels.mk.kindPanel') : tr('panels.mk.kindTip')}</span><p>{x.description}</p>{x.tool && <code>{x.tool}</code>}</div>)}</div> : <p>{tr('panels.mk.noCaps')}</p>}</section>
              <section><h3>{tr('panels.mk.secPerms')}</h3><p>{tr('panels.mk.permsSentence',{perms:selectedItem.reg?.permissions && Object.values(selectedItem.reg.permissions).flat().length ? Object.values(selectedItem.reg.permissions).flat().map(x=>PERM_LABEL(x)).join(tr('panels.mk.listSep')) : tr('panels.mk.noCanvasPerms')})}</p><p>{selectedItem.reg?.detail?.dataUse ?? tr('panels.mk.noDataUse')}</p></section>
              <section><h3>{tr('panels.mk.secCompat')}</h3><p>{selectedItem.reg?.detail?.limitations ?? tr('panels.mk.noLimits')}</p><p>{(() => { const k = originSourceKey(pluginOrigin(selectedItem.plugin)); return k ? tr(k) : tr('panels.mk.sourceIs',{src:selectedItem.plugin?.marketSource?.url ?? (sourceId ? sources.find(s=>s.id===sourceId)?.name ?? tr('panels.mk.externalMarket') : tr('panels.mk.easOfficialMarket'))}) })()}</p></section>
              <section className="pm-detail-wide"><h3>{tr('panels.mk.secChangelog')}</h3><p>{selectedItem.reg?.detail?.changelog ?? tr('panels.mk.noChangelog')}</p>{selectedItem.reg?.detail?.supportUrl && <p>{tr('panels.mk.support',{url:selectedItem.reg.detail.supportUrl})}</p>}</section>
            </div>
          </div>}
        </div>
      </div>

      {/* 权限确认框（层级高于市场弹窗）*/}
      {confirm && <PluginInstallConsent pending={confirm} source={sources.find(s=>s.id===sourceId)?.url} onCancel={() => setConfirm(null)} onConfirm={() => void commitInstall()} />}
      {setupPlugin && <div onMouseDown={e => e.stopPropagation()}><PluginConfigurationControls key={setupPlugin.id} plugin={setupPlugin} initialOpen onClose={() => setSetupPlugin(null)}
        // 2026-09-30：装完配好、测试连通后直接「开始对话」——关掉市场，新开一个接好它的对话（没有面板的插件才有这一步）
        onStartChat={chatEligible(setupPlugin) ? () => { const plugin = setupPlugin; setSetupPlugin(null); void openPluginChat(plugin).then(r => { if (r.ok) onClose(); else setErr(tr('panels.market.errNoFrame')) }) } : undefined} /></div>}
    </div></PopExit>,
    document.body
  )
}
