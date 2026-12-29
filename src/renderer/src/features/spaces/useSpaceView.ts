// 「当前空间里看得见哪些东西」—— 渲染、框选、fit、小地图、落点计算用。
// ⚠️ 按 id 查找 Frame / 节点的地方不要换成这些：通知、MCP、跳转要能找到后台空间的东西。
import { useMemo } from 'react'
import { useStore } from '../../store'
import type { AppState } from '../../store/types'
import { inActiveSpace, visibleFrameIds } from '../../../../shared/spaces.ts'
import type { CanvasFrame, CanvasNode, CanvasShape, TodoBoard } from '../../store/canvas/types'

export function visibleFrameIdsOf(s: AppState): Set<string> {
  return visibleFrameIds(s.canvas.frames, s.projects, s.spaces, s.canvas.activeSpaceId)
}

export function inActiveSpaceOf(s: AppState, item: { spaceId?: string }): boolean {
  return inActiveSpace(item, s.spaces, s.canvas.activeSpaceId)
}

export function useVisibleFrameIds(): Set<string> {
  const frames = useStore((s) => s.canvas.frames)
  const projects = useStore((s) => s.projects)
  const spaces = useStore((s) => s.spaces)
  const active = useStore((s) => s.canvas.activeSpaceId)
  return useMemo(() => visibleFrameIds(frames, projects, spaces, active), [frames, projects, spaces, active])
}

export function useSpaceFrames(): CanvasFrame[] {
  const frames = useStore((s) => s.canvas.frames)
  const ids = useVisibleFrameIds()
  return useMemo(() => frames.filter((f) => ids.has(f.id)), [frames, ids])
}

function useInSpace<T extends { spaceId?: string }>(list: T[]): T[] {
  const spaces = useStore((s) => s.spaces)
  const active = useStore((s) => s.canvas.activeSpaceId)
  return useMemo(() => list.filter((x) => inActiveSpace(x, spaces, active)), [list, spaces, active])
}

export const useSpaceFreeNodes = (): CanvasNode[] => useInSpace(useStore((s) => s.canvas.freeNodes))
export const useSpaceShapes = (): CanvasShape[] => useInSpace(useStore((s) => s.canvas.shapes))
export const useSpaceTodos = (): TodoBoard[] => useInSpace(useStore((s) => s.canvas.todos))
