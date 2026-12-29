import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { SecretsStatus } from '../../../../shared/types'
import { LockIcon } from '../../ui/Icons'
import { useOnElement, useSubscription } from '../../ui/effects.ts'
import { watchVaultStatus } from './vaultStatus.ts'
// 用不订阅语言的 t（不是 useT）：这个组件的单测用假 hooks 跑，且门禁弹窗存活期间不会切语言
import { t } from '../../i18n.ts'
// 文案键 settings.vault.help / helpTip

/** 建柜和日常解锁的唯一输入面。码只留组件内存，卸载即丢弃。
 *  2026-10-04 分级：主 = 六格码 + 实心按钮；按钮下一行极弱 = 信任此设备（说明进 ⓘ）+ 右侧链接。
 *  `aside` 让宿主往这一行右侧放自己的弱链接（密钥柜面板放「忘记六位码？」）。 */
export function VaultGate({ status, onUnlocked, aside }: { status: SecretsStatus; onUnlocked: (status: SecretsStatus) => void; aside?: ReactNode }): JSX.Element {
  const codeId = useId()
  const pending = useRef(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const [st, setSt] = useState(status)
  const [step, setStep] = useState<'create' | 'confirm'>('create')
  const [first, setFirst] = useState('')
  const [code, setCode] = useState('')
  const [remember, setRemember] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useOnElement(input, (el) => el.focus(), { key: step, afterPaint: true })
  useSubscription(watchVaultStatus, setSt)
  const submit = async (): Promise<void> => {
    if (pending.current || busy || code.length !== 6 || st.available === false || st.lockedOutMs > 0) return
    setError('')
    if (!st.configured && step === 'create') { setFirst(code); setCode(''); setStep('confirm'); return }
    if (!st.configured && code !== first) { setError(t('settings.vault.mismatch')); setCode(''); input.current?.focus(); return }
    pending.current = true
    setBusy(true)
    try {
      const r = st.configured ? await window.api.secrets.unlock(code, remember) : await window.api.secrets.setup(code, remember)
      if (!mounted.current) return
      setSt(r.status)
      if (r.ok) { setFirst(''); setCode(''); onUnlocked(r.status) }
      else { setError(r.error ?? t('settings.vault.unlockFailed')); setCode('') }
    } catch { if (mounted.current) setError(t('settings.vault.connFailed')) }
    finally { pending.current = false; if (mounted.current) setBusy(false) }
  }
  const confirming = !st.configured && step === 'confirm'
  return <div className="vault-gate">
    <div className="vault-emblem"><LockIcon size={20} /></div>
    <h2>{st.configured ? t('settings.vault.titleUnlock') : confirming ? t('settings.vault.titleConfirm') : t('settings.vault.titleSetup')}</h2>
    <p className="vault-lead">{st.configured ? t('settings.vault.leadUnlock') : confirming ? t('settings.vault.leadConfirm') : t('settings.vault.leadSetup')}</p>
    <label className="vault-code-label" htmlFor={codeId}>{confirming ? t('settings.vault.labelConfirm') : st.configured ? t('settings.vault.labelCode') : t('settings.vault.labelCreate')}</label>
    <div className="vault-code-field">
      <div className="vault-digit-row" aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <span key={i}>{i < code.length ? '●' : '·'}</span>)}</div>
      {/* ime-allow: 6 位数字密码框（type=password），输入法不参与 */}
      <input ref={input} id={codeId} aria-label={confirming ? t('settings.vault.labelConfirm') : t('settings.vault.labelCode')} type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={code} disabled={busy || st.available === false || st.lockedOutMs > 0} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} onKeyDown={e => { if (e.key === 'Enter') void submit() }} />
    </div>
    {st.available === false && <p role="alert" className="sec-err">{t('settings.vault.unavailable')}</p>}
    {st.lockedOutMs > 0 && <p role="status" className="sec-err">{t('settings.vault.wait', { sec: Math.ceil(st.lockedOutMs / 1000) })}</p>}
    {error && <p role="alert" className="sec-err">{error}</p>}
    <button className="vault-primary" disabled={busy || code.length !== 6 || st.available === false || st.lockedOutMs > 0} onClick={() => void submit()}>{busy ? t('settings.vault.busy') : st.configured ? t('settings.vault.unlockContinue') : confirming ? t('settings.vault.enable') : t('settings.vault.continue')}</button>
    <div className="vault-foot">
      <label className="vault-trust-option"><input type="checkbox" checked={remember} disabled={busy || st.available === false} onChange={e => setRemember(e.target.checked)} /><span>{t('settings.vault.trust')}</span></label>
      <i className="sreq-info" tabIndex={0} data-tip={t('settings.vault.trustHint')}>i</i>
      <span className="vault-foot-sp" />
      {confirming && <button className="vault-secondary" disabled={busy} onClick={() => { setStep('create'); setFirst(''); setCode(''); setError('') }}>{t('settings.vault.back')}</button>}
      {!st.configured && !confirming && <span
        className="vault-help"
        tabIndex={0}
        data-tip={t('settings.vault.helpTip')}
      >{t('settings.vault.help')}</span>}
      {aside}
    </div>
  </div>
}
