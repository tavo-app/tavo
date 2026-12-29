import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { AccountStatus } from '../../../../shared/account.ts'
import { useT } from '../../i18n.ts'
import { isCommitEnter, isImeComposing } from '../../ui/imeEnter.ts'
import { useFocusTrap } from '../../ui/useFocusTrap.ts'
import { Avatar, displayName } from './Avatar.tsx'
import { useProfileActions } from './profileActions.ts'
import { PopExit } from '../../ui/PopExit'

export function ProfileDialog({ st, onClose }: { st: AccountStatus; onClose: () => void }): JSX.Element {
  const tr = useT()
  const p = useProfileActions(st)
  const fileRef = useRef<HTMLInputElement>(null)
  const dlgRef = useRef<HTMLDivElement>(null)
  useFocusTrap(dlgRef, '[data-autofocus]')

  useEffect(() => {
    // 输入法组字时 Esc 是「取消这段拼音」，不是关弹窗
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape' && !isImeComposing(e)) { e.preventDefault(); onClose() } }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [onClose])

  const openAccountSettings = (): void => {
    onClose()
    window.dispatchEvent(new CustomEvent('eas:open-settings', { detail: { tab: 'account' } }))
  }

  return createPortal(
    <PopExit><div className="acct-dlg-overlay" onMouseDown={onClose}>
      <div className="acct-dlg" ref={dlgRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={tr('account.profile.title')} data-acct-profile-dialog=""
           onMouseDown={(e) => e.stopPropagation()}>
        <div className="acct-dlg-head">
          <span>{tr('account.profile.title')}</span>
          <button className="icon-btn ui-btn ui-btn--icon ui-btn--sm" aria-label={tr('account.profile.close')} data-acct-dlg-close="" onClick={onClose}>
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        <div className="acct-dlg-body">
          <div className="acct-dlg-hero">
            <button className="acct-dlg-avatar" disabled={p.busy} data-acct-dlg="changeAvatar" data-tip={tr('account.profile.changeAvatar')}
                    aria-label={tr('account.profile.changeAvatar')} onClick={() => fileRef.current?.click()}>
              <Avatar name={st.name} email={st.email} src={p.avatar} size={72} />
              <span className="acct-dlg-avatar-cover" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8h3l2-2.5h6L17 8h3v11H4z" /><circle cx="12" cy="13" r="3.4" /></svg>
              </span>
            </button>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden data-acct-dlg-input="avatarFile"
                   onChange={(e) => { p.pickAvatar(e.target.files?.[0]); e.target.value = '' }} />
            <b className="acct-dlg-name" data-acct-dlg-name="">{displayName(st.name, st.email)}</b>
            <span className="acct-dlg-email" data-acct-dlg-email="">{st.email}<i>{tr('account.profile.idTag')}</i></span>
          </div>

          <label className="acct-dlg-field">
            <span>{tr('account.profile.name')}</span>
            <div className="acct-profile-row">
              <input className="acct-input ui-input ui-input--lg" value={p.name} maxLength={40} placeholder={tr('account.profile.namePlaceholder')}
                     data-acct-dlg-input="name" data-autofocus="" onChange={(e) => p.setName(e.target.value)}
                     onKeyDown={(e) => { if (isCommitEnter(e)) p.saveName() }} />
              <button className="ph-btn ui-btn" disabled={p.busy || !p.dirty} data-acct-dlg="saveName" onClick={p.saveName}>{tr('account.profile.save')}</button>
            </div>
          </label>
          <div className="acct-dlg-status">
            {p.err
              ? <span className="ph-err" role="alert" data-acct-dlg-error={p.err}>{tr(`account.err.${p.err}` as const)}</span>
              : p.saved ? <span className="ph-note" data-acct-dlg-saved="">{tr('account.profile.saved')}</span>
              : <span className="ph-note">{tr('account.profile.note')}</span>}
          </div>
        </div>

        <div className="acct-dlg-foot">
          <button className="ph-link" data-acct-dlg-settings="" onClick={openAccountSettings}>{tr('account.profile.manage')}</button>
        </div>
      </div>
    </div></PopExit>,
    document.body
  )
}
