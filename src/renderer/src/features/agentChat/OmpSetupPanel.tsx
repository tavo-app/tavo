import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../../i18n.ts'
import { OmpModelMenu } from './OmpModelMenu'
import { DangoFrameArt } from '../../ui/mascot/Dango'
import { LoginBadgeSlotContext } from './loginBadgeSlot.ts'
import { LoginChromeContext, type LoginChrome } from './loginChrome.ts'
import { ompProviderFromSelector } from '../../../../shared/ompProvider.ts'
import type { AgentChatModelCatalog, CliInfo } from '../../../../shared/agentChat.ts'
import type { OmpStatus } from '../../../../shared/ompSetup.ts'
import { PopExit } from '../../ui/PopExit'

export interface OmpSetupPanelProps {
  cli: CliInfo
  /** ok = 面板是否走完；selector = 这次选中的模型（没选就是 undefined），外层拿它立刻更新左下角的模型标签 */
  onDone: (ok: boolean, selector?: string) => void
  onCancel: () => void
}

function ProvidersLoading({ onCancel }: { onCancel: () => void }): React.JSX.Element {
  const t = useT()
  const [escReady, setEscReady] = useState(false)
  const cancelRef = useRef(onCancel)
  cancelRef.current = onCancel
  useEffect(() => {
    const timer = window.setTimeout(() => setEscReady(true), 5000)
    return () => window.clearTimeout(timer)
  }, [])
  useEffect(() => {
    if (!escReady) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      cancelRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [escReady])
  // 词典里这条本来是给「模型摘要」用的，前面带一个「· 」分隔符；这里单独一行，去掉它
  const label = t('chat.startupModel.loadingModels').replace(/^\s*·\s*/, '')
  // **描边必须走 SVG 的 paint-order**（HTML 文字的 -webkit-text-stroke 是居中描，字芯会被吃掉）。
  // 每个字单独一个 <text>：位置由 canvas 量出来的字宽累加得到，动画挂在各自身上做上下浮动。
  const chars = useMemo(() => Array.from(label), [label])
  const hostRef = useRef<HTMLSpanElement>(null)
  const [metrics, setMetrics] = useState<{ widths: number[]; size: number } | null>(null)
  useEffect(() => {
    let alive = true
    void document.fonts.ready.then(() => {
      const host = hostRef.current
      if (!alive || !host) return
      const cs = getComputedStyle(host)
      const size = Number.parseFloat(cs.fontSize) || 23
      const ctx = document.createElement('canvas').getContext('2d')
      if (!ctx) return
      ctx.font = `${cs.fontWeight} ${size}px ${cs.fontFamily}`
      if (alive) setMetrics({ widths: chars.map((ch) => ctx.measureText(ch).width), size })
    })
    return () => { alive = false }
  }, [chars])
  return (
    <div className="ac-setup-loading" role="status" aria-busy="true" data-providers-loading>
      <DangoFrameArt className="ac-loading-mascot" state="idle" size={96} />
      <span ref={hostRef} className="ac-loading-text" aria-label={label}>
        {metrics && (() => {
          let x = metrics.size * 0.6
          const items = chars.map((ch, i) => {
            const width = metrics.widths[i] ?? metrics.size
            const node = (
              <text key={`${ch}-${i}`} x={x} y={metrics.size * 1.15} className="ac-loading-char" style={{ animationDelay: `${(i * 0.12).toFixed(2)}s` }} aria-hidden="true">{ch}</text>
            )
            x += width + metrics.size * 0.06
            return node
          })
          return <svg className="ac-loading-svg" width={x} height={metrics.size * 1.8} viewBox={`0 0 ${x} ${metrics.size * 1.8}`} aria-hidden="true">{items}</svg>
        })()}
      </span>
      {escReady && <small className="ac-setup-loading-hint">{t('chat.ompMenu.escBack')}</small>}
    </div>
  )
}

/** 设置页的显式默认值编辑。与对话内菜单同构，但这里的选择才写 omp-setup.json。 */
export function OmpSetupPanelView({ cli, onDone, onCancel }: OmpSetupPanelProps): React.JSX.Element {
  const t = useT()
  const [status, setStatus] = useState<OmpStatus | null>(null)
  /** 登录面板的供应商徽标挂到标题栏右侧（见 loginBadgeSlot.ts） */
  const [badgeSlot, setBadgeSlot] = useState<HTMLSpanElement | null>(null)
  /** 标题 / 帮助 / 返回由当前这一步决定（见 loginChrome.ts） */
  const [chrome, setChrome] = useState<LoginChrome | null>(null)
  const chromeApi = useMemo(() => ({ set: setChrome }), [])
  const [refresh, setRefresh] = useState(0)
  const [providersBusy, setProvidersBusy] = useState(true)
  const [catalog, setCatalog] = useState<AgentChatModelCatalog>({ models: [], modelCatalog: { status: 'loading', source: 'none' } })

  const reloadStatus = useCallback(async (): Promise<void> => {
    const next = await window.api.omp.status()
    setStatus(next)
  }, [])

  useEffect(() => { void reloadStatus() }, [reloadStatus])
  useEffect(() => {
    let alive = true
    setCatalog((current) => ({ ...current, modelCatalog: { ...current.modelCatalog, status: 'loading' } }))
    void window.api.agentChat.modelCatalog(cli.id, refresh > 0).then((next) => {
      if (alive) setCatalog(next)
    }).catch(() => {
      if (alive) setCatalog((current) => ({ ...current, modelCatalog: { ...current.modelCatalog, status: 'error' } }))
    })
    return () => { alive = false }
  }, [cli.id, refresh])

  // 进行中的那次保存（2026-10-25）：菜单里选模型是先 onChange（这里异步存默认值）再**同步** onDone，
  // onDone 要等它存完再往外传 —— 否则父级的重查抢在保存之前，读到的还是「未配置」（渐进式配置入口会一直写「待配置」）
  const pendingSave = useRef<Promise<void> | null>(null)
  const chosen = useRef<string | null>(null)
  const saveDefault = async (selector: string): Promise<void> => {
    const provider = ompProviderFromSelector(selector)
    if (!provider) return
    const result = await window.api.omp.saveProvider({ provider, model: selector })
    if (!result.ok) throw new Error(result.error)
    await reloadStatus()
  }

  return (
    <div className="ac-setup-mask">
      {providersBusy && <ProvidersLoading onCancel={onCancel} />}
      {/* 读取期间**整个对话框不画**（用行内 display 压过 .ac-setup 的 flex）：面板留在树上，
          它的 effect 才跑得动（厂商列表就是它拉的）。 */}
      <div className="ac-setup ac-omp-setup" style={providersBusy ? { display: 'none' } : undefined} role="dialog" aria-modal="true" aria-label={t('chat.ompSetup.title', { name: cli.displayName })} onMouseDown={(event) => event.stopPropagation()}>
        <div className="ac-login-head">
          <div className="ac-login-head-l">
            {chrome?.back && <button type="button" className="ui-btn ui-btn--icon ui-btn--ghost ui-btn--sm ac-login-back" data-action="back" aria-label={chrome.back.label} onClick={chrome.back.run}>‹</button>}
            <span className="ac-login-title">{chrome?.title ?? ''}</span>
            {chrome?.help && <button type="button" className="ac-login-help" aria-label={chrome.help} data-tip={chrome.help}>?</button>}
          </div>
          <div className="ac-login-head-r">
            <span className="ac-login-provider-slot" ref={setBadgeSlot} />
            <button type="button" className="ui-btn ui-btn--icon ui-btn--ghost ui-btn--sm ac-login-x" onClick={onCancel} aria-label={t('chat.ompSetup.close')}>×</button>
          </div>
        </div>
        <LoginChromeContext.Provider value={chromeApi}>
        <LoginBadgeSlotContext.Provider value={badgeSlot}>
        <OmpModelMenu
          cli={cli}
          catalog={catalog}
          value={status?.model}
          onChange={(selector) => { chosen.current = selector; pendingSave.current = saveDefault(selector).catch(() => {}) }}
          agentLeafId="omp-setup"
          onRefreshModels={() => setRefresh((n) => n + 1)}
          onDone={(ok) => { void (pendingSave.current ?? Promise.resolve()).finally(() => onDone(ok, chosen.current ?? undefined)) }}
          onProvidersLoading={setProvidersBusy}
        />
        </LoginBadgeSlotContext.Provider>
        </LoginChromeContext.Provider>
      </div>
    </div>
  )
}

export function OmpSetupPanel(props: OmpSetupPanelProps): React.JSX.Element {
  return createPortal(<PopExit><OmpSetupPanelView {...props} /></PopExit>, document.body)
}
