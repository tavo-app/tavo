// src/renderer/src/features/spaces/usePopover.ts
import { useEffect, useRef } from 'react'
import { useMenuAnchor } from '../../ui/CanvasContextMenu'

/** 标题栏按钮下方的弹出层：位置夹回可视区，点外面 / Esc 关闭（触发按钮本身放行） */
export function usePopover(
  anchor: React.RefObject<HTMLElement>,
  onClose: () => void,
  width = 300
): { ref: React.RefObject<HTMLDivElement>; style: React.CSSProperties } {
  const ref = useRef<HTMLDivElement>(null)
  const r = anchor.current?.getBoundingClientRect()
  const pos = useMenuAnchor(r ? r.left + r.width / 2 - width / 2 : 0, r ? r.bottom + 6 : 0, ref)
  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Node
      if (anchor.current?.contains(t) || ref.current?.contains(t)) return
      onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      // 弹层里的输入框自己处理 Esc（取消输入），再按一次才关弹层
      const t = e.target as HTMLElement | null
      const typing = t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && !['checkbox', 'radio', 'button'].includes((t as HTMLInputElement).type))) // 开关 / 单选这类 input 不吃 Esc（专注模式的开关就在状态面板里）
      if (t && ref.current?.contains(t) && typing) return
      // 弹层里有别的东西认领了这一下 Esc（带 data-esc-claim，如状态面板的行菜单）：先让它关自己，不连带关整个弹层
      if (ref.current?.querySelector('[data-esc-claim]')) return
      onClose()
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [anchor, onClose])
  return { ref, style: pos ? { left: pos.x, top: pos.y } : { visibility: 'hidden' } }
}
