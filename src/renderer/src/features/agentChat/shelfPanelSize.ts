import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { SHELF_GEOM, clampShelfSize, shelfMinH, type ShelfSize, type ShelfView } from '../../../../shared/conversationShelf.ts'

export const SHELF_PANEL_SIZE_KEY = 'eas.shelfPanelSize.v1'

/** The open panel's kind: a built-in page by its own view id, a plugin page by plugin + page; no panel has none (no
 *  handle, no remembered size). `tab` only counts while the plugins view shows it. */
export function shelfPanelKind(view: ShelfView | null, tab: { id: string; panelId: string } | null): string | null {
  if (!view) return null
  if (view === 'plugins' && tab) return `plugin:${tab.id}:${tab.panelId}`
  return view
}

/** The kind of a plugin's page when the caller knows the plugin but maybe not its page (review 4B M-2: a DOCK_FLASH for
 *  a plugin whose tab is not in the list yet — just attached, or a closed tab being reopened). With `panelId` it is the
 *  page's kind; without, the remembered `plugin:<id>:<page>` entry if this plugin has one (a plugin docks one page), else
 *  a kind nothing is stored under (the default box). Never the plugin directory's size. */
export function pluginPageKind(pluginId: string, panelId: string | null): string {
  if (panelId) return `plugin:${pluginId}:${panelId}`
  const prefix = `plugin:${pluginId}:`
  return Object.keys(load()).find((k) => k.startsWith(prefix) && k.length > prefix.length) ?? prefix
}

type Stored = Record<string, unknown>
const storage = (): Storage | undefined => globalThis.localStorage
function load(): Stored {
  try {
    const raw = storage()?.getItem(SHELF_PANEL_SIZE_KEY)
    if (!raw) return {}
    const v: unknown = JSON.parse(raw)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Stored) : {}
  } catch {
    return {}
  }
}

/** The remembered size of this kind (clamped again on every read), or null: none stored, a malformed entry, no storage. */
export function readShelfPanelSize(kind: string | null): ShelfSize | null {
  if (!kind) return null
  const all = load()
  if (!Object.hasOwn(all, kind)) return null
  const e = all[kind]
  return e && typeof e === 'object' && !Array.isArray(e) ? clampShelfSize(e as ShelfSize, shelfMinH(kind)) : null
}

