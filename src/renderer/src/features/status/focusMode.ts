// 专注模式的渲染层状态：主进程 prefs.focusMode 的镜像，外部 store（useSyncExternalStore），
// 面板 / 提示音 / 提醒钩子都读这一份。写一律 prefs.set 落盘，重启保留。
import { useSyncExternalStore } from 'react'

let on = false
const listeners = new Set<() => void>()
const apply = (v: boolean): void => { if (v === on) return; on = v; for (const l of [...listeners]) l() }

export const getFocusMode = (): boolean => on
const subscribe = (cb: () => void): (() => void) => { listeners.add(cb); return () => { listeners.delete(cb) } }
export const useFocusMode = (): boolean => useSyncExternalStore(subscribe, getFocusMode)

/** 启动时从主进程 prefs 读一次 */
export async function loadFocusMode(): Promise<void> {
  try { apply(!!(await window.api.prefs.get()).focusMode) } catch { /* 读不到就保持关 */ }
}
export function setFocusMode(v: boolean): void {
  apply(v)
  void window.api.prefs.set('focusMode', v).catch(() => undefined)
}
/** 测试用 */
export const __setFocusModeForTest = apply
