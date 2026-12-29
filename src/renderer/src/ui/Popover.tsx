import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useExitGhost } from './exitGhost.ts'
import { focusablesIn } from './focusNav.ts'
import { popFrom } from './popOriginModel.ts'
import { outsideDismiss, placePopover, popoverEscPlan, popoverOwnsKey, type DismissReason, type Placement, type Rect, type Side } from './popoverModel.ts'

export interface PopoverOptions {
  anchor: RefObject<HTMLElement>
  open: boolean
  onClose: (reason: DismissReason) => void
  side?: Side
  clampTo?: () => Rect | null
  returnFocus?: boolean
  initialFocus?: string
  /** 切到别的应用时不关（2026-11-25）：里面要打字的弹层用 —— 去别处抄一句话再回来，写了一半的东西不能没了。
   *  点外面、焦点移到别的控件照样关。默认 false = 原行为 */
  keepOnWindowBlur?: boolean
  /** Esc 先问一声里面：返回 true = 里面自己处理了（如收起展开的一段），这次不关。不给 = 原行为 */
  onEscape?: () => boolean
}
type RootProps = { onKeyDown: (e: React.KeyboardEvent) => void; onBlur: (e: React.FocusEvent) => void; onMouseDown: (e: React.MouseEvent) => void }

/** body portal 不在逻辑父弹窗的 DOM 下，所以也用 anchor 排除祖先模态。 */
function isChildModal(m: Element, root: HTMLElement | null, anchor: HTMLElement | null): boolean {
  return !m.contains(root) && !(anchor && m.contains(anchor))
}
function modalAbove(root: HTMLElement, anchor: HTMLElement | null): boolean {
  return [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].some((m) =>
    m.getClientRects().length > 0 && isChildModal(m, root, anchor))
}
/** Tab 走到头离开浮层时该去哪：portal 在 body 尾，原生 Tab 会绕到页面首部，所以按触发钮所在那一层（模态弹窗 / 页面）的次序走。
 *  Shift+Tab 回触发钮，Tab 到它后面那个；触发钮已经不在里面 = null，交给浏览器。Menu 也用它（它的子菜单单独挂在 body 上，也算里面） */
