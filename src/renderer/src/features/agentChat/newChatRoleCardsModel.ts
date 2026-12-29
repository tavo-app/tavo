// 选角色弹层的纯逻辑：瓷片排几列、按键算什么、Tab 停在哪。不读 store，不碰 DOM。
// 「指到哪张」和「对话用哪个角色」是两个值：方向键、鼠标悬停只挪前者；空格 / 回车 / 点击才动后者。
// 键盘规矩和选项瓷片是同一份（ui/optionTilesModel.ts，契约 15e）：这里固定用它的 manual 档 —— 方向键只挪焦点、不选中。
import { pickKeyPlan, pickMove, pickTabStop } from '../../ui/optionTilesModel.ts'
import type { EnterKeyLike } from '../../ui/imeEnter.ts'

/** 一行最多放几张：再多每张就太窄，名字和那句定位放不下 */
export const ROLE_TILE_MAX_COLS = 5

/** 弹层要多宽：五列瓷片。它自己报这个数 —— 通用弹层的宽度取「触发它的那一行」和 420 里大的那个，
 *  新对话里角色芯片在输入框下面那一行，量出来就是 420，只排得下三列。窗口比它窄时 popupPosition 会按窗口收，
 *  瓷片再按放得下的列数排。样式里的上限（newChatRoleCards.css）和它是同一个数，测试钉着 */
export const ROLE_WINDOW_WIDTH = 600

/** 弹层最高到多少：十几张瓷片三行加底部那条说明，英文名字折成两行时约 480；更高（自建角色很多）就在弹层里滚。
 *  超过通用弹层的 420，所以调用处要让它仍然贴着输入框（composerCandidates.ts 的 popupPosition 的 'anchored'） */
export const ROLE_WINDOW_MAX_HEIGHT = 560

/** 排几列。fits = 容器里放得下几张（ui/optionTilesModel 的 pickFits）；还没量到（0 / NaN）时先按封顶排 */
export function roleTileCols(fits: number, count: number): number {
  const cap = Math.max(1, Math.min(ROLE_TILE_MAX_COLS, count))
  return fits >= 1 ? Math.min(Math.floor(fits), cap) : cap
}

export type RoleTileKey = { move: string } | { stay: true } | { choose: string } | null

/** 这次按键在瓷片上算什么。move：把「指到的」挪到那张；stay：接住按键但不动（到边了）；choose：选它；null：不归这里管 */
export function roleTileKey(e: EnterKeyLike, ids: readonly string[], at: string, cols: number): RoleTileKey {
  const plan = pickKeyPlan(e, 'manual', false)
  if (plan === 'none') return null
  if (plan === 'select') return { choose: at }
  const next = pickMove(ids.map((value) => ({ value })), at, e.key, cols)
  return next === null || next === at ? { stay: true } : { move: next }
}

/** 整组只占一个 Tab 位：指到的那张；没有就是当前角色；再没有就是第一张 */
/** 整组唯一的 Tab 位：键盘焦点上次停的那张（focused），没有就是当前角色那张，再没有就是第一张。
 *  传进来的是焦点，不是「指到的」：鼠标悬停不挪 Tab 位（15e 第六节 manual 档；评审 2026-11-27） */
export function roleTileTab(ids: readonly string[], selected: string, focused: string | null): string | null {
  return pickTabStop(ids.map((value) => ({ value })), selected, focused, 'manual')
}

/** 当前角色不在瓷片里了（插件卸了、角色在别处被删了）：按「没选角色」那张算 —— 输入区的芯片这时本来就写着「团子（默认）」，
 *  底部那一条、对勾、Tab 位跟它一致，「详细设定」也不会指向一个不存在的角色 */
export function roleCurrent(ids: readonly string[], selectedId: string): string {
  return ids.includes(selectedId) ? selectedId : ''
}

/** 鼠标停在一张瓷片上多久才算「指到」它：从第一行往底部「详细设定」直着挪，路上划过一张瓷片远用不了这么久，
 *  停下来看一张就超过了（评审 2026-11-27：原来一划过就换，挪到按钮上时底部已经换成路上的别的角色）。键盘焦点不等 */
export const ROLE_HOVER_INTENT_MS = 120
