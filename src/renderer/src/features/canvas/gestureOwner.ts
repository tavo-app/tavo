export type WheelOwner =
  | 'canvas' // 平移 / 缩放画板
  | 'content' // 放行给内容，画板不碰（也不 preventDefault）
  | 'content-scale' // 缩最大化模块的显示比例（maxScale）
  | 'swallow' // 谁都不归：拦下来，不让它变成画板缩放或页面缩放；横着起手还没分出来时也先这样扣着

export function wheelOwner(o: {
  /** ctrl+滚轮 / 触控板捏合 */
  zooming: boolean
  /** 有模块正在最大化（用 liveMaximizedNode，别直接读 maximizedNode：它可能指着已关掉的节点，那样画板就永远锁死了） */
  maximized: boolean
  /** 画板还在被这一次滑动带着走（canvasWheel.ts 的 canvasWheeling） */
  carrying: boolean
  /** 这个入口能不能缩最大化模块的显示比例（浮层里的终端 / 对话没有这个比例） */
  scalable: boolean
  /** 滚轮是否该放行给落点的内容（选中 / 便签溢出 / 图片宫格）。惰性：只有真要判平移时才问 */
  released: () => boolean
  /** 要放行时再问：这次滑动其实是横着的吗（wheelAxis.ts 的 wheelAxis）。惰性，同上 */
  sideways: () => WheelOwner
}): WheelOwner {
  if (o.maximized) return o.zooming ? (o.scalable ? 'content-scale' : 'swallow') : 'content'
  if (o.zooming || o.carrying) return 'canvas'
  return o.released() ? o.sideways() : 'canvas'
}
