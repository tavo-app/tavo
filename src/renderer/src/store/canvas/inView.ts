// 一块世界坐标里的矩形，在当前镜头下是不是**整块**都在视口里。
//
// 首启 A 期 F2（2026-11-26）：空 Frame 里点 AI，新对话的「启动设置」落在 882–1024 / 900，
// 用户看不到下一步。点完后用它判一次：整块都看得见就不动镜头（用户对画面有预期），
// 露出去一点才取景（focusCanvasNode fit）。
//
// **world 是世界坐标** —— 画布节点的 x/y 是相对 Frame 的，调用处先加 Frame 原点
// （`f.x + n.x`，同 canvasSlice.ts 的 focusCanvasNode）。
// 零依赖、能单独跑测试；屏幕坐标 = 世界 × scale + 镜头平移（同 setViewport 的约定）。

/** 四周至少留多少屏幕像素才算「看得见」—— 贴着窗口边的那一条看着就是被切掉的 */
export const IN_VIEW_PAD = 16

export function fullyInView(
  world: { x: number; y: number; w: number; h: number },
  vp: { x: number; y: number; scale: number },
  view: { w: number; h: number },
  pad = IN_VIEW_PAD
): boolean {
  // 视口量不出来（0 / NaN）时当作看得见：别拿算不出来的数去挪用户的镜头（同 fitScale.ts）
  if (!(view.w > 0 && view.h > 0) || !(vp.scale > 0) || !Number.isFinite(vp.x) || !Number.isFinite(vp.y)) return true
  const l = world.x * vp.scale + vp.x
  const t = world.y * vp.scale + vp.y
  const r = l + world.w * vp.scale
  const b = t + world.h * vp.scale
  return l >= pad && t >= pad && r <= view.w - pad && b <= view.h - pad
}
