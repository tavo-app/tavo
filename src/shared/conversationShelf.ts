// Receipt metadata only. The shelf does not interpret assistant prose or discover arbitrary files/URLs.
import type { OutputKind } from './turnOutput.ts'
import { execPluginId, type ToolOwner } from './pluginTools.ts'
import { previewOf } from './filePreview.ts'
// 'term'（2026-12-21）：个人对话的快捷终端，「更多」里的一颗钮、自己一种面板；它没有「未读」（小记号由终端自己的状态给）
// 'web'（2026-12-23）：这段对话打开的网页。窄轨上自己一颗钮（清单和「更多」之间，有网页时才出现），不归「更多」管；未读由 shelfWebRegistry 给
export type ShelfGroup = 'plan' | 'assets' | 'plugins' | 'crew' | 'term' | 'web'
/** 打开它不展开「更多」、收起「更多」也不关它的那一组：只有清单。「浏览器」的钮虽然直接在窄轨上，面板却带凸起（shelfHasFin），
 *  凸起接在展开的窄轨下面，所以它和资产、插件一样：打开就展开，收起就跟着关（2026-12-28） */
export const onRail = (g: ShelfGroup | 'more' | null): boolean => g === 'plan'
export type RailState = { expanded: boolean; group: ShelfGroup | null }
/** The open panel is one of the groups (Task 5, 2026-11-30: no directory view any more). */
export type ShelfView = ShelfGroup
export const shelfView = (s: RailState): ShelfView | null => s.group
/**
 * 「更多」only expands the rail in place: the asset / plugin / crew shortcuts show under it (no panel, so nothing is
 * acknowledged). Folding it closes those panels but never the checklist; closing a panel keeps the rail expanded.
 */
export const showRailGroups = (s: RailState): boolean => s.expanded
export function railAfter(s: RailState, action: ShelfGroup | 'more' | 'close' | null): RailState {
  if (action === 'close') return { expanded: s.expanded, group: null }
  if (action === 'more')
    return { expanded: !s.expanded, group: s.expanded && !onRail(s.group) ? null : s.group }
  return { expanded: s.expanded || (action !== null && !onRail(action)), group: action }
}
export function moreUnread(unread: ReadonlySet<ShelfGroup>, hasCrew: boolean): boolean {
  return unread.has('assets') || unread.has('plugins') || (hasCrew && unread.has('crew'))
}
/**
 * The rail's progress ring holds one line (user screenshot 2026-11-28:「4/5」wrapped into「4/」「5」over the label).
 * `done/total` while it is at most `max` characters, otherwise only the done count. From 4 characters on (`long`)
 * the ring becomes a capsule with the next smaller type step (conversationShelf.css `[data-long]`).
 * At most `max` = 5 characters (only the done count from 100 steps on), the same at every chat size: the ring's type
 * stops at the medium size (conversationShelf.css `min(…)`, 2026-12-07), so five characters always fit inside the
 * 40px button's ring. (Ruling 2, 2026-11-29 had the large tier switch at four characters instead; the cap replaced it.)
 */
export function planMeterText(done: number, total: number, max = 5): { text: string; long: boolean } {
  const both = `${done}/${total}`
  const text = both.length <= max ? both : String(done)
  return { text, long: text.length > 3 }
}
export const SHELF_GEOM = { dx: 8, dy: 30, rail: 46, gap: 8, width: 440, planWidth: 360, webWidth: 640, minH: 400, maxH: 720, bottom: 8, minScale: 0 } as const
/** The default width of a panel kind (agentChat/shelfPanelSize.ts `shelfPanelKind`): the checklist 360, the browser 640, every other 440. */
export const shelfDefaultWidth = (kind: string | null): number => (kind === 'plan' ? SHELF_GEOM.planWidth : kind === 'web' ? SHELF_GEOM.webWidth : SHELF_GEOM.width)
export const shelfHasFin = (kind: string | null): boolean => kind !== null
/** What the checklist page shows: the steps (all / not done / done) or the earlier checklists (not in a Bot's shelf) */
export type PlanFilter = 'all' | 'todo' | 'done' | 'history'
export type WorldBox = { x: number; y: number; w: number; h: number }
export type Box = { left: number; top: number; right: number; bottom: number }
export type ShelfVp = { x: number; y: number; scale: number }
/**
 * Limits of a size the user dragged the open panel to (Task 4B, Q4 2026-11-30: remembered per panel kind, shared by every
 * chat; module units). JS only: the drag clamps before it writes `--cs-user-w / --cs-user-h`, and reading a stored size
 * clamps it again (agentChat/shelfPanelSize.ts).
 * `planMinH` (Task 8 fix round 1, Ruling 22 ③): the checklist panel is as tall as its content, often under 320. Its height
 * floor is this instead, so the first drag starts from the rendered height without jumping to 320. Since 2026-12-28 it has a
 * strip too: 286 = the folded rail (92) + the gap (8) + four buttons (186); conversationShelf.css `--cs-fin-min` has the same
 * number (the drag reads the floor in force from there).
 * `finMinH`: the floor of a panel with the category strip under the rail — the default floor 400 plus two 43px rail
 * entries (the quick terminal, 2026-12-21, and the web button, always there since 2026-12-28; at 400 the fifth category was
 * cut off). Add an entry to the expanded rail → raise this by 43 (and `min-height` on `.cs-window[data-fin]` with it).
 */
