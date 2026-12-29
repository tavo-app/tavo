// 征询卡的品牌色 → 卡片上用的三个颜色（零 import，node --test 直接跑）。
// 品牌色来自插件清单的 brandColor（#RRGGBB，宿主已校验过格式）。卡片要的是：
//   --b-rgb  辉光 / 选中态 / 滑块填充用的 "r,g,b"
//   --b-hi   渐变高光端（比品牌色亮一档）
//   --b-ink  主按钮、logo 瓷砖上的文字 / 图形颜色：按对比度二选一，保证按钮文字 ≥ 4.5:1（够不上就回退近黑，不让白字压浅色）
export interface BrandVars { rgb: string; hi: string; ink: string }

const parse = (hex: string): [number, number, number] | null => {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex.trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
const lin = (c: number): number => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }
export const luminance = ([r, g, b]: [number, number, number]): number => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
export const contrast = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
const hex2 = (n: number): string => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0')

/** 品牌色 → 卡片颜色；颜色不合法返回 null（调用方用产品中性色）。light：亮色主题下把太浅的品牌色压暗一点，避免白底上发灰。 */
export function brandVars(hex: string | undefined, light = false): BrandVars | null {
  const base = hex ? parse(hex) : null
  if (!base) return null
  let [r, g, b] = base
  // 亮色主题：太亮的色（亮度 > 0.55）按比例压暗，保证白底上选中态 / 滑块看得清
  if (light) { const l = luminance([r, g, b]); if (l > 0.55) { const k = 0.72; r *= k; g *= k; b *= k } }
  const lum = luminance([r, g, b])
  const darkInk = contrast(lum, luminance([11, 13, 18])), whiteInk = contrast(lum, 1)
  return {
    rgb: `${Math.round(r)},${Math.round(g)},${Math.round(b)}`,
    hi: `#${hex2(r + (255 - r) * 0.38)}${hex2(g + (255 - g) * 0.38)}${hex2(b + (255 - b) * 0.38)}`,
    ink: whiteInk >= 4.5 && whiteInk >= darkInk * 0.9 ? '#ffffff' : '#0b0d12'
  }
}
