// 血条、准星、技能栏「怎么做」的活画面。零件用 kit.ts / gameCombat.ts 现成的；每帧只改位置、长度和透明度。
import { C, ICON, SPIKES, at, pawn, scene, slot, text, type Kit } from './kit.ts'
import { ALERT, HEART } from './gameCombat.ts'
import { contrast, grey } from './gameMinimapLab.ts'
import type { Lab } from './lab.ts'

export type Get = (id: string) => SVGElement | null
export const set = (node: Get, id: string, o: Record<string, string | number>): void => { const n = node(id); if (n) for (const [a, v] of Object.entries(o)) n.setAttribute(a, String(v)) }
export const clamp = (v: number): number => Math.max(0, Math.min(1, v))
/** 某一刻发生、d 秒内退掉的东西：1 → 0 */
const fade = (t: number, at0: number, d: number): number => (t < at0 ? 0 : clamp(1 - (t - at0) / d))

// ── 血条：每 1.8 秒挨一下，掉到见底，再回满 ──
const LOOP = 10, HEAL = 8.4
const BLOWS: [t: number, from: number, to: number][] = [[1, 100, 78], [2.8, 78, 56], [4.6, 56, 34], [6.4, 34, 9]]
const HOLD = 0.12
/** 血量和缓冲条；buffer = 缓冲条多久追平 */
export function healthAt(time: number, buffer: number): { hp: number; ghost: number; blow: number } {
  const t = time % LOOP, last = BLOWS.filter((b) => b[0] <= t).pop()
  if (!last) return { hp: 100, ghost: 100, blow: 0 }
  const heal = clamp((t - HEAL) / 0.6), hp = last[1] + (last[2] - last[1]) * clamp((t - last[0]) / 0.08)
  const late = buffer ? clamp((t - last[0] - HOLD) / buffer) : 1
  return { hp: hp + (100 - hp) * heal, ghost: Math.max(hp + (100 - hp) * heal, last[1] + (last[2] - last[1]) * late), blow: fade(t, last[0], 0.35) }
}
const cells = (style: string): string => (style === 'plain' ? '<rect width="200" height="16" rx="8"/>'
  : [0, 1, 2, 3, 4].map((i) => (style === 'cells' ? `<rect x="${i * 40.6}" width="37.6" height="16" rx="3"/>` : `<path transform="translate(${20 + i * 40} 8) scale(1.6)" d="${HEART}"/>`)).join(''))
export const healthLab: Lab = {
  measure: { base: (v) => Math.min(contrast(C.red, grey(v)), contrast(C.green, grey(v))) },
  look: (s) => `${s.style}|${s.num}|${s.warn}`,
  svg: (k, look) => {
    const [style, num, warn] = look.split('|'), c = cells(style)
    return scene(k, 112) + `<g data-n="hero">${at(118, 124, pawn(k), 1.1)}</g><g data-n="foe">${pawn(k, 'foe')}</g><g data-n="hit"><circle r="24" fill="url(#${k.p}hit)"/>${SPIKES(13, 24, 30)}</g>`
      + `<clipPath id="${k.p}ghost"><rect data-n="ghost" y="-12" height="40"/></clipPath><clipPath id="${k.p}hp"><rect data-n="hp" y="-12" height="40"/></clipPath>`
      + at(60, 154, `${style === 'plain' ? '<rect x="-3" y="-3" width="206" height="22" rx="11" fill="#0b0c0f"/>' : `<g stroke="#0b0c0f" stroke-width="${style === 'cells' ? 5 : 3}" stroke-linejoin="round">${c}</g>`}<g data-n="track">${c}</g><g clip-path="url(#${k.p}ghost)" fill="#f4dccb">${c}</g><g data-n="fill" clip-path="url(#${k.p}hp)">${c}</g>`
        + `<g data-n="line"><path d="M0 -8V24" stroke="${C.focus}" stroke-width="2" stroke-linecap="round"/></g>`)
      + (num === 'on' ? `<text data-n="num" x="272" y="167" font-size="14" font-weight="700" fill="${C.hi}"></text>` : '')
      + (warn === 'color' ? '' : `<g data-n="alert">${ALERT}</g>`)
  },
  target: () => [],
  frame: (node, _geo, s, t) => {
    const { hp, ghost, blow } = healthAt(t, Number(s.ghost)), low = hp <= Number(s.low), beat = 0.5 + 0.5 * Math.cos(t * 7)
    set(node, 'hero', { transform: `translate(${-5 * blow} 0)` })
    set(node, 'foe', { transform: `translate(${206 - 42 * blow} 124) scale(1.1)` })
    set(node, 'hit', { transform: `translate(136 96) scale(${1.1 - blow * 0.4})`, opacity: blow })
    set(node, 'track', { fill: grey(Number(s.base)) })
    set(node, 'hp', { width: hp * 2 })
    set(node, 'ghost', { width: ghost * 2 })
    set(node, 'fill', { fill: low ? C.red : C.green, opacity: low && s.warn === 'pulse' ? 0.5 + 0.5 * beat : 1 })
    set(node, 'line', { transform: `translate(${Number(s.low) * 2} 0)` })
    set(node, 'alert', { transform: `translate(36 162) scale(${s.warn === 'pulse' ? 1 + 0.12 * beat : 1})`, opacity: low ? 1 : 0 })
    const n = node('num')
    if (n) n.textContent = String(Math.round(hp))
  }
}

