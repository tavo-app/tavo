
/** 插件段最多占这条带子的百分之多少。按「个数」限不稳——插件名长短差很多，三个长名字照样占满 */
export const SHELF_PLUGIN_MAX_PCT = 46
/** 点那个数字时往后滚多少：一屏的八成，留两成重叠好接上眼 */
export const SHELF_PAGE_RATIO = 0.8
/** 量滚动位置的容差（px）：浏览器的 scrollLeft 在缩放下会有零点几的零头，别让它一直闪 */
export const SHELF_EPS = 1

export interface SegMetrics {
  scrollLeft: number
  clientWidth: number
  scrollWidth: number
}

/** 这一段有没有放不下的东西 */
export function shelfOverflows(m: SegMetrics): boolean {
  return m.scrollWidth - m.clientWidth > SHELF_EPS
}

/** 两侧渐隐：某一侧还有没露出来的内容，那一侧就淡出去。没溢出时两边都不淡 */
export function shelfEdges(m: SegMetrics): { left: boolean; right: boolean } {
  const max = m.scrollWidth - m.clientWidth
  if (max <= SHELF_EPS) return { left: false, right: false }
  return { left: m.scrollLeft > SHELF_EPS, right: m.scrollLeft < max - SHELF_EPS }
}

/** 一个子元素相对滚动容器的横向位置 */
export interface SegChild { left: number; width: number }

/** 此刻**没完整露脸**的个数——左边滚过去的也算。
 *  为什么两边都算：只数右边的话，滚到尽头就变成 0，那个数字就得换成「回到开头」之类的字，
 *  而用户要的是「只有数字、不要太长」。两边都算就保证：只要这段溢出，它永远 ≥ 1。 */
export function shelfHiddenCount(kids: readonly SegChild[], m: SegMetrics): number {
  if (!shelfOverflows(m)) return 0
  const left = m.scrollLeft
  const right = left + m.clientWidth
  let n = 0
  for (const k of kids) if (k.left < left - SHELF_EPS || k.left + k.width > right + SHELF_EPS) n++
  return n
}

export interface WheelLike { deltaX: number; deltaY: number }

/** 滚轮要不要接管、接管的话横向滚多少（返回 null = 不接管，事件原样还给页面）。
 *  macOS 上竖向滚轮默认不滚横向容器，所以得把 deltaY 转成 scrollLeft；
 *  但**只在这一段真有溢出、而且没滚到尽头**时才拦——否则在它上面滚滚轮会把整条消息列表卡住。 */
export function shelfWheelDelta(e: WheelLike, m: SegMetrics): number | null {
  const max = m.scrollWidth - m.clientWidth
  if (max <= SHELF_EPS) return null
  // 触控板横向手势优先用它自己的 deltaX；竖向滚轮才借 deltaY
  const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
  if (!d) return null
  if (d < 0 && m.scrollLeft <= SHELF_EPS) return null
  if (d > 0 && m.scrollLeft >= max - SHELF_EPS) return null
  return d
}

/** 点那个数字：往后滚一屏；已经在尽头就回到开头（鼠标用户不用会「滚轮横滚」也能看全一圈） */
export function shelfNextScrollLeft(m: SegMetrics): number {
  const max = Math.max(0, m.scrollWidth - m.clientWidth)
  if (m.scrollLeft >= max - SHELF_EPS) return 0
  return Math.min(max, m.scrollLeft + m.clientWidth * SHELF_PAGE_RATIO)
}
