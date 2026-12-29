// 角色编辑器「头像」「颜色」两栏的纯逻辑：选中哪一格、存什么、色号框和色相滑杆怎么跟颜色对上。零 DOM、零 React。
// 脸形与取色的规矩不在这里：脸在 ui/mascot/roleFaceShapes.ts，颜色在 ui/mascot/roleFaceShade.ts，谁用哪张脸在 ui/mascot/roleFaceOf.ts。
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import { ROLE_FACE_PRESETS } from '../../ui/mascot/roleFaceShapes.ts'
import { ROLE_FACE_COLORS, normalizeRoleColor, roleColorFromHue, roleFaceTones, roleHueOf } from '../../ui/mascot/roleFaceShade.ts'

/** 每个预设头像叫什么（悬停提示和读屏念它）。顺序 = 格子的顺序，和 ROLE_FACE_PRESETS 一一对应（测试钉着） */
export const LOOK_FACE_NAMES: Record<string, I18nKey> = {
  dango: 'panels.role.face.dango',
  pill: 'panels.role.face.pill',
  shield: 'panels.role.face.shield',
  cloud: 'panels.role.face.cloud',
  bubble: 'panels.role.face.bubble',
  ghost: 'panels.role.face.ghost',
  bell: 'panels.role.face.bell',
  gem: 'panels.role.face.gem',
  heart: 'panels.role.face.heart',
  clover: 'panels.role.face.clover',
  badge: 'panels.role.face.badge',
  crown: 'panels.role.face.crown',
  flame: 'panels.role.face.flame',
  pin: 'panels.role.face.pin',
  flask: 'panels.role.face.flask',
  onigiri: 'panels.role.face.onigiri'
}

/** 每个预设色叫什么。顺序 = 色块的顺序，和 ROLE_FACE_COLORS 一一对应（测试钉着） */
export const LOOK_COLOR_NAMES: Record<string, I18nKey> = {
  '#fb923c': 'panels.role.color.orange',
  '#fcd34d': 'panels.role.color.amber',
  '#a3e635': 'panels.role.color.lime',
  '#6ee7b7': 'panels.role.color.emerald',
  '#5eead4': 'panels.role.color.teal',
  '#7dd3fc': 'panels.role.color.sky',
  '#a5b4fc': 'panels.role.color.indigo',
  '#c4b5fd': 'panels.role.color.violet',
  '#f0abfc': 'panels.role.color.fuchsia',
  '#fda4af': 'panels.role.color.rose',
  '#fca5a5': 'panels.role.color.coral',
  '#a3a3a3': 'panels.role.color.gray'
}

/** 「头像」那一栏选中的是哪一格：没选、认不出、写成内置角色的脸，都算团子 */
export function lookFaceValue(face: string | undefined): string {
  return face && ROLE_FACE_PRESETS.includes(face) ? face : 'dango'
}

/** 选了一格之后存什么：团子 = 不存（和从没选过一样），认不出的也不往存档里写 */
export function lookFacePatch(value: string): { face: string | undefined } {
  return { face: value !== 'dango' && ROLE_FACE_PRESETS.includes(value) ? value : undefined }
}

/** 「颜色」那一栏选中的是哪个预设色；自定义的颜色返回 null（谁也不选中） */
export function lookColorPreset(color: string): string | null {
  const c = normalizeRoleColor(color)
  return c && ROLE_FACE_COLORS.includes(c) ? c : null
}

/** 色号框里的字 → 颜色；没写完 / 写错给 null（这时不改颜色）。
 *  正在敲的时候只认写满的六位：要填 #fb923c 的人会先经过 #fb9，那一刻当成三位简写就会把颜色换成 #ffbb99，
 *  头像闪一下、滑杆跳走。三位简写留到敲完（`final`：离开输入框或按回车）才展开 */
export function lookHexInput(text: string, final = false): string | null {
  const t = text.trim()
  return final || /^#?[0-9a-f]{6}$/i.test(t) ? normalizeRoleColor(t) : null
}

/** 色相滑杆该停在哪。颜色就是从 `hue` 这个位置拖出来的 → 原地不动（颜色 → 色相来回换算差两三度，跟着算滑块会抖）；
 *  颜色被别处改了（点了预设色、填了色号）→ 跟到那个颜色的色相；灰色、认不出的颜色没有色相 → 不动 */
export function lookHueFor(color: string, hue: number): number {
  const c = normalizeRoleColor(color)
  if (!c || c === roleColorFromHue(hue)) return hue
  const real = roleHueOf(c)
  return real === null ? hue : Math.round(real) % 360
}

/** 一个颜色真正显示成什么：头像在暗 / 亮两套主题下的本色。色块和滑杆画它 —— 选的就是看到的 */
export function lookShown(color: string): { dark: string; light: string } {
  const tones = roleFaceTones(color)
  return { dark: tones.dark.base, light: tones.light.base }
}

let hueTrack: { dark: string; light: string } | null = null

/** 色相滑杆的轨道：两套主题各一条从 0° 到 360° 的渐变（每 30° 一个色标），用的是那套主题下真正显示的颜色 */
export function lookHueTrack(): { dark: string; light: string } {
  if (hueTrack) return hueTrack
  const stops = Array.from({ length: 13 }, (_, i) => lookShown(roleColorFromHue(i * 30)))
  const css = (theme: 'dark' | 'light'): string => `linear-gradient(90deg, ${stops.map((s) => s[theme]).join(', ')})`
  hueTrack = { dark: css('dark'), light: css('light') }
  return hueTrack
}