// ── 准星：左边敌人站在暗处、右边敌人站在亮墙前，镜头来回看，各打三枪 ──
const VIEW = 8
const SHOTS = [1.3, 1.6, 1.9, 5.3, 5.6, 5.9]
/** 远处敌人的身宽，准星大小按它的倍数算 */
const BODY = 21
export const smooth = (v: number): number => { const x = clamp(v); return x * x * (3 - 2 * x) }
/** 镜头看着哪；on = 正压在敌人身上 */
export function aimAt(time: number): { x: number; on: boolean; kick: number; spread: number } {
  const t = time % VIEW, x = 340 * (smooth((t - 3) / 1.2) - smooth((t - 7) / 1))
  return { x: x + 2 * Math.sin(t * Math.PI / 2), on: Math.min(Math.abs(x), Math.abs(x - 340)) < 5, kick: Math.max(...SHOTS.map((a) => fade(t, a, 0.14))), spread: Math.min(1.4, SHOTS.reduce((n, a) => n + 0.6 * fade(t, a, 0.7), 0)) }
}
/** 准星的线条；r = 半宽，open = 张开多少 */
const reticle = (style: string, r: number, open: number): string => {
  if (style === 'dot') return `M0 0h.01`
  if (style === 'circle') { const q = r + open * 6; return `M${-q} 0a${q} ${q} 0 1 0 ${2 * q} 0a${q} ${q} 0 1 0 ${-2 * q} 0M0 0h.01` }
  const a = r * 0.35 + open * 6, b = r + open * 6
  return `M${-b} 0H${-a}M${a} 0H${b}M0 ${a}V${b}${style === 'tee' ? '' : `M0 ${-b}V${-a}`}`
}
export const DARK = '#23272f'
export const BRIGHT = '#e6eaf2'
export const INK: Record<string, string> = { green: C.green, yellow: C.focus, white: C.hi }
export const crosshairLab: Lab = {
  look: (s) => `${s.outline}`,
  svg: (k, look) => `<g data-n="world"><rect x="-500" y="-60" width="1500" height="200" fill="${DARK}"/><path d="M-500 20H190M-500 60H190M-120 -60V140M-60 -60V140M80 -60V140M130 -60V140" stroke="#fff" stroke-opacity=".05" stroke-width="2"/><rect x="190" y="-60" width="320" height="200" fill="${BRIGHT}"/><rect x="-500" y="130" width="1500" height="160" fill="#3a3f49"/><path d="M-500 130H1000" stroke="#606877"/>${at(0, 137, pawn(k, 'foe'), 0.8)}${at(340, 137, pawn(k, 'foe'), 0.8)}</g>`
    + `<g data-n="gun"><path d="M206 147L219 137L300 214H232Z" fill="#15171c"/><path d="M206 147L219 137L300 214H280Z" fill="#474d58"/><path d="M206 147L219 137L222 140L210 151Z" fill="#8f96a4"/><circle data-n="flash" cx="211" cy="140" r="15" fill="url(#${k.p}hit)"/></g>`
    + `<g transform="translate(160 108)" fill="none" stroke-linecap="round">${look === 'on' ? `<path data-n="edge" stroke="#0e0f12"/>` : ''}<path data-n="cross"/><path data-n="hit" d="M-13 -13L-6 -6M13 -13L6 -6M-13 13L-6 6M13 13L6 6" stroke="${C.hi}" stroke-width="2.6"/></g>`,
  target: (s) => [Number(s.size)],
  frame: (node, [size], s, t) => {
    const a = aimAt(t), r = (size * BODY) / 2, d = reticle(String(s.style), r, s.move === 'dynamic' ? a.spread : 0), w = s.style === 'dot' ? Math.max(1.5, 2 * r) : 2
    set(node, 'world', { transform: `translate(${160 - a.x} ${a.kick * 2.5})` })
    set(node, 'gun', { transform: `translate(${a.kick * 3} ${a.kick * 5})` })
    set(node, 'flash', { opacity: a.kick })
    set(node, 'cross', { d, 'stroke-width': w, stroke: s.aim === 'on' && a.on ? C.red : INK[s.color] })
    set(node, 'edge', { d, 'stroke-width': w + 2.6 })
    set(node, 'hit', { opacity: s.hit === 'on' ? Math.min(1, a.kick * 2) : 0 })
  }
}