export function tabOutTarget(root: HTMLElement, anchor: HTMLElement | null, shift: boolean): HTMLElement | null {
  const scope = anchor?.closest<HTMLElement>('[aria-modal="true"]') ?? document.body
  const outside = focusablesIn(scope).filter((el) => !root.contains(el) && !el.closest('.cctx-sub'))
  const at = anchor ? outside.indexOf(anchor) : -1
  return at < 0 ? null : shift ? anchor : outside[(at + 1) % outside.length]
}
export function usePopover(o: PopoverOptions): { ref: RefObject<HTMLDivElement>; style: CSSProperties; side: Side; rootProps: RootProps } {
  const ref = useRef<HTMLDivElement>(null)
  const latest = useRef(o)
  latest.current = o
  const closed = useRef(false)
  const reason = useRef<DismissReason | null>(null)
  const [placement, setPlacement] = useState<Placement | null>(null)
  const close = useCallback((why: DismissReason): void => {
    if (closed.current) return
    closed.current = true
    reason.current = why
    const opts = latest.current
    opts.onClose(why)
    if (why === 'escape' && opts.returnFocus !== false) opts.anchor.current?.focus({ preventScroll: true })
  }, [])
  const layout = useCallback((): void => {
    const el = ref.current, opts = latest.current, a = opts.anchor.current
    if (!el || !a) return
    const r = a.getBoundingClientRect()
    el.dataset.popFrom = popFrom(r) // 鼠标说不清时从触发钮长出来（ui/popOrigin.ts）
    const p = placePopover(r, { w: el.offsetWidth, h: el.offsetHeight }, { w: window.innerWidth, h: window.innerHeight }, { side: opts.side, clamp: opts.clampTo?.() })
    setPlacement((old) => old?.top === p.top && old.left === p.left && old.side === p.side ? old : p)
  }, [])
  useLayoutEffect(() => {
    if (!o.open) { setPlacement(null); return }
    closed.current = false; reason.current = null
    layout()
    const root = ref.current, anchor = o.anchor.current
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(layout) : null
    if (root) observer?.observe(root)
    if (anchor) observer?.observe(anchor)
    window.addEventListener('resize', layout)
    window.addEventListener('scroll', layout, true)
    return () => { observer?.disconnect(); window.removeEventListener('resize', layout); window.removeEventListener('scroll', layout, true) }
  }, [o.open, layout])
  useLayoutEffect(() => { if (o.open) layout() }, [o.open, o.side, o.clampTo, layout])
  useLayoutEffect(() => {
    if (!o.open) return
    const onPointer = (e: PointerEvent): void => {
      // aria-modal通常在dialog而非其遮罩上；顶层模态还在时，遮罩的外点也归它。
      const root = ref.current
      if (root && modalAbove(root, latest.current.anchor.current)) return
      const t = e.target instanceof Element ? e.target : null
      const modal = t?.closest('[aria-modal="true"]')
      if (outsideDismiss({ inPop: !!(t && ref.current?.contains(t)), inAnchor: !!(t && latest.current.anchor.current?.contains(t)), inModal: !!(modal && isChildModal(modal, ref.current, latest.current.anchor.current)) })) close('outside')
    }
    const onKey = (e: KeyboardEvent): void => {
      const root = ref.current
      if (!root || !popoverOwnsKey({ focusInside: root.contains(document.activeElement), focusOnBody: document.activeElement === document.body, modalAbove: modalAbove(root, latest.current.anchor.current) })) return
      const items = focusablesIn(root)
      const plan = popoverEscPlan(e, { n: items.length, index: items.indexOf(document.activeElement as HTMLElement) })
      if (plan === 'close') { e.preventDefault(); e.stopPropagation(); if (!latest.current.onEscape?.()) close('escape') }
      else if (plan === 'tab') {
        // 按触发钮的逻辑顺序离开，绝不抢回去再跳。
        const target = tabOutTarget(root, latest.current.anchor.current, e.shiftKey)
        if (target) e.preventDefault()
        close('tab')
        target?.focus({ preventScroll: true })
      }
    }
    const blur = (): void => { if (!latest.current.keepOnWindowBlur) close('blur') }
    document.addEventListener('pointerdown', onPointer, { capture: true })
    window.addEventListener('keydown', onKey, { capture: true })
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('pointerdown', onPointer, { capture: true })
      window.removeEventListener('keydown', onKey, { capture: true })
      window.removeEventListener('blur', blur)
      // 调用方点项后直接 open=false：只在焦点没有移交给别处时还焦点；外点/Tab/失焦不抢。
      const opts = latest.current
      if (reason.current === null && opts.returnFocus !== false && (document.activeElement === document.body || ref.current?.contains(document.activeElement))) opts.anchor.current?.focus({ preventScroll: true })
    }
  }, [o.open, close])
  useLayoutEffect(() => {
    if (!o.open || o.initialFocus === '') return
    const id = requestAnimationFrame(() => {
      const root = ref.current
      const target = o.initialFocus ? root?.querySelector<HTMLElement>(o.initialFocus) : root && focusablesIn(root)[0]
      target?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(id)
  }, [o.open, o.initialFocus])
  const rootProps: RootProps = {
    onKeyDown: () => {},
    onBlur: (e) => {
      const root = ref.current, n = e.relatedTarget as HTMLElement | null
      // relatedTarget=null 通常是窗口失焦（window blur 处理）或禁用按钮掉焦，不在此误关。
      if (!root || !n || root.contains(n) || latest.current.anchor.current?.contains(n) || modalAbove(root, latest.current.anchor.current)) return
      close('blur')
    },
    onMouseDown: (e) => { if (e.target instanceof Element && !e.target.closest('button,[tabindex],input,textarea,select,a,[contenteditable="true"]')) e.preventDefault() }
  }
  return { ref, style: placement ? { top: placement.top, left: placement.left } : { visibility: 'hidden' }, side: placement?.side ?? o.side ?? 'bottom', rootProps }
}
type SurfaceProps = { pop: ReturnType<typeof usePopover>; role?: 'dialog' | 'menu' | 'listbox' | 'tooltip'; ariaLabel?: string; ariaLabelledBy?: string; className?: string; portalAttrs?: Record<string, string>; children: ReactNode }
/** 弹层本体单拎成组件：它卸载时（open 变 false，Popover 返回 null）才轮得到 useExitGhost 的 layout 清理 ——
 *  清理在真元素被移出文档之前跑，退场幽灵（放大渐隐，见 exitGhost.ts）才抓得到它的位置。 */
function PopoverSurface({ pop, role, ariaLabel, ariaLabelledBy, className, portalAttrs = {}, children }: SurfaceProps): JSX.Element {
  useExitGhost(() => [pop.ref.current])
  return <div ref={pop.ref} style={pop.style} className={`ui-pop${className ? ` ${className}` : ''}`} data-pop data-rp-portal data-rp-popover data-side={pop.side} role={role ?? 'dialog'} aria-label={ariaLabel} aria-labelledby={ariaLabelledBy} {...portalAttrs} {...pop.rootProps}>{children}</div>
}
export function Popover(p: PopoverOptions & { role?: 'dialog' | 'menu' | 'listbox' | 'tooltip'; ariaLabel?: string; ariaLabelledBy?: string; className?: string; portalAttrs?: Record<string, string>; children: ReactNode }): JSX.Element | null {
  const pop = usePopover(p)
  if (!p.open) return null
  return createPortal(<PopoverSurface pop={pop} role={p.role} ariaLabel={p.ariaLabel} ariaLabelledBy={p.ariaLabelledBy} className={p.className} portalAttrs={p.portalAttrs}>{p.children}</PopoverSurface>, document.body)
}
