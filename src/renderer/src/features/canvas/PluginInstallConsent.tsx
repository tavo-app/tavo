// 装插件前的确认框：装哪个、从哪来、能动什么。插件市场与对话工作栏插件页的「+」共用（2026-12-28 从 PluginMarketModal 挪出来）。
// 只负责画和两颗按钮；谁挂它谁负责 Esc 与放在哪一层。
import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../../i18n.ts'
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import { useOnElement } from '../../ui/effects'
import { PopExit } from '../../ui/PopExit'

export type PendingInstall = { token: string; name: string; displayName: string; version: string; size: number; permissions: string[]; installed: boolean; permissionChanges?: {added:string[];removed:string[]}|null }

const PERM_LABEL_KEYS: Record<string, I18nKey> = {
  canvas_open_file: 'panels.market.permOpenFile',
  canvas_open_url: 'panels.market.permOpenUrl',
  canvas_add_note: 'panels.market.permAddNote',
  canvas_focus_node: 'panels.market.permFocusNode'
}
export const permLabel = (tr: (k: I18nKey) => string, p: string): string => (PERM_LABEL_KEYS[p] ? tr(PERM_LABEL_KEYS[p]) : p)
const fmtSize = (b: number): string =>
  b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${Math.round(b / 1024)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`

export function PluginInstallConsent({ pending: confirm, source, onCancel, onConfirm }: {
  pending: PendingInstall
  /** 外部来源的地址；不给 = 官方 */
  source?: string
  onCancel: () => void
  onConfirm: () => void
}): JSX.Element {
  const tr = useT()
  const PERM_LABEL = (p: string): string => permLabel(tr, p)
  return (
    <PopExit><div className="cpk-modal-back" data-pop-scrim="" style={{ zIndex: 1600 }} onMouseDown={(e) => e.stopPropagation()}>
      <div className="cpk-modal pm-install-modal" data-pop="panel">
        <div className="cpk-modal-title">{confirm.installed ? tr('panels.mk.updateTitle',{name:confirm.displayName}) : tr('panels.market.installTitle',{name:confirm.displayName})}</div>
        {/* 2026-10-04：版本与大小一行极弱；来源一段；「仅替换插件程序…」只在更新时才有意义 */}
        <div className="pm-install-meta">v{confirm.version} · {fmtSize(confirm.size)}</div>
        <div className="cpk-modal-sub pm-install-notes">
          <p>{tr('panels.mk.confirmSource',{src:source ?? tr('panels.mk.easOfficial')})}</p>
          {confirm.installed && <p>{tr('panels.mk.confirmReplace')}</p>}
        </div>
        {confirm.installed&&<section aria-label={tr('panels.mk.permChangesAria')}>
          <div className="cpk-modal-label">{tr('panels.mk.permChangesHead')}</div>
          {confirm.permissionChanges==null?<div className="cpk-modal-sub">{tr('panels.mk.permUnverifiable')}</div>:<>
            {confirm.permissionChanges.added.length>0&&<ul className="cpk-perms">{confirm.permissionChanges.added.map(p=><li key={p}>{tr('panels.mk.permAdded',{perm:PERM_LABEL(p)})}</li>)}</ul>}
            {confirm.permissionChanges.removed.length>0&&<ul className="cpk-perms">{confirm.permissionChanges.removed.map(p=><li key={p}>{tr('panels.mk.permRemoved',{perm:PERM_LABEL(p)})}</li>)}</ul>}
            {!confirm.permissionChanges.added.length&&!confirm.permissionChanges.removed.length&&<div className="cpk-modal-sub">{tr('panels.mk.permUnchanged')}</div>}
          </>}
        </section>}
        {confirm.permissions.length ? (
          <>
            <div className="cpk-modal-label">{tr('panels.market.canDo')}</div>
            <ul className="cpk-perms">
              {confirm.permissions.map((p) => (
                <li key={p}>{PERM_LABEL(p)}</li>
              ))}
            </ul>
          </>
        ) : (
          <div className="cpk-modal-label">{tr('panels.market.noPerms')}</div>
        )}
        <div className="cpk-modal-acts">
          <button className="cpk-btn ghost ui-btn ui-btn--lg" onClick={onCancel}>
            {tr('panels.common.cancel')}
          </button>
          <button className="cpk-btn primary ui-btn ui-btn--lg ui-btn--primary" onClick={onConfirm}>
            {confirm.installed ? tr('panels.mk.confirmUpdate') : tr('panels.market.confirmInstall')}
          </button>
        </div>
      </div>
    </div></PopExit>
  )
}

/** 不在市场弹窗里时用的：挂在 body 上，带 data-rp-portal（点它不算点工作栏外面）与 data-esc-claim（最大化时 Esc 先归它） */
export function PluginInstallDialog(p: { pending: PendingInstall; onCancel(): void; onConfirm(): void }): JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  useOnElement(box, (el) => el.focus({ preventScroll: true }), { key: p.pending.token, afterPaint: true })
  return createPortal(
    <div
      ref={box}
      tabIndex={-1}
      data-rp-portal=""
      data-esc-claim=""
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        p.onCancel()
      }}
    >
      <PluginInstallConsent pending={p.pending} onCancel={p.onCancel} onConfirm={p.onConfirm} />
    </div>,
    document.body
  )
}
