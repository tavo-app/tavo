// 角色 → 具体颜色：把预设里的颜色角色与状态动作，落到 derive() 已经算好的项目颜色上。
import { STEPS, contrast, hexToOklch } from '../derive.mjs'
import { FAMILY_OF, NEUTRAL_CHAINS } from './vocab.mjs'

/** 角色 → derive() 结果里 r.themes[mode] 的字段名 */
const THEME_KEY = {
  bg: 'bg', 'surface-1': 'surface1', 'surface-2': 'surface2', 'surface-3': 'surface3', border: 'border', 'border-strong': 'borderStrong',
  'text-1': 'text1', 'text-2': 'text2', 'text-3': 'text3',
  accent: 'accentFill', 'accent-hover': 'accentHover', 'accent-ui': 'accentUi', 'accent-text': 'accentText', 'accent-soft': 'accentSoft', 'on-accent': 'onAccent',
  success: 'success', 'success-soft': 'successSoft', warning: 'warning', 'warning-soft': 'warningSoft', danger: 'danger', 'danger-soft': 'dangerSoft', info: 'info', 'info-soft': 'infoSoft',
}
const NO_COLOR = new Set(['transparent', 'none'])

export const roleHex = (role, mode, r) => {
  if (NO_COLOR.has(role)) return null
  const fam = onFamily(role)
  if (fam) return onHex(r.themes[mode][fam], mode, r)
  const plain = strongBase(role)
  if (plain) return strongHex(plain, mode, r)
  return r.themes[mode][THEME_KEY[role]]
}
/** 角色 → CSS 值（引用 tokens.css 里已有的颜色变量） */
export const roleCss = (role) => (NO_COLOR.has(role) ? 'transparent' : `var(--color-${role})`)

// ───── 文字更深一档 ─────
// 色系文字（accent-text、危险 / 成功 / 警告 / 信息）压在淡色或灰色填充上，对比度可能不到 4.5。引擎改用同色阶里更强的一档：
// 亮色里深一档，暗色里亮一档，角色名是 <角色>-strong（accent-text 的是 accent-text-strong）。
export const strongOf = (role) => (role === 'accent-text' ? 'accent-text-strong' : ['success', 'warning', 'danger', 'info'].includes(role) ? `${role}-strong` : null)
export const strongBase = (role) => (role === 'accent-text-strong' ? 'accent-text' : /^(success|warning|danger|info)-strong$/.test(role) ? role.slice(0, -'-strong'.length) : null)
function strongHex(plain, mode, r) {
  const hex = r.themes[mode][THEME_KEY[plain]]
  const ramp = r.ramps[FAMILY_OF[plain]]
  const i = near(ramp, hex)
  return ramp[STEPS[Math.min(STEPS.length - 1, Math.max(0, i + (mode === 'light' ? 1 : -1)))]]
}

const near = (ramp, hex) => {
  const exact = STEPS.findIndex((s) => ramp[s] === hex)
  if (exact >= 0) return exact
  const L = hexToOklch(hex).L
  return STEPS.reduce((best, s, i) => (Math.abs(hexToOklch(ramp[s]).L - L) < Math.abs(hexToOklch(ramp[STEPS[best]]).L - L) ? i : best), 0)
}

/** 色阶上相邻的一档：up = 亮一档（序号 -1），down = 暗一档（序号 +1），夹在两端 */
const stepIndex = (i, dir) => Math.min(STEPS.length - 1, Math.max(0, i + (dir === 'up' ? -1 : 1)))

/**
 * 有色阶的角色在某个主题里亮 / 暗一档的颜色，走到头就夹住（不翻方向）。
 * 状态动作的方向在亮暗两套里可以不同（Semi：亮色悬停「暗一档」、暗色「亮一档」），所以 --color-<角色>-up|down 只会在用到它的主题里产出；
 * 另一个主题里也要有同名令牌时，用它按同一方向取该主题色阶上的相邻一档。
 */
export function stepHex(role, dir, mode, r) {
  const ramp = r.ramps[FAMILY_OF[role]]
  return ramp[STEPS[stepIndex(near(ramp, roleHex(role, mode, r)), dir)]]
}

/**
 * 状态动作 up / down 落到颜色上。slot 是 fill / border / text。
 *  - 有色阶的角色：该色阶亮一档（up）/ 暗一档（down），产出 --color-<角色>-up|down 变量
 *  - 中性角色：沿「强调程度」递增的角色链走一格；亮色里变暗 = 强调更多，暗色里变亮 = 强调更多
 * 中性角色走到头（已经是最浅 / 最深）时返回 null：这个动作没有效果，调用方按「无变化」处理；
 * 有色阶的角色走到头时改走相反方向（返回值带 flipped: true），因为主色可以是近黑 / 近白，状态仍要看得出来
 */
