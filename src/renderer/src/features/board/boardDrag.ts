// 看板 / 时间线的拖拽。用指针事件而不是 HTML5 drag：对话窗里有网页框，HTML5 拖拽一进去事件就被它吃掉；
// 指针捕获之后事件一直归我们。拖的过程中不 setState，只改 DOM 标记与幽灵，松手才交给 store。
//
// 落点由调用方的 resolve 给：指着哪、松手做什么（run）、说一句人话（say）。这里只管手势本身。
import type { PointerEvent as ReactPointerEvent } from 'react'
import { edgeStep } from './edgeScroll.ts'

export interface DropTarget {
  /** 松手会落在谁身上（高亮它） */
  el?: Element | null
  /** 压在对话窗上的预览块（视口坐标）。真窗格浮在最上层，高亮画在卡片里看不见 */
  zone?: { left: number; top: number; width: number; height: number }
  say: string
  run: () => void
}
export interface DragSpec {
  title: string
  path?: string
  /** 按落点类型给页面挂标记：html[data-board-drag="chat"] */
  kind: string
  resolve: (x: number, y: number) => DropTarget | null
  /** 指针靠近这些容器的边缘就滚它们 */
  scrollers: () => (HTMLElement | null)[]
  /** 没落点时说什么 */
  idle: string
}

const SLOP = 5
let stop: (() => void) | null = null
/** 正在拖吗（悬停预览、轮询要让路） */
export const boardDragging = (): boolean => stop !== null
/** 组件卸载时取消手上的拖拽 */
export const cancelBoardDrag = (): void => stop?.()

const div = (cls: string): HTMLDivElement => Object.assign(document.createElement('div'), { className: cls })

export function beginBoardDrag(e: ReactPointerEvent | PointerEvent, make: () => DragSpec): void {
  if (e.button !== 0 || stop) return
  const x0 = e.clientX, y0 = e.clientY, id = e.pointerId, root = document.documentElement
  const src = e.currentTarget as HTMLElement
  let spec: DragSpec | null = null, at = { x: x0, y: y0 }, to: DropTarget | null = null, hot: Element | null = null, raf = 0
  const ghost = div('board-ghost'), title = div('board-ghost-t'), say = div('board-ghost-s'), zone = div('board-zone')

  const paint = (): void => {
    if (!spec) return
    to = spec.resolve(at.x, at.y)
    if (hot !== (to?.el ?? null)) { hot?.removeAttribute('data-hot'); hot = to?.el ?? null; hot?.setAttribute('data-hot', '') }
    const text = to?.say ?? spec.idle
    if (say.textContent !== text) say.textContent = text
    if (to?.zone) {
      Object.assign(zone.style, { left: to.zone.left + 'px', top: to.zone.top + 'px', width: to.zone.width + 'px', height: to.zone.height + 'px' })
      zone.textContent = to.zone.width > 120 ? to.say : '' // 窄块写不下，幽灵上那句已经说了
    }
    zone.toggleAttribute('data-on', !!to?.zone)
    const gx = Math.min(at.x + 12, innerWidth - ghost.offsetWidth - 8), gy = Math.min(at.y + 12, innerHeight - ghost.offsetHeight - 8)
    ghost.style.transform = `translate(${gx}px, ${gy}px)`
  }
  const loop = (): void => {
    if (!spec) return
    let moved = false
    for (const el of spec.scrollers()) {
      if (!el) continue
      const r = el.getBoundingClientRect(), l = el.scrollLeft, t = el.scrollTop
      if (at.x < r.left || at.x > r.right || at.y < r.top || at.y > r.bottom) continue
      el.scrollLeft += edgeStep(at.x, r.left, r.right)
      el.scrollTop += edgeStep(at.y, r.top, r.bottom)
      moved ||= el.scrollLeft !== l || el.scrollTop !== t
    }
    if (moved) paint()
    raf = requestAnimationFrame(loop)
  }
  const start = (): void => {
    spec = make()
    title.textContent = spec.title
    if (spec.path) ghost.append(Object.assign(div('board-ghost-s'), { textContent: spec.path }))
    ghost.append(title, say)
    document.body.append(zone, ghost)
    root.setAttribute('data-board-drag', spec.kind)
    src.setAttribute('data-lift', '')
    getSelection()?.removeAllRanges()
    try { root.setPointerCapture(id) } catch { /* 指针已经没了：接着按普通事件走 */ }
    raf = requestAnimationFrame(loop)
  }
  const move = (ev: PointerEvent): void => {
    if (ev.pointerId !== id) return
    at = { x: ev.clientX, y: ev.clientY }
    if (!spec) {
      if (Math.hypot(at.x - x0, at.y - y0) < SLOP) return
      start()
    }
    ev.preventDefault()
    paint()
  }
  const end = (ok: boolean): void => {
    cancelAnimationFrame(raf)
    window.removeEventListener('pointermove', move, true)
    window.removeEventListener('pointerup', up, true)
    window.removeEventListener('pointercancel', cancel, true)
    window.removeEventListener('blur', cancel)
    window.removeEventListener('keydown', key, true)
    stop = null
    if (!spec) return
    ghost.remove(); zone.remove()
    hot?.removeAttribute('data-hot'); src.removeAttribute('data-lift'); root.removeAttribute('data-board-drag')
    try { root.releasePointerCapture(id) } catch { /* 已经放掉了 */ }
    // 松手那一下浏览器还会补一个 click，不能当成「点开这张卡」
    const eat = (c: MouseEvent): void => { c.stopPropagation(); c.preventDefault() }
    window.addEventListener('click', eat, { capture: true, once: true })
    setTimeout(() => window.removeEventListener('click', eat, true), 0)
    spec = null
    if (ok) to?.run()
  }
  const up = (ev: PointerEvent): void => {
    if (ev.pointerId !== id) return
    // 按松手的位置重算一次：最后一次移动和松手之间位置可能又变了
    at = { x: ev.clientX, y: ev.clientY }
    paint()
    end(true)
  }
  const cancel = (): void => end(false)
  const key = (ev: KeyboardEvent): void => { if (ev.key === 'Escape' && spec) { ev.preventDefault(); ev.stopImmediatePropagation(); end(false) } }
  stop = cancel
  window.addEventListener('pointermove', move, true)
  window.addEventListener('pointerup', up, true)
  window.addEventListener('pointercancel', cancel, true)
  window.addEventListener('blur', cancel)
  window.addEventListener('keydown', key, true)
}

/** 指针落在哪扇对话窗上。按矩形判：真窗格浮在窗的上面，elementFromPoint 拿到的是它 */
export function winAt(x: number, y: number): { leafId: string; i: number; rect: DOMRect } | null {
  const all = [...document.querySelectorAll<HTMLElement>('.board-win')]
  for (const [i, el] of all.entries()) {
    const rect = el.getBoundingClientRect()
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return { leafId: el.dataset.win!, i, rect }
  }
  return null
}
/** 指针底下最近的落点元素 */
export const dropAt = (x: number, y: number, kinds: string): HTMLElement | null =>
  document.elementFromPoint(x, y)?.closest<HTMLElement>(kinds.split(' ').map((k) => `[data-drop="${k}"]`).join(',')) ?? null
