import { useStore } from '../../store'
import { revealShelfWindow, shelfDefaultWidth, shelfWindowRect, type Box, type ShelfSize, type WorldBox } from '../../../../shared/conversationShelf'
import type { ShelfContext } from '../canvas/placeConversationAsset'
import { readShelfPanelSize } from './shelfPanelSize'

export type ShelfAnchor = Pick<ShelfContext, 'frameId' | 'moduleId'>

/** Panels docked on the right edge: where they overlap the panel's rows, the area ends at their left edge. Only open ones:
 *  a mouse press outside the More drawer / assistant panel / task sheet closes them (ui/rightPanelRegion.ts), so by the
 *  time the click opens the shelf they are sliding / fading out — still "visible", but not worth dodging. `.wk-seg` is
 *  the More drawer's mode pill hanging 32px left of `.wk-shell` (part of the drawer). `.wk-edge-guide` is the drawer's
 *  edge tab while it is closed. */
const RIGHT = '.wk-shell.open, .wk-shell.open .wk-seg, .asst-shell.open, .task-sheet.open, .wk-edge-guide'
/** Controls in the bottom corner of the canvas: under the moved panel they lift its floor (they stay clickable). */
const BOTTOM = '.canvas-zoombar, .ctoolbar-mini, .asst-dango'

const boxOf = (e: Element): Box => {
  const r = e.getBoundingClientRect()
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
}
const seen = (e: Element): boolean => e.checkVisibility({ visibilityProperty: true, opacityProperty: true })
function boxes(selector: string, keep: (e: Element) => boolean): Box[] {
  return [...document.querySelectorAll(selector)]
    .filter(keep)
    .map(boxOf)
    .filter((b) => b.right > b.left && b.bottom > b.top)
}

/**
 * Where the pane layer's (0, 0) is in window px — pane `left / top` (and so the store viewport) are measured from it.
 * Not the canvas viewport: the layer sits at `inset: -3px` (workspace.css). And not the layer's own rect either: while
 * the camera is frozen mid-gesture (usePaneLayoutVp) or gliding, the layer carries a transform that maps the layout
 * camera onto the store camera; the store viewport is already the camera the user sees (or will see when the glide
 * lands), so the origin must be the untransformed one — the offset parent's padding box plus the layer's offsets.
 */
function layerOrigin(layer: HTMLElement): { x: number; y: number } {
  const parent = layer.offsetParent
  if (!(parent instanceof HTMLElement)) {
    const r = layer.getBoundingClientRect()
    return { x: r.left, y: r.top }
  }
  const r = parent.getBoundingClientRect()
  return { x: r.left + parent.clientLeft + layer.offsetLeft, y: r.top + parent.clientTop + layer.offsetTop }
}

/** The chat's open-panel box in world units, from the store's Frame + node. One place for every caller: `size` is the
 *  remembered size of the kind being opened (the resize handle, Task 4B), null = the default size rule; `width` is that
 *  kind's default width (the checklist 360, Task 8); `fin` = with the category strip under the rail. Null when the chat is not on the canvas. */
export function shelfWindowFor(ctx: ShelfAnchor, size: ShelfSize | null = null, width?: number, fin = false): WorldBox | null {
  const s = useStore.getState(),
    f = s.canvas.frames.find((x) => x.id === ctx.frameId),
    n = f?.nodes.find((x) => x.id === ctx.moduleId)
  return f && n ? shelfWindowRect({ x: f.x + n.x, y: f.y + n.y, w: n.w, h: n.h }, size, width, fin) : null
}

/**
 * The user has just opened this chat's shelf panel by hand. If the panel is not fully shown, glide the camera by the
 * least amount that shows it (the canvas viewport minus the right-side panels and the bottom-corner controls). Measures
 * once, now. Never while a node is maximized or outside the canvas view. Returns whether the camera moves.
 * `kind` is the panel about to open (shelfPanelSize.ts `shelfPanelKind`): its remembered size is the box to show; without
 * one, that kind's default box (the checklist: 360 wide and the --cs-h cap tall even though it is as tall as its content
 * once open — Ruling 21: never measured before it opens, so a short checklist may slide the camera a little more than it
 * needs). `fin`: the panel carries the category strip under the rail, so the box to show starts at the rail. Dragging the panel bigger later never moves the camera (Task 4B: only this open). Expanding「更多」opens no
 * panel and never calls this (Task 5); picking a shortcut from it does.
 */
export function revealShelfFor(ctx: ShelfAnchor, kind: string | null, fin: boolean): boolean {
  const s = useStore.getState()
  if (s.viewMode !== 'canvas' || s.maximizedNode) return false
  const win = shelfWindowFor(ctx, readShelfPanelSize(kind), shelfDefaultWidth(kind), fin),
    layer = document.querySelector<HTMLElement>('.pane-layer'),
    view = document.querySelector('.canvas-viewport')
  if (!win || !layer || !view) return false
  const next = revealShelfWindow(s.canvas.viewport, layerOrigin(layer), boxOf(view), win, {
    right: boxes(RIGHT, seen),
    bottom: boxes(BOTTOM, (e) => seen(e) && getComputedStyle(e).pointerEvents !== 'none')
  })
  if (!next) return false
  s.setViewport(next, { glide: true })
  return true
}
