
import { useEffect, useRef, useState } from 'react'
import { t, useT } from '../../i18n.ts'
import type { SecretBackupPlanItem } from '../../../../shared/types'

type Tr = ReturnType<typeof useT>

/** 端测专用：原生保存 / 选择框自动化点不了，验收脚本在页面上放一个路径，主进程只在 EAS_E2E=1 时才认（见 secrets.ts）。生产里这个值永远是空。 */
const e2eFile = (): string | undefined => (window as unknown as { __easBackupE2EFile?: string }).__easBackupE2EFile

function CopyButton({ text, tr }: { text: string; tr: Tr }): JSX.Element {
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (!done) return
    const id = window.setTimeout(() => setDone(false), 1500)
    return () => window.clearTimeout(id)
  }, [done])
  return (
    <button type="button" className="sec-mini ui-btn ui-btn--sm" onClick={() => { void navigator.clipboard.writeText(text).then(() => setDone(true)) }}>
      {done ? tr('settings.secrets.backup.copied') : tr('settings.secrets.backup.copy')}
    </button>
  )
}

function ExportFlow({ onClose }: { onClose: () => void }): JSX.Element {
  const tr = useT()
  const [counts, setCounts] = useState<{ groups: number; vars: number; noNote: string[] } | null>(null)
  const [pass, setPass] = useState('')
  const [show, setShow] = useState(false)
  const [useKey, setUseKey] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [result, setResult] = useState<{ path: string; groups: number; vars: number; secretKey?: string } | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    void window.api.secrets.backupPreview().then((r) => {
      if (r.ok) setCounts({ groups: r.groups, vars: r.vars, noNote: r.noNote })
      else setErr(r.error)
    }).catch(() => setErr(t('settings.secrets.error.generic')))
  }, [])

  const generate = async (): Promise<void> => {
    try {
      const r = await window.api.secrets.backupSuggest()
      setPass(r.passphrase)
      setShow(true)
    } catch { setErr(tr('settings.secrets.error.generic')) }
  }
  const run = async (): Promise<void> => {
    setErr('')
    setBusy(true)
    try {
      const r = await window.api.secrets.exportBackup({ passphrase: pass, useSecretKey: useKey, testFile: e2eFile() })
      if (r.ok) { setResult({ path: r.path, groups: r.groups, vars: r.vars, secretKey: r.secretKey }); return }
      if (!r.canceled && r.error) setErr(r.error)
    } catch { setErr(tr('settings.secrets.error.generic')) } finally { setBusy(false) }
  }

  if (result) {
    return (
      <div className="sec-form sec-bk" role="region" aria-label={tr('settings.secrets.backup.exportedTitle')}>
        <div className="sec-bk-title">{tr('settings.secrets.backup.exportedTitle')}</div>
        <p className="sec-bk-line">{tr('settings.secrets.backup.exportedLine', { groups: result.groups, vars: result.vars })}</p>
        <code className="sec-bk-path">{result.path}</code>
        <div className="sec-bk-keybox">
          <span className="sec-detail-label">{tr('settings.secrets.backup.passShown')}</span>
          <code className="sec-bk-secret">{pass}</code>
          <CopyButton text={pass} tr={tr} />
        </div>
        {result.secretKey && (
          <div className="sec-bk-keybox">
            <span className="sec-detail-label">{tr('settings.secrets.backup.secretKeyTitle')}</span>
            <code className="sec-bk-secret">{result.secretKey}</code>
            <CopyButton text={result.secretKey} tr={tr} />
          </div>
        )}
        <p className="sec-note">{tr('settings.secrets.backup.keepApart')}</p>
        <label className="sec-settings-item">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
          <span>{tr(result.secretKey ? 'settings.secrets.backup.savedCheck' : 'settings.secrets.backup.savedCheckNoKey')}</span>
        </label>
        <div className="sec-form-acts">
          <button type="button" className="sec-primary sm" disabled={!saved} onClick={onClose}>{tr('settings.secrets.backup.done')}</button>
        </div>
      </div>
    )
  }

  const names = counts?.noNote.slice(0, 3).join(tr('settings.secrets.sep')) + (counts && counts.noNote.length > 3 ? '…' : '')
  return (
    <div className="sec-form sec-bk" role="region" aria-label={tr('settings.secrets.backup.exportTitle')}>
      <div className="sec-bk-title">{tr('settings.secrets.backup.exportTitle')}</div>
      <p className="sec-note">{tr('settings.secrets.backup.exportIntro')}</p>
      {counts && <p className="sec-bk-line">{tr('settings.secrets.backup.count', { groups: counts.groups, vars: counts.vars })}</p>}
      {counts && counts.noNote.length > 0 && (
        <div className="sec-warn" role="note">{tr('settings.secrets.backup.noNoteWarn', { n: counts.noNote.length, names })}</div>
      )}
      <label className="sec-detail-label" htmlFor="sec-bk-pass">{tr('settings.secrets.backup.passLabel')}</label>
      <div className="sec-bk-passrow">
        <input
          id="sec-bk-pass"
          className="sec-input mono"
          type={show ? 'text' : 'password'}
          autoComplete="off"
          spellCheck={false}
          placeholder={tr('settings.secrets.backup.passPlaceholder')}
          value={pass}
          disabled={busy}
          onChange={(e) => setPass(e.target.value)}
        />
        <button type="button" className="sec-mini ui-btn ui-btn--sm" disabled={busy} onClick={() => setShow((v) => !v)}>
          {tr(show ? 'settings.secrets.backup.hide' : 'settings.secrets.backup.show')}
        </button>
        <button type="button" className="sec-mini ui-btn ui-btn--sm" disabled={busy} onClick={() => void generate()}>{tr('settings.secrets.backup.generate')}</button>
        {pass && <CopyButton text={pass} tr={tr} />}
      </div>
      <label className="sec-settings-item">
        <input type="checkbox" checked={useKey} disabled={busy} onChange={(e) => setUseKey(e.target.checked)} />
        <span>{tr('settings.secrets.backup.useKey')}<small>{tr('settings.secrets.backup.useKeyHint')}</small></span>
      </label>
      {err && <div className="sec-err" role="alert">{err}</div>}
      {busy && <div className="sec-bk-line" role="status">{tr('settings.secrets.backup.working')}</div>}
      <div className="sec-form-acts">
        <button type="button" className="sec-mini ui-btn ui-btn--sm" disabled={busy} onClick={onClose}>{tr('settings.secrets.backup.cancel')}</button>
        <button type="button" className="sec-primary sm" disabled={busy || !pass || !counts?.groups} onClick={() => void run()}>{tr('settings.secrets.backup.doExport')}</button>
      </div>
    </div>
  )
}

