// 右侧面板仲裁点：同一时刻右侧最多开一个面板，谁开着由这里的纯函数决定。
// （2026-10-22 个人助理设计 D9 / D11 / D12，见 docs/superpowers/specs/2026-10-22-personal-assistant-design.md）
//
// 为什么要有它：右侧原来只有「更多」抽屉，开合是它自己组件里的 useState，点外面收起也是它自己挂的监听。
// 再加一个「助理」面板，两边各管各的就会重叠、互相误关（见 docs/reports/2026-10-22-personal-assistant-race-prototype.html）。
// 现在只有一个字段 `rightPanel`，所有入口（按钮、快捷键、AI 打开页面观察）都经这几个函数写它。
//
// 零 electron、零 React：纯函数，单测在 rightPanel.test.ts。

export type RightPanel = 'none' | 'more' | 'assistant' | 'task'
/** 谁触发的：用户点击 / AI / 旧入口兼容（快捷键等直接写 store 的路径）。
 *  调试页 / 汇报页（原页面观察）已于 2026-11-11 整体下线，不再有对应面板。 */
export type PanelSource = 'user' | 'ai' | 'compat'
export type PanelView = 'split' | 'canvas' | 'board' | 'gantt'

export function panelAllowedInView(view: PanelView, which: RightPanel): boolean {
  if (which === 'none') return true
  return view === 'canvas' || view === 'split'
}

/** 打开 which。当前视图没有它 → 忽略；否则后写入者为准（顶掉当前开着的）。 */
export function openRightPanel(cur: RightPanel, which: RightPanel, _source: PanelSource, view: PanelView): RightPanel {
  if (which === 'none') return cur
  if (!panelAllowedInView(view, which)) return cur
  return which
}

/** 关闭 which。只在当前就是它时才生效：关一个早已被顶掉的面板，不能把新开的那个一起关了。 */
export function closeRightPanel(cur: RightPanel, which: RightPanel): RightPanel {
  return cur === which ? 'none' : cur
}

/** 点按钮 / 按快捷键：当前就是它 → 关；否则打开它（顶掉别的）。 */
export function toggleRightPanel(cur: RightPanel, which: RightPanel, source: PanelSource, view: PanelView): RightPanel {
  return cur === which ? 'none' : openRightPanel(cur, which, source, view)
}

/** 切视图后调用：当前面板在新视图里不存在就收起。**不自动恢复**（切回来要用户再点一次）。 */
export function reconcileRightPanel(cur: RightPanel, view: PanelView): RightPanel {
  return panelAllowedInView(view, cur) ? cur : 'none'
}

/** 由 rightPanel 派生的三个布尔（uiSlice 每次写 rightPanel 时一起写）：任一时刻至多一个为 true */
export function derivedPanelFlags(next: RightPanel): { wikiDrawerOpen: boolean; assistantOpen: boolean; taskOpen: boolean } {
  return { wikiDrawerOpen: next === 'more', assistantOpen: next === 'assistant', taskOpen: next === 'task' }
}
