import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { RoomSendPreview, RoomSendState } from '../../../../../shared/roomSend.ts'
import { useT } from '../../../i18n.ts'
import { Notice } from '../../../ui/Notice'
import { useFocusTrap } from '../../../ui/useFocusTrap'
import { roomSendIntent } from './roomSendView.ts'
import { PopExit } from '../../../ui/PopExit'

/** Public frozen projection only. Decisions never submit body/target replacements. */
export function RoomSendDialog({ preview, state, busy, error, onSendOnce, onCancel, onRead }: {
  preview: RoomSendPreview; state: RoomSendState; busy: boolean; error?: string
  onSendOnce: (intentId: string) => void; onCancel: (intentId: string) => void; onRead: (intentId: string) => void
}): JSX.Element {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const openedAt = useRef(performance.now())
  const tid = useId()
  useFocusTrap(ref, '[data-room-send-cancel]')
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      const root = ref.current
      const focused = document.activeElement
      if (!root || e.defaultPrevented || focused && focused !== document.body && !root.contains(focused)) return
      const intent = roomSendIntent({ ...e, key: e.key, keyCode: e.keyCode, isComposing: e.isComposing, repeat: e.repeat, detail: 0, sinceOpenMs: performance.now() - openedAt.current, busy, owned: true })
      // Key handling blocks accidental button clicks; only the button's click calls send.
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (intent === 'cancel') onCancel(preview.intentId) }
      else if ((e.key === 'Enter' || e.key === ' ') && !intent) { e.preventDefault(); e.stopPropagation() } // ime-allow: roomSendIntent checks native IME/229 and repeat
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [busy, onCancel, preview.intentId])
  return createPortal(<PopExit><div className="confirm-overlay" data-room-send-preview onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onCancel(preview.intentId) }}>
    <div className="confirm-dialog ts-dlg tk-send-dialog" ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={tid}>
      <div className="ts-dlg-title" id={tid}>{t('teamTasks.send.title')}</div>
      <div className="ts-dlg-msg">{preview.targetLabel}<br />{preview.scopeLabel}</div>
      <Notice tone="warn">{t('teamTasks.send.consumption')}</Notice>
      <Notice tone="info">{t('teamTasks.send.keepWorktree')}</Notice>
      {preview.willQueue && <Notice tone="info">{t('teamTasks.send.willQueue')}</Notice>}
      <pre className="tk-send-text" tabIndex={0} aria-label={t('teamTasks.send.body')}>{preview.text}</pre>
      <Notice tone={state.phase === 'unknown' ? 'warn' : 'info'} role="status">{t(`teamTasks.send.phase.${state.phase}`)}</Notice>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="confirm-actions">
        <button type="button" className="ui-btn" data-room-send-cancel disabled={busy} onClick={() => onCancel(preview.intentId)}>{t('teamTasks.send.close')}</button>
        {state.phase !== 'preview' && <button type="button" className="ui-btn" disabled={busy} onClick={() => onRead(preview.intentId)}>{t('teamTasks.send.check')}</button>}
        {state.phase === 'preview' && <button type="button" className="ui-btn ui-btn--primary" disabled={busy} aria-busy={busy || undefined} data-room-send-once onClick={(e) => {
          if (roomSendIntent({ key: 'click', repeat: false, detail: e.detail, sinceOpenMs: performance.now() - openedAt.current, busy, owned: true }) === 'send') onSendOnce(preview.intentId)
        }}>{t('teamTasks.send.once')}</button>}
      </div>
    </div>
  </div></PopExit>, document.body)
}
