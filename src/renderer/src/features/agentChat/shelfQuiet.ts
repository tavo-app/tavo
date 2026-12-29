import { useEffect, useRef, type RefObject } from 'react'
import { HOVER_LEAVE_MS, HOVER_SHOW_MS } from '../../ui/hoverTiming.ts'
import { RIGHT_PANEL_PORTAL_SELECTOR } from '../../ui/rightPanelRegion.ts'

/** 工作栏自己打开、却挂在别处（多半是 body）的层：点它们不算点外面——菜单、确认框、原生对话框、清单详情、文件大图，
 *  和「协作」页点出来的成员浮窗（外壳 + 浮上来的那个对话窗格）。浮窗不带 data-rp-portal：它能一直开着，带上之后助理 / 任务面板的 Esc
 *  会一直以为还有弹层没关（ui/rightPanelRegion 的 hasOpenRightPanelPortal）。助理的对话窗格也是浮上来的，但它跟工作栏无关，靠 data-rp-region 认出来不算 */
export const SHELF_KEEP_SELECTOR = [
  RIGHT_PANEL_PORTAL_SELECTOR,
  '.canvas-ctxmenu',
  '.context-menu', // 浏览器页地址栏的 ⋯ 菜单（web/WebView.tsx）
  '.confirm-overlay',
  '.ac-plan-overlay',
  'dialog',
  '.tm-float',
  '.pane[data-floating]:not([data-rp-region])'
].join(', ')

/** 这一下是不是点在工作栏外面。只认元素；落点已经被摘下来（点完自己消失的菜单项）不算。 */
export function outsideShelf(
  root: { contains(n: never): boolean },
  target: { closest(s: string): unknown; isConnected: boolean } | null
): boolean {
  return !!target && target.isConnected && !root.contains(target as never) && !target.closest(SHELF_KEEP_SELECTOR)
}

/** active 期间点外面就 close。中键是拖动画布，不算点；画布上的网页 / 插件在自己的文档里，主文档收不到按下，用「焦点进了哪个框」补认。 */
export function useShelfOutside(root: RefObject<HTMLElement | null>, active: boolean, close: () => void): void {
  const run = useRef(close)
  run.current = close
  useEffect(() => {
    if (!active) return
    let later = 0
    const hit = (t: EventTarget | null) => {
      if (root.current && t instanceof Element && outsideShelf(root.current, t)) run.current()
    }
    const down = (e: PointerEvent) => {
      if (e.button !== 1) hit(e.target)
    }
    const blur = () => {
      later = window.setTimeout(() => {
        const el = document.activeElement
        if (el && /^(IFRAME|WEBVIEW)$/.test(el.tagName)) hit(el)
      })
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('blur', blur)
    return () => {
      clearTimeout(later)
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('blur', blur)
    }
  }, [active, root])
}

export interface PeekApi {
  /** 此刻能不能因为悬停打开（静默态、没有别的面板） */
  can(): boolean
  /** 开着的是不是悬停出来的预览 */
  peeking(): boolean
  show(): void
  hide(): void
  /** 预览转成留住 */
  pin(): void
}

/**
 * 悬停环出清单。用原生事件而不是 React 的 onPointerEnter / Leave：清单列表是 PlanCard 从对话自己的 React 树 portal 进来的，
 * React 按组件树算进出，指针移进列表会被当成离开面板。
 */
export function useShelfPeek(
  root: RefObject<HTMLElement | null>,
  panel: RefObject<HTMLElement | null>,
  enabled: boolean,
  api: PeekApi
): void {
  const latest = useRef(api)
  latest.current = api
  useEffect(() => {
    const ring = root.current?.querySelector<HTMLElement>('[data-rail-key="plan"]'),
      win = panel.current
    if (!enabled || !ring || !win) return
    let timer = 0
    const enter = (e: PointerEvent) => {
      clearTimeout(timer)
      // 触屏没有悬停（点一下环打开）；按着键划过是在拖东西
      if (e.pointerType === 'touch' || e.buttons || !latest.current.can()) return
      timer = window.setTimeout(() => latest.current.can() && latest.current.show(), HOVER_SHOW_MS)
    }
    const stay = () => clearTimeout(timer)
    const leave = () => {
      clearTimeout(timer)
      if (latest.current.peeking())
        timer = window.setTimeout(() => latest.current.peeking() && latest.current.hide(), HOVER_LEAVE_MS)
    }
    const pin = () => {
      clearTimeout(timer)
      latest.current.pin()
    }
    ring.addEventListener('pointerenter', enter)
    ring.addEventListener('pointerleave', leave)
    ring.addEventListener('pointerdown', stay)
    win.addEventListener('pointerenter', stay)
    win.addEventListener('pointerleave', leave)
    win.addEventListener('pointerdown', pin, true)
    win.addEventListener('focusin', pin)
    return () => {
      clearTimeout(timer)
      ring.removeEventListener('pointerenter', enter)
      ring.removeEventListener('pointerleave', leave)
      ring.removeEventListener('pointerdown', stay)
      win.removeEventListener('pointerenter', stay)
      win.removeEventListener('pointerleave', leave)
      win.removeEventListener('pointerdown', pin, true)
      win.removeEventListener('focusin', pin)
    }
  }, [enabled, root, panel])
}
