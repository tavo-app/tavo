// 右侧面板「点外面收起」的区域判定（个人助理设计 D9，见 store/rightPanel.ts）。
//
// 原来「更多」抽屉自己挂 mousedown 监听、自己写一串豁免类名（CanvasWikiDrawer.tsx）。
// 助理面板加进来后，如果各写各的：点助理会把「更多」当成点外面关掉，点 portal 确认框会把宿主面板关掉。
// 所以判定提到这里：**两个面板的外壳都带 `data-rp-region`，portal 弹层带 `data-rp-portal`**，
// 点在任一个里面都不算外面。新弹层只需要加 `data-rp-portal`，不用再改名单。

export const RIGHT_PANEL_REGION_SELECTOR = '[data-rp-region]'
export const RIGHT_PANEL_PORTAL_SELECTOR = '[data-rp-portal]'

/** 还没迁到 data-rp-portal 的老类名。它们另有别的地方依赖，保留兼容。
 *  `.wkb-pop`：知识库标签条的设置 / 添加弹窗（features/wiki/WikiBaseMenu.tsx）。 */
const LEGACY_PORTAL_CLASSES = ['.canvas-ctxmenu', '.context-menu', '.confirm-overlay', '.ur-dialog', '.wkb-pop']

const SELECTOR = [RIGHT_PANEL_REGION_SELECTOR, RIGHT_PANEL_PORTAL_SELECTOR, ...LEGACY_PORTAL_CLASSES].join(', ')

/** 当前有没有开着的 portal 弹层（右键菜单 / 确认框 / 面板弹窗……）。Esc 先归它们：它们在捕获 / 目标阶段关掉自己后，面板不能再顺手跟着关。 */
export function hasOpenRightPanelPortal(root: ParentNode = document): boolean {
  return !!root.querySelector(`${RIGHT_PANEL_PORTAL_SELECTOR}, ${LEGACY_PORTAL_CLASSES.join(', ')}`)
}

/** 事件的 target 是否落在某个右侧面板或它的 portal 弹层里。target 不是元素时（文本节点、document）算外面。 */
export function isInsideRightPanelRegion(target: unknown): boolean {
  const t = target as { closest?: (s: string) => unknown } | null
  return typeof t?.closest === 'function' ? !!t.closest(SELECTOR) : false
}
