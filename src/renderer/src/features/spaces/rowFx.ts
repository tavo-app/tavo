// 状态行聚光网格的指针部分（2026-11-25）：光斑位置与按压波纹的起点都只写成行元素上的 CSS 变量，样式在 spaces.css 的 .sp-fx。
// 纯 DOM、不碰 React 状态——pointermove 一秒几十次，不能每次都重渲整个面板。
const WRAP = '.sp-srow-wrap'
/** 事件目标往上找它所在的那一行（没落在行上返回 null） */
export function rowWrapOf(target: EventTarget | null): HTMLElement | null {
  const el = target instanceof Element ? target : null
  return (el?.closest(WRAP) as HTMLElement | null) ?? null
}
/** 把指针（视口坐标）换成行内坐标写进变量 */
export function rowFxPoint(wrap: HTMLElement, clientX: number, clientY: number, xVar: string, yVar: string): void {
  const b = wrap.getBoundingClientRect()
  wrap.style.setProperty(xVar, `${Math.round(clientX - b.left)}px`)
  wrap.style.setProperty(yVar, `${Math.round(clientY - b.top)}px`)
}
/** 按下：记起点、重启一遍波纹动画（data-pulse 先摘再挂，中间强制一次回流）；动画放完摘掉 */
export function rowFxPulse(wrap: HTMLElement, clientX: number, clientY: number, hold = 800): void {
  rowFxPoint(wrap, clientX, clientY, '--px', '--py')
  wrap.removeAttribute('data-pulse')
  void wrap.offsetWidth
  wrap.setAttribute('data-pulse', '')
  window.setTimeout(() => wrap.removeAttribute('data-pulse'), hold)
}