let version = 0
const listeners = new Set<() => void>()
/** Every open shelf re-reads its kind's size when this moves (all chats share it). */
export const shelfPanelSizeVersion = (): number => version
export function subscribeShelfPanelSize(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Remember `size` (clamped) for this kind; null = reset (only this key is removed). A failing storage only means it is
 *  not remembered. Tells every open shelf either way. */
export function writeShelfPanelSize(kind: string | null, size: ShelfSize | null): void {
  if (!kind) return
  try {
    const all = load(),
      next: Stored = {}
    for (const k of Object.keys(all)) if (k !== kind) next[k] = all[k]
    if (size) next[kind] = clampShelfSize(size, shelfMinH(kind))
    const ls = storage()
    if (Object.keys(next).length) ls?.setItem(SHELF_PANEL_SIZE_KEY, JSON.stringify(next))
    else ls?.removeItem(SHELF_PANEL_SIZE_KEY)
  } catch {
    // quota / denied: the size is just not remembered
  }
  version++
  for (const fn of listeners) fn()
}

/** The remembered size of `kind` for rendering; re-read whenever any shelf writes one. */
export function useShelfPanelSize(kind: string | null): ShelfSize | null {
  const v = useSyncExternalStore(subscribeShelfPanelSize, shelfPanelSizeVersion)
  // `v` is only the change signal: the storage is read again when it moves
  return useMemo(() => readShelfPanelSize(kind), [kind, v])
}

/**
 * Whether the panel's size may glide (`.cs-window[data-glide]`: reset, switching to a kind with another remembered size;
 * maximized, the height growing back above the composer). Off while the panel is not present and for the first two frames
 * after it appears: opening a kind whose size differs from the last one is the popup entrance, not a size glide (CSS takes
 * the after-change transition list, so it has to be absent in the frame the size changes). One-shot, not a follower.
 */
export function useShelfSizeGlide(present: boolean): boolean {
  const [on, setOn] = useState(false)
  useEffect(() => {
    if (!present) {
      setOn(false)
      return
    }
    let id = requestAnimationFrame(() => {
      id = requestAnimationFrame(() => setOn(true))
    })
    return () => cancelAnimationFrame(id)
  }, [present])
  return present && on
}

/**
 * The checklist panel's height floor for one drag (final fix C1, parked T8-N2: a fixed 120 sat under the fixed parts and the
 * row with「查看详情 / 终止本次任务」was cut). It is the content without the step list — heading, list head, hint lines,
 * notice, the button row, the history row — plus one step row, so the list never shrinks to nothing. `blocks` are the
 * panel's in-flow children (layout top + height: where the content ends, not the panel, which may be remembered taller),
 * `list` the step list's height and its first row's, null when the page shows no list (then the whole content is fixed).
 * Measured once on the press (useShelfPanelResize), never per frame; never under `planMinH`.
 */
export function planHeightFloor(
  blocks: readonly { top: number; height: number }[],
  list: { height: number; row: number } | null
): number {
  const bottom = blocks.reduce((m, b) => Math.max(m, b.top + b.height), 0)
  return Math.max(shelfMinH('plan'), Math.ceil(list ? bottom - list.height + list.row : bottom))
}
// The DOM side of planHeightFloor: the panel's visible in-flow children (the resize handle and the strip are absolute) and the step list
function planFloorOf(win: HTMLElement): number {
  const blocks = [...win.children]
    .filter((c): c is HTMLElement => c instanceof HTMLElement && !c.hidden && !c.matches('.cs-window-rz, .cs-fin'))
    .map((c) => ({ top: c.offsetTop, height: c.offsetHeight }))
  // Never under the height the strip needs beside the rail as it stands (`--cs-fin-min`)
  const strip = Number.parseFloat(getComputedStyle(win).minHeight) || 0
  // Without a checklist the page fills the panel: its height says nothing about what has to fit
  if (win.querySelector('.cs-section[data-plan-void]:not([hidden])')) return Math.max(shelfMinH('plan'), strip)
  const list = win.querySelector<HTMLElement>('.ac-plan-shelf .ac-plan-card-steps'),
    // Steps the strip's filter folded away are 0 high
    row = list ? [...list.children].map((li) => (li as HTMLElement).offsetHeight).find((h) => h > 0) : 0
  return Math.max(strip, planHeightFloor(blocks, list ? { height: list.offsetHeight, row: row ?? 0 } : null))
}

type Drag = { id: number; x: number; y: number; w: number; h: number; k: number; kind: string; minH: number; size: ShelfSize | null }
type Handlers = {
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void
  onPointerMove: (e: React.PointerEvent<HTMLElement>) => void
  onPointerUp: (e: React.PointerEvent<HTMLElement>) => void
  onPointerCancel: (e: React.PointerEvent<HTMLElement>) => void
  onLostPointerCapture: (e: React.PointerEvent<HTMLElement>) => void
  onDoubleClick: (e: React.MouseEvent<HTMLElement>) => void
}

/** Handlers for the open panel's bottom-right handle (`.cs-window-rz`). `root` gets `data-resizing` while dragging (no
 *  size glide; iframes let go of the pointer), `panel` is the `.cs-window` whose size it drags, `owned` is the size React
 *  renders on it right now (the remembered one; null = none, also when maximized). */
export function useShelfPanelResize({
  root,
  panel,
  kind,
  owned
}: {
  root: RefObject<HTMLElement>
  panel: RefObject<HTMLElement>
  kind: string | null
  owned: ShelfSize | null
}): Handlers {
  const drag = useRef<Drag | null>(null),
    kindNow = useRef(kind),
    ownedNow = useRef(owned)
  // A drag the handle can no longer finish (review 4B I-1): the handle unmounted under the pointer — a store-driven
  // maximize (AI canvas_maximize_node), Esc while holding, the plugin tab closed — or the panel now shows another kind.
  // A captured element that leaves the document never gets its pointerup / lostpointercapture, so without this the root
  // keeps `data-resizing` (the shelf's iframes stay `pointer-events: none`) and the unsaved inline size sticks to whatever
  // kind is shown next. Nothing is stored; the panel goes back to what React renders (the remembered size, or none).
  const abort = useCallback(() => {
    if (!drag.current) return
    drag.current = null
    if (root.current) delete root.current.dataset.resizing
    const win = panel.current,
      o = ownedNow.current
    if (!win) return
    if (o) {
      win.style.setProperty('--cs-user-w', o.w + 'px')
      win.style.setProperty('--cs-user-h', o.h + 'px')
    } else {
      win.style.removeProperty('--cs-user-w')
      win.style.removeProperty('--cs-user-h')
    }
  }, [root, panel])
  // After every commit (React has already written this render's style), before paint: refs first, then the check — so the
  // restored value is this render's, not the previous one's (a cleanup would run before the refs move)
  useLayoutEffect(() => {
    kindNow.current = kind
    ownedNow.current = owned
    if (drag.current && drag.current.kind !== kind) abort()
  })
  useLayoutEffect(() => abort, [abort])
  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const win = panel.current,
        k = kindNow.current
      if (e.button !== 0 || !win || !k) return
      // No compatibility mousedown follows a cancelled pointerdown: canvas pan / marquee / node drag / the module's
      // press-select and double-click maximize all start there. And the root already keeps it from the canvas.
      e.preventDefault()
      e.stopPropagation()
      // Screen px per module unit: the slot's zoom, never below the minimum display scale (SHELF_GEOM.minScale)
      const s = Number.parseFloat(win.closest<HTMLElement>('.pane-aside')?.style.getPropertyValue('--aside-s') ?? '')
      drag.current = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        w: win.offsetWidth,
        h: win.offsetHeight,
        k: Math.max(Number.isFinite(s) && s > 0 ? s : 1, SHELF_GEOM.minScale),
        kind: k,
        // The checklist's floor is its own fixed parts + one row, measured now, once (final fix C1); others: shelfMinH
        minH: k === 'plan' ? planFloorOf(win) : shelfMinH(k),
        size: null
      }
      e.currentTarget.setPointerCapture(e.pointerId)
      if (root.current) root.current.dataset.resizing = '1'
    },
    [root, panel]
  )
  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const d = drag.current,
        win = panel.current
      if (!d || e.pointerId !== d.id || !win) return
      // The floor taken on the press: the checklist is as tall as its content, often under 320 — its drag starts from that
      // rendered height and never jumps up to 320 on the first move (Ruling 22 ③), and never goes under its own fixed
      // parts, so the button row stays whole however small it is dragged (final fix C1)
      const size = clampShelfSize({ w: d.w + (e.clientX - d.x) / d.k, h: d.h + (e.clientY - d.y) / d.k }, d.minH)
      const prev = d.size ?? { w: Math.round(d.w), h: Math.round(d.h) }
      if (size.w === prev.w && size.h === prev.h) return
      d.size = size
      win.style.setProperty('--cs-user-w', size.w + 'px')
      win.style.setProperty('--cs-user-h', size.h + 'px')
    },
    [panel]
  )
  const end = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const d = drag.current
      if (!d || e.pointerId !== d.id) return
      drag.current = null
      if (root.current) delete root.current.dataset.resizing
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
      // A press without a move (the first half of a double-click) remembers nothing: the height keeps following the chat
      if (d.size) writeShelfPanelSize(d.kind, d.size)
    },
    [root]
  )
  const onDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault()
      e.stopPropagation()
      const k = kindNow.current
      if (!k) return
      panel.current?.style.removeProperty('--cs-user-w')
      panel.current?.style.removeProperty('--cs-user-h')
      writeShelfPanelSize(k, null)
    },
    [panel]
  )
  return { onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end, onDoubleClick }
}
