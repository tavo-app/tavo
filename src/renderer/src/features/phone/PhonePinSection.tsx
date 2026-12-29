// 设置 › 手机连接 › 手机连接码（SPAKE2+）：设了码，同账号的新手机在外面绑定时输入这个六位数字就行，不用回电脑上点「允许」。
// 码只在这台电脑上（只存验证记录，不存码本身）；这里只负责设置 / 修改 / 关闭，不做任何网络请求。
// 设计见 docs/reports/2026-10-17-phone-pin-pairing-design.html。
import { useCallback, useEffect, useState } from 'react'
import { useT } from '../../i18n.ts'
import { isCommitEnter } from '../../ui/imeEnter.ts'
import { HelpTip } from '../../ui/HelpTip'
import { CheckIcon, LockIcon } from '../../ui/Icons'
import { SemanticIcon } from '../../ui/SemanticIcons'

interface PinStatus { configured: boolean; lockedMs: number }

export function PhonePinSection(): React.JSX.Element {
  const tr = useT()
  const [st, setSt] = useState<PinStatus | null>(null)
  const [pin, setPin] = useState('')
  const [signOut, setSignOut] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; key: 'shell.phone.pinSaved' | 'shell.phone.pinCleared' | 'shell.phone.pinInvalid' | 'shell.phone.pinWriteFail' } | null>(null)

  const refresh = useCallback((): void => { void window.api.phone.pinStatus().then(setSt).catch(() => undefined) }, [])
  useEffect(() => {
    refresh()
    const id = window.setInterval(refresh, 5000) // 锁定倒计时要跟着走
    return () => window.clearInterval(id)
  }, [refresh])

  const save = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setMsg(null)
    try {
      const r = await window.api.phone.pinSet(pin, st?.configured ? signOut : false)
      if (r.ok) { setPin(''); setSignOut(false); setMsg({ ok: true, key: 'shell.phone.pinSaved' }) }
      else setMsg({ ok: false, key: r.reason === 'invalid' ? 'shell.phone.pinInvalid' : 'shell.phone.pinWriteFail' })
    } finally { setBusy(false); refresh() }
  }
  const clear = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    try { await window.api.phone.pinClear(); setMsg({ ok: true, key: 'shell.phone.pinCleared' }) } finally { setBusy(false); refresh() }
  }

  const locked = st?.lockedMs ? Math.ceil(st.lockedMs / 1000) : 0
  return (
    <div className="ph-pin" data-phone-pin="">
      <b><LockIcon size={14} aria-hidden="true" className="ph-pin-ic" />{tr('shell.phone.pinTitle')}<HelpTip text={tr('shell.phone.pinNote')} label={tr('shell.phone.pinTitle')} /></b>
      {/* 状态用「图标 + 两个字」的小标，需要说明时才跟一句（2026-11-02 设置页图标与文案第一批） */}
      <span className="ph-pin-st" role="status" data-phone-pin-status="">
        {st !== null && (
          <>
            <span className={`ui-chip ui-chip--status ui-chip--${!st.configured ? 'warn' : locked > 0 ? 'danger' : 'ok'}`}>
              {!st.configured || locked > 0 ? <SemanticIcon kind="warning" size={12} /> : <CheckIcon size={12} aria-hidden="true" />}
              {!st.configured ? tr('shell.phone.pinChipOff') : locked > 0 ? tr('shell.phone.pinChipLocked') : tr('shell.phone.pinOn')}
            </span>
            {!st.configured ? <span className="ph-note">{tr('shell.phone.pinOff')}</span> : locked > 0 ? <span className="ph-note">{tr('shell.phone.pinLocked', { sec: locked })}</span> : null}
          </>
        )}
      </span>
      <div className="ph-pin-form">
        <input
          className="ui-input"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={pin}
          placeholder={tr('shell.phone.pinPlaceholder')}
          aria-label={tr('shell.phone.pinTitle')}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
          onKeyDown={(e) => { if (isCommitEnter(e) && pin.length === 6) void save() }}
        />
        <button type="button" className="ui-btn ui-btn--primary" disabled={busy || pin.length !== 6} onClick={() => void save()}>
          {st?.configured ? tr('shell.phone.pinChange') : tr('shell.phone.pinSet')}
        </button>
        {st?.configured && (
          <button type="button" className="ui-btn" disabled={busy} onClick={() => void clear()}>{tr('shell.phone.pinClear')}</button>
        )}
      </div>
      {st?.configured && (
        <label className="ph-pin-opt">
          {/* 随这次改动一起做的附带选项，是勾选不是开关：.ui-check */}
          <input type="checkbox" className="ui-check" checked={signOut} onChange={(e) => setSignOut(e.target.checked)} />
          <span className="ph-note">{tr('shell.phone.pinSignOutAll')}</span>
        </label>
      )}
      {msg && <span className={`ph-note ph-pin-msg${msg.ok ? '' : ' is-err'}`} role="status">{tr(msg.key)}</span>}
    </div>
  )
}
