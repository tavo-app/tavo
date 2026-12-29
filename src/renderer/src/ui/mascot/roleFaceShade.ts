
export interface FaceTone { hl: string; base: string; sh: string }
export interface FaceTones { dark: FaceTone; light: FaceTone }
type Theme = 'dark' | 'light'
type Lch = [l: number, c: number, h: number]

/** 没选角色 / 认不出颜色时的团子灰 */
export const FACE_NEUTRAL = '#c9cbd3'

// 头像静止时压着的底：暗色按芯片展开态 --s-3，亮色按页面底 --bg。
// 悬停 / 按下那一瞬间的底更不利（--lift-2 / --lift-3 叠上去，内置色在亮色按下态约 2.6 比 1），不在保证之内：
// 取值是定稿样张的，为了那一瞬间把本色再压深会和样张对不上
const SURFACE: Record<Theme, string> = { dark: '#212121', light: '#f5f5f5' }
const MIN_CONTRAST = 3
const RAD = Math.PI / 180
const COOL = 285 * RAD
const WARM = 95 * RAD
/** 彩度低于这个数就当灰：没有可转的色相，也不往上垫彩度。两套主题用同一个门槛，免得同一个颜色暗色算灰、亮色算彩色 */
const GRAY_CHROMA = 0.03
/** 彩度到这个数算粉彩（内置角色色最低的一档是 0.101）：亮色主题下垫满到 LIGHT_CHROMA */
const PASTEL_CHROMA = 0.1
const LIGHT_CHROMA = 0.15

const channels = (hex: string): number[] => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
const toHexByte = (v: number): string => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')
const toLinear = (v: number): number => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
const fromLinear = (v: number): number => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (hi + 0.05) / (lo + 0.05)
}

function toLch(hex: string): Lch {
  const [r, g, b] = channels(hex).map(toLinear)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(a, bb), Math.atan2(bb, a)]
}

/** 出界的颜色只收彩度、不动明度和色相（每轮收 3%），收到进 sRGB 为止 */
function toHex([L, C, H]: Lch): string {
  const light = Math.min(1, Math.max(0, L))
  for (let i = 0; i <= 100; i++) {
    const c = i === 100 ? 0 : C
    const a = c * Math.cos(H), b = c * Math.sin(H)
    const l = (light + 0.3963377774 * a + 0.2158037573 * b) ** 3
    const m = (light - 0.1055613458 * a - 0.0638541728 * b) ** 3
    const s = (light - 0.0894841775 * a - 1.291485548 * b) ** 3
    const rgb = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
    ].map(fromLinear)
    if (i === 100 || rgb.every(v => v >= -0.0005 && v <= 1.0005)) return '#' + rgb.map(toHexByte).join('')
    C *= 0.97
  }
  return FACE_NEUTRAL
}

/** 把本色挪到这套主题下看得见、又给亮面 / 暗面留得出余量的明度。内置角色色在暗色下原样返回 */
function fit(hex: string, theme: Theme): string {
  const [L, C, H] = toLch(hex)
  if (theme === 'dark') {
    let l = Math.min(L, 0.9)
    while (contrast(toHex([l, C, H]), SURFACE.dark) < MIN_CONTRAST && l < 0.9) l += 0.005
    return l === L ? hex : toHex([l, C, H])
  }
  // 亮色：粉彩压在浅底上发白，彩度先垫到 0.15，再降明度到够对比；本身太深的抬到 0.32，不出近黑的一块。
  // 灰不垫；灰和粉彩之间按比例垫 —— 不然带一点颜色的灰（比如插件岗位默认的石板灰）一过门槛就成了鲜艳的一块
  const lift = Math.min(1, Math.max(0, (C - GRAY_CHROMA) / (PASTEL_CHROMA - GRAY_CHROMA)))
  const c = Math.max(C, C + (LIGHT_CHROMA - C) * lift)
  let l = Math.max(L, 0.32)
  while (contrast(toHex([l, c, H]), SURFACE.light) < MIN_CONTRAST && l > 0) l -= 0.005
  return toHex([l, c, H])
}

/** 沿色环走近路朝 target 转 frac 的距离，最多转 capDeg 度 */
function toward(h: number, target: number, frac: number, capDeg: number): number {
  let d = target - h
  while (d > Math.PI) d -= 2 * Math.PI
  while (d < -Math.PI) d += 2 * Math.PI
  return h + Math.max(-capDeg * RAD, Math.min(capDeg * RAD, d * frac))
}

function shade(base: string, theme: Theme): FaceTone {
  const [L, C, H] = toLch(base)
  const gray = C < GRAY_CHROMA
  const sh = toHex([L - (theme === 'dark' ? 0.18 : 0.13), gray ? 0.05 : Math.min(C * 1.12 + 0.015, 0.21), gray ? COOL : toward(H, COOL, 0.36, 30)])
  const hl = toHex([Math.min(L + (theme === 'dark' ? 0.07 : 0.1), 0.97), gray ? 0.022 : C * 0.9, gray ? WARM : toward(H, WARM, 0.22, 22)])
  return { hl, base, sh }
}

// ── 给自建角色选颜色（角色编辑器里的色板与自定义）─────────────────────────────────

/** 预设色：和内置角色、空间用的是同一族粉彩，按色环排一圈，最后是灰。内置角色的颜色都在里面 */
export const ROLE_FACE_COLORS: readonly string[] = [
  '#fb923c', '#fcd34d', '#a3e635', '#6ee7b7', '#5eead4', '#7dd3fc', '#a5b4fc', '#c4b5fd', '#f0abfc', '#fda4af', '#fca5a5', '#a3a3a3'
]

// 拖色相时固定的明度与彩度：取在预设色那一档，拖出来的颜色和预设色摆在一起不突兀
const PICK_LIGHTNESS = 0.82
const PICK_CHROMA = 0.12

/** 色相（度，任意实数）→ 颜色。只换色相，明暗和鲜艳度固定在预设色那一档 */
export function roleColorFromHue(hue: number): string {
  const h = Number.isFinite(hue) ? ((hue % 360) + 360) % 360 : 0
  return toHex([PICK_LIGHTNESS, PICK_CHROMA, h * RAD])
}

/** 颜色 → 色相（0–359 的整数）。灰和认不出的颜色没有色相，返回 null（滑杆不动） */
export function roleHueOf(color: string): number | null {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return null
  const [, C, H] = toLch(color.toLowerCase())
  return C < GRAY_CHROMA ? null : Math.round(((H / RAD) % 360 + 360) % 360) % 360
}

/** 用户填的色号 → 小写六位。带不带井号、三位简写都认；认不出返回 null */
export function normalizeRoleColor(input: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(input.trim())
  if (!m) return null
  const hex = m[1].toLowerCase()
  return '#' + (hex.length === 3 ? [...hex].map(ch => ch + ch).join('') : hex)
}

/** 角色色 → 两套主题的三段色。颜色缺失或认不出时按团子灰算。
 *  认的写法和编辑器的色号框是同一套（`normalizeRoleColor`：三位简写、大写、不带井号都认）——
 *  存档是可以手改的，两边认的不一样就会出现「编辑器里显示紫色、头像却是灰的」 */
export function roleFaceTones(color?: string): FaceTones {
  const hex = (color ? normalizeRoleColor(color) : null) ?? FACE_NEUTRAL
  return { dark: shade(fit(hex, 'dark'), 'dark'), light: shade(fit(hex, 'light'), 'light') }
}
