// 工作栏连体页签：页签补位（FLIP）与关闭幽灵的 DOM 一侧。几何（谁挪了多少、关掉的在哪个槽位）由 shelfTabGeometry.ts 的
// stripTransition 算好，这里只负责播。动画一律走 WAAPI，收尾只认 Animation.finished，不用定时器估时长。
// 令牌复用 shelfPageSwap.ts 的 readSwapTokens（调用方现读一次传进来），这里不另读。
import { ghostSkipReason } from '../../ui/exitGhost.ts'
import { prefersReduced, type SwapTokens } from './shelfPageSwap.ts'
import type { TabSlot } from './shelfTabGeometry.ts'

/** 补位动画的 id（真机脚本与拖拽清理按它认） */
export const SHIFT_ANIM_ID = 'shelf-tab-shift'
/** 关闭幽灵的淡出动画 id */
export const GHOST_ANIM_ID = 'shelf-tab-ghost'

/** 补位用到的令牌：--dur-med / --ease-out */
type ShiftTokens = Pick<SwapTokens, 'med' | 'ease'>
/** 幽灵用到的令牌：--dur-fast / --ease-in */
type GhostTokens = Pick<SwapTokens, 'fast' | 'easeIn'>

/** 合起来的位移不到半像素就不播（与 stripTransition 的判定同一个阈值） */
const MIN_SHIFT = 0.5
/**
 * 幽灵副本与它里面的每个元素都要去掉的标记：会被脚本 / 键盘当成真页签、真按钮的那些。
 * 不去 role：页签按钮的样式挂在 `.cs-pagetab > [role='tab']` 上，去了淡出时会掉成默认按钮；副本根已有 aria-hidden + inert，不进无障碍树。
 */
const GHOST_STRIP = [
  'id',
  'tabindex',
  'aria-controls',
  'aria-selected',
  'data-tab-id',
  'data-shelf-dir',
  'data-shelf-plugin-tab',
  'data-cs-back',
  'data-dock-more'
] as const

/**
 * 每个页签外壳身上正在跑的补位动画，自己攥着、按引用取消（dispatch 补充：不靠 getAnimations() 事后找回）。
 * 补位不带 fill（终值 0 就是自然样式），放完了留在表里也无妨：再 cancel 一次是空操作；外壳卸载后条目随它回收。
 */
const running = new WeakMap<Element, Animation>()

/** 补位：从偏移 dx 滑回 0 */
export function shiftKeyframes(dx: number): Keyframe[] {
  return [{ translate: `${dx}px 0px` }, { translate: '0px 0px' }]
}

/** 关闭幽灵：淡出并略缩 */
export function ghostKeyframes(): Keyframe[] {
  return [{ opacity: 1, scale: '1' }, { opacity: 0, scale: '0.9' }]
}

/**
 * 给 shifts 里每个页签（轨道里 `[data-tab-id]`）播补位：页签已经在新槽位，从「旧槽位 − 新槽位」的偏移滑回去。
 * 上一段没播完的先取消，并把它此刻还剩的位移并进新的起点（连关两个、连按 Alt+→ 时不跳）。
 */
export function playShifts(track: HTMLElement, shifts: Readonly<Record<string, number>>, t: ShiftTokens): void {
  for (const [id, dx] of Object.entries(shifts)) {
    const el = track.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`)
    if (el) playShift(el, dx, t)
  }
}
/** 其中一个（页签外壳，或页签条末尾的「+」）。返回这一段从偏多少滑起（没播 = 0） */
export function playShift(el: HTMLElement, dx: number, t: ShiftTokens): number {
  // 取消之前先读：此刻（含在跑的补位）视觉上还偏着多少
  const left = parseFloat(getComputedStyle(el).translate) || 0
  running.get(el)?.cancel()
  running.delete(el)
  const from = dx + left
  if (Math.abs(from) < MIN_SHIFT) return 0
  running.set(el, el.animate(shiftKeyframes(from), { id: SHIFT_ANIM_ID, duration: t.med, easing: t.ease }))
  return from
}
/**
 * 页签条因为关页签变窄了 dx：补位放完之前先不收。它是横滚容器、自己会裁，一下子收窄会把正滑过来的页签（和淡出的幽灵）右半截切掉。
 * 右内边距多出 dx、右外边距抵掉同样多，后面的「+」不受影响。
 */
export function holdStripWidth(strip: HTMLElement, dx: number, t: ShiftTokens): void {
  running.get(strip)?.cancel()
  running.delete(strip)
  if (dx < MIN_SHIFT) return
  const pad = (parseFloat(getComputedStyle(strip).paddingRight) || 0) + dx
  const held = { paddingRight: `${pad}px`, marginRight: `${-dx}px` }
  running.set(strip, strip.animate([held, held], { id: SHIFT_ANIM_ID, duration: t.med }))
}

/** 取消某个页签外壳身上还在跑的补位（按上面攥着的引用；没有就什么都不做）。拖拽换位拖起时用：补位的 translate 会盖过拖拽写的内联 translate */
export function cancelShift(el: Element): void {
  running.get(el)?.cancel()
  running.delete(el)
}

/**
 * 在轨道里原槽位放一份刚被关掉的页签的副本，淡出后自己删掉。node 是关掉之前的外壳元素（React 已把它摘下，这里只克隆）。
 * 减弱动态 / 页面不可见 / 节点过多时不放（与弹层退场幽灵同一套判定）。
 * onGone：副本删掉（放完或被取消）后调一次——副本绝对定位会撑大滚动容器的 scrollWidth，删掉后调用方要重算两端渐隐。
 */
export function playTabGhost(track: HTMLElement, node: HTMLElement, slot: TabSlot, t: GhostTokens, onGone?: () => void): void {
  const skip = ghostSkipReason({
    reduced: prefersReduced(),
    hidden: document.hidden,
    box: { left: slot.x, top: 0, right: slot.x + slot.w, bottom: 1e3 },
    nodes: 1 + node.querySelectorAll('*').length
  })
  if (skip) return
  const ghost = node.cloneNode(true) as HTMLElement
  for (const el of [ghost, ...Array.from(ghost.querySelectorAll('*'))]) for (const a of GHOST_STRIP) el.removeAttribute(a)
  ghost.classList.remove('cs-tab')
  ghost.setAttribute('data-ghost', '')
  ghost.setAttribute('aria-hidden', 'true')
  ghost.setAttribute('inert', '')
  ghost.style.left = `${slot.x}px`
  ghost.style.width = `${slot.w}px`
  track.appendChild(ghost)
  // 带 fill:'forwards' 只为放完到删掉之间不闪回；放完 / 被取消都把副本删掉，停在终值的效果随元素一起走
  const drop = (): void => {
    ghost.remove()
    onGone?.()
  }
  ghost.animate(ghostKeyframes(), { id: GHOST_ANIM_ID, duration: t.fast, easing: t.easeIn, fill: 'forwards' }).finished.then(drop, drop)
}
