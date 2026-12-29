// 待办挂起（P2b，2026-11-24）：用户右键「标为待办」的对话 / 终端。记的是 `pinsModel.pinIdOf` 给的 id：
// 画布节点 id，不是 leaf id / ptyId / 会话 id —— 后三者重启就变、空闲的对话还没有后两样。存 localStorage（和主题一样是纯界面偏好），
// 外部 store 供面板 / 右键菜单读。已经没了的（对话被关了）在面板打开时清掉（`pinsModel.settlePins`）。
import { useSyncExternalStore } from 'react'

export const PINS_LS_KEY = 'eas-term-pins'
export const MAX_PINS = 24

const read = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(PINS_LS_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, MAX_PINS) : []
  } catch { return [] }
}
let pins: string[] = read()
const listeners = new Set<() => void>()
const commit = (next: string[]): void => {
  if (next.length === pins.length && next.every((x, i) => x === pins[i])) return
  pins = next
  try { localStorage.setItem(PINS_LS_KEY, JSON.stringify(pins)) } catch { /* 存不下就只在本次运行里有 */ }
  for (const l of [...listeners]) l()
}

export const getPins = (): readonly string[] => pins
const subscribe = (cb: () => void): (() => void) => { listeners.add(cb); return () => { listeners.delete(cb) } }
export const usePins = (): readonly string[] => useSyncExternalStore(subscribe, getPins)
export const isPinned = (id: string): boolean => pins.includes(id)

export function setPinned(id: string, on: boolean): void {
  if (on) commit(pins.includes(id) ? pins : [...pins, id].slice(-MAX_PINS))
  else commit(pins.filter((x) => x !== id))
}
/** 面板打开时换成清理过的那份；画布 / 标签还没载入时别调，会把全部清掉 */
export const replacePins = (next: string[]): void => commit(next)
/** 测试用 */
export const __resetPinsForTest = (v: string[] = []): void => { pins = v }
