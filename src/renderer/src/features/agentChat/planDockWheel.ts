
export interface ScrollNode {
  parentElement: ScrollNode | null
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  /** 计算样式里的 overflow-y */
  overflowY: string
  /** 计算样式里的 overscroll-behavior-y（缺省按 auto）：不是 auto 的滚动区，浏览器不会把滚动链给外层 */
  overscrollY?: string
  /** 适配层带上原始元素，供调用方认外壳 */
  raw?: unknown
}

/**
 * 真元素 → ScrollNode（停靠清单卡与对话工作栏共用这一份适配）。`overflowY` 取计算样式，`raw` 带原元素供调用方认外壳；
 * 只在滚轮事件里现调，往上找祖先时逐级惰性包装。
 */
export function scrollNodeOf(el: HTMLElement | null): ScrollNode | null {
  if (!el) return null
  const style = getComputedStyle(el)
  return {
    get parentElement() {
      return scrollNodeOf(el.parentElement)
    },
    get scrollTop() {
      return el.scrollTop
    },
    get scrollHeight() {
      return el.scrollHeight
    },
    get clientHeight() {
      return el.clientHeight
    },
    overflowY: style.overflowY,
    overscrollY: style.overscrollBehaviorY,
    raw: el
  }
}

/** 这一次滚轮要不要放行给浮卡里的内容。start 是事件目标，isBoundary 认出浮卡外壳（不越过它往上找）。 */
export function dockWheelReleasesToContent(start: ScrollNode | null, isBoundary: (n: ScrollNode) => boolean, deltaY: number): boolean {
  if (!deltaY) return false // 纯横向滑动：浮卡里没有横向滚动，交给画布
  for (let el = start; el; el = el.parentElement) {
    if ((el.overflowY === 'auto' || el.overflowY === 'scroll') && el.scrollHeight - el.clientHeight > 1) {
      const canUp = el.scrollTop > 0
      const canDown = el.scrollTop + el.clientHeight < el.scrollHeight - 1
      if (deltaY < 0 ? canUp : canDown) return true
      // 滚到头的 contain / none 滚动区：浏览器不会把这次滚动链给外层，再往上判「外层还能滚」放行就是死区（什么都不动）
      if ((el.overscrollY ?? 'auto') !== 'auto') break
    }
    if (isBoundary(el)) break
  }
  return false
}
