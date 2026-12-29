// src/renderer/src/store/spaces/spaceOps.ts
// 空间切片里能脱离 store 测的那部分。零 import 运行时依赖。
import type { CanvasViewport } from '../canvas/types'
import { resolveSpaceId, type Space } from '../../../../shared/spaces.ts'

interface SceneSpaceFields {
  viewport: CanvasViewport
  activeSpaceId: string
  spaceViewports: Record<string, CanvasViewport>
}

export function switchScene<T extends SceneSpaceFields>(scene: T, toId: string): T {
  if (scene.activeSpaceId === toId) return scene
  const spaceViewports = { ...scene.spaceViewports, [scene.activeSpaceId]: scene.viewport }
  const viewport = spaceViewports[toId] ?? { x: 0, y: 0, scale: 1 }
  return { ...scene, viewport, activeSpaceId: toId, spaceViewports }
}

export function pickProjectForSpace(
  projects: readonly { id: string; spaceId?: string }[],
  spaces: readonly Space[],
  spaceId: string,
  current: string | null,
  last: Record<string, string>
): string | null {
  const inSpace = projects.filter((p) => resolveSpaceId(p.spaceId, spaces) === spaceId)
  if (current && inSpace.some((p) => p.id === current)) return current
  const remembered = last[spaceId]
  if (remembered && inSpace.some((p) => p.id === remembered)) return remembered
  return inSpace[0]?.id ?? null
}

export function reorderSpaceList(spaces: readonly Space[], ids: readonly string[]): Space[] {
  const byId = new Map(spaces.map((s) => [s.id, s]))
  const head = ids.map((id) => byId.get(id)).filter((s): s is Space => !!s)
  return [...head, ...spaces.filter((s) => !ids.includes(s.id))]
}

export function stampMissingSpace<T extends { spaceId?: string }>(items: T[], spaceId: string): T[] {
  return items.some((x) => !x.spaceId) ? items.map((x) => (x.spaceId ? x : { ...x, spaceId })) : items
}

interface NormalizableCanvas extends SceneSpaceFields {
  freeNodes: { id: string; spaceId?: string }[]
  shapes: { id: string; spaceId?: string }[]
  todos: { id: string; spaceId?: string }[]
}

/** loadCanvas 之后的校正：活动空间落到存在的空间、自由物件补 spaceId、活动项目对齐到活动空间。没变化时 canvas 原样返回。 */
export function normalizeSpaceState<C extends NormalizableCanvas>(input: {
  canvas: C
  projects: readonly { id: string; spaceId?: string }[]
  spaces: readonly Space[]
  activeProjectId: string | null
  lastProjectBySpace: Record<string, string>
}): { canvas: C; activeProjectId: string | null } {
  const { canvas: c, projects, spaces, activeProjectId, lastProjectBySpace } = input
  const first = spaces[0].id
  const activeSpaceId = resolveSpaceId(c.activeSpaceId, spaces)
  const freeNodes = stampMissingSpace(c.freeNodes, first)
  const shapes = stampMissingSpace(c.shapes, first)
  const todos = stampMissingSpace(c.todos, first)
  const unchanged = activeSpaceId === c.activeSpaceId && freeNodes === c.freeNodes && shapes === c.shapes && todos === c.todos
  return {
    canvas: unchanged ? c : { ...c, activeSpaceId, freeNodes, shapes, todos },
    activeProjectId: pickProjectForSpace(projects, spaces, activeSpaceId, activeProjectId, lastProjectBySpace)
  }
}

/** 项目被移到别的空间后，选中项要跟着当前空间走：选中的若已不在当前空间，换成当前空间里的项目（可能没有 → null）。 */
export function activeAfterMove(
  projects: readonly { id: string; spaceId?: string }[],
  spaces: readonly Space[],
  activeSpaceId: string,
  activeProjectId: string | null,
  last: Record<string, string>
): string | null {
  return pickProjectForSpace(projects, spaces, resolveSpaceId(activeSpaceId, spaces), activeProjectId, last)
}

/** 项目被移除前，把它的顶层 Frame 钉在项目当时所在的空间。项目 Frame 平时不带 spaceId、跟着项目走；
 *  Frame 会随项目一起移除，但 Cmd+Z 能把它撤回来 —— 撤回来时项目已经不在了，没有 spaceId 就会跳去第一个空间。
 *  项目还在时 Frame 的空间以项目为准（shared/spaces.ts spaceOfFrame），所以钉上去本身看不出任何变化 */
export function stampProjectFrames<F extends { projectId: string | null; parentId?: string | null; spaceId?: string }>(
  frames: readonly F[],
  projectId: string,
  spaceId: string
): F[] {
  return frames.map((f) => (f.projectId === projectId && !f.parentId ? { ...f, spaceId } : f))
}

