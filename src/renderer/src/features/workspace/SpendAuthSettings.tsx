import { useCallback, useEffect, useState } from 'react'
import { useT } from '../../i18n.ts'

/** 设置·隐私里的「付费授权」：看状态、撤销授权、改口令、忘记口令重置。
 *  口令只经 IPC 送主进程校验（window.api.spendAuth），不进任何会话；重置要过主进程的原生确认框（页面脚本点不了）。 */
export function SpendAuthSettings(): JSX.Element {
  const tr = useT()
  const [st, setSt] = useState<{ configured: boolean; grantUntil: number | null; lockedMs: number } | null>(null)
  const [oldC, setOldC] = useState('')
  const [new1, setNew1] = useState('')
  const [new2, setNew2] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const refresh = useCallback((): void => { void window.api.spendAuth.status().then(setSt).catch(() => undefined) }, [])
  useEffect(() => { refresh(); const id = window.setInterval(refresh, 15000); return () => window.clearInterval(id) }, [refresh])
  const left = st?.grantUntil ? Math.max(1, Math.ceil((st.grantUntil - Date.now()) / 60000)) : 0
  const change = async (): Promise<void> => {
    if (busy) return
    setMsg(null)
    if (new1.length < 4 || new1.length > 32) { setMsg({ ok: false, text: tr('settings.spend.invalid') }); return }
    if (new1 !== new2) { setMsg({ ok: false, text: tr('settings.spend.mismatch') }); return }
    setBusy(true)
    try {
      const r = await window.api.spendAuth.change(oldC, new1)
      if (r.ok) { setOldC(''); setNew1(''); setNew2(''); setMsg({ ok: true, text: tr('settings.spend.changed') }) }
      else setMsg({ ok: false, text: r.reason === 'locked' || r.retryMs ? tr('settings.spend.locked', { sec: Math.ceil((r.retryMs ?? 60000) / 1000) }) : r.reason === 'bad' ? tr('settings.spend.bad') : tr('settings.spend.invalid') })
    } finally { setBusy(false); refresh() }
  }
  return (
    <>
      <div className="cset-row" data-setting="spend-status">
        <span className="cset-rowname">{st === null ? '' : !st.configured ? tr('settings.spend.statusUnset') : tr('settings.spend.statusSet')}</span>
      </div>
      {st?.configured && (
        <div className="cset-row" data-setting="spend-grant">
          <span className="cset-rowname">{left > 0 ? tr('settings.spend.granted', { min: left }) : tr('settings.spend.noGrant')}</span>
          {left > 0 && <button type="button" className="cset-btn ui-btn" onClick={() => { void window.api.spendAuth.revoke().then(refresh) }}>{tr('settings.spend.revoke')}</button>}
        </div>
      )}
      {st?.configured && (
        <div className="cset-spend-form" data-setting="spend-change">
          <input className="cset-input ui-input" type="password" autoComplete="off" maxLength={32} value={oldC} aria-label={tr('settings.spend.old')} placeholder={tr('settings.spend.old')} onChange={(e) => { setOldC(e.target.value); setMsg(null) }} />
          <input className="cset-input ui-input" type="password" autoComplete="off" maxLength={32} value={new1} aria-label={tr('settings.spend.new')} placeholder={tr('settings.spend.new')} onChange={(e) => { setNew1(e.target.value); setMsg(null) }} />
          <input className="cset-input ui-input" type="password" autoComplete="off" maxLength={32} value={new2} aria-label={tr('settings.spend.new2')} placeholder={tr('settings.spend.new2')} onChange={(e) => { setNew2(e.target.value); setMsg(null) }} />
          <div className="cset-spend-actions">
            <button type="button" className="cset-btn ui-btn" disabled={busy || !oldC || !new1 || !new2} onClick={() => void change()}>{tr('settings.spend.change')}</button>
            <span className="cset-spend-forgot">{tr('settings.spend.forgot')}</span>
            <button type="button" className="cset-btn ui-btn" onClick={() => { void window.api.spendAuth.reset().then((r) => { refresh(); if (r.ok) { setOldC(''); setNew1(''); setNew2(''); setMsg({ ok: true, text: tr('settings.spend.resetDone') }) } }) }}>{tr('settings.spend.reset')}</button>
          </div>
          {msg && <p className={msg.ok ? 'cset-spend-ok' : 'cset-spend-err'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
        </div>
      )}
    </>
  )
}
