
/** 节点四周留出多少屏幕像素。**同时是「能抓着拖画布」的那圈地方** */
export const FIT_PAD = 48

export function fitScale(
  node: { w: number; h: number },
  view: { w: number; h: number },
  current: number,
  pad = FIT_PAD
): number {
  // 尺寸不可信（0 / 负数 / NaN）时什么都不做，别拿一个算不出来的数去改用户的画布
  if (!(node.w > 0 && node.h > 0 && view.w > 0 && view.h > 0) || !Number.isFinite(current)) {
    return current
  }
  // 窗口窄到连留白都放不下时，留白按比例缩水而不是变成负数
  // （负数会让 fit 变负，clamp 之后是 0.2，画面直接跳到最小缩放）
  const p = Math.min(pad, view.w / 4, view.h / 4)
  const fit = Math.min((view.w - p * 2) / node.w, (view.h - p * 2) / node.h)
  // 只缩小不放大：装得下就保持用户当前的缩放
  return Math.min(current, fit)
}
