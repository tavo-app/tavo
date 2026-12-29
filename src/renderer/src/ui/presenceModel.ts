// 弹层「出现 → 在场 → 退场 → 卸载」的纯判定，不碰 DOM / React，有单测。usePresence.ts 只是把它接到 React 上。
// 契约与样式见 15a「弹层动效契约」与 ui-controls.css 的 [data-pop]。

export type PresencePhase = 'unmounted' | 'open' | 'closing'

/** 兜底卸载时间：正常由 animationend 先到；这个只防「动画没播起来（被样式覆盖、元素被隐藏）」时弹层永远卸不掉。
 *  比最长的退场（--dur-fast 0.15s，面板档入场才 0.35s）宽一截，又不至于让人觉得卡。 */
export const PRESENCE_FALLBACK_MS = 400

export interface PresenceInput {
  /** 业务上弹层该不该开着 */
  open: boolean
  /** 系统「减弱动态效果」：不播退场，直接卸载 */
  reduced: boolean
  /** 页面不可见：没人看，也不会有 animationend 的保证，直接卸载 */
  hidden: boolean
}

/** open 变化时的下一个阶段。 */
export function phaseFor(prev: PresencePhase, input: PresenceInput): PresencePhase {
  if (input.open) return 'open' // 退场途中又打开：回到 open，动画名换回入场，浏览器会重新播
  if (prev === 'unmounted') return 'unmounted'
  if (input.reduced || input.hidden) return 'unmounted'
  return 'closing' // open → closing；已经在 closing 就保持，不重播
}

/** animationend 到达时的下一个阶段。子项的动画也会冒泡上来，所以只认「根节点自己、且正在退场」。 */
export function phaseAfterAnimationEnd(prev: PresencePhase, targetIsRoot: boolean): PresencePhase {
  return prev === 'closing' && targetIsRoot ? 'unmounted' : prev
}

/** 兜底定时器到点：只有还在 closing 才卸载（期间被重新打开就不动）。 */
export function phaseAfterFallback(prev: PresencePhase): PresencePhase {
  return prev === 'closing' ? 'unmounted' : prev
}

/** 退场期间弹层在逻辑上已经关闭：渲染层该据此处理焦点与点击（pointer-events 由 CSS 的 closing 态关掉）。 */
export function presenceView(phase: PresencePhase): { mounted: boolean; dataState: 'open' | 'closing' } {
  return { mounted: phase !== 'unmounted', dataState: phase === 'closing' ? 'closing' : 'open' }
}
