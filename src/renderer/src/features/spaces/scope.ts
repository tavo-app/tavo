// src/renderer/src/features/spaces/scope.ts
// 看板、时间线的「看哪些空间」。各自记住自己的选择（localStorage，界面偏好，不进存档）。
import { useCallback, useState } from 'react'
import { resolveSpaceId, type Space } from '../../../../shared/spaces.ts'

export type BoardScope = 'current' | 'all'
export type GanttScope = { kind: 'current' } | { kind: 'all' } | { kind: 'pick'; ids: string[] }

export function parseBoardScope(raw: string | null): BoardScope {
  return raw === 'all' ? 'all' : 'current'
}

export function parseGanttScope(raw: string | null): GanttScope {
  try {
    const v = JSON.parse(raw ?? '') as { kind?: unknown; ids?: unknown }
    if (v.kind === 'all') return { kind: 'all' }
    if (v.kind === 'pick' && Array.isArray(v.ids)) {
      const ids = v.ids.filter((x): x is string => typeof x === 'string')
      if (ids.length) return { kind: 'pick', ids }
    }
  } catch { /* 坏值 → 当前空间 */ }
  return { kind: 'current' }
}

export function scopeSpaceIds(scope: GanttScope, spaces: readonly Space[], activeSpaceId: string): string[] {
  if (scope.kind === 'all') return spaces.map((s) => s.id)
  if (scope.kind === 'pick') {
    const ids = spaces.filter((s) => scope.ids.includes(s.id)).map((s) => s.id)
    if (ids.length) return ids
  }
  return [resolveSpaceId(activeSpaceId, spaces)]
}

const BOARD_KEY = 'eas.spaces.boardScope'
const GANTT_KEY = 'eas.spaces.ganttScope'

export function useBoardScope(): [BoardScope, (v: BoardScope) => void] {
  const [v, setV] = useState<BoardScope>(() => parseBoardScope(localStorage.getItem(BOARD_KEY)))
  const set = useCallback((next: BoardScope) => { localStorage.setItem(BOARD_KEY, next); setV(next) }, [])
  return [v, set]
}

export function useGanttScope(): [GanttScope, (v: GanttScope) => void] {
  const [v, setV] = useState<GanttScope>(() => parseGanttScope(localStorage.getItem(GANTT_KEY)))
  const set = useCallback((next: GanttScope) => { localStorage.setItem(GANTT_KEY, JSON.stringify(next)); setV(next) }, [])
  return [v, set]
}
