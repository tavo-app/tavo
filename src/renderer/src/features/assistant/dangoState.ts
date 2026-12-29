// 助理团子（右下角入口）的纯逻辑：零 React、零 electron，单测在 dangoState.test.ts。
// 设计与竞态清单：docs/superpowers/specs/2026-10-28-assistant-dango-design.md。
import { panelAllowedInView, type PanelView } from '../../store/rightPanel.ts'

export const DANGO_SIZE_PX = 56

/** 点团子：画布 / 分屏切换面板；看板 / 甘特没有助理 —— 团子仍在、置灰，点了给说明（隐藏会让位置跳动）。 */
export function dangoAction(view: PanelView): 'toggle' | 'unavailable' {
  return panelAllowedInView(view, 'assistant') ? 'toggle' : 'unavailable'
}

/** 团子的下边距（px）。画布：缩放条正上方（下 14 + 高 32 + 间距 12）；甘特：让开 36px 的导航带；其余贴 16。
 *  CSS 里的 `.app[data-view]` 写同一组数（assistant.css），dangoWiring.test.mjs 钉着两边一致。 */
export function dangoBottomPx(view: PanelView): number {
  if (view === 'canvas') return 58
  if (view === 'gantt') return 72
  return 16
}

/** Esc 只在焦点落在助理自己里面（团子 / 对话框）、事件没被别人处理（菜单 / 弹窗 / 输入法）、面板开着时才关。
 *  面板与抽屉原来都没有 Esc 关闭；各处 Esc 本来就在争用（画布退出选中、弹窗、右键菜单……），不抢。 */
export function shouldCloseOnEscape(e: { key: string; defaultPrevented: boolean; insideAssistant: boolean; open: boolean; overlayWasOpen: boolean }): boolean {
  // overlayWasOpen：按下 Esc 的那一刻有没有 portal 弹层（右键菜单 / 确认框）开着。它们关掉自己之后 DOM 里已经没有了，所以要在按键最早的捕获阶段记下来
  return e.key === 'Escape' && !e.defaultPrevented && e.insideAssistant && e.open && !e.overlayWasOpen
}

/** 下一次眨眼的间隔：4–7 秒。rand 可注入，测试用。 */
export function nextBlinkDelayMs(rand: () => number = Math.random): number {
  return 4000 + Math.floor(rand() * 3000)
}

/** 团子飞向 / 飞出头像的位移（px）：从团子中心指向头像中心；动画起点 = 这个偏移，终点 = 原位。传入的是 getBoundingClientRect 的结果 */
export function flyVector(from: { left: number; top: number; width: number; height: number }, to: { left: number; top: number; width: number; height: number }): { x: number; y: number } {
  return {
    x: Math.round(to.left + to.width / 2 - (from.left + from.width / 2)),
    y: Math.round(to.top + to.height / 2 - (from.top + from.height / 2))
  }
}
