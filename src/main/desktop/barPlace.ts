// 小条摆在哪（纯函数，barPlace.test.ts）。
// 有刘海、岛没在：贴屏幕上沿，内容分居刘海两侧，中间留空；别的情况：菜单栏下面居中。灵动岛开着就再往下让。
export interface BarSize { w: number; h: number }
interface Rect { x: number; y: number; width: number; height: number }
export interface BarScreen { bounds: Rect; workArea: Rect; notch: { w: number; h: number }; /** 灵动岛占到屏幕哪一行，没有是 0 */ below: number }
/** 窗口是方的，上面那条岛比下面的气泡窄：它两边是空的，点击要落到底下（刘海两侧就是菜单栏图标） */
export const barHit = (rect: Rect, top: BarSize, at: { x: number; y: number }): boolean => {
  const x = at.x - rect.x, y = at.y - rect.y
  if (x < 0 || y < 0 || x >= rect.width || y >= rect.height) return false
  return y >= top.h || Math.abs(x - rect.width / 2) <= top.w / 2
}
/** notchW > 0 = 刘海形态，页面按它在中间留空 */
export function barPlace(s: BarScreen, size: BarSize): { rect: Rect; notchW: number } {
  const beside = s.notch.w > 0 && s.below <= 0
  const y = beside ? s.bounds.y : Math.max(s.workArea.y + 4, s.below > 0 ? s.below + 6 : 0)
  const width = Math.min(size.w, s.bounds.width), height = Math.min(size.h, s.bounds.height)
  return { rect: { x: Math.round(s.bounds.x + (s.bounds.width - width) / 2), y, width, height }, notchW: beside ? s.notch.w : 0 }
}
