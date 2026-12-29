// 面板层的「排版镜头」（2026-10-22，画布流畅度 P3）。
//
// PaneLayer 按镜头算每个终端 / 对话的屏幕位置（left/top/scale）。原来直接用 store 的镜头：平移 / 缩放每帧
// PaneLayer 重算一遍 placements、每个可见 PaneView 重渲染。现在镜头在动（canvasMotion 冻结中）时，
// 排版镜头停在冻结那一刻，面板层整体挂一个 `flipTransform(当前镜头, 排版镜头)` 跟上画面——
// 与镜头滑行的反向 FLIP 同一个公式（glidePlan.flipTransform，要求 .pane-layer.canvas-mode 的 transform-origin 0 0）。
// 解冻、或者镜头漂出排版时的视口裁剪余量（PaneLayer 的 VIEW_MARGIN）一半，才把排版镜头换成当前镜头重排一次。
// 镜头滑行不冻结排版：滑行自己在 .pane-layer 上挂反向 FLIP 动画，要求 placements 已经是终值（03b「镜头滑行的不变量」）。
//
// 纯函数，`node --test` 裸跑。

export interface Vp {
  x: number
  y: number
  scale: number
}

/**
 * 下一个排版镜头。
 * - 没在动 / 在滑行：就是当前镜头
 * - 在动：当前视口（世界坐标）还在「排版视口外扩 margin/2 屏幕像素」里 → 不变；漂出去了 → 换成当前镜头
 */
export function nextLayoutVp(layout: Vp, vp: Vp, opts: { moving: boolean; glide: boolean; w: number; h: number; margin: number }): Vp {
  if (!opts.moving || opts.glide) return vp
  if (layout === vp) return layout
  if (layout.x === vp.x && layout.y === vp.y && layout.scale === vp.scale) return layout
  // 世界坐标里的视口矩形
  const view = (v: Vp): { x0: number; y0: number; x1: number; y1: number } => ({
    x0: -v.x / v.scale,
    y0: -v.y / v.scale,
    x1: (opts.w - v.x) / v.scale,
    y1: (opts.h - v.y) / v.scale
  })
  const cur = view(vp)
  const lay = view(layout)
  const pad = opts.margin / 2 / layout.scale
  const inside = cur.x0 >= lay.x0 - pad && cur.y0 >= lay.y0 - pad && cur.x1 <= lay.x1 + pad && cur.y1 <= lay.y1 + pad
  // 缩放差太多（> 2 倍）也重排：面板按排版时的比例栅格，放大太多会糊
  const ratio = vp.scale / layout.scale
  if (!inside || ratio > 2 || ratio < 0.5) return vp
  return layout
}
