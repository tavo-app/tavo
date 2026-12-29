// 小地图「怎么做」的活画面：同一座城画两遍，大的是主画面，小的是小地图；玩家绕着街区一直走，小地图跟着变。
// 棋子、箭头、敌我图标都用现成零件；新写的只有城和每一帧的位置（gameMinimap.ts 的城只够 4 秒循环，走不了一圈）。
import { C, H, W, at, pawn, text } from './kit.ts'
import { PARTS } from './gameMinimap.ts'
import type { Lab } from './lab.ts'

const ROADS = [[-200, 90, 1000, 30], [-200, 310, 1000, 30], [80, -200, 30, 900], [480, -200, 30, 900], [280, 90, 30, 250]]
const HOUSES = [[130, 140, 60, 60], [210, 140, 50, 90], [130, 230, 60, 60], [330, 140, 120, 50], [330, 220, 60, 70], [410, 220, 50, 70], [-20, 140, 70, 60], [-30, 230, 80, 60], [530, 140, 80, 90], [530, 250, 60, 45], [130, 0, 110, 70], [290, 10, 150, 60], [130, 360, 80, 70], [250, 360, 130, 60], [400, 360, 60, 60], [530, 360, 70, 80], [530, 0, 90, 65], [-30, 0, 80, 65], [-30, 360, 80, 70]]
const rects = (list: number[][], fill: string, rx = 0): string => list.map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"/>`).join('')
const town = (bg: string, road: string, house: string): string => `<rect x="-400" y="-400" width="1500" height="1300" fill="${bg}"/>${rects(ROADS, road)}${rects(HOUSES, house, 5)}`

/** 冷灰，l = 明度 0–1 */
export const grey = (l: number): string => {
  const a = 0.08 * Math.min(l, 1 - l)
  const ch = (n: number): string => { const k = (n + 220 / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0') }
  return `#${ch(0)}${ch(8)}${ch(4)}`
}
const lum = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export const contrast = (a: string, b: string): number => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }
const tones = (base: number): [string, string, string] => [grey(base), grey(base + 0.08), grey(base + 0.05)]
/** 敌我图标压在底、路、房子上，最低的那一个对比度 */
const worst = (base: number): number => Math.min(...tones(base).flatMap((bg) => [C.red, C.green].map((c) => contrast(c, bg))))

/** 玩家绕一圈的路线：四段直路，转角前后各 16 单位匀着转过去 */
const LEGS = [[400, 0], [220, 90], [400, 180], [220, 270]]
export function walkAt(t: number): { x: number; y: number; a: number } {
  let d = ((t * 40) % 1240 + 1240) % 1240, i = 0
  while (d >= LEGS[i][0]) { d -= LEGS[i][0]; i++ }
  const left = LEGS[i][0] - d
  const [x, y] = [[95 + d, 105], [495, 105 + d], [495 - d, 325], [95, 325 - d]][i]
  return { x, y, a: LEGS[i][1] + (left < 16 ? 45 * (1 - left / 16) : 0) - (d < 16 ? 45 * (1 - d / 16) : 0) }
}
const WHO = ['mate', 'foe', 'foe', 'foe', 'flag'] as const
const others = (t: number): [number, number][] => { const m = walkAt(t - 0.9); return [[m.x, m.y], [295, 215 + 60 * Math.sin(t * 0.7)], [390 + 70 * Math.sin(t * 0.5), 105], [200 + 60 * Math.sin(t * 0.6), 325], [570, 325]] }

const ZOOM = 0.7
const CORNER: Record<string, [number, number]> = { tl: [0, 0], tr: [1, 0], bl: [0, 1], br: [1, 1] }
const EDGE = 12
/** 小地图半径对应世界里多远 */
const REACH = 150

export const minimapLab: Lab = {
  measure: { base: worst },
  look: (s) => `${s.shape}|${s.base}`,
  svg: (k, look) => {
    const [shape, base] = look.split('|'), [bg, road, house] = tones(Number(base))
    const icon = (w: (typeof WHO)[number]): string => (w === 'foe' && shape === 'color' ? PARTS.mate.replace(C.green, C.red) : PARTS[w])
    const chip = (c: string): string => `<circle cy="-58" r="5" fill="${c}"/>`
    return `<g data-n="world">${town('#1a1d22', '#2b2f36', '#3a3f49')}${WHO.map((w, i) => (w === 'flag' ? '' : `<g data-n="p${i}">${at(0, 0, pawn(k, w === 'foe' ? 'foe' : 'hero', w === 'mate' ? chip(C.green) : ''), 0.55)}</g>`)).join('')}</g>`
      + at(W / 2, H / 2, pawn(k), 0.4)
      + `<g data-n="mini"><clipPath id="${k.p}lab"><circle r="100"/></clipPath><circle r="104" fill="#0b0c0f" fill-opacity=".85"/><g clip-path="url(#${k.p}lab)"><g data-n="map">${town(bg, road, house)}</g></g><circle r="100" fill="none" stroke="#fff" stroke-opacity=".34" stroke-width="1.6" vector-effect="non-scaling-stroke"/></g>`
      + WHO.map((w, i) => `<g data-n="i${i}">${icon(w)}</g>`).join('') + `<g data-n="me">${PARTS.arrow}</g>`
      + `<g data-n="north"><circle r="10" fill="${C.fill}" stroke="${C.bg}" stroke-width="2"/>${text(0, 3.6, k.L('north'), { size: 10, w: 700, c: C.hi })}</g>`
  },
  target: (s) => {
    const r = Math.sqrt((Number(s.size) / 100) * W * H / Math.PI), [x, y] = CORNER[s.pos]
    return [x ? W - EDGE - r : EDGE + r, y ? H - EDGE - r : EDGE + r, r, s.rot === 'rotate' ? 1 : 0]
  },
  frame: (node, [cx, cy, r, follow], s, t) => {
    const me = walkAt(t), list = others(t), deg = -(me.a + 90) * follow, a = (deg * Math.PI) / 180
    const put = (id: string, tf: string): void => node(id)?.setAttribute('transform', tf)
    put('world', `translate(${W / 2} ${H / 2}) scale(${ZOOM}) translate(${-me.x} ${-me.y})`)
    put('mini', `translate(${cx} ${cy}) scale(${r / 100})`)
    put('map', `rotate(${deg}) scale(${100 / REACH}) translate(${-me.x} ${-me.y})`)
    const size = Math.max(0.5, Math.min(1.1, r / 45)), rim = r - 5 * size
    list.forEach(([x, y], i) => {
      put(`p${i}`, `translate(${x} ${y})`)
      const dx = ((x - me.x) * r) / REACH, dy = ((y - me.y) * r) / REACH
      const px = dx * Math.cos(a) - dy * Math.sin(a), py = dx * Math.sin(a) + dy * Math.cos(a), far = Math.hypot(px, py), out = far > rim
      const f = out ? rim / far : 1
      put(`i${i}`, `translate(${cx + px * f} ${cy + py * f}) scale(${out ? size * 0.72 : size})`)
      node(`i${i}`)?.setAttribute('opacity', out && s.edge === 'hide' ? '0' : '1')
    })
    put('me', `translate(${cx} ${cy}) rotate(${me.a + 90 + deg}) scale(${size})`)
    const n = ((deg - 90) * Math.PI) / 180
    put('north', `translate(${cx + Math.cos(n) * r} ${cy + Math.sin(n) * r}) scale(${Math.max(0.5, size * 0.8)})`)
  }
}
