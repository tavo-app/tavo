/** Popup panels have no canvas node. Keep this gate shared by IPC and UI.
 *  `'phone'`（2026-11-11）：面板开在手机网页上（HTTP 壳页 + 沙箱 iframe，没有渲染进程、没有画布、没有窗口）。
 *  放行哪些方法在 shared/phonePanel.ts 的最小集表里判，不在这里。 */
export type PanelSurface = 'canvas' | 'popup' | 'phone'
export interface PanelSurfaceContext { surface?: PanelSurface }

/** **白名单语义**：只有画布表面（含缺省——老数据没有 surface）才有画布节点。
 *  以后再加表面，默认就是「没有画布」，不会因为忘了写 `!== 'xxx'` 而白拿画布权限。 */
export function panelMayCallCanvas(ctx: PanelSurfaceContext): boolean {
  return (ctx.surface ?? 'canvas') === 'canvas'
}

export function panelCanvasCapabilities(ctx: PanelSurfaceContext, declared: readonly string[]): string[] {
  return panelMayCallCanvas(ctx) ? [...declared] : []
}

/**
 * 用户能挑的面板（2026-10-02）：去掉清单里 `hidden: true` 的（如发布台分屏头条 `cell`，只供宿主按 panelId 嵌入）。
 * 所有「让用户选面板 / 数面板」的地方都走它：抽屉弹窗的选择与「只有一个就直接开」、插入菜单插件页、节点标题、对话里的资源链接。
 */
export function userPanels<T extends { hidden?: boolean }>(panels: readonly T[] | undefined): T[] {
  return (panels ?? []).filter((p) => p.hidden !== true)
}
