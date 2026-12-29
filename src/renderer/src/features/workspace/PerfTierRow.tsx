// 设置 › 运行与资源 顶部的「本机档位」一行 + 「导出性能自检」（2026-10-19）。
// 方案：docs/superpowers/plans/2026-10-19-按机器分档的资源预算.md T4 / T5；主进程 runtime/perfTierService.ts。
// 版式沿用本页的 rs-modebar 行：常驻只有标题 + 分段（共享 .ui-seg）+ 一行状态，「怎么定的」收进本页惯用的 details。
// （2026-11-19 试过把「怎么定的」改进标题旁的「?」：规则 + 本机读数中文 13 行、英文 23 行，悬停浮层太长，改回点开式。）
import { useEffect, useState } from 'react'
import { useT } from '../../i18n.ts'
import { useStore } from '../../store'
import { collectLeaves } from '../../layout'
import { IS_MAC } from '../../shortcutHit'
import { publishPerfTier, refreshPerfTier, usePerfTier } from '../../perfTierLive'
import type { PerfTierSetting, PerfTierSnapshot } from '../../../../shared/perfTier'

const OPTIONS: PerfTierSetting[] = ['auto', 'low', 'standard', 'high']

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** 画布规模（全部空间合计）。只交数字给主进程，它会再逐项强转整数 */
function canvasCounts(): { frames: number; agent: number; terminal: number; web: number; image: number; code: number; other: number; liveWebviews: number } {
  const s = useStore.getState()
  const leafKind = new Map<string, string>()
  for (const tab of s.tabs) for (const leaf of collectLeaves(tab.root)) leafKind.set(leaf.id, leaf.pane.kind)
  const c = { frames: s.canvas.frames.length, agent: 0, terminal: 0, web: 0, image: 0, code: 0, other: 0, liveWebviews: document.querySelectorAll('webview').length }
  const count = (kind: string | undefined): void => {
    if (kind === 'agent' || kind === 'terminal' || kind === 'web' || kind === 'image' || kind === 'code') c[kind]++
    else c.other++
  }
  for (const f of s.canvas.frames) for (const n of f.nodes) count(n.component ? undefined : n.pane?.kind ?? (n.leafId ? leafKind.get(n.leafId) : undefined))
  for (const n of s.canvas.freeNodes ?? []) count(n.pane?.kind)
  return c
}

export function PerfTierRow(): JSX.Element {
  const tr = useT()
  const snap = usePerfTier()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [exported, setExported] = useState<'idle' | 'saved' | 'failed'>('idle')
  useEffect(() => { refreshPerfTier() }, [])

  const name = (t: string): string => tr(`settings.runtime.tier.name.${t}` as 'settings.runtime.tier.name.low')
  const status = (s: PerfTierSnapshot): string => {
    const why: string[] = []
    if (s.source === 'auto' && s.reasons.includes('startup-slow')) why.push(tr('settings.runtime.tier.why.startup', { sec: (median(s.startupsMs.slice(-3)) / 1000).toFixed(1) }))
    if (s.source === 'auto' && s.reasons.includes('pressure')) why.push(tr('settings.runtime.tier.why.pressure'))
    if (why.length) return tr('settings.runtime.tier.statusDown', { tier: name(s.tier), why: why.join(tr('settings.runtime.tier.sep')) })
    return tr('settings.runtime.tier.status', { tier: name(s.tier), source: s.source === 'manual' ? tr('settings.runtime.tier.manual') : tr('settings.runtime.tier.auto') })
  }

  const choose = async (v: PerfTierSetting): Promise<void> => {
    if (!snap || v === snap.setting) return
    setBusy(true); setError('')
    try { publishPerfTier(await window.api.perf.setTier(v)) }
    catch { setError(tr('settings.runtime.tier.setFailed')) }
    finally { setBusy(false) }
  }
  const exportReport = async (): Promise<void> => {
    setExported('idle')
    try {
      const r = await window.api.perf.exportSelfCheck(canvasCounts())
      if (r.ok) setExported('saved')
      else if (!r.canceled) setExported('failed')
    } catch { setExported('failed') }
  }

  return (
    <>
      <div className="rs-modebar">
        <span>{tr('settings.runtime.tier.title')}</span>
        <div className="ui-seg rs-seg" role="group" aria-label={tr('settings.runtime.tier.title')}>
          {OPTIONS.map((v) => (
            <button key={v} type="button" aria-pressed={snap?.setting === v} disabled={busy || !snap} onClick={() => void choose(v)}>
              {v === 'auto' ? tr('settings.runtime.tier.opt.auto') : name(v)}
            </button>
          ))}
        </div>
        {snap && <span className="rs-dim" data-testid="perf-tier-status">{status(snap)}</span>}
        {/* settings-contract-allow: 规则 + 本机读数有十几行，不进「?」的悬停浮层（15d「说明多长算长」）；点开才出现 */}
        <details className="rs-note rs-note-right">
          <summary>{tr('settings.runtime.tier.details.summary')}</summary>
          <p>
            {tr('settings.runtime.tier.details.body')}
            {snap && <><br />{tr('settings.runtime.tier.hw', { mem: snap.hw.memGB, cpus: snap.hw.cpus })}</>}
            {snap && <><br />{snap.startupsMs.length ? tr('settings.runtime.tier.startups', { list: snap.startupsMs.map((ms) => (ms / 1000).toFixed(1) + 's').join(', ') }) : tr('settings.runtime.tier.noRecords')}</>}
            {snap && !snap.pressureSupported && <><br />{tr('settings.runtime.tier.noPressure')}</>}
          </p>
        </details>
        <button type="button" className="ui-btn ui-btn--sm" disabled={!snap} data-tip={tr('settings.runtime.tier.exportTip')} onClick={() => void exportReport()}>
          {tr('settings.runtime.tier.export')}
        </button>
      </div>
      {exported === 'saved' && (
        <p className="rs-dim rs-tier-note" role="status">
          {tr('settings.runtime.tier.exportSaved')} ·{' '}
          <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => void window.api.perf.revealSelfCheck()}>
            {IS_MAC ? tr('settings.projectMenu.reveal') : tr('settings.projectMenu.revealExplorer')}
          </button>
        </p>
      )}
      {exported === 'failed' && <p className="rs-tier-note" role="status">{tr('settings.runtime.tier.exportFailed')}</p>}
      {error && <p className="rs-tier-note" role="status">{error}</p>}
    </>
  )
}
