// 游戏 · 打击感单元（键 = impact-feel）：三种分量的演示、震屏，和「怎么做」的活画面。
// 停几帧、震几像素、退多快都按真实时间放，不放慢：调出来是什么手感，看到的就是什么。
import { C, SPIKES, arm, at, flash, impact, mv, pawn, scene, shake, shape, text, versus, pill, fit, type Demo, type Frame, type Kit } from './kit.ts'
import { clamp, set, smooth } from './gameCombatLab.ts'
import type { Lab } from './lab.ts'

const FPS = 60
/** 击退每帧剩下的速度 */
const DRAG = 0.85
/** 初速 v（像素 / 秒）推出去 u 秒后走了多远 */
export const pushed = (v: number, u: number): number => (v / FPS) * (1 - DRAG ** (Math.max(0, u) * FPS)) / (1 - DRAG)

// ── 样式：同一刀的三种分量 ──
interface Blow { wind: number; stop: number; shake: number; speed: number; size: number }
const BLOW: Record<string, Blow> = {
  light: { wind: 0.18, stop: 3, shake: 1, speed: 100, size: 0.6 },
  medium: { wind: 0.32, stop: 5, shake: 3, speed: 300, size: 0.95 },
  heavy: { wind: 0.6, stop: 9, shake: 7, speed: 500, size: 1.4 }
}
const strike = (k: Kit, b: Blow, h: number, x: number, dist: number, s = 1.3): string => {
  const go = h + b.stop / FPS, far = pushed(b.speed, 9)
  const swing: Frame[] = [[0, -30], [h - b.wind, -30], [h - 0.08, -118, 'io'], [h, 6, 'in'], [go, 6], [go + 0.16, 52, 'out'], [3, 52], [3.6, -30, 'io']]
  return shake([h], scene(k) + at(x, 162, pawn(k) + arm(k, swing), s) + at(x + dist, 162, mv('translate', [[go, '0 0'], [go + 0.35, `${(far / s).toFixed(1)} 0`, 'out'], [3, `${(far / s).toFixed(1)} 0`], [3.6, '0 0', 'io']], pawn(k, 'foe', flash([h], 2 / FPS, 0.05))), s) + impact(k, x + dist - 12, 122, h, b.size), b.shake)
}
const single = (k: Kit, type: string): string => strike(k, BLOW[type], 1.2, 112, 72) + pill(160, 20, k.L(`${type}F`), fit(k.L(`${type}F`)) + 6, C.hi)
export const FEEL: Record<string, Demo> = {
  'feel-light': { key: 1.24, draw: (k) => single(k, 'light') },
  'feel-medium': { key: 1.26, draw: (k) => single(k, 'medium') },
  'feel-heavy': { key: 1.3, draw: (k) => single(k, 'heavy') },
  'screen-shake': { key: 1.25, draw: (k) => versus(k, '', strike(k, { ...BLOW.light, shake: 1.5 }, 1.2, 36, 62, 1.1), strike(k, { ...BLOW.heavy, speed: 200 }, 1.2, 36, 62, 1.1), k.L('light'), k.L('heavy')) }
}

