import { isImeComposing } from '../../../ui/imeEnter.ts'
import { useId, useRef, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../../../i18n.ts'
import { Notice } from '../../../ui/Notice'
import { useFocusTrap } from '../../../ui/useFocusTrap'
import { roomSendController } from './roomSendController.ts'
import { RoomSendDialog } from './RoomSendDialog.tsx'
import type { I18nKey } from '../../../../../shared/i18n/index.ts'
import { PopExit } from '../../../ui/PopExit'
const errors: Record<string, I18nKey> = {
  'no-scope': 'teamTasks.send.error.scope', ambiguous: 'teamTasks.send.error.scope', 'not-managed': 'teamTasks.send.error.scope',
  stale: 'teamTasks.send.phase.stale', offline: 'teamTasks.send.error.offline', forbidden: 'teamTasks.send.error.forbidden',
  'not-found': 'teamTasks.send.error.source', 'too-large': 'teamTasks.send.error.large', 'bad-input': 'teamTasks.send.error.config',
  'not-ready': 'teamTasks.send.error.config', 'canvas-save': 'chat.view.canvasSaveFail', cancelled: 'teamTasks.send.phase.cancelled',
  'cloud-blocked': 'cloud.tip.blocked' // 和输入框发送共用 prepareStart：新对话开着云执行而此刻不允许
}
export function RoomSendHost(): JSX.Element | null {
  const t = useT()
  const v = useSyncExternalStore(roomSendController.subscribe, roomSendController.snapshot)
  if (!v) return null
  const error = v.error ? t(errors[v.error] ?? 'teamTasks.send.error.config') : undefined
  if (!v.preview || !v.state) return <PreparationStatus error={error} />
  return <RoomSendDialog key={v.preview.intentId} preview={v.preview} state={v.state} busy={v.busy} error={error}
    onSendOnce={id => { void roomSendController.decide(id, 'send') }} onCancel={id => { void roomSendController.decide(id, 'cancel') }} onRead={id => { void roomSendController.read(id) }} />
}
function PreparationStatus({ error }: { error?: string }): JSX.Element {
  const t = useT(); const ref = useRef<HTMLDivElement>(null); const tid = useId()
  useFocusTrap(ref, '[data-preparation-cancel]')
  return createPortal(<PopExit><div className="confirm-overlay"><div className="confirm-dialog ts-dlg" ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={tid} onKeyDown={e => {
      if (e.key !== 'Escape' || isImeComposing(e) || e.defaultPrevented) return
      e.preventDefault(); e.stopPropagation(); roomSendController.closePreparation()
    }}>
    <div id={tid} className="ts-dlg-title">{t('teamTasks.send.entry')}</div>
    <Notice tone="info">{t('teamTasks.send.prepare')}</Notice>
    {error && <Notice tone="error">{error}</Notice>}
    <Notice tone="info">{t('teamTasks.send.keepWorktree')}</Notice>
    <div className="confirm-actions"><button type="button" className="ui-btn" data-preparation-cancel onClick={() => roomSendController.closePreparation()}>{t('teamTasks.form.cancel')}</button></div>
  </div></div></PopExit>, document.body)
}
