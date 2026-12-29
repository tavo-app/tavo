import { useCallback, useEffect, useRef, useState } from 'react'
import { capabilitySummary } from '../../../../shared/builtinCapabilities'
import { t, useT, getLang } from '../../i18n.ts'
import { CanvasIcon, InfoIcon, PaletteIcon } from '../../ui/Icons'
import { HelpTip } from '../../ui/HelpTip'
import { Notice } from '../../ui/Notice'
import { Switch } from '../../ui/Switch'
import type { CapabilityBundleStatus, CapabilityModule, CapabilityState } from '../../../../shared/builtinCapabilities'

const rows: Array<{ id: CapabilityModule }> = [{ id: 'workbench' }, { id: 'bizone' }, { id: 'guidance' }]
function moduleName(id: CapabilityModule): string {
  return t(`settings.builtin.${id}` as const)
}
function dependencyLabel(dep: CapabilityState['dependency']): string {
  return t(`settings.builtin.dep.${dep}` as const)
}
function summary(id: CapabilityModule, state: CapabilityState): string {
  if (id !== 'guidance' || !state.enabled || state.dependency !== 'available') return capabilitySummary(state, t)
  if (state.session === 'ready') return t('settings.builtin.sessionReady')
  if (state.session === 'failed') return t('settings.builtin.sessionFailed')
  if (state.session === 'waiting' || state.session === 'reconnecting') return t('settings.builtin.sessionWaiting')
  return t('settings.builtin.sessionNone')
}

/** Mounted only by the visible inline settings panel; no hidden-instance polling. */
export function BuiltinCapabilitiesCard(): JSX.Element {
  const tr = useT()
  const [status, setStatus] = useState<CapabilityBundleStatus | null>(null)
  const [busy, setBusy] = useState<CapabilityModule | 'refresh' | null>(null)
  const [error, setError] = useState('')
  const active = useRef(false)
  const inFlight = useRef(false)
  const generation = useRef(0)

  const refresh = useCallback(async (): Promise<void> => {
    if (inFlight.current || !active.current) return
    inFlight.current = true
    const request = ++generation.current
    setBusy('refresh')
    setError('')
    try {
      const next = await window.api.capabilities.status()
      if (!active.current || request !== generation.current) return
      setStatus(next)
      setError(next.error ? tr('settings.builtin.errState') + next.error : '')
    } catch {
      if (active.current && request === generation.current) setError(tr('settings.builtin.errRead'))
    } finally {
      if (active.current && request === generation.current) {
        inFlight.current = false
        setBusy(null)
      }
    }
  }, [])

  useEffect(() => {
    active.current = true
    void refresh()
    const onFocus = (): void => { void refresh() }
    window.addEventListener('focus', onFocus)
    return () => {
      active.current = false
      inFlight.current = false
      generation.current++
      window.removeEventListener('focus', onFocus)
    }
  }, [refresh])

  const toggle = async (module: CapabilityModule, enabled: boolean): Promise<void> => {
    if (inFlight.current || !active.current) return
    inFlight.current = true
    const request = ++generation.current
    setBusy(module)
    setError('')
    try {
      const next = await window.api.capabilities.setModule(module, enabled)
      if (!active.current || request !== generation.current) return
      setStatus(next)
      setError(next.error ? tr('settings.builtin.errConfirm') + next.error : next.modules[module].enabled !== enabled ? tr('settings.builtin.errNoEffect') : '')
    } catch {
      if (active.current && request === generation.current) setError(tr('settings.builtin.errSave'))
    } finally {
      if (active.current && request === generation.current) {
        inFlight.current = false
        setBusy(null)
      }
    }
  }

  // 2026-11-19 设置页整理（契约 docs/architecture/15d-设置页设计契约.md）：
  //   · 原来是卡片里再套四张带边框的卡片（.fp-row），每项同时有「已启用」绿芯片 +「启用」两个字 + 拨杆，同一件事说三遍；
  //   · 现在是设置页通用的行：行首身份图标块 + 名字 + 一行状态（依赖 / 连接，属于「状态」可常驻），行尾只有拨杆 —— 拨杆本身就是启用状态；
  //   · 这组是什么的那句话（settings.builtin.desc）进名字旁的「?」；保存中在状态行里说，不换掉别的字。
  const bundleName = (getLang() === 'zh' && status?.displayName) || tr('settings.builtin.defaultName')
  return (
    <section aria-label={tr('settings.builtin.aria')} aria-busy={busy !== null} className="cset-caps">
      <div className="cset-row cset-linkrow">
        <span className="cset-rowname">
          {bundleName}
          {status?.version && <span className="cset-badge ui-chip">v{status.version}</span>}
          <HelpTip text={tr('settings.builtin.desc')} label={bundleName} />
        </span>
        <button type="button" className="fp-mini ui-btn ui-btn--sm" disabled={busy !== null} onClick={() => void refresh()}>
          {busy === 'refresh' ? tr('settings.builtin.refreshing') : tr('settings.builtin.refresh')}
        </button>
      </div>
      {/* 读取 / 保存失败：共享的 Notice（中性底、色只给 icon），不再自写橙色字条 */}
      {error && <Notice tone="warn" role="alert" className="cset-caps-err">{error}</Notice>}
      {!status && !error && <div className="cset-sub" role="status">{tr('settings.builtin.reading')}</div>}
      {status && rows.map(({ id }) => {
        const name = moduleName(id)
        const state = status.modules[id]
        return (
          <label key={id} className="cset-row cset-caps-row" data-cap={id} data-on={state.enabled ? 'true' : 'false'}>
            <Switch aria-label={tr('settings.builtin.enableLabel', { name })}
              checked={state.enabled} disabled={busy !== null || Boolean(status.error)}
              onChange={event => void toggle(id, event.target.checked)} />
            <span className="cset-rowname cset-cli-identity">
              {/* 三项各一枚身份图标（工作台 / 笔纵画板 / 使用指引，2026-11-02 设置页图标与文案第一批） */}
              <span className="ui-tile" aria-hidden="true">{id === 'workbench' ? <CanvasIcon size={14} /> : id === 'bizone' ? <PaletteIcon size={14} /> : <InfoIcon size={14} />}</span>
              <span className="cset-cli-id">
                <b>{name}</b>
                <span className="cset-cli-version">{busy === id ? tr('settings.builtin.saving') : `${dependencyLabel(state.dependency)} · ${summary(id, state)}`}</span>
              </span>
            </span>
          </label>
        )
      })}
    </section>
  )
}
