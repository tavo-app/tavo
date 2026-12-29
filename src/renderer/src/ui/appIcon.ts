// 应用图标按显示尺寸挑一张（2026-12-01 定稿「等距轮廓」）。
// 母版 build/icon.png（512）是 T_ 外面两圈细线，缩到 64 设备像素以下两圈会糊成一片灰，
// 所以 16 / 32 / 64 三档是按像素单独画的专版（build/icon-16/32/64.png：64、32 只留一圈，16 不圈）。
// Mac 的 icns、Windows 的 ico 里各尺寸槽位也是这么放的，界面里十几像素显示的地方照同一条规矩挑。
import icon16 from '../../../../build/icon-16.png'
import icon32 from '../../../../build/icon-32.png'
import icon64 from '../../../../build/icon-64.png'
import icon512 from '../../../../build/icon.png'

/** 显示成 cssPx 那么大时用哪张：按设备像素（cssPx × 屏幕倍率）取不小于它的最小一档 */
export function appIconSrc(cssPx: number, dpr = typeof window === 'undefined' ? 2 : window.devicePixelRatio || 1): string {
  const px = cssPx * dpr
  return px <= 16 ? icon16 : px <= 32 ? icon32 : px <= 64 ? icon64 : icon512
}
