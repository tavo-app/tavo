import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../store'
import { useT } from '../i18n.ts'
import { useExitGhost } from './exitGhost.ts'

type Pending = NonNullable<ReturnType<typeof useStore.getState>['pendingConfirm']>

/** 确认框本体单拎成组件：它卸载（pendingConfirm 变空）时才轮得到 useExitGhost 的 layout 清理 ——
 *  遮罩整层淡出、卡片放大渐隐（scrim 模式，见 ui/exitGhost.ts）。真元素当场消失，焦点与键盘语义不受影响。 */
function ConfirmSurface({ pending, cancel }: { pending: Pending; cancel: () => void }): JSX.Element {
  const t = useT()
  const overlay = useRef<HTMLDivElement>(null)
  useExitGhost(() => [overlay.current], { scrim: true, cardSelector: '.confirm-dialog' })
  return (
    <div
      ref={overlay}
      className="confirm-overlay"
      data-pop-scrim
      onMouseDown={() => {
        pending.onCancel?.()
        cancel()
      }}
    >
      <div className="confirm-dialog" data-pop="panel" onMouseDown={(e) => e.stopPropagation()}>
        <div className="confirm-message">{pending.message}</div>
        <div className="confirm-actions">
          <button
            className="ghost-btn"
            autoFocus={!!pending.danger}
            onClick={() => {
              pending.onCancel?.()
              cancel()
            }}
          >
            {pending.cancelLabel ?? t('dialogs.cancel')}
          </button>
          <button
            className="primary-btn"
            autoFocus={!pending.danger}
            onClick={() => {
              pending.onConfirm()
              cancel()
            }}
          >
            {pending.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

export function ConfirmDialog(): JSX.Element | null {
  const pending = useStore((s) => s.pendingConfirm)
  const cancel = useStore((s) => s.cancelConfirm)

  useEffect(() => {
    if (!pending) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        pending.onCancel?.()
        cancel()
        // ime-allow: 窗口级监听，但确认框弹出时 autoFocus 把焦点移到了按钮上、里面没有文本输入框，回车只对应确认按钮；这一行被 confirmDanger.test.ts 钉
      } else if (e.key === 'Enter') {
        // 危险操作不让一个回车就确认
        if (pending.danger) return
        e.preventDefault()
        pending.onConfirm()
        cancel()
      }
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [pending, cancel])

  if (!pending) return null

  return createPortal(<ConfirmSurface pending={pending} cancel={cancel} />, document.body)
}