function ImportFlow({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }): JSX.Element {
  const tr = useT()
  const started = useRef(false)
  const [file, setFile] = useState<{ name: string; needsKey: boolean } | null>(null)
  const [pass, setPass] = useState('')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [plan, setPlan] = useState<{ items: SecretBackupPlanItem[]; platform: string; at: number } | null>(null)
  const [overwrite, setOverwrite] = useState<Set<number>>(new Set())
  const [result, setResult] = useState<{ added: number; overwritten: number; skipped: number; blocked: { name: string; by?: string }[] } | null>(null)

  useEffect(() => {
    // 开发态 StrictMode 会把 effect 跑两遍，选文件框不能弹两次
    if (started.current) return
    started.current = true
    void window.api.secrets.importBackupPick(e2eFile()).then((r) => {
      if (r.ok) { setFile({ name: r.fileName, needsKey: r.needsSecretKey }); return }
      if (r.canceled) { onClose(); return }
      setErr(r.error ?? '')
    }).catch(() => setErr(t('settings.secrets.error.generic')))
    // 离开时丢掉主进程里暂存的（解开后的）内容
    return () => { void window.api.secrets.importBackupCancel() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const decrypt = async (): Promise<void> => {
    setErr('')
    setBusy(true)
    try {
      const r = await window.api.secrets.importBackupDecrypt({ passphrase: pass, secretKey: key.trim() || undefined })
      if (!r.ok) { setErr(r.error); return }
      setPlan({ items: r.plan, platform: r.from.platform, at: r.from.exportedAt })
    } catch { setErr(tr('settings.secrets.error.generic')) } finally { setBusy(false) }
  }
  const commit = async (): Promise<void> => {
    setErr('')
    setBusy(true)
    try {
      const r = await window.api.secrets.importBackupCommit({ overwrite: [...overwrite] })
      if (!r.ok) { setErr(r.error); return }
      setResult({ added: r.added, overwritten: r.overwritten, skipped: r.skipped, blocked: r.blocked })
      onChanged()
    } catch { setErr(tr('settings.secrets.error.generic')) } finally { setBusy(false) }
  }
  const toggle = (i: number): void => setOverwrite((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n })

  if (result) {
    return (
      <div className="sec-form sec-bk" role="region" aria-label={tr('settings.secrets.backup.importTitle')}>
        <div className="sec-bk-title">{tr('settings.secrets.backup.importTitle')}</div>
        <p className="sec-bk-line">{tr('settings.secrets.backup.importedLine', { added: result.added, overwritten: result.overwritten, skipped: result.skipped })}</p>
        {result.blocked.length > 0 && (
          <div className="sec-warn" role="note">{tr('settings.secrets.backup.blockedLine', { n: result.blocked.length, names: result.blocked.map((b) => b.name).join(tr('settings.secrets.sep')) })}</div>
        )}
        {(result.added > 0 || result.overwritten > 0) && <p className="sec-note">{tr('settings.secrets.backup.importedHint')}</p>}
        <div className="sec-form-acts">
          <button type="button" className="sec-primary sm" onClick={onClose}>{tr('settings.secrets.backup.done')}</button>
        </div>
      </div>
    )
  }

  if (plan) {
    const importable = plan.items.filter((p) => p.state === 'new' || (p.state === 'sameName' && overwrite.has(p.index))).length
    return (
      <div className="sec-form sec-bk" role="region" aria-label={tr('settings.secrets.backup.importTitle')}>
        <div className="sec-bk-title">{tr('settings.secrets.backup.planTitle', { n: plan.items.length })}</div>
        <p className="sec-bk-line">{tr('settings.secrets.backup.planFrom', { platform: plan.platform || '?', date: plan.at ? new Date(plan.at).toLocaleDateString() : '?' })}</p>
        <ul className="sec-bk-plan">
          {plan.items.map((p) => (
            <li key={p.index} className={`sec-bk-row ${p.state}`}>
              <div className="sec-bk-main">
                <strong>{p.name}</strong>
                <small>{tr('settings.secrets.varCount', { n: p.vars })}</small>
                <span className={`sec-bk-note${p.note ? '' : ' none'}`}>{p.note || tr('settings.secrets.backup.noNote')}</span>
              </div>
              <div className="sec-bk-state">
                {p.state === 'new' && <span className="sec-bk-badge">{tr('settings.secrets.backup.stateNew')}</span>}
                {p.state === 'sameName' && (
                  <label className="sec-settings-item">
                    <input type="checkbox" checked={overwrite.has(p.index)} disabled={busy} onChange={() => toggle(p.index)} />
                    <span>{tr('settings.secrets.backup.overwrite')}<small>{tr('settings.secrets.backup.stateSame')}</small></span>
                  </label>
                )}
                {p.state === 'blocked' && <span className="sec-bk-badge bad">{tr('settings.secrets.backup.stateBlocked', { by: p.blockedBy ?? '' })}</span>}
              </div>
            </li>
          ))}
        </ul>
        <p className="sec-note">{tr('settings.secrets.backup.planHint')}</p>
        {err && <div className="sec-err" role="alert">{err}</div>}
        <div className="sec-form-acts">
          <button type="button" className="sec-mini ui-btn ui-btn--sm" disabled={busy} onClick={onClose}>{tr('settings.secrets.backup.cancel')}</button>
          <button type="button" className="sec-primary sm" disabled={busy || importable === 0} onClick={() => void commit()}>{tr('settings.secrets.backup.doImport')}</button>
        </div>
      </div>
    )
  }

  return (
    <div className="sec-form sec-bk" role="region" aria-label={tr('settings.secrets.backup.importTitle')}>
      <div className="sec-bk-title">{tr('settings.secrets.backup.importTitle')}</div>
      {file && <p className="sec-bk-line">{tr('settings.secrets.backup.importFile', { name: file.name })}</p>}
      {file && (
        <>
          <label className="sec-detail-label" htmlFor="sec-bk-ipass">{tr('settings.secrets.backup.importPassLabel')}</label>
          <input id="sec-bk-ipass" className="sec-input mono" type="password" autoComplete="off" spellCheck={false} value={pass} disabled={busy} onChange={(e) => setPass(e.target.value)} />
          {file.needsKey && (
            <>
              <label className="sec-detail-label" htmlFor="sec-bk-ikey">{tr('settings.secrets.backup.importKeyLabel')}</label>
              <input id="sec-bk-ikey" className="sec-input mono" type="text" autoComplete="off" spellCheck={false} placeholder={tr('settings.secrets.backup.importKeyPlaceholder')} value={key} disabled={busy} onChange={(e) => setKey(e.target.value)} />
            </>
          )}
        </>
      )}
      {err && <div className="sec-err" role="alert">{err}</div>}
      {busy && <div className="sec-bk-line" role="status">{tr('settings.secrets.backup.decrypting')}</div>}
      <div className="sec-form-acts">
        <button type="button" className="sec-mini ui-btn ui-btn--sm" disabled={busy} onClick={onClose}>{tr('settings.secrets.backup.cancel')}</button>
        {file && <button type="button" className="sec-primary sm" disabled={busy || !pass || (file.needsKey && !key.trim())} onClick={() => void decrypt()}>{tr('settings.secrets.backup.decrypt')}</button>}
      </div>
    </div>
  )
}

export function VaultBackup({ mode, onClose, onChanged }: { mode: 'export' | 'import'; onClose: () => void; onChanged: () => void }): JSX.Element {
  return mode === 'export' ? <ExportFlow onClose={onClose} /> : <ImportFlow onClose={onClose} onChanged={onChanged} />
}