export const SHELF_SIZE_LIMITS = { minW: 320, maxW: 960, minH: 320, maxH: 1200, planMinH: 286, finMinH: 486 } as const
export type ShelfSize = { w: number; h: number }
/** The height floor of a panel kind: the checklist (content height) `planMinH`; with the category strip under the rail
 *  `finMinH`, so all five categories still fit below the expanded rail (conversationShelf.css .cs-fin); else `minH`. */
export const shelfMinH = (kind: string | null): number =>
  kind === 'plan' ? SHELF_SIZE_LIMITS.planMinH : shelfHasFin(kind) ? SHELF_SIZE_LIMITS.finMinH : SHELF_SIZE_LIMITS.minH
/** Rounded and within SHELF_SIZE_LIMITS (the height floor is `minH`, the kind's `shelfMinH`). A side that is not a
 *  finite number (NaN, ±Infinity, a string out of a stored JSON…) falls back to the default 440 × 400 first, never coerced. */
export function clampShelfSize(size: ShelfSize, minH: number = SHELF_SIZE_LIMITS.minH): ShelfSize {
  const l = SHELF_SIZE_LIMITS,
    side = (v: unknown, dflt: number, lo: number, hi: number) =>
      Math.min(hi, Math.max(lo, Math.round(typeof v === 'number' && Number.isFinite(v) ? v : dflt)))
  return { w: side(size.w, SHELF_GEOM.width, l.minW, l.maxW), h: side(size.h, SHELF_GEOM.minH, minH, l.maxH) }
}
/** The open panel's box in world units for a chat whose world box is `chat` (not maximized). With a remembered `size`
 *  (already clamped) the panel is that size — its height no longer follows the chat; the anchor is the same. `width` is
 *  the kind's default width (`shelfDefaultWidth`); the default height is the cap for every kind (the checklist's real
 *  height follows its content, but its reveal box is the cap: Ruling 21, never measured before it opens).
 *  `fin`: with the category strip under the rail the box starts at the rail. The strip is drawn at the panel's own scale, so
 *  below the minimum display scale the panel stands `(rail + gap) × k` from the rail's left edge (CSS `[data-fin]`). */
export function shelfWindowRect(chat: WorldBox, size?: ShelfSize | null, width: number = SHELF_GEOM.width, fin = false): WorldBox {
  const g = SHELF_GEOM,
    strip = g.rail + g.gap
  return {
    x: chat.x + chat.w + g.dx + (fin ? 0 : strip),
    y: chat.y + g.dy,
    w: (size ? size.w : width) + (fin ? strip : 0),
    h: size ? size.h : Math.min(g.maxH, Math.max(fin ? SHELF_SIZE_LIMITS.finMinH : g.minH, chat.h - g.dy - g.bottom))
  }
}
// Shift that brings [lo, hi] inside [a, b]; when it does not fit, the start (left / top) wins
function fit(lo: number, hi: number, a: number, b: number): number {
  if (hi - lo > b - a) return a - lo
  if (hi > b) return b - hi
  if (lo < a) return a - lo
  return 0
}
const crosses = (a0: number, a1: number, b0: number, b1: number): boolean => a0 < b1 && b0 < a1
/**
 * Q1 = B (2026-11-29): when the user opens the panel by hand and it is not fully shown, the camera pans by the least
 * amount that shows it; the scale never changes. Everything is in window client px: `origin` is where the pane layer's
 * (0, 0) is (pane left / top are measured from it), `area` the canvas viewport. `obstacles.right` are panels docked on
 * the right (they cut the area where they overlap the panel's rows); `obstacles.bottom` are controls in the bottom
 * corner (they lift the floor where they overlap the panel's columns after the horizontal move, unless they sit
 * so high there would be no room left). Returns the new viewport, or null when the panel is already inside.
 */
