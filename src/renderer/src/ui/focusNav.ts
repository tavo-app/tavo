// 键盘与焦点的小工具：菜单方向键、弹窗 Tab 循环。
// 判定部分是纯函数（node --test 直接跑，见 focusNav.test.ts）；DOM 部分只做取元素和 focus，不碰 React。
//
// 为什么单独抽出来：账号头像菜单（AccountMenu）与个人资料弹窗（ProfileDialog）是仓库里第一批
// 同时要「焦点进入 / 方向键 / Tab 不漏出 / 关闭还焦点」的浮层，之前各处弹窗（CliSetupPanel、HistoryView、
// SetupSnake、FavoritesPanel）各自内联了一份只管 Tab 的循环，选择器和边界都不一样。
// 这里的写法不回头改那几处（它们各有各的选择器与时序，改动要逐个真机验），新浮层用这一份。
//
// 约定：
//  · 「可聚焦」= 没禁用、没隐藏（有布局盒）、不在 inert 子树里的 a/button/input/select/textarea/首个 summary/tabindex≥0
//  · Tab 在范围内正常走；到头才回绕；焦点在范围外（含 body）才拉回来；范围内一个可聚焦的都没有就按住不动

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), details > summary:first-of-type:not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])'

/** Tab 该怎么走：default＝交给浏览器；focus＝回绕到 target；hold＝没有可聚焦的，按住不动 */
export type TabPlan<T> = { action: 'default' } | { action: 'focus'; target: T } | { action: 'hold' }

/**
 * 范围内 Tab / Shift+Tab 的计划。items 按 DOM 顺序；active 是当前焦点（不在 items 里＝在容器本身、
 * 在不可 Tab 的子元素上、或根本不在范围内，一律拉回头尾）。
 */
export function planTab<T>(items: readonly T[], active: T | null, shift: boolean): TabPlan<T> {
  if (items.length === 0) return { action: 'hold' }
  const first = items[0]
  const last = items[items.length - 1]
  const i = active === null ? -1 : items.indexOf(active)
  if (i < 0) return { action: 'focus', target: shift ? last : first }
  if (!shift && i === items.length - 1) return { action: 'focus', target: first }
  if (shift && i === 0) return { action: 'focus', target: last }
  return { action: 'default' }
}

/**
 * 菜单里按方向键后应该落在第几项；不是导航键返回 null。
 * ↓ ↑ 首尾回绕；Home / End 到头 / 到尾；current=-1（焦点还没在任何一项上）时 ↓ 到第一项、↑ 到最后一项。
 */
export function menuNavTarget(key: string, current: number, count: number): number | null {
  if (count <= 0) return null
  switch (key) {
    case 'ArrowDown': return current < 0 ? 0 : (current + 1) % count
    case 'ArrowUp': return current <= 0 ? count - 1 : current - 1
    case 'Home': return 0
    case 'End': return count - 1
    default: return null
  }
}

/** root 里当前能聚焦的元素（DOM 顺序）。display:none / hidden 属性的没有布局盒，被排除 */
export function focusablesIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.getClientRects().length > 0 && !el.closest('[inert]')
  )
}

/** 按计划处理一次 Tab 键：需要回绕就 preventDefault 并 focus，其余放行。返回是否接管了这次按键 */
export function wrapTab(e: { shiftKey: boolean; preventDefault: () => void }, root: HTMLElement): boolean {
  const items = focusablesIn(root)
  const cur = document.activeElement
  const active = cur instanceof HTMLElement && (items.includes(cur) || root.contains(cur) || cur === root) ? cur : null
  const plan = planTab(items, active, e.shiftKey)
  if (plan.action === 'default') return false
  e.preventDefault()
  if (plan.action === 'focus') plan.target.focus()
  return true
}
