// 新界面使用的菜单行为外壳。保留 CanvasContextMenu 的样式/条目语义，不迁移旧调用。
import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'
import { CanvasContextMenu, menuBelow, type CanvasMenuItem, type MenuPoint } from './CanvasContextMenu.tsx'
import { focusablesIn, menuNavTarget } from './focusNav.ts'
import { isImeComposing } from './imeEnter.ts'
import { tabOutTarget } from './Popover.tsx'
import { POP_GAP, tabLeaves } from './popoverModel.ts'

export function useMenuTrigger(open: boolean): {
  ref: RefObject<HTMLButtonElement>
  props: { 'aria-haspopup': 'menu'; 'aria-expanded': boolean; onPointerDown: () => void; onPointerCancel: () => void; onPointerLeave: () => void }
  intent: (e: React.MouseEvent) => 'open' | 'close'
  pointOf: (el: HTMLElement) => MenuPoint
} {
  const ref = useRef<HTMLButtonElement>(null)
  const down = useRef(false)
  return {
    ref,
    props: { 'aria-haspopup': 'menu', 'aria-expanded': open, onPointerDown: () => { down.current = open }, onPointerCancel: () => { down.current = false }, onPointerLeave: () => { down.current = false } },
    intent: (e) => { const was = down.current; down.current = false; return (e.detail > 0 ? was : open) ? 'close' : 'open' },
    pointOf: (el) => menuBelow(el, POP_GAP)
  }
}
export function Menu({ x, y, flipY, items, ariaLabel, onClose, returnFocusTo, portalAttrs, itemSelector = '.cctx-item:not(:disabled)' }: {
  x: number; y: number; flipY?: number; items: CanvasMenuItem[]; ariaLabel: string; onClose: () => void
  returnFocusTo: RefObject<HTMLElement> | null
  itemSelector?: string
  portalAttrs?: Record<string, string>
}): JSX.Element {
  const root = useRef<HTMLDivElement | null>(null)
  const latest = useRef({ onClose, returnFocusTo, itemSelector })
  latest.current = { onClose, returnFocusTo, itemSelector }
  const closed = useRef(false)
  const bindRoot = useCallback((el: HTMLDivElement | null): void => { root.current = el }, [])
  const restore = useCallback((): void => { latest.current.returnFocusTo?.current?.focus({ preventScroll: true }) }, [])
  const close = useCallback((): void => { if (closed.current) return; closed.current = true; latest.current.onClose() }, [])
  useLayoutEffect(() => {
    const list = (): HTMLElement[] => [...(root.current?.querySelectorAll<HTMLElement>(latest.current.itemSelector) ?? [])]
    const id = requestAnimationFrame(() => list()[0]?.focus({ preventScroll: true }))
    const onKey = (e: KeyboardEvent): void => {
      if (closed.current || isImeComposing(e)) return
      const el = root.current, active = document.activeElement
      const inside = active === document.body || !!el?.contains(active)
      // 子菜单是另外挂出去的一层：方向键、← 和 Esc 它自己管（CanvasContextMenu），只有 Tab 归这里
      const layer = inside ? el : e.key === 'Tab' ? active?.closest<HTMLElement>('.cctx-sub') : null
      if (!el || !layer) return
      // 上层模态（例如密钥请求）拥有 Esc；不截获别的浮层按键。
      if ([...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].some((m) => m.getClientRects().length > 0 && !m.contains(el) && !el.contains(m) && !m.contains(latest.current.returnFocusTo?.current ?? null))) return
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); restore(); return }
      if (e.key === 'Tab') {
        // 走到头就收起来，去处同 Popover。放它自己走出去的话，菜单还开着、焦点已经在别处，这下 Esc 谁都不认，只能拿鼠标点掉
        const stops = focusablesIn(layer)
        if (!tabLeaves(stops.length, stops.indexOf(active as HTMLElement), e.shiftKey)) return
        const to = tabOutTarget(el, latest.current.returnFocusTo?.current ?? null, e.shiftKey)
        if (to) { e.preventDefault(); e.stopPropagation() }
        close()
        to?.focus({ preventScroll: true })
        return
      }
      const els = list(), to = menuNavTarget(e.key, els.indexOf(active as HTMLElement), els.length)
      if (to !== null) { e.preventDefault(); e.stopPropagation(); els[to]?.focus({ preventScroll: true }) }
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => {
      cancelAnimationFrame(id)
      window.removeEventListener('keydown', onKey, { capture: true })
      if (document.activeElement === document.body) restore()
    }
  }, [close, restore])
  // 模态焦点陷阱会记录“打开者”：必须在条目回调（可能打开模态）之前还给触发钮。
  const focusFirst = (fn: () => void): (() => void) => () => { restore(); fn() }
  const wrapItems = (list: CanvasMenuItem[]): CanvasMenuItem[] => list.map((it) => ({
    ...it, onClick: focusFirst(it.onClick),
    ...(it.action ? { action: { ...it.action, onClick: focusFirst(it.action.onClick) } } : {}),
    ...(it.sub ? { sub: wrapItems(it.sub) } : {})
  }))
  // data-esc-claim：焦点在菜单上（挂在 body），不在触发它的那块面板里。画布的「Esc 退出最大化」只认这个属性，不挂的话一下 Esc 又收菜单又退最大化
  return <CanvasContextMenu x={x} y={y} flipY={flipY} items={wrapItems(items)} role="menu" ariaLabel={ariaLabel} rootRef={bindRoot} dismissEscape={false} dismissCapture portalAttrs={{ ...portalAttrs, 'data-rp-portal': '', 'data-esc-claim': '' }} onClose={close} />
}