/** Frame 折叠时的视觉高度（与 CanvasStage / canvasSlice 一致） */
const COLLAPSED_H = 34
/** 搬进别的空间的 Frame 与那边既有内容的间距 */
export const MOVE_GAP = 80

export interface PlaceFrame {
  id: string
  x: number
  y: number
  w: number
  h: number
  collapsed?: boolean
  parentId?: string | null
}
export interface Rect { x: number; y: number; w: number; h: number }

export const frameRect = (f: PlaceFrame): Rect => ({ x: f.x, y: f.y, w: f.w, h: f.collapsed ? COLLAPSED_H : f.h })

/**
 * 顶层 Frame 搬进别的空间后的落点：整体平移到目标空间既有顶层 Frame 的右侧（顶端对齐、留 gap），
 * 子 Frame 跟着同样的 dx/dy。目标空间没有顶层 Frame（targetRootIds 为空）→ 原样返回，位置不动。
 */
export function placeMovedFrames<F extends PlaceFrame>(
  frames: readonly F[], movedRootIds: readonly string[], targetRootIds: readonly string[], gap: number = MOVE_GAP
): F[] {
  const moved = new Set(movedRootIds)
  const targets = frames.filter((f) => targetRootIds.includes(f.id) && !moved.has(f.id))
  const roots = frames.filter((f) => moved.has(f.id))
  if (!targets.length || !roots.length) return frames as F[]
  const byId = new Map(frames.map((f) => [f.id, f]))
  const rootOf = (f: F): string => {
    let cur: F = f
    for (let i = 0; i < 64 && cur.parentId && byId.has(cur.parentId); i++) cur = byId.get(cur.parentId)!
    return cur.id
  }
  const tx2 = Math.max(...targets.map((f) => f.x + f.w))
  const ty1 = Math.min(...targets.map((f) => f.y))
  const mx1 = Math.min(...roots.map((f) => f.x))
  const my1 = Math.min(...roots.map((f) => f.y))
  const dx = tx2 + gap - mx1
  const dy = ty1 - my1
  return frames.map((f) => (moved.has(rootOf(f)) ? { ...f, x: f.x + dx, y: f.y + dy } : f))
}

/** 把一组矩形（世界坐标）装进视口：留 pad、缩放钳在 [min, max]、居中。没有矩形 → null。 */
export function fitViewportToRects(
  rects: readonly Rect[], view: { w: number; h: number }, pad = 60, min = 0.2, max = 1
): CanvasViewport | null {
  if (!rects.length) return null
  const x1 = Math.min(...rects.map((r) => r.x)) - pad
  const y1 = Math.min(...rects.map((r) => r.y)) - pad
  const x2 = Math.max(...rects.map((r) => r.x + r.w)) + pad
  const y2 = Math.max(...rects.map((r) => r.y + r.h)) + pad
  const scale = Math.max(min, Math.min(max, Math.min(view.w / (x2 - x1), view.h / (y2 - y1))))
  return { scale, x: (view.w - (x2 - x1) * scale) / 2 - x1 * scale, y: (view.h - (y2 - y1) * scale) / 2 - y1 * scale }
}

export type PositionSnapshot = Record<string, { x: number; y: number }>

/** 这些项目的顶层 Frame 连同全部子孙 Frame 的 id */
export function frameIdsOfProjects(frames: readonly (PlaceFrame & { projectId: string | null })[], projectIds: readonly string[]): string[] {
  const ids = new Set(frames.filter((f) => !f.parentId && f.projectId && projectIds.includes(f.projectId)).map((f) => f.id))
  for (let grew = true; grew; ) {
    grew = false
    for (const f of frames) if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) { ids.add(f.id); grew = true }
  }
  return [...ids]
}

/** 搬家前记下这些 Frame 的原坐标，撤销时原样还回去 */
export function snapshotPositions(frames: readonly PlaceFrame[], ids: readonly string[]): PositionSnapshot {
  const want = new Set(ids)
  const out: PositionSnapshot = {}
  for (const f of frames) if (want.has(f.id)) out[f.id] = { x: f.x, y: f.y }
  return out
}

/** 把快照里的坐标写回；没有变化时原数组返回 */
export function restorePositions<F extends PlaceFrame>(frames: readonly F[], snap: PositionSnapshot): F[] {
  let changed = false
  const out = frames.map((f) => {
    const p = snap[f.id]
    if (!p || (p.x === f.x && p.y === f.y)) return f
    changed = true
    return { ...f, x: p.x, y: p.y }
  })
  return changed ? out : (frames as F[])
}
