
import { BLANK_CLICK_INTERACTIVE_SELECTOR } from '../../../../shared/blankClickSelector.ts'

export const BLANK_CLICK_SLOP_PX = 4
/** 画布舞台里「自己有行为 / 浮层控件」的元素：点在它们上面不叫「点画布」。双击空白（CanvasStage.onViewportDblClick）与任务面板的「点空白关闭」共用这一份，别各写一套 */
export const STAGE_CONTROL_SELECTOR = '.cfile-node, .pane, .cshape, .cframe-head, .ctoolbar-mini, .canvas-zoombar, .canvas-minimap, .canvas-drawer, .cd-edge, .wiki-drawer, .wk-edge'
/** 松手后等这么久没有第二下，才取消选中（小于 dblClickMaximize 的 DBLCLICK_MS，大于常见的快速双击间隔） */
export const BLANK_CLICK_DEFER_MS = 260
export const BLANK_CLICK_PENDING_ATTR = 'data-deselect-pending'

/** 点在这些上面都不叫「空白」。逐类原因：
 *  表单 / 链接 / 媒体 / 嵌入内容自带交互；role 与 contenteditable 是自绘控件；
 *  .xterm .cm-editor 是终端 / 代码编辑器（选词、聚焦）；缩放手柄与标题栏是拖拽把手；
 *  [data-no-deselect] 是给以后新增的特殊区域留的逃生口。
 *  前一半（与宿主无关的那些）在 shared/blankClickSelector.ts —— 插件面板的注入桥在 iframe 里判同一件事，共用那一份，
 *  别把新增的通用控件只加在这里（面板里同样的控件会被当成空白，点一下就把对话模块的高亮取消掉）。 */
export const INTERACTIVE_SELECTOR = [
  BLANK_CLICK_INTERACTIVE_SELECTOR,
  '.xterm', '.cm-editor', '.cfile-head', '.pane-header', '.cfile-rz', '.pane-rz'
].join(', ')

export interface ClosestLike { closest?: (selector: string) => unknown }

export function isInteractiveTarget(el: ClosestLike | null | undefined): boolean {
  return !!el?.closest?.(INTERACTIVE_SELECTOR)
}

export interface PressInfo {
  button: number
  shiftKey: boolean
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
}

/** 这次按下要不要「武装」一次空白点击取消。selectedBefore 必须是按下之前的选中集合。 */
export function shouldArmBlankDeselect(
  sel: readonly string[], key: string, e: PressInfo, target: ClosestLike | null | undefined, maximized: boolean
): boolean {
  if (maximized) return false
  if (e.button !== 0 || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return false
  if (sel.length !== 1 || sel[0] !== key) return false
  return !isInteractiveTarget(target)
}

/** 松手时：是不是一次干净的单击 */
export function isCleanBlankClick(dx: number, dy: number, detail: number, hasTextSelection: boolean): boolean {
  return Math.hypot(dx, dy) < BLANK_CLICK_SLOP_PX && detail <= 1 && !hasTextSelection
}

export interface ScrollMetrics {
  /** 元素在屏幕上的矩形（含画布缩放） */
  rect: { left: number; top: number; right: number; bottom: number; width: number; height: number }
  offsetWidth: number; offsetHeight: number
  clientWidth: number; clientHeight: number
  clientLeft: number; clientTop: number
}

/** 点击位置是不是落在这个元素自己的（经典，占位的）滚动条槽上。overlay 滚动条没有槽，量不到——那种靠「滚动 / 位移」兜底。 */
export function inScrollbarGutter(m: ScrollMetrics, x: number, y: number): boolean {
  const kx = m.offsetWidth ? m.rect.width / m.offsetWidth : 1
  const ky = m.offsetHeight ? m.rect.height / m.offsetHeight : 1
  const barW = m.offsetWidth - m.clientWidth - 2 * m.clientLeft
  const barH = m.offsetHeight - m.clientHeight - 2 * m.clientTop
  if (barW > 0.5 && x >= m.rect.right - (barW + m.clientLeft) * kx) return true
  if (barH > 0.5 && y >= m.rect.bottom - (barH + m.clientTop) * ky) return true
  return false
}

/** 「弹层」的判据：这些开着时，点外面通常会把它关掉（提示气泡不算：它随指针移动自己消失，不是这一下点掉的） */
export const POPUP_SELECTOR = [
  '[role="menu"]', '[role="listbox"]', '[role="dialog"]', '[role="alertdialog"]', 'dialog[open]',
  '[data-esc-claim]', '[aria-haspopup][aria-expanded="true"]', '.canvas-ctxmenu'
].join(', ')

export interface ContainsLike { contains?: (n: never) => boolean }
export interface PopupSnap { el: ContainsLike; stillOpen: () => boolean }

/** 按下落在某个已开着的弹层里面：点的是弹层的空白，不是模块的空白 */
export function pressedInsidePopup(popups: readonly { el: ContainsLike }[], target: unknown): boolean {
  return popups.some((p) => p.el.contains?.(target as never) === true)
}

/** 按下时开着的弹层，判定时有没有被这一下关掉 */
export function popupDismissed(popups: readonly { stillOpen: () => boolean }[]): boolean {
  return popups.some((p) => !p.stillOpen())
}
