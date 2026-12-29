// 首启面板（FirstRunShell）焦点陷阱的「下一个落点」——纯函数，有单测（shellFocus.test.ts）。
//
// 为什么不用共用的 ui/useFocusTrap：它只在挂载时跑一次、没有暂停参数，也不会在换屏时把焦点移到新标题；
// 它还被 ReviewDialog 等在用，扩参会波及它们。首启面板要「叠着 OmpSetupPanel 时休眠、关掉后焦点回那颗按钮」，
// 所以陷阱在 Shell 里自己写，判定放这里。可聚焦元素的取法仍用现成的 ui/focusNav.ts 的 focusablesIn。
//
// 约定：`active` 由调用方给 —— 焦点不在面板里（包括落在 body 上）传 null；在面板里就传那个元素（可能是面板本身、
// tabIndex=-1 的标题这类不在可聚焦列表里的）。

/**
 * Tab / Shift+Tab 该把焦点送到哪；返回 null = 不拦，交给浏览器。
 *  · 焦点不在面板里 → 第一个
 *  · 正向到最后一个 → 第一个
 *  · 反向在第一个，或在面板里但不在列表里（面板本身 / 标题）→ 最后一个
 *  · 其余 → null
 */
export function trapTarget(nodes: readonly HTMLElement[], active: Element | null, shift: boolean): HTMLElement | null {
  if (nodes.length === 0) return null
  const first = nodes[0]
  const last = nodes[nodes.length - 1]
  if (active === null) return first
  const i = nodes.indexOf(active as HTMLElement)
  if (i < 0) return shift ? last : null
  if (!shift && i === nodes.length - 1) return first
  if (shift && i === 0) return last
  return null
}

// 陷阱该不该休眠：C 期任务 5 起只剩「OmpSetupPanel 叠着」这一种（装 / 登录搬进面板里换内容，不再叠安装弹窗、也没有胶囊），
// AgentOnboarding 直接传 `!!harness.panel`。任务 4 的 overlayPaused（判安装弹窗缩没缩成胶囊）随之删掉。