// ── 活画面：每 2.6 秒砍一刀 ──
const CYCLE = 2.6, HIT = 0.9, X0 = 186, S = 1.35
/** 受击方的时钟：命中后停住 stop 帧再走 */
export const held = (t: number, stop: number): number => (t < HIT ? t : Math.max(HIT, t - stop / FPS))
const swingAt = (g: number, wind: number): number => {
  if (g < HIT) return g < HIT - 0.08 ? -30 - 88 * smooth((g - HIT + wind) / (wind - 0.08)) : -118 + 124 * clamp((g - HIT + 0.08) / 0.08) ** 2
  return 6 + 30 * smooth((g - HIT) / 0.16) - 66 * smooth((g - 1.7) / 0.5)
}
/** 震屏：轻的 0.1 秒收住，重的 0.25 秒 */
export const shakeAt = (t: number, px: number): [number, number] => {
  const u = t - HIT, left = u < 0 ? 0 : clamp(1 - u / (px > 3 ? 0.25 : 0.1))
  return [px * left * Math.cos(u * 95), px * left * 0.6 * Math.sin(u * 120)]
}
/** 时间条：一格一帧，从命中前 5 帧画到命中后 25 帧 */
const TX = 40, CELL = 8, BEFORE = 5, CELLS = 30
export const feelLab: Lab = {
  look: () => '',
  svg: (k) => `<g data-n="world">${scene(k, 126)}<g data-n="hero">${pawn(k)}<g transform="translate(7 -20)"><g data-n="arm">${arm(k, [[0, 0]]).replace('translate(7 -20)', 'translate(0 0)')}</g></g></g>`
    + `<g data-n="foe">${pawn(k, 'foe')}<g data-n="white">${shape('fill="#fff"')}</g></g><g data-n="boom" transform="translate(170 98)"><circle r="26" fill="url(#${k.p}hit)"/>${SPIKES(14, 24, 31)}</g>`
    + Array.from({ length: 9 }, (_, i) => `<circle data-n="p${i}" r="${1.6 + (i % 3) * 0.7}" fill="${i % 3 ? '#fff' : C.focus}"/>`).join('') + '</g>'
    + `<rect x="${TX - 6}" y="164" width="${CELL * CELLS + 12}" height="30" rx="9" fill="#0b0c0f" fill-opacity=".82"/>` + Array.from({ length: CELLS }, (_, i) => `<rect x="${TX + i * CELL + 0.7}" y="169" width="${CELL - 1.4}" height="8" rx="1.6" fill="${C.line}"/>`).join('')
    + `<clipPath id="${k.p}gap"><rect data-n="gap" x="${TX + BEFORE * CELL}" y="169" height="8"/></clipPath><g clip-path="url(#${k.p}gap)">${Array.from({ length: CELLS }, (_, i) => `<rect x="${TX + i * CELL + 0.7}" y="169" width="${CELL - 1.4}" height="8" rx="1.6" fill="${C.focus}"/>`).join('')}</g>`
    + text(160, 189, k.L('oneFrame'), { size: 8.5 }) + `<path data-n="head" d="M0 166V180" stroke="#fff" stroke-width="2" stroke-linecap="round"/>`,
  target: (s) => [Number(s.stop)],
  frame: (node, [shown], s, time) => {
    const t = time % CYCLE, stop = Number(s.stop), u = t - HIT, f = held(t, stop), a = s.who === 'both' ? f : t
    const wind = BLOW[String(s.type)].wind, lean = s.type === 'heavy' ? 12 : 6, [dx, dy] = shakeAt(t, Number(s.shake))
    const home = 1 - smooth((f - 1.8) / 0.5), away = pushed(Number(s.knock), f - HIT) * home
    set(node, 'world', { transform: `translate(${dx} ${dy})` })
    set(node, 'arm', { transform: `rotate(${swingAt(a, wind)})` })
    set(node, 'hero', { transform: `translate(112 142) scale(${S}) rotate(${lean * (smooth((a - HIT + 0.1) / 0.1) * 1.5 - smooth((a - HIT + wind) / wind) * 0.5) * (1 - smooth((a - 1.7) / 0.5))})` })
    set(node, 'foe', { transform: `translate(${X0 + away} 142) scale(${S}) rotate(${u < 0 ? 0 : (6 + Number(s.knock) / 60) * (1 - smooth((f - HIT - 0.1) / 0.5))})` })
    set(node, 'white', { opacity: s.mark !== 'none' && u >= 0 && u < 2 / FPS ? 1 : 0 })
    set(node, 'boom', { opacity: s.mark === 'spark' && u >= 0 ? clamp(1 - (f - HIT) / 0.2) : 0 })
    for (let i = 0; i < 9; i++) {
      const turn = ((-45 + i * 11.25) * Math.PI) / 180, p = clamp(u / 0.35), r = (26 + (i % 4) * 9) * (1 - (1 - p) ** 2)
      set(node, `p${i}`, { cx: 174 + r * Math.cos(turn), cy: 98 + r * Math.sin(turn), opacity: s.mark === 'spark' && u >= 0 ? 1 - p : 0 })
    }
    set(node, 'gap', { width: shown * CELL })
    set(node, 'head', { transform: `translate(${TX + CELL * Math.max(0, Math.min(CELLS, BEFORE + u * FPS))} 0)` })
  }
}
