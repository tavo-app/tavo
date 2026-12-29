// 情绪 → 参数。输入：效价 v（-1..1）× 唤醒 a（0..1）× 强度 I（0..1）× 风格质感 × 风格档案。
// 规则优先级：档案禁令 > 类型禁令 > 情绪默认。情绪只改动效与氛围，不改文字颜色与对比度。
import { lerp, clamp01 } from './ease.mjs'
import { STYLES, TYPES, TRANSITIONS } from '../catalog.mjs'
import { PROFILES } from '../profiles.mjs'

// 场景唤醒度：全片基调 + 段落角色（能量曲线）调制；scene.arousal 显式覆盖
export function sceneArousal(project, scene, override) {
  if (typeof scene.arousal === 'number') return clamp01(scene.arousal)
  if (typeof override === 'number') return clamp01(override)   // 配乐段落给的唤醒度
  const role = TYPES[project.type]?.roles?.[scene.role]
  const base = project.look.mood.arousal
  return clamp01(role ? base + (role.arousal - 0.6) * 0.6 : base)
}

export function resolveParams(project, scene, { arousal } = {}) {
  const look = project.look, v = look.mood.valence, I = look.intensity
  const a = sceneArousal(project, scene, arousal)
  const style = STYLES[look.style] ?? STYLES.none
  const profile = look.profile ? PROFILES[look.profile] : null
  const ov = scene.motion?.override ?? {}

  let speedMul = lerp(1.6, 0.55, a) * (1 - 0.25 * I)
  if (ov.speed) speedMul /= Math.max(0.25, ov.speed)
  let overshoot = style.noBounce ? 0 : Math.max(0, v) * 0.18 * (0.5 + I)
  if (ov.overshoot !== undefined) overshoot *= ov.overshoot
  let anticipation = v < -0.2 ? 0 : 0.03 + 0.09 * a * I
  if (profile?.easing?.enterOvershoot) { const [lo, hi] = profile.easing.enterOvershoot; overshoot = Math.min(hi, Math.max(lo, overshoot)); anticipation = Math.max(anticipation, 0.06) }
  let stagger = lerp(0.08, 0.025, a) * (ov.stagger ?? 1)
  let distance = lerp(0.2, 1.2, a) * (0.6 + 0.8 * I) * (ov.distance ?? 1)
  const push = Math.max(profile?.require?.holdMotion ? 0.03 : 0, lerp(0.02, 0.06, a) * (0.7 + 0.6 * I))

  return {
    arousal: a, valence: v, intensity: I,
    speedMul, overshoot: Math.min(0.3, overshoot), anticipation: Math.min(0.15, anticipation),
    stagger, distance,
    unitDur: 0.6 * speedMul,
    transitionDur: 0.75 * speedMul,
    push,
    curve: v < -0.2 ? 'productive' : 'spring',
    tracking: style.tracking,
    grain: style.grain,
    tint: style.tint ?? (v > 0.4 ? '#ffd9a8' : v < -0.4 ? '#a8c8ff' : null),
    tintAmount: style.tint ? 0.06 : Math.abs(v) > 0.4 ? 0.03 : 0,
    stepped: style.stepped ?? 0,
    settleShake: !!profile?.easing?.settleShake,
    shakeAmp: 0.0025 * (0.5 + I)
  }
}

// 这一场实际用的转场：AI 写的 → 风格质感允许范围 → 档案禁令；novelty 档默认不用。被替换时回 reason。
export function effectiveTransition(project, scene) {
  const want = scene.transition ?? project.look.signature?.transition ?? 'camera-travel'
  const style = STYLES[project.look.style] ?? STYLES.none
  const profile = project.look.profile ? PROFILES[project.look.profile] : null
  if (profile?.bans?.transitions?.includes(want)) return { id: fallbackTransition(style, profile), replaced: want, reason: 'profile' }
  if (TRANSITIONS[want]?.tier === 'novelty') return { id: fallbackTransition(style, profile), replaced: want, reason: 'novelty' }
  if (style.transitions && !style.transitions.includes(want)) return { id: fallbackTransition(style, profile), replaced: want, reason: 'style' }
  return { id: want }
}
function fallbackTransition(style, profile) {
  const pool = style.transitions ?? ['camera-travel', 'whip', 'dissolve', 'block-wipe', 'cut']
  return pool.find((t) => !profile?.bans?.transitions?.includes(t) && TRANSITIONS[t]?.tier !== 'novelty') ?? 'camera-travel'
}

export function effectiveHold(project, scene) {
  const want = scene.motion?.hold ?? 'push'
  const profile = project.look.profile ? PROFILES[project.look.profile] : null
  if (profile?.bans?.holds?.includes(want)) return { id: 'push', replaced: want, reason: 'profile' }
  return { id: want }
}
