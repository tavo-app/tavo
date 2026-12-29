// 版本作废（2026-10-22）：block = 盖住整个窗口、关不掉（启动时发现），只给「下载并安装 / 去官网下载 / 退出」；
// notice = 可关的提示（运行中发现：正在跑的任务不受影响，下次打开挡住）。状态全由主进程判（验过签的清单），渲染层只显示。
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useT, getLang } from '../../i18n.ts'
import { shownVersion } from '../../ui/shownVersion.ts'
import type { RevokedState } from '../../../../shared/types'
import './workspace.css'
import { snapshotThenPush, useSubscription } from '../../ui/effects.ts'
import { PopExit } from '../../ui/PopExit'
import { holdRootInert } from '../../ui/rootInert'

export function RevokedGate(): JSX.Element | null {
  const tr = useT()
  const [s, setS] = useState<RevokedState | null>(null)
  const [hidden, setHidden] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [pct, setPct] = useState<number | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)

  useSubscription(snapshotThenPush(() => window.api.update.revokedState(), (cb) => window.api.update.onRevoked(cb)), (x) => { setS(x); setHidden(false) })
  useSubscription((cb: Parameters<typeof window.api.update.onProgress>[0]) => window.api.update.onProgress(cb), (p) => setPct(p.total ? Math.round((p.got / p.total) * 100) : null))

  const block = s?.mode === 'block'
  // 拦截形态：Esc 吃掉、焦点困在层内（Tab / Shift+Tab 在框内按钮间循环），并把 #root 设 inert——
  // 拦截层是 portal 到 body 的、不在 #root 里，所以 inert 只让底下的应用不可聚焦 / 不可点，拦截层照常可用。
  // inert 走 holdRootInert 按持有者计数（2026-11-26）：首启层也挂它，两层同时在时谁先关都不能摘掉另一方的挡
  useEffect(() => {
    if (!block) return
    const releaseInert = holdRootInert()
    // 初始焦点给主操作（下载 / 官网），不给左边的「退出」
    const box = boxRef.current
    ;(box?.querySelector<HTMLElement>('.ui-btn--primary') ?? box?.querySelector<HTMLElement>('button:not(.ui-btn--ghost)'))?.focus()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); return }
      if (e.key !== 'Tab' || !boxRef.current) return
      const items = Array.from(boxRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'))
      if (!items.length) { e.preventDefault(); return }
      const i = items.indexOf(document.activeElement as HTMLElement)
      e.preventDefault()
      const next = i < 0 ? (e.shiftKey ? items.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + items.length) % items.length
      items[next].focus()
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => { window.removeEventListener('keydown', onKey, { capture: true }); releaseInert() }
  }, [block])

  if (!s || (!block && hidden)) return null
  const version = shownVersion()
  const body = s.message ?? tr(s.reason === 'blocked' ? 'settings.update.revoked.blocked' : 'settings.update.revoked.belowMin', { version })
  const grab = async (): Promise<void> => {
    setBusy(true); setErr(null)
    const r = await window.api.update.download()
    setBusy(false)
    if (!r.ok) setErr(r.error ?? tr('settings.update.downloadFailed'))
  }
  const site = (): void => void window.api.shell.openExternal(`https://eas.biily.top/${getLang() === 'en' ? 'en/' : ''}download.html`)

  return createPortal(
    <PopExit><div className={`rvk-mask${block ? ' is-block' : ''}`} data-testid="rvk-gate" data-mode={s.mode} onMouseDown={block ? (e) => e.preventDefault() : () => setHidden(true)}>
      <div className="rvk-box" ref={boxRef} role={block ? 'alertdialog' : 'dialog'} aria-modal="true" aria-labelledby="rvk-title" onMouseDown={(e) => e.stopPropagation()}>
        <h2 id="rvk-title" className="rvk-title">{tr(block ? 'settings.update.revoked.title' : 'settings.update.revoked.noticeTitle')}</h2>
        <p className="rvk-body">{block ? body : tr('settings.update.revoked.notice')}</p>
        {block && s.message && <p className="rvk-sub">{tr(s.reason === 'blocked' ? 'settings.update.revoked.blocked' : 'settings.update.revoked.belowMin', { version })}</p>}
        {s.latest && s.latest !== version && <p className="rvk-sub">{tr('settings.update.revoked.latest', { version: s.latest })}</p>}
        {err && <p className="rvk-err" role="alert">{err}</p>}
        <div className="rvk-actions">
          {/* 次要按钮在 DOM 里也排第一（钉在左边），视觉顺序与 Tab 顺序一致 */}
          {block
            ? <button className="ui-btn ui-btn--ghost" data-testid="rvk-quit" onClick={() => void window.api.update.quit()}>{tr('settings.update.revoked.quit')}</button>
            : <button className="ui-btn ui-btn--ghost" data-testid="rvk-later" onClick={() => setHidden(true)}>{tr('settings.update.revoked.later')}</button>}
          <button className="ui-btn" data-testid="rvk-site" onClick={site}>{tr('settings.update.revoked.site')}</button>
          {s.downloadable && s.latest !== version && (
            <button className="ui-btn ui-btn--primary" data-testid="rvk-download" disabled={busy} onClick={() => void grab()}>
              {busy ? (pct !== null ? tr('settings.update.downloadingPct', { pct }) : tr('settings.update.starting')) : tr('settings.update.revoked.download')}
            </button>
          )}
        </div>
      </div>
    </div></PopExit>,
    document.body
  )
}