export function revealShelfWindow(
  vp: ShelfVp,
  origin: { x: number; y: number },
  area: Box,
  win: WorldBox,
  obstacles: { right: readonly Box[]; bottom: readonly Box[] } = { right: [], bottom: [] },
  margin = 16
): ShelfVp | null {
  const s = vp.scale,
    k = Math.max(s, SHELF_GEOM.minScale)
  const L = origin.x + vp.x + win.x * s,
    T = origin.y + vp.y + win.y * s,
    W = win.w * k,
    H = win.h * k
  const a = { ...area }
  for (const r of obstacles.right) if (crosses(T, T + H, r.top, r.bottom)) a.right = Math.min(a.right, r.left)
  const dx = fit(L, L + W, a.left + margin, a.right - margin)
  for (const b of obstacles.bottom)
    if (crosses(L + dx, L + dx + W, b.left, b.right) && b.top > a.top + 2 * margin + 48) a.bottom = Math.min(a.bottom, b.top)
  const dy = fit(T, T + H, a.top + margin, a.bottom - margin)
  return dx === 0 && dy === 0 ? null : { x: vp.x + dx, y: vp.y + dy, scale: vp.scale }
}
// For one scoped directory only. The caller supplies an actual receipt sequence or user round;
// null is an unnumbered bucket, never an invented association. Preserve the host's display order.
export function shelfSections<T>(rows: readonly T[], sourceOf: (row: T) => number | null) {
  const grouped = new Map<number | null, T[]>()
  for (const row of rows) {
    const source = sourceOf(row)
    const section = grouped.get(source)
    if (section) section.push(row)
    else grouped.set(source, [row])
  }
  return [...grouped].map(([source, rows]) => ({ source, rows }))
}
export type AssetFilter = 'all' | 'docs' | 'web' | 'media'
export function assetCategory(k: OutputKind): Exclude<AssetFilter, 'all'> {
  return k === 'html' ? 'web' : k === 'md' || k === 'file' ? 'docs' : 'media'
}
/**
 * The probe's verdict on an fs:readTextFile result: unreadable, NUL in the first 8KB (`binary`), or bytes that are not UTF-8 —
 * U+FFFD after decoding (a PDF's second line is high bytes by convention, often without NUL). The read stops at 2MB
 * (`truncated`): a multi-byte character cut there decodes to one U+FFFD at the very end, which says nothing about the file,
 * so the last three characters of a truncated read are not looked at (Fix round 1, Ruling 25 · I-1). Wrongly "binary" only
 * costs the notice instead of the preview.
 */
export function probeSaysBinary(r: { ok: boolean; binary: boolean; truncated: boolean; content: string }): boolean {
  return !r.ok || r.binary || (r.truncated ? r.content.slice(0, -3) : r.content).includes('�')
}
/**
 * Where a click on a shelf file goes (Task 6B, Q2 2026-11-30: the existing preview dialog, full screen from the start, routed by
 * type). 'preview' opens OutputPreviewDialog; 'reveal' shows a one-line notice with「在文件夹中显示 / 用系统应用打开」(never an
 * empty dialog, nothing opens by itself); 'probe' = a 'file' whose content is not known yet (`binary` null): read it once
 * (agentChat/shelfFullOpen.tsx) and ask again.
 * 2026-12-01 (file preview adapter): only shared/filePreview.ts previewOf decides. A viewer it knows (image / video / audio /
 * every 3D format / PDF / md / html) → 'preview'; a known binary it cannot preview ('none': Office, archives, other 3D) →
 * 'reveal'; an unrecognised 'file' ('text') is probed — binary → 'reveal', text → 'preview' (CodeView).
 */
export function fullOpenRoute(kind: OutputKind, path: string, binary: boolean | null): 'preview' | 'probe' | 'reveal' {
  const v = previewOf(path).viewer
  if (v === 'none') return 'reveal'
  if (kind !== 'file' || v !== 'text') return 'preview'
  return binary === null ? 'probe' : binary ? 'reveal' : 'preview'
}
type Exec = Parameters<typeof execPluginId>[0]
type UsageTurn = { role: string; usedPluginIds?: string[]; execs?: readonly Exec[] }
export function historyPluginIds(turns: readonly UsageTurn[], infos: readonly ToolOwner[]): string[] {
  const ids = new Set<string>()
  for (const t of turns)
    if (t.role === 'assistant') {
      for (const id of t.usedPluginIds ?? [])
        if (typeof id === 'string' && id.length > 0 && id.length <= 128) ids.add(id)
      for (const e of t.execs ?? []) {
        if (!e?.tool?.name) continue
        const id = execPluginId(e, infos, false)
        if (id) ids.add(id)
      }
    }
  return [...ids].sort()
}
export const receiptState = () => ({ seen: new Set<string>(), unread: new Set<ShelfGroup>() })
export function receive(
  s: ReturnType<typeof receiptState>,
  group: ShelfGroup,
  key: string,
  open: ShelfGroup | null
): boolean {
  const id = group + ':' + key
  if (s.seen.has(id)) return false
  if (s.seen.size >= 512) s.seen.delete(s.seen.values().next().value!)
  s.seen.add(id)
  if (group === open || s.unread.has(group)) return false
  s.unread.add(group)
  return true
}
export function readGroup(s: ReturnType<typeof receiptState>, group: ShelfGroup): boolean {
  return s.unread.delete(group)
}

/** A section header is the reply's own time (its seq is the millisecond it was numbered at), not an internal number
 *  (2026-12-15 user: 「这里能不写回执吗」). Today: 20:03; this year: 12-15 20:03; older: 2025-12-15 20:03.
 *  Old archives numbered 0..n-1 and receipts with no number at all have no time → null (「更早的回复」) */
export function replyTime(seq: number | null, now = new Date()): string | null {
  if (seq === null || seq < 1e11) return null
  const d = new Date(seq), two = (n: number) => String(n).padStart(2, '0'), hm = two(d.getHours()) + ':' + two(d.getMinutes())
  if (d.toDateString() === now.toDateString()) return hm
  const md = two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + hm
  return d.getFullYear() === now.getFullYear() ? md : d.getFullYear() + '-' + md
}
