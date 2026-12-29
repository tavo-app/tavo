import { useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../../i18n.ts'
import { OmpLoginPanel } from './OmpLoginPanel'
import { emptyMenuEntersProviders, groupOmpModels, ompProviderConnected, pendingSlotOf, providerModelsReady, reduceOmpMenu, type OmpProviderGroup } from './ompModelMenuState.ts'
import { ompProviderFromSelector } from '../../../../shared/ompProvider.ts'
import type { OmpLoginState } from '../../../../shared/ompLogin.ts'
import type { AgentChatModelCatalog, CliInfo } from '../../../../shared/agentChat.ts'
import { ProviderBrandIcon } from '../../ui/ProviderBrandIcon'
import { Dango } from '../../ui/mascot/Dango'
import { LoginChromeContext } from './loginChrome.ts'
import { CLI_SETUP_CHANGED } from './cliSetupSignal'

/** 本机引擎（upstream `docs/providers.md` 的 Built-in local engines）：不在 auth-broker 名单里，
 *  keyless、自动发现。**只在用户选中某一家时才进它的链路**，不在列表里暴露本机模型（2026-11-06）。 */
const LOCAL_ENGINES: readonly { id: string; name: string }[] = [
  { id: 'ollama', name: 'Ollama' },
  { id: 'lm-studio', name: 'LM Studio' },
  { id: 'llama.cpp', name: 'llama.cpp' }
]
import { SemanticIcon } from '../../ui/SemanticIcons'
import { ComposerPopoverContext } from './ComposerPopoverContext'
import { PopExit } from '../../ui/PopExit'

let pendingAfterLogin: string | null = null

export interface OmpModelMenuProps {
  cli: Pick<CliInfo, 'id' | 'displayName'>
  catalog: AgentChatModelCatalog
  value?: string
  disabled?: boolean
  agentLeafId?: string
  onChange: (selector: string) => void
  onRefreshModels?: () => void
  onDone?: (ok: boolean) => void
  /** 厂商列表还在读的时候通知外层：这段时间不画面板，只留屏幕中间那团「团子 + 一行字」 */
  onProvidersLoading?: (busy: boolean) => void
}

/** 启动页、对话态与设置页共用的多厂商模型与授权菜单。当前对话只经 onChange 回调，不写全局默认。 */
export function OmpModelMenu({ cli, catalog, value, disabled, onChange, onRefreshModels, onDone, agentLeafId, onProvidersLoading }: OmpModelMenuProps): React.JSX.Element {
  const t = useT()
  const [menu, dispatch] = useReducer(reduceOmpMenu, { k: 'models' })
  const [models, setModels] = useState(catalog.models)
  const [authProviders, setAuthProviders] = useState<{ id: string; name: string }[] | null>(null)
  const [provFailed, setProvFailed] = useState(false)
  const [login, setLogin] = useState<OmpLoginState | null>(null)
  /** 刚登录成功、模型清单还没回来的那家（栏位显示加载态，暂不可选） */
  const [pendingProvider, setPendingProvider] = useState<string | null>(pendingAfterLogin)
  const [query, setQuery] = useState('')
  const [activeProvider, setActiveProvider] = useState<string | undefined>(() => ompProviderFromSelector(value))
  const [portalReady, setPortalReady] = useState(false)
  const [err, setErr] = useState('')
  const [refreshError, setRefreshError] = useState(false)
  const [freshProbe, setFreshProbe] = useState(false)

  const aliveRef = useRef(true)
  const onDoneRef = useRef(onDone)
  const refreshRef = useRef(onRefreshModels)
  /** 没连任何厂商时菜单只自动进一次连接列表（用户自己回到别的页不再弹） */
  const autoProviders = useRef(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const chrome = useContext(LoginChromeContext)
  const inPanel = chrome !== null
  /** 登录面板徽标的入场起点（点选那个 logo 的屏幕矩形）；只在点击时给，恢复/自动进入时为 null */
  const [enterFrom, setEnterFrom] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  onDoneRef.current = onDone
  refreshRef.current = onRefreshModels

  useEffect(() => {
    setModels(catalog.models)
    setFreshProbe(catalog.modelCatalog.status === 'ready' && catalog.modelCatalog.source === 'probe')
  }, [catalog.models, catalog.modelCatalog.status, catalog.modelCatalog.source])
  useEffect(() => { setQuery('') }, [menu.k])
  const popover = useContext(ComposerPopoverContext)
  useEffect(() => setPortalReady(true), [])
  useEffect(() => { const provider = ompProviderFromSelector(value); if (provider) setActiveProvider(provider) }, [value])
  useEffect(() => {
    if (!popover) return
    popover.setTitle(menu.k === 'providers' ? t('chat.ompMenu.connect') : null)
    return () => popover.setTitle(null)
  }, [menu.k, popover, t])
  useEffect(() => {
    aliveRef.current = true
    const off = window.api.omp.onLogin((raw) => {
      if (!aliveRef.current) return
      const st = raw as OmpLoginState
      setLogin(st)
      if (st.phase !== 'done') return
      dispatch({ k: 'authorized' })
      pendingAfterLogin = st.provider
      setPendingProvider(st.provider)
      void (async () => {
        try {
          const next = await window.api.omp.listModels()
          if (!aliveRef.current) return
          setModels(next)
          setFreshProbe(true)
          setRefreshError(false)
          refreshRef.current?.()
        } catch {
          if (aliveRef.current) setRefreshError(true)
          setFreshProbe(false)
        } finally {
          if (aliveRef.current) { pendingAfterLogin = null; setPendingProvider(null) }
        }
      })()
    })
    return () => {
      aliveRef.current = false
      off()
      void window.api.omp.cancelLogin()
    }
  }, [])

  useEffect(() => {
    if (menu.k !== 'providers' || authProviders !== null) return
    setProvFailed(false)
    void window.api.omp.listAuthProviders().then((list) => {
      if (aliveRef.current) setAuthProviders(list)
    }).catch(() => {
      if (aliveRef.current) setProvFailed(true)
    })
  }, [menu.k, authProviders])
  // 首启确认之前 omp:listAuthProviders 回的是 []（主进程 QUIET 替身，不起 omp）：不当最终结果，
  // 「配置变了」（含首启确认成功）时把空表清掉，下次进服务商页重新拉。拉到真名单的不动
  useEffect(() => {
    const resetEmpty = (): void => setAuthProviders((cur) => (cur && cur.length === 0 ? null : cur))
    window.addEventListener(CLI_SETUP_CHANGED, resetEmpty)
    return () => window.removeEventListener(CLI_SETUP_CHANGED, resetEmpty)
  }, [])

  const startLogin = async (provider: string): Promise<void> => {
    setErr('')
    setLogin({ provider, phase: 'starting', lines: [] })
    try {
      const result = await window.api.omp.startLogin(provider)
      if (aliveRef.current && !result.ok) setLogin({ provider, phase: 'failed', lines: [], error: result.error ?? t('chat.ompSetup.loginStartFail') })
    } catch {
      if (aliveRef.current) setLogin({ provider, phase: 'failed', lines: [], error: t('chat.ompSetup.loginConnFail') })
    }
  }
  const chooseModel = (selector: string): void => {
    onChange(selector)
    dispatch({ k: 'select-model', selector })
    onDoneRef.current?.(true)
    popover?.close?.()
  }
  /** 点厂商行时顺手记下那个 logo 的屏幕位置：登录面板把徽标从它「浓缩」着落到标题栏（见 OmpLoginPanel 的 FLIP）。 */
  const connectProvider = (provider: string, connected: boolean, logo?: Element | null): void => {
    const r = logo?.getBoundingClientRect()
    setEnterFrom(r && r.width > 0 ? { x: r.x, y: r.y, w: r.width, h: r.height } : null)
    setLogin(null)
    dispatch({ k: 'connect', provider, connected })
  }

  const groups = useMemo(() => groupOmpModels(models), [models])
  useEffect(() => {
    if (!pendingProvider) return
    if (!models.some((m) => m.id.startsWith(`${pendingProvider}/`))) return
    pendingAfterLogin = null
    setPendingProvider(null)
  }, [models, pendingProvider])
  // 刚连上的那家：清单里还没有它，就先把它的栏位摆出来、标成加载中（可选的是别家）
  const pendingSlot = pendingSlotOf(pendingProvider, groups)
  useEffect(() => { if (pendingSlot) setActiveProvider(pendingSlot) }, [pendingSlot])

  // 设置面板的标题栏跟着当前这一步走（标题只出现一次，见 loginChrome.ts）：
  // 连接厂商 / 连接你的 AI 账号 / 选择模型 / 模型；能往回走的时候给左上角一个返回。
  useEffect(() => {
    if (!chrome) return
    const localName = menu.k === 'local' ? (LOCAL_ENGINES.find((e) => e.id === menu.provider)?.name ?? menu.provider) : ''
    const title = menu.k === 'providers' ? t('chat.ompMenu.connect')
      : menu.k === 'local' ? localName
      : menu.k === 'auth' ? t('chat.ompLogin.tConnect')
      : menu.k === 'providerModels' ? t('chat.ompMenu.selectModel')
      : t('chat.ompMenu.models')
    const back = menu.k === 'providers' && groups.length > 0
      ? { label: t('chat.ompLogin.back'), run: () => dispatch({ k: 'back-models' }) }
      : menu.k === 'local'
        ? { label: t('chat.ompLogin.back'), run: () => dispatch({ k: 'add-provider' }) }
      : menu.k === 'auth'
        ? { label: t('chat.ompLogin.back'), run: () => { void window.api.omp.cancelLogin(); setLogin(null); dispatch({ k: 'add-provider' }) } }
        : undefined
    chrome.set({ title, ...(menu.k === 'auth' ? { help: t('chat.ompLogin.introDefault') } : {}), back })
    return () => chrome.set(null)
  }, [menu.k, groups.length, chrome, t, menu.k === 'local' ? menu.provider : ''])

  // 厂商列表打开就能直接打字（省掉先点搜索框那一步）
  useEffect(() => {
    if (menu.k !== 'providers') return
    const timer = window.setTimeout(() => searchRef.current?.focus(), 30)
    return () => window.clearTimeout(timer)
  }, [menu.k])
  // 一个厂商都没连（探测有确切答案）：直接给连接列表，别摆「状态未知 / 没有匹配项」那块空的模型区（2026-10-25）
  useEffect(() => {
    if (!emptyMenuEntersProviders({ view: menu.k, groupCount: groups.length, definitive: freshProbe, idle: true, tried: autoProviders.current })) return
    autoProviders.current = true
    dispatch({ k: 'add-provider' })
  }, [menu.k, groups.length, freshProbe])
  const providerName = (id: string): string => authProviders?.find((p) => p.id === id)?.name ?? id
  const normalizedQuery = query.trim().toLowerCase()
  const modelGroups = (menu.k === 'providerModels' ? groups.filter((g) => g.id === menu.provider) : groups)
    .map((g) => ({ ...g, models: g.models.filter((m) => !normalizedQuery || m.label.toLowerCase().includes(normalizedQuery) || m.id.toLowerCase().includes(normalizedQuery) || providerName(g.id).toLowerCase().includes(normalizedQuery)) }))
    .filter((g) => g.models.length > 0)
  /** 厂商列表还在读（还没结果、也没失败）：这一小段时间整块面板都不该露脸 */
  const providersLoading = menu.k === 'providers' && authProviders === null && !provFailed
  const loadingSink = useRef(onProvidersLoading)
  loadingSink.current = onProvidersLoading
  useEffect(() => { loadingSink.current?.(providersLoading) }, [providersLoading])
  const providerRows = (authProviders ?? []).filter((p) => !normalizedQuery || p.name.toLowerCase().includes(normalizedQuery) || p.id.includes(normalizedQuery))
  // 本机引擎（Ollama / LM Studio / llama.cpp）**不走 auth-broker**：omp 自动发现、keyless，
  // 所以它们不在厂商名单里，而是从模型目录里认出来（2026-11-06，查 upstream docs/providers.md「Built-in local engines」）。
  const localEngines = LOCAL_ENGINES.filter((e) => !normalizedQuery || e.id.includes(normalizedQuery) || e.name.toLowerCase().includes(normalizedQuery))
  const modelUnavailable = !freshProbe && (catalog.modelCatalog.status === 'error' || refreshError)
  /** 清单还在读（厂商列表也没回来时最先看到的就是这个）：这时候只能说「正在加载」，不能说「没有模型」 */
  const catalogLoading = catalog.modelCatalog.status === 'loading'
  const backToggle = (): React.JSX.Element => {
    const button = <button type="button" className="ui-btn ui-btn--icon ui-btn--ghost ui-btn--sm omp-menu-back" data-action="back-models" aria-label={t('chat.ompMenu.back')} onClick={() => dispatch({ k: 'back-models' })}>‹</button>
    return portalReady && popover?.leading.current ? createPortal(<PopExit>{button}</PopExit>, popover.leading.current) : button
  }
  const searchField = (label: string): React.JSX.Element => (
    <span className="omp-menu-search" data-omp-search>
      <SemanticIcon kind="search" size={12} />
      <input
        ref={searchRef}
        className="ui-input"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={label}
        aria-label={label}
        spellCheck={false}
        autoComplete="off"
      />
      {query && (
        <button type="button" className="ui-btn ui-btn--icon ui-btn--ghost ui-btn--sm omp-menu-search-clear" data-action="clear-search" aria-label={t('chat.ompMenu.clearSearch')} onClick={() => setQuery('')}>×</button>
      )}
    </span>
  )

  const renderModelRows = (group: OmpProviderGroup): React.JSX.Element[] => group.models.map((model) => {
    const bareId = model.id.startsWith(`${group.id}/`) ? model.id.slice(group.id.length + 1) : model.id
    return <button type="button" className={`omp-menu-model${value === model.id ? ' on' : ''}`} data-action="choose-model" data-provider={group.id} data-model={model.id} data-model-id={bareId} disabled={disabled} key={model.id} onClick={() => chooseModel(model.id)}>
      <span><strong>{model.label}</strong><small>{bareId}</small></span>{value === model.id && <span aria-label="selected">✓</span>}
    </button>
  })

  const renderGroups = (): React.JSX.Element => (
    <div className="omp-menu-scroll">
      {modelGroups.map((group) => (
        <section className="omp-menu-group" data-provider-group={group.id} key={group.id}>
          <div className="omp-menu-provider"><ProviderBrandIcon className="omp-menu-logo" providerId={group.id} /><strong>{providerName(group.id)}</strong><span>{modelUnavailable ? t('chat.ompMenu.unknown') : t('chat.ompMenu.connected')}</span></div>
          {renderModelRows(group)}
        </section>
      ))}
      {modelGroups.length === 0 && <div className="omp-menu-empty">{t('chat.ompMenu.noData')}</div>}
    </div>
  )

  const renderMasterDetail = (): React.JSX.Element => {
    const activeGroup = modelGroups.find((group) => group.id === activeProvider) ?? modelGroups[0]
    const activePending = pendingSlot !== null && (!activeGroup || activeProvider === pendingSlot || !modelGroups.some((g) => g.id === activeProvider))
    const activeId = activePending ? pendingSlot : activeGroup?.id
    if (!activeId) return <div className="omp-menu-empty">{t('chat.ompMenu.noData')}</div>
    return <div className="omp-menu-split">
      <aside className="omp-menu-rail" data-provider-rail>
        {modelGroups.map((group) => <button type="button" className={`omp-menu-provider-row omp-menu-provider-choice${activeId === group.id ? ' on' : ''}`} data-action="select-provider" data-provider={group.id} key={group.id} onClick={() => setActiveProvider(group.id)}><ProviderBrandIcon className="omp-menu-logo" providerId={group.id} /><span><strong>{providerName(group.id)}</strong></span></button>)}
        {/* 刚连上的那家：栏位先摆出来，清单没回来之前不可选（别的厂商照常可选） */}
        {pendingSlot && <button type="button" className={`omp-menu-provider-row omp-menu-provider-choice${activeId === pendingSlot ? ' on' : ''}`} data-action="select-provider" data-provider={pendingSlot} data-pending="true" disabled aria-busy="true"><ProviderBrandIcon className="omp-menu-logo" providerId={pendingSlot} /><span><strong>{providerName(pendingSlot)}</strong><small>{t('chat.startupModel.loadingModels')}</small></span></button>}
      </aside>
      <section className="omp-menu-detail" data-model-detail>
        <div className="omp-menu-context"><ProviderBrandIcon className="omp-menu-logo" providerId={activeId} /><div><strong>{providerName(activeId)}</strong><small>{activePending ? t('chat.startupModel.loadingModels') : modelUnavailable ? t('chat.ompMenu.unknown') : t('chat.ompMenu.connected')}</small></div></div>
        {activePending
          ? <div className="omp-menu-empty" role="status" aria-busy="true">{t('chat.startupModel.loadingModels')}</div>
          : <div className="omp-menu-scroll">{renderModelRows(activeGroup)}</div>}
      </section>
    </div>
  }

  return (
    <div className="omp-menu" data-omp-model-menu>
      {err && <div className="ac-login-err" role="alert">{err}</div>}
      {menu.k === 'models' && (
        <>
          <div className="omp-menu-head">
            {!inPanel && <div><strong>{t('chat.ompMenu.models')}</strong><small>{t('chat.ompMenu.next')}</small></div>}
            <span className="omp-menu-head-right"><span>{t('chat.ompMenu.onlyCurrent')}</span>{searchField(t('chat.ompMenu.searchModel'))}</span>
          </div>
          {modelUnavailable && <div className="omp-menu-unknown" role="status">{t('chat.ompMenu.unknown')}</div>}
          {groups.length === 0 && !modelUnavailable && !pendingSlot
            ? (catalogLoading
              ? <div className="omp-menu-empty" role="status" aria-busy="true" data-models-loading>{t('chat.startupModel.loadingModels')}</div>
              : <div className="omp-menu-empty">{t('chat.ompMenu.noModels')}</div>)
            : renderMasterDetail()}
        </>
      )}

      {menu.k === 'providers' && (
        <>
          {groups.length > 0 && portalReady && popover?.leading.current && backToggle()}
          {!(portalReady && popover?.leading.current) && (
            <div className="omp-menu-head">
              {!inPanel && groups.length > 0 && backToggle()}
              {!inPanel && <div><strong>{t('chat.ompMenu.connect')}</strong><small>{t('chat.ompMenu.connectIntro')}</small></div>}
              <span className="omp-menu-head-right">{searchField(t('chat.ompMenu.searchProvider'))}</span>
            </div>
          )}
          {/* 顶栏被 ComposerPopover 接管时没有标题行，搜索单独占一行（仍然常驻，不折叠） */}
          {portalReady && popover?.leading.current && <div className="omp-menu-search-row">{searchField(t('chat.ompMenu.searchProvider'))}</div>}
          <div className="omp-menu-scroll">
            {provFailed && <div className="omp-menu-empty" role="alert">{t('chat.ompMenu.providerListFail')}<button type="button" className="ui-btn ui-btn--sm" onClick={() => setAuthProviders(null)}>{t('chat.ompMenu.retry')}</button></div>}
            {providersLoading && (
              <div className="omp-menu-loading" role="status" aria-busy="true" data-providers-loading>
                <Dango state="wait" size={48} />
                <span>{t('chat.startupModel.loadingModels')}</span>
              </div>
            )}
            {providerRows.map((provider) => {
              const connected = freshProbe && ompProviderConnected(catalog, provider.id)
              return <button type="button" className="omp-menu-provider-row" data-action="choose-provider" data-provider={provider.id} key={provider.id} onClick={(event) => connectProvider(provider.id, connected, event.currentTarget.querySelector('.omp-menu-logo'))}><ProviderBrandIcon className="omp-menu-logo" providerId={provider.id} /><span><strong>{provider.name}</strong><small>{connected ? t('chat.ompMenu.connected') : t('chat.ompMenu.notConnected')}</small></span></button>
            })}
            {authProviders !== null && providerRows.length === 0 && !provFailed && <div className="omp-menu-empty">{t('chat.ompMenu.noData')}</div>}
            {/* 本机部署：选一家才进它的链路（有模型直接选，没有就教怎么跑起来） */}
            {localEngines.length > 0 && (
              <div className="omp-menu-local" data-omp-local>
                <span className="omp-menu-local-label">{t('chat.ompMenu.localSection')}</span>
                {localEngines.map((e) => (
                  <button type="button" className="omp-menu-provider-row" data-action="choose-local" data-provider={e.id} key={e.id} onClick={() => dispatch({ k: 'connect-local', provider: e.id })}>
                    <ProviderBrandIcon className="omp-menu-logo" providerId={e.id} />
                    <span><strong>{e.name}</strong><small>{(() => { const n = groups.find((g) => g.id === e.id)?.models.length ?? 0; return n > 0 ? t('chat.ompMenu.localCount', { n }) : t('chat.ompMenu.localStart') })()}</small></span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {menu.k === 'auth' && (
        <OmpLoginPanel
          state={login}
          providerId={menu.provider}
          provider={providerName(menu.provider)}
          enterFrom={enterFrom ?? undefined}
          onEntered={() => setEnterFrom(null)}
          onStart={() => void startLogin(menu.provider)}
          onCancel={() => window.api.omp.cancelLogin()}
          onSwitch={async () => { await window.api.omp.cancelLogin(); if (aliveRef.current) { setLogin(null); dispatch({ k: 'add-provider' }) } }}
          onContinue={() => dispatch({ k: 'authorized' })}
        />
      )}

      {menu.k === 'local' && (() => {
        const engine = LOCAL_ENGINES.find((e) => e.id === menu.provider)
        const group = groups.find((g) => g.id === menu.provider)
        return (
          <>
            <div className="omp-menu-head"><span className="omp-menu-head-right">{searchField(t('chat.ompMenu.searchModel'))}</span></div>
            {group && group.models.length > 0 ? (
              <div className="omp-menu-scroll">{renderModelRows(group)}</div>
            ) : (
              <div className="omp-menu-local-chain">
                <p>{t('chat.ompMenu.localMissing', { name: engine?.name ?? menu.provider })}</p>
                <button type="button" className="ui-btn" onClick={() => refreshRef.current?.()}>{t('chat.ompMenu.localRetry')}</button>
              </div>
            )}
          </>
        )
      })()}

      {menu.k === 'providerModels' && (() => {
        // 登录回调之后这一步：清单没回来就先说「正在加载模型」，回来了才摆模型；选完直接收面板
        const ready = providerModelsReady(menu.provider, models)
        return <>
          <div className="omp-menu-head"><div><strong>{t('chat.ompLogin.saved')}</strong><small>{t('chat.ompMenu.selectModel')}</small></div></div>
          {ready ? renderGroups() : <div className="omp-menu-empty" role="status" aria-busy="true" data-models-loading>{t('chat.startupModel.loadingModels')}</div>}
        </>
      })()}

      {menu.k === 'models' && <div className="omp-menu-foot"><button type="button" className="ui-btn ui-btn--primary" onClick={() => dispatch({ k: 'add-provider' })}>＋ {t('chat.ompMenu.addProvider')}</button></div>}
    </div>
  )
}
