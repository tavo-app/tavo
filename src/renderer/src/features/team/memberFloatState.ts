// 成员对话浮窗的状态（协作面板 P3 T37）：现在浮着哪个成员的对话、浮窗在哪。不落盘，同一时间只开一个。
// 不放进主 store：只有浮窗外壳（MemberFloat）和窗格层（PaneLayer）两处读，状态也只活在这次运行里。
// Esc 该不该关浮窗的判定 escClosesFloat 是纯函数（memberFloatState.test.ts）；DOM 那一半在 MemberFloat。

import { useSyncExternalStore } from 'react'

export interface MemberFloatState { leafId: string; sessionId: string; label: string; x: number; y: number }

let state: MemberFloatState | null = null
const subs = new Set<() => void>()
const emit = (): void => subs.forEach((f) => f())

/** 浮窗默认摆哪：贴着窗口右上角；对话右侧的工作栏面板开着就让到它左边 —— 多半是从「协作」页点过来的，盖住了就点不到下一位 */
export function floatSpot(winW: number, shelfLeft: number | null): { x: number; y: number } {
  return { x: Math.max(16, (shelfLeft ?? winW - 20) - FLOAT_W - 12), y: 96 }
}
export function openMemberFloat(s: Omit<MemberFloatState, 'x' | 'y'>): void {
  const shelf = document.querySelector('.conversation-shelf[aria-hidden="false"] .cs-window[aria-hidden="false"]')
  // 已经浮着一位、再点另一位：留在用户拖到的地方
  state = { ...s, ...(state ? { x: state.x, y: state.y } : floatSpot(window.innerWidth, shelf && shelf.getBoundingClientRect().left)) }
  emit()
}
export function moveMemberFloat(x: number, y: number): void {
  if (!state) return
  state = { ...state, x: Math.max(0, Math.min(window.innerWidth - 120, x)), y: Math.max(0, Math.min(window.innerHeight - 60, y)) }
  emit()
}
export function closeMemberFloat(): void {
  if (!state) return
  state = null
  emit()
}
export function useMemberFloat(): MemberFloatState | null {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => state)
}

/** 这一下 Esc 该不该关浮窗（2026-10-21 发版前审查）。纯函数，node --test 直接跑。
 *  · 组字中的 Esc 是「取消这段拼音」，不关；
 *  · 浮窗里的对话自己处理了（斜杠候选 / 历史面板 / 清单停靠卡 / 确认框 → preventDefault 或截断），不关；
 *  · 焦点不在浮窗里（外壳或浮上来的那个对话窗格），不关 —— 那一下是给焦点所在的那一层的；
 *  · 按下那一刻还有别的浮层认领 Esc（带 data-esc-claim 的弹层、选中的征询卡、右键菜单），不关。 */
export function escClosesFloat(e: { key: string; composing: boolean; defaultPrevented: boolean; inFloat: boolean; claimedElsewhere: boolean }): boolean {
  return e.key === 'Escape' && !e.composing && !e.defaultPrevented && e.inFloat && !e.claimedElsewhere
}

export const FLOAT_W = 480
export const FLOAT_H = 560

/** 外壳里那块空槽位排版后的位置（视口坐标），窗格层照着它摆对话。收起来了返回 null。
 *  不用 getBoundingClientRect：外壳弹出来时整块在放大，量到的是半路上的大小，之后没有人叫它重量，对话就一直缩在中间一小块 */
export function floatSlotRect(slot: HTMLElement): { left: number; top: number; w: number; h: number } | null {
  const shell = slot.offsetParent as HTMLElement | null // 外壳是 position: fixed，它的 offset* 就是视口坐标
  return shell && { left: shell.offsetLeft + shell.clientLeft + slot.offsetLeft, top: shell.offsetTop + shell.clientTop + slot.offsetTop, w: slot.offsetWidth, h: slot.offsetHeight }
}
