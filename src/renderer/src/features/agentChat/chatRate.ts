// 一个对话现在按什么速度刷新画面（2026-11-26 从 AgentChatView 的 flushMs 抽出来）。
// 画布上缩小看全局、又没选中这个对话时，流式合并刷新放慢（viewFlush.ts 的 flushIntervalMs）；
// 流式淡入（useStreamFade）也只在全速时开 —— 两边共用这一个判断，别各写一份。
import { useStore } from '../../store'
import { flushIntervalMs } from './viewFlush.ts'

/** 全速：选中 / 最大化的对话、缩放 ≥0.8、分屏 / 看板 */
export const FULL_RATE_MS = 100

/** el：对话面板里的任意元素，往上找它所在的 .pane 看选中（sel）/ 最大化（pane-max） */
export function chatFlushMs(el: Element | null | undefined): number {
  const st = useStore.getState()
  if (st.viewMode !== 'canvas') return FULL_RATE_MS
  const pane = el?.closest('.pane')
  return flushIntervalMs(st.canvas.viewport.scale, !!pane && (pane.classList.contains('sel') || pane.classList.contains('pane-max')), FULL_RATE_MS)
}