// ── 技能栏：画面是屏幕底部的放大图，1 单位 = 1080p 上的 2 像素 ──
const PX = 2
const ROUND = 9
const ICONS = [ICON.bolt, ICON.flame, ICON.shield, ICON.star, ICON.boot, ICON.drop, ICON.star, ICON.shield]
const KEYS: Record<string, string[]> = { keys: ['1', '2', '3', '4', '5', '6', '7', '8'], pad: ['Y', 'B', 'A', 'X', '↑', '→', '↓', '←'], touch: [] }
/** 第几格、第几秒按下、冷却多久。第 4 格是蓝不够用不了的 */
const CASTS = [[0, 0.5, 3], [1, 1.8, 4.5], [2, 3.6, 4], [0, 5.2, 3]]
const DRY = 3
/** 每格的位置和大小：[x, y, 边长] × 8，再加左摇杆的显隐 */
export function slotsAt(input: string, n: number, group: boolean): number[] {
  const out: number[] = [], minor = (i: number): boolean => group && i >= n / 2
  const put = (x: number, y: number, s: number): void => void out.push(x, y, s)
  if (input === 'keys') {
    const size = (i: number): number => (minor(i) ? 23 : 30), gap = (i: number): number => (group && i === n / 2 ? 16 : 4)
    let x = 160 - Array.from({ length: n }, (_, i) => size(i) + (i ? gap(i) : 0)).reduce((a, b) => a + b) / 2
    for (let i = 0; i < n; i++) { if (i) x += gap(i); put(x + size(i) / 2, 180 - size(i) / 2, size(i)); x += size(i) }
  } else if (input === 'pad') {
    for (let i = 0; i < n; i++) { const [dx, dy] = [[0, -1], [1, 0], [0, 1], [-1, 0]][i % 4], cx = n === 4 ? 160 : i < 4 ? 226 : 94; put(cx + dx * 28, 147 + dy * 28, minor(i) ? 20 : 26) }
  } else {
    put(286, 166, 40)
    const inner = 3, outer = n - 4
    for (let i = 1; i < n; i++) { const far = i > inner, a = ((far ? 180 + (90 / Math.max(1, outer - 1)) * (i - 4) : 180 + 45 * (i - 1)) * Math.PI) / 180, d = far ? 92 : 52; put(286 + d * Math.cos(a), 166 + d * Math.sin(a), minor(i) ? 22 : 28) }
  }
  while (out.length < 24) put(out[out.length - 3], out[out.length - 2], 0)
  return [...out, input === 'touch' ? 1 : 0]
}
/** 这一格还剩几秒、占整个冷却的几成、刚按下 / 刚转好的亮度 */
export function cooldownAt(i: number, time: number): { left: number; part: number; press: number; ready: number } {
  const t = time % ROUND, c = CASTS.filter(([n, a]) => n === i && a <= t).pop()
  if (!c) return { left: 0, part: 0, press: 0, ready: 0 }
  const left = Math.max(0, c[1] + c[2] - t)
  return { left, part: left / c[2], press: fade(t, c[1], 0.2), ready: fade(t, c[1] + c[2], 0.4) }
}
export const hotbarLab: Lab = {
  look: (s) => `${s.input}|${s.off}`,
  svg: (k: Kit, look) => {
    const [input, off] = look.split('|')
    return scene(k, 84) + at(104, 94, pawn(k), 0.95) + at(186, 94, pawn(k, 'foe'), 0.95) + `<g data-n="shot">${at(0, 0, ICON.flame, 0.7)}</g><g data-n="boom"><circle r="22" fill="url(#${k.p}hit)"/>${SPIKES(12, 22, 27)}</g>`
      + `<g data-n="joy"><circle cx="52" cy="152" r="32" fill="#fff" fill-opacity=".08" stroke="#fff" stroke-opacity=".3" stroke-width="1.6"/><circle cx="52" cy="152" r="13" fill="#fff" fill-opacity=".45"/></g>`
      + `<clipPath id="${k.p}cell"><rect x="-20" y="-20" width="40" height="40" rx="9.6"/></clipPath>`
      + ICONS.map((ic, i) => `<g data-n="s${i}">${slot(k, -20, -20, 40, ic)}`
        + (i < DRY ? `<g clip-path="url(#${k.p}cell)"><rect data-n="dim${i}" x="-20" y="-20" width="40" height="40" fill="#08090b"/><circle data-n="cd${i}" r="15" transform="rotate(-90) scale(1 -1)" pathLength="1" fill="none" stroke="#08090b" stroke-opacity=".78" stroke-width="30" stroke-dasharray="1 1"/></g><rect data-n="glow${i}" x="-20" y="-20" width="40" height="40" rx="9.6" fill="none" stroke="${C.hi}" stroke-width="3"/>` : '')
        + (i === DRY ? `<g data-n="dry"><rect x="-20" y="-20" width="40" height="40" rx="9.6" fill="${off === 'tint' ? C.red : '#08090b'}" fill-opacity="${off === 'tint' ? 0.5 : 0.72}"/>${off === 'tint' ? '' : `${at(0, 0, ICON.drop.replace(C.mid, C.blue), 0.9)}<path d="M-12 12L12 -12" stroke="${C.hi}" stroke-width="3" stroke-linecap="round"/>`}</g>` : '')
        + '</g>').join('')
      + (KEYS[input] ?? []).map((s, i) => `<g data-n="k${i}" stroke="${C.bg}" stroke-width="3" paint-order="stroke" stroke-linejoin="round">${text(0, 0, s, { w: 700, c: C.hi, a: 'end' })}</g>`).join('')
      + [0, 1, 2].map((i) => `<text data-n="t${i}" text-anchor="middle" font-weight="700" fill="#fff" stroke="${C.bg}" stroke-width="3" paint-order="stroke" stroke-linejoin="round"></text>`).join('')
  },
  target: (s) => slotsAt(String(s.input), Number(s.count), s.group === 'on'),
  frame: (node, geo, s, t) => {
    const local = t % ROUND, em = Number(s.font) / PX, fire = CASTS.reduce((n, [, a]) => Math.max(n, fade(local, a, 0.3)), 0), boom = CASTS.reduce((n, [, a]) => Math.max(n, fade(local, a + 0.3, 0.35)), 0)
    set(node, 'shot', { transform: `translate(${190 - 72 * fire} 70)`, opacity: fire > 0 ? 1 : 0 })
    set(node, 'boom', { transform: `translate(184 70) scale(${1.1 - boom * 0.4})`, opacity: boom })
    set(node, 'joy', { opacity: geo[24] })
    for (let i = 0; i < 8; i++) {
      const [x, y, size] = geo.slice(i * 3, i * 3 + 3), c = cooldownAt(i, t)
      set(node, `s${i}`, { transform: `translate(${x} ${y}) scale(${(size / 40) * (1 - 0.12 * c.press)})`, opacity: clamp(size / 12) })
      set(node, `k${i}`, { transform: `translate(${x + size / 2 - 1} ${y + size / 2 - 1.5}) scale(${em / 10})`, opacity: clamp((size - 12) / 8) * (i < DRY && c.left > 0 && s.cd === 'number' ? 0 : 1) })
      if (i >= DRY) continue
      set(node, `dim${i}`, { opacity: c.left > 0 && s.cd === 'dim' ? 0.62 : 0 })
      set(node, `cd${i}`, { 'stroke-dashoffset': 1 - c.part, opacity: c.left > 0 && s.cd !== 'dim' ? 1 : 0 })
      set(node, `glow${i}`, { opacity: c.ready })
      const n = node(`t${i}`)
      if (n) { n.textContent = c.left > 0 && s.cd === 'number' ? String(Math.ceil(c.left)) : ''; set(node, `t${i}`, { x, y: y + em * 0.35, 'font-size': em }) }
    }
    set(node, 'dry', { opacity: local > 2 && local < 7.4 ? 1 : 0 })
  }
}
