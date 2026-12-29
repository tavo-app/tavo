// 团队确认框：只有 DOM / 焦点与本机按键防抖，不依赖房间管理面板或 IPC。
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useFocusTrap } from '../../ui/useFocusTrap'
import { Notice } from '../../ui/Notice'
import { isImeComposing } from '../../ui/imeEnter.ts'
import { isKeyRepeatActivation, okIntent } from './teamConfirmModel.ts'
import { PopExit } from '../../ui/PopExit'

export function TeamConfirm({ title, message, okLabel, cancelLabel, busy, error, onOk, onCancel, extra, tone = 'danger' }: {
  title: string; message: string; okLabel: string; cancelLabel: string; busy: boolean; error: string | null; onOk: () => void; onCancel: () => void; extra?: React.ReactNode
  tone?: 'danger' | 'primary'
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const tid = useId()
  const mid = useId()
  const openedAt = useRef(performance.now())
  // tone='primary' 时程序聚焦的「确认」钮：鼠标点开对话框时浏览器不给程序焦点匹配 :focus-visible，看不出焦点落在会被回车触发的主色钮上。
  // 打开后到第一次鼠标 / 触控按下前，只给这颗钮挂 data-focus-auto，CSS 让它在 :focus 时也画焦点环（b1 Task 9）。danger 路径不挂，保持原样
  const [autoRing, setAutoRing] = useState(true)
  useFocusTrap(ref, '[data-autofocus]')
  const busyRef = useRef(busy); busyRef.current = busy
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (isKeyRepeatActivation(e)) { e.preventDefault(); return }
      if (e.key !== 'Escape' || isImeComposing(e)) return
      e.preventDefault(); e.stopPropagation()
      if (!busyRef.current) onCancel()
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [onCancel])
  return createPortal(
    <PopExit><div className="confirm-overlay" onMouseDown={() => { if (!busy) onCancel() }}>
      <div className="confirm-dialog ts-dlg" ref={ref} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby={tid} aria-describedby={mid} onMouseDown={(e) => e.stopPropagation()} onPointerDown={() => setAutoRing(false)}>
        <div className="ts-dlg-title" id={tid}>{title}</div>
        <div className="confirm-message ts-dlg-msg" id={mid}>{message}</div>
        {extra}
        {error && <Notice tone="error" data-team-confirm-err>{error}</Notice>}
        <div className="confirm-actions">
          <button type="button" className="ui-btn" data-autofocus={tone === 'danger' ? '' : undefined} disabled={busy} onClick={onCancel}>{cancelLabel}</button>
          <button type="button" className={`ui-btn ${tone === 'primary' ? 'ui-btn--primary' : 'ui-btn--danger-solid'}`} data-autofocus={tone === 'primary' ? '' : undefined} data-focus-auto={tone === 'primary' && autoRing ? '' : undefined} disabled={busy} aria-busy={busy || undefined} data-team-action="confirm"
            onClick={(e) => { if (okIntent(e.detail, performance.now() - openedAt.current)) onOk() }}>{okLabel}</button>
        </div>
      </div>
    </div></PopExit>,
    document.body
  )
}
