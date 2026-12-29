// 画布空白处右键「放一张便签」的草稿：只存「在哪个空间、世界坐标、点击的屏幕坐标」，文字留在 TeamNoteDraft 自己的 state 里。
// 同一时刻只有一份草稿；换空间后读不到（getNoteDraft 按空间过滤）。写法同 cardsStore：模块级 + useSyncExternalStore。
import { useSyncExternalStore } from 'react'

type Pt = { x: number; y: number }
export interface NoteDraft { spaceId: string; world: Pt; click: Pt }

let draft: NoteDraft | null = null
const listeners = new Set<() => void>()
const notify = (): void => { for (const l of [...listeners]) l() }

export function startNoteDraft(spaceId: string, world: Pt, click: Pt): void {
  draft = { spaceId, world: { ...world }, click: { ...click } }
  notify()
}
export function clearNoteDraft(): void { if (draft) { draft = null; notify() } }
/** 只返回属于这个空间的草稿；引用稳定（useSyncExternalStore 需要） */
export const getNoteDraft = (spaceId: string | null): NoteDraft | null => (draft && spaceId && draft.spaceId === spaceId ? draft : null)
export function useNoteDraft(spaceId: string | null): NoteDraft | null {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb) } }, () => getNoteDraft(spaceId))
}
export function resetNoteDraftForTest(): void { draft = null; listeners.clear() }

/** 草稿框失焦要不要自动发布：焦点真的去了框外才发；整个窗口失焦（Cmd+Tab 切走）时 relatedTarget 也是空，但不能发 */
export const shouldPostOnBlur = (focusStaysInside: boolean, windowHasFocus: boolean): boolean => !focusStaysInside && windowHasFocus
