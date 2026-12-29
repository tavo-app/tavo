// 项目协作看板：此刻开着哪个项目的、从哪个 Frame 开的。不落盘，同一时间只开一个。
// 看板是盖在窗口上的弹窗（ProjectBoard.tsx），不是画布上的一块：画布和分屏里都开得了，关掉就回到原来那段对话，
// 不用记「从哪来」。只有弹窗外壳读它，所以不放进主 store（同 memberFloatState）。
import { useSyncExternalStore } from 'react'

export interface ProjectBoardTarget {
  /** 项目文件夹：成员与花名册都按它找 */
  cwd: string
  /** 从哪个 Frame 开的：协作预算记在 Frame 上，没有就不显示预算 */
  frameId?: string
}

let target: ProjectBoardTarget | null = null
const subs = new Set<() => void>()
const set = (next: ProjectBoardTarget | null): void => {
  target = next
  subs.forEach((f) => f())
}
const subscribe = (f: () => void): (() => void) => {
  subs.add(f)
  return () => { subs.delete(f) }
}

export function openProjectBoard(at: ProjectBoardTarget): void {
  set({ ...at })
}
export function closeProjectBoard(): void {
  if (target) set(null)
}
export function useProjectBoard(): ProjectBoardTarget | null {
  return useSyncExternalStore(subscribe, () => target)
}
