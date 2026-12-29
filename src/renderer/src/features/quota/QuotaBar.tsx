
import { useCallback, useEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react'
import { useStore } from '../../store'
import { useAccounts } from '../accounts/useAccounts'
import { quotaSegments, ringModel, textModel } from './segments'
import { MAIN_ACCOUNT, nextQuotaAccount, quotaAccountView } from './accountView'
import { QuotaPanel, QuotaRingChip } from './QuotaRing'
import { readOmpQuotaFocus, readPinnedOmpProvider, selectOmpQuotaView, setPinnedOmpProvider, subscribeOmpQuotaView } from './ompProviderPreference'
import { ompProviderFromSelector } from '../../../../shared/ompProvider'
import type { OmpQuotaProviderOption } from './QuotaRing'
import { showsIcon } from './quotaMode'
import { readQuotaMode, subscribeQuotaMode } from './quotaModeStore'
import { useT } from '../../i18n.ts'
import type { QuotaSnapshot } from '../../../../shared/quota'
import { publishPrefs, usePrefsLive, type PrefsSnapshot } from '../../prefsLive'
import { snapshotThenPush, useSubscription } from '../../ui/effects.ts'
import { RootMark } from '../../ui/RootMark'
import { HOVER_LEAVE_MS } from '../../ui/hoverTiming'
import './quotaBar.css'

/** 开关记在 localStorage：它是「这台机器上我想不想看见它」这种个人偏好，
 *  不值得为它开一条 IPC，也不该跟着项目走。 */
const KEY = 'eas.quotaBar.on'

export function readQuotaBarOn(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function setQuotaBarOn(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    /* 隐私模式之类读不了 —— 那就这次会话内有效，不值得报错 */
  }
  window.dispatchEvent(new CustomEvent('eas:quotaBar'))
}

/** 额度读取是不是「同意了、还扣着没读」（F8）：只在 macOS（钥匙串在那儿）、已同意、`quotaReleased === false`、装了 Claude Code 时为真。
 *  prefs 还没读回来（null）当不是 —— 不替他点放行 */
function quotaPendingRead(prefs: PrefsSnapshot | null, claudeInstalled: boolean): boolean {
  return window.api.platform === 'darwin' && prefs?.quotaApiConsent === true && prefs.quotaReleased === false && claudeInstalled
}

/** 放行额度读取（主进程写 true 并补拉一次），把回来的整份偏好交给 prefsLive。失败安静吞掉：额度条照旧显示「还没读取」 */
async function releaseQuota(): Promise<void> {
  try {
    publishPrefs(await window.api.quota.release())
  } catch {
    /* 主进程没接上就是没放行，界面不变 */
  }
}

/** 悬停 / 固定指向的是哪个图标、它当时在屏幕上的位置（面板按它定位） */
interface Anchor { id: string; rect: DOMRect }
/** 鼠标从图标移向面板要穿过 8px 的缝，给一点时间，别一离开就收 */
const LEAVE_MS = HOVER_LEAVE_MS // 悬停面板收起宽限：全应用一个值（ui/hoverTiming.ts）

/** 两种形态：
 *  · `float` —— 画布模式，右上角悬浮
 *  · `inline` —— 分屏模式，嵌在标签栏右端
 *
 *  分屏不能照搬悬浮：那儿是终端的内容区，一条 pill 压在上面会挡住第一行。
 *  标签栏右端本来就是空的，嵌进去既看得见又不占任何人的地方。 */
export function QuotaBar({ variant = 'float' }: { variant?: 'float' | 'inline' } = {}): JSX.Element | null {
  const tr = useT()
  const [on, setOn] = useState(readQuotaBarOn)
  // 显示形式：设置页一改就立刻反应（订阅自定义事件，不轮询）
  const mode = useSyncExternalStore(subscribeQuotaMode, readQuotaMode)
  const [q, setQ] = useState<QuotaSnapshot>({})
  const quotaFocus = useSyncExternalStore(subscribeOmpQuotaView, readOmpQuotaFocus)
  const pinnedProvider = useSyncExternalStore(subscribeOmpQuotaView, readPinnedOmpProvider)
  const selection = selectOmpQuotaView(quotaFocus, pinnedProvider)
  const [ompProviders, setOmpProviders] = useState<OmpQuotaProviderOption[]>([])
  // 「N 分钟前采到」不能停在渲染那一刻：数据迟迟不来的时候，恰恰是最需要
  // 让人看出「这个数已经旧了」的时候。每分钟自己走一格，代价可以忽略。
  const [, tickNow] = useReducer((x: number) => x + 1, 0)
  useEffect(() => {
    const t = setInterval(tickNow, 60_000)
    return () => clearInterval(t)
  }, [])
  const viewMode = useStore((s) => s.viewMode)
  const wikiOpen = useStore((s) => s.wikiDrawerOpen)
  const resOpen = useStore((s) => s.resDrawerOpen)
  const maximized = useStore((s) => !!s.maximizedNode)
  // 额度直连要用户显式同意（2026-10-11）。没同意、又装了 Claude Code → 显示「未启用」占位而不是空白
  const prefs = usePrefsLive()
  const claudeInstalled = useStore((s) => s.agentCli?.claude === true)
  const claudeConsentOff = prefs?.quotaApiConsent === false && claudeInstalled
  // 同意了、但还扣着没读（F8：新装首启确认后，或系统框被拒 / 没理）→「已同意，还没读取」，点那一段 / 面板里的「读取」才读
  const claudePending = quotaPendingRead(prefs, claudeInstalled)
  const accounts = useAccounts()
  // 主账号是默认视图；其它账号只在本机实际收到过它的对话额度事件后可切换查看。
  const [quotaAccountId, setQuotaAccountId] = useState<string>('default')
  const enableQuotaApi = useCallback(async (): Promise<void> => {
    publishPrefs(await window.api.prefs.set('quotaApiConsent', true))
  }, [])
  const readQuota = useCallback((): void => void releaseQuota(), [])
  const loadOmpProviders = useCallback(async (): Promise<void> => {
    const [catalogResult, authResult] = await Promise.allSettled([
      window.api.agentChat.modelCatalog('omp'),
      window.api.omp.listAuthProviders()
    ])
    const catalog = catalogResult.status === 'fulfilled' ? catalogResult.value : null
    const authProviders = authResult.status === 'fulfilled' ? authResult.value : []
    const snapshot = q.ompByProvider ?? {}
    const ids = new Set<string>(Object.keys(snapshot))
    for (const model of catalog?.models ?? []) {
      const provider = ompProviderFromSelector(model.id)
      if (provider) ids.add(provider)
    }
    const catalogUnknown = !catalog || catalog.modelCatalog.status === 'error'
    const options = [...ids].sort().map((id): OmpQuotaProviderOption => {
      const entry = snapshot[id]
      const model = entry?.quota ? ringModel(entry.quota, Date.now()) : null
      return {
        id,
        name: authProviders.find((p) => p.id === id)?.name ?? id,
        status: entry?.status ?? (catalogUnknown ? 'unknown' : 'ready'),
        percent: model?.top.percent
      }
    })
    setOmpProviders(options)
  }, [q.ompByProvider])
  useEffect(() => {
    void loadOmpProviders()
    const onFocus = (): void => void loadOmpProviders()
    window.addEventListener('focus', onFocus)
    const off = window.api.omp.onLogin((state) => {
      if ((state as { phase?: string }).phase === 'done') void loadOmpProviders()
    })
    return () => {
      window.removeEventListener('focus', onFocus)
      off()
    }
  }, [loadOmpProviders])

  // 披露状态：悬停给 L1，点击固定给 L2（固定时悬停别处不抢走面板）
  const [hover, setHover] = useState<Anchor | null>(null)
  const [pin, setPin] = useState<Anchor | null>(null)
  const leaveTimer = useRef<number | null>(null)
  const cancelLeave = useCallback((): void => {
    if (leaveTimer.current !== null) window.clearTimeout(leaveTimer.current)
    leaveTimer.current = null
  }, [])
  const scheduleLeave = useCallback((): void => {
    cancelLeave()
    leaveTimer.current = window.setTimeout(() => setHover(null), LEAVE_MS)
  }, [cancelLeave])
  useEffect(() => cancelLeave, [cancelLeave])
  const anchorOf = (id: string, el: HTMLElement): Anchor => ({ id, rect: el.getBoundingClientRect() })

  // 开关变化：同一个窗口里 icon 点了要立刻反应，所以走自定义事件而不是轮询
  useEffect(() => {
    const h = (): void => setOn(readQuotaBarOn())
    window.addEventListener('eas:quotaBar', h)
    return () => window.removeEventListener('eas:quotaBar', h)
  }, [])

  useSubscription(snapshotThenPush<unknown>(() => window.api.quota.get(), (cb) => window.api.quota.onData(cb)), (d) => setQ((d ?? {}) as QuotaSnapshot))

  // 固定后：Esc / 点别处 / 窗口尺寸变了（面板位置会错）都收起
  useEffect(() => {
    if (!pin && !hover) return
    const close = (): void => { setPin(null); setHover(null) }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      close()
      // 焦点还停在图标上的话，:focus-visible 的描边会在 Esc 之后一直挂着
      const el = document.activeElement as HTMLElement | null
      if (el?.classList?.contains('qb-chip')) el.blur()
    }
    const onDown = (e: PointerEvent): void => {
      const t = e.target as HTMLElement | null
      if (!t?.closest?.('.qb-chip, .qb-pop')) close()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('resize', close)
    }
  }, [pin, hover])
  useEffect(() => {
    if (selection.all) return
    const id = selection.provider ? `omp:${selection.provider}` : 'omp'
    setPin((current) => current && current.id !== id ? { ...current, id } : current)
    setHover((current) => current && current.id !== id ? { ...current, id } : current)
  }, [selection.all, selection.provider])

  if (!on) return null
  // 各就各位：悬浮那份只在画布出现，内联那份只在分屏出现
  if (variant === 'float' && viewMode !== 'canvas') return null
  if (variant === 'inline' && viewMode !== 'split') return null
  // 让位：抽屉开着、或者有模块最大化（提醒不再算，见文件顶部）。
  // **只对悬浮那份生效** —— 内联的嵌在标签栏里，本来就不压着任何人，
  // 让它跟着消失只会让人以为数据没了。
  if (variant === 'float' && (wikiOpen || resOpen || maximized)) return null

  // **按数据判，不能按元素判。** 哪几段、什么顺序，全在 `segments.ts`（纯函数、有单测）。
  // 都还没数据 —— 整条不出现。
  const now = Date.now()
  // 默认永远是主账号；其他账号有它自己对话回传的额度后，额度环旁出现切换图标（纯逻辑在 accountView.ts）
  let view = quotaAccountView(q, accounts.accounts, quotaAccountId, tr('accounts.me'))
  const onMain = view.effectiveId === MAIN_ACCOUNT
  let parts = quotaSegments(view.snapshot, now, { claudeConsentOff: onMain && claudeConsentOff, claudePending: onMain && claudePending, omp: selection })
  // 在看的非主账号这会儿一格都排不出来（数据过期等）：退回主账号视图，免得整条消失、切换图标也跟着没了
  if (parts.length === 0 && view.effectiveId !== MAIN_ACCOUNT) {
    view = quotaAccountView(q, accounts.accounts, MAIN_ACCOUNT, tr('accounts.me'))
    parts = quotaSegments(view.snapshot, now, { claudeConsentOff, claudePending, omp: selection })
  }
  if (parts.length === 0) return null

  const active = pin ?? hover
  const activeSeg = active ? parts.find((p) => p.id === active.id) : undefined

  return (
    <>
      <div className={`qb-wrap qb-wrap-${variant}`}>
        {variant === 'float' && <RootMark name="quota-float" value={mode} />}
        {view.ids.length > 1 && (
          <button type="button" className="qb-account-switch" aria-label={tr('shell.quota.switchAccount')}
            title={tr('shell.quota.switchAccount')} onClick={() => {
              setPin(null); setHover(null); setQuotaAccountId(nextQuotaAccount(view.ids, view.effectiveId))
            }}>
            <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>
          </button>
        )}
        <div className={`qb qb-${variant} qb-m-${mode}`} role="group" aria-label={tr('shell.quota.ariaLabel')}>
          {parts.map((p) => (
            <QuotaRingChip
              key={p.id}
              seg={p}
              model={p.unavailable ? null : ringModel(p.q, now)}
              text={showsIcon(mode) ? null : textModel(p, now)}
              mode={mode}
              variant={variant}
              tr={tr}
              open={active?.id === p.id}
              onEnter={(el) => { cancelLeave(); setHover(anchorOf(p.id, el)) }}
              onLeave={scheduleLeave}
              onToggle={(el) => {
                cancelLeave()
                // 点了扣着的那一段 = 他要看额度：放行（主进程补拉一次）。面板照常固定，说明里有「读取」可以再点
                if (p.pendingRead && pin?.id !== p.id) readQuota()
                setPin(pin?.id === p.id ? null : anchorOf(p.id, el))
                setHover(null)
              }}
            />
          ))}
        </div>
      </div>
      {active && activeSeg && (
        <QuotaPanel
          seg={activeSeg}
          model={activeSeg.unavailable ? null : ringModel(activeSeg.q, now)}
          now={now}
          tr={tr}
          pinned={pin?.id === activeSeg.id}
          anchor={active.rect}
          onEnter={cancelLeave}
          onLeave={scheduleLeave}
          onEnableApi={() => void enableQuotaApi()}
          onReadNow={readQuota}
          omp={activeSeg.brand === 'omp' ? {
            providers: ompProviders,
            pinnedProvider,
            onPinProvider: setPinnedOmpProvider,
            onRestoreFollow: () => setPinnedOmpProvider(null)
          } : undefined}
        />
      )}
    </>
  )
}


/** top bar 上那颗开关。**默认关着** —— 额度条是常驻在视野边缘的东西，
 *  该由用户自己决定要不要看见，不该开箱就占地方。 */
export function QuotaBarToggle(): JSX.Element {
  const tr = useT()
  const [on, setOn] = useState(readQuotaBarOn)
  const prefs = usePrefsLive()
  const claudeInstalled = useStore((s) => s.agentCli?.claude === true)
  useEffect(() => {
    const h = (): void => setOn(readQuotaBarOn())
    window.addEventListener('eas:quotaBar', h)
    return () => window.removeEventListener('eas:quotaBar', h)
  }, [])
  return (
    <button
      className={`tb-item${on ? ' on' : ''}`}
      data-quota-toggle=""
      data-tip={on ? tr('shell.quota.tipHide') : tr('shell.quota.tipShow')}
      aria-pressed={on}
      onClick={() => {
        // 打开额度条 = 他要看额度：扣着的话这时才放行读钥匙串（F8）。关掉不动它
        if (!on && quotaPendingRead(prefs, claudeInstalled)) void releaseQuota()
        setQuotaBarOn(!on)
      }}
    >
      {tr('shell.quota.button')}
    </button>
  )
}