export function shiftRole(role, dir, slot, mode, r) {
  const family = FAMILY_OF[role]
  if (family) {
    const ramp = r.ramps[family]
    const i = near(ramp, roleHex(role, mode, r))
    const at = (d) => stepIndex(i, d)
    // 色阶走到头（近黑的主色再「暗一档」没有了）：状态必须看得出来，改走相反方向一档，并告诉调用方
    const flipped = at(dir) === i
    const eff = flipped ? (dir === 'up' ? 'down' : 'up') : dir
    const j = at(eff)
    if (j === i) return null
    return { role, dir: eff, flipped, hex: ramp[STEPS[j]], css: `var(--color-${role}-${eff})`, extra: { [`--color-${role}-${eff}`]: ramp[STEPS[j]] } }
  }
  const chain = NEUTRAL_CHAINS[slot]
  const at = chain?.indexOf(role) ?? -1
  if (at < 0) return null
  const emphasis = mode === 'light' ? (dir === 'down' ? 1 : -1) : (dir === 'up' ? 1 : -1)
  const to = chain[Math.min(chain.length - 1, Math.max(0, at + emphasis))]
  return to === role ? null : { role: to, hex: roleHex(to, mode, r), css: roleCss(to), extra: {} }
}

/** 基础角色 + 状态动作 → { role?, hex, css, extra } ；动作为 null / 无效果时就是基础角色本身 */
export function resolveColor(base, move, slot, mode, r) {
  const keep = { role: base, hex: roleHex(base, mode, r), css: roleCss(base), extra: {} }
  if (!move) return keep
  if (move === 'up' || move === 'down') return shiftRole(base, move, slot, mode, r) || keep
  if (move.startsWith('role:')) { const to = move.slice(5); return { role: to, hex: roleHex(to, mode, r), css: roleCss(to), extra: {} } }
  return keep
}

/** 文字落在哪个底色上算对比度：透明填充取卡片表面 */
export const backdropHex = (fillHex, mode, r) => fillHex || r.themes[mode].surface1

export const textContrast = (textHex, fillHex, mode, r) => contrast(textHex, backdropHex(fillHex, mode, r))

/** 焦点环颜色：alpha ≥ 0.98 用实色，否则按比例混合透明 */
export const ringCss = (alpha) => (alpha >= 0.98 ? 'var(--color-focus-ring)' : `color-mix(in srgb, var(--color-focus-ring) ${Math.round(alpha * 100)}%, transparent)`)

/** 两个颜色的 OKLCH 明度差（绝对值），状态是否「肉眼可辨」用 */
export const lightnessGap = (a, b) => (a && b ? Math.abs(hexToOklch(a).L - hexToOklch(b).L) : 0)

// ───── 语义色填充上的文字色 ─────
// derive 只给强调色算了 on-accent；预设里的危险 / 成功 / 警告 / 信息填充（实心按钮）也需要一个对比度够的文字色。
// 引擎在内部用 on-<色系> 角色表示它，和 derive 对按钮填充的取法一致：白字够用就白字，否则深色字，都不够取对比度高的。
const SEMANTIC_FAMILIES = ['success', 'warning', 'danger', 'info']
// 中性的实心填充（text-3 / border-strong：Ant Design Mobile 的默认标签是 #666 底白字）同理：暗色里这两个角色是浅灰，白字只有 2.6:1，要按亮暗各取白字或深字。
const NEUTRAL_SOLID = { 'text-3': 'text3', 'border-strong': 'borderStrong' }
/** on-<填充> 角色 → 它压在 r.themes[mode] 的哪个字段上（on-success → success；on-text-3 → text3） */
export const onFamily = (role) => { const m = /^on-(success|warning|danger|info|text-3|border-strong)$/.exec(role); return m ? (NEUTRAL_SOLID[m[1]] ?? m[1]) : null }
export const isSolidSemantic = (role) => SEMANTIC_FAMILIES.includes(role)
export const isSolidNeutral = (role) => Object.hasOwn(NEUTRAL_SOLID, role)
export function onHex(fillHex, mode, r) {
  const white = '#ffffff'; const ink = r.ramps.neutral[950]
  if (contrast(white, fillHex) >= 4.5) return white
  if (contrast(ink, fillHex) >= 4.5) return ink
  return contrast(white, fillHex) >= contrast(ink, fillHex) ? white : ink
}
