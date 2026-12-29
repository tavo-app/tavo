// 游戏 · 方向与目标指引单元（键 = waypoint）：样式、组成的演示，和「怎么做」的对错对照图。
import { C, H, W, at, board, focus, mv, op, pawn, scene, show, text, type Demo, type Frame, type Kit } from './kit.ts'
import { count, diamond } from './gameHud.ts'
import { bright, cap, field, pair } from './gameFeedback.ts'

/** 远处的目的地：一座塔 */
const tower = (x: number, y: number, s = 1): string => at(x, y, `<ellipse cy="1" rx="20" ry="4" fill="#000" opacity=".4"/><path d="M-13 0L-10 -50H10L13 0Z" fill="#5b6270"/><path d="M0 0V-50H10L13 0Z" fill="#474d58"/><path d="M-14 -50H14V-60H8V-55H3V-60H-3V-55H-8V-60H-14Z" fill="#6b7280"/><path d="M-4 0V-11a4 4 0 0 1 8 0V0Z" fill="#23262d"/>`, s)
const chest = (x: number, y: number, s = 1): string => at(x, y, `<ellipse cy="2" rx="22" ry="4" fill="#000" opacity=".45"/><path d="M-18 -14H18V0H-18Z" fill="#6b7280"/><path d="M-18 -14C-18 -26 18 -26 18 -14Z" fill="#8f96a4"/><path d="M-18 -14H18" stroke="#23262d" stroke-width="2"/><rect x="-4" y="-17" width="8" height="8" rx="2" fill="${C.hi}"/>`, s)
/** 场景左移，月亮别垫在图标和数字后面 */
const left = (k: Kit): string => at(-160, 0, scene(k, 128))
const BOB: Frame[] = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4].map((t, i): Frame => [t, i % 2 ? '0 -3' : '0 0', 'io'])
const walker = (k: Kit, x: number, y: number, s = 1.3): string => at(x, y, mv('translate', BOB, pawn(k)), s)
/** 图标 + 距离 */
const mark = (x: number, y: number, dist = '', s = 1, o = 1): string => at(x, y, `<g opacity="${o}">${diamond(s)}${dist ? text(0, 22, dist, { size: 11, w: 700, c: C.hi }) : ''}</g>`)
/** 朝上的小箭头，转角度用 */
const chev = (deg: number, c: string = C.focus): string => `<path transform="rotate(${deg})" d="M-6 3L0 -4L6 3" stroke="${c}" stroke-width="3.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
const edgeArrow = (x: number, y: number, deg: number): string => at(x, y, `<circle r="14" fill="#0b0c0f" fill-opacity=".78" stroke="${C.focus}" stroke-width="1.6"/>${chev(deg)}`)
/** 地上一串引路的点，近大远小，一个接一个亮过去 */
const trail = (pts: [number, number][]): string => pts.map(([x, y], i) => { const r = 7 - i * (4.6 / pts.length), t = i * 0.22; return at(x, y, `<ellipse rx="${r.toFixed(1)}" ry="${(r * 0.42).toFixed(1)}" fill="${C.focus}" opacity=".35"/>${op([[t, 0], [t + 0.2, 1, 'out'], [t + 0.9, 0, 'io'], [t + 2, 0], [t + 2.2, 1, 'out'], [Math.min(3.98, t + 2.8), 0, 'io']], `<ellipse rx="${r.toFixed(1)}" ry="${(r * 0.42).toFixed(1)}" fill="${C.focus}"/>`)}`) }).join('')
const beam = (k: Kit, x: number, y: number, w = 12): string => `<rect x="${x - w}" y="-20" width="${w * 2}" height="${y + 20}" fill="${C.focus}" opacity=".35" filter="url(#${k.p}soft)"/><rect x="${x - w / 4}" y="-20" width="${w / 2}" height="${y + 20}" fill="${C.focus}" opacity=".75"/>`
/** 两层楼：上层放目标，下层站人 */
const floors = (w: number): string => `<path d="M8 42H${w - 8}V176H8Z" fill="#23262d"/><path d="M8 106H${w - 8}V113H8ZM8 172H${w - 8}V179H8Z" fill="#5b6270"/><path d="M8 38H${w - 8}V44H8Z" fill="#6b7280"/>`

export const WAY: Record<string, Demo> = {
  'way-icon': { key: 1.5, draw: (k) => left(k) + tower(210, 130, 0.9) + at(210, 58, mv('translate', BOB, diamond(1.3)) + text(0, -16, '80m', { size: 13, w: 700, c: C.hi })) + walker(k, 90, 182) + focus(184, 28, 52, 48, 0.4, 2.6) },
  'way-beam': { key: 1.5, draw: (k) => left(k) + beam(k, 216, 128) + tower(216, 130, 0.7) + walker(k, 90, 182) },
  'way-trail': { key: 1, draw: (k) => scene(k, 104) + tower(236, 106, 0.7) + trail([[104, 184], [130, 174], [160, 164], [186, 153], [204, 142], [216, 131], [226, 121], [232, 113]]) + walker(k, 76, 188) },
  'way-world': { key: 2, draw: (k) => scene(k, 150) + `<path d="M40 40H290V152H40Z" fill="#30353f"/><path d="M40 40H290V48H40Z" fill="#474d58"/><path d="M84 152V92a20 20 0 0 1 40 0V152Z" fill="#15181d"/>` + `<path d="M206 152V92a20 20 0 0 1 40 0V152Z" fill="${C.focus}"/><ellipse cx="226" cy="122" rx="52" ry="54" fill="${C.focus}" opacity=".4" filter="url(#${k.p}soft)"/><path d="M206 152H246L262 200H190Z" fill="${C.focus}" opacity=".22"/>` + mv('translate', [[0, '60 184'], [2.8, '226 180', 'io'], [3.7, '226 180'], [4, '60 184']], pawn(k)) },
  'way-distance': { key: 1.8, draw: (k) => mv('scale', [[0, 1], [3.2, 1.22, 'io'], [3.5, 1.22], [4, 1, 'io']], left(k) + tower(168, 130, 0.8)) + at(186, 52, diamond(1.7)) + count(['120m', '90m', '60m', '30m'], 0.01, 0.9, 226, 60, { size: 24, w: 800, a: 'start', c: C.hi }) + walker(k, 84, 184) + focus(216, 34, 80, 38, 0.3, 3.4) },
  'way-height': { key: 1, draw: (k) => { const lift: Frame[] = [[0, '90 170'], [1.8, '90 170'], [2.8, '90 104', 'io'], [3.7, '90 104'], [4, '90 170', 'io']]; return board(k) + floors(W) + chest(190, 104) + at(190, 62, diamond(1.1)) + mv('translate', lift, pawn(k)) + op([[0, 1], [2.3, 1], [2.6, 0], [3.8, 0], [4, 1]], at(218, 64, chev(0)) + at(218, 54, chev(0)) + text(232, 66, k.L('upstairs'), { size: 13, w: 600, a: 'start', c: C.focus })) + op([[2.6, 0], [2.8, 1], [3.6, 1], [3.8, 0]], text(210, 67, k.L('sameFloor'), { size: 13, w: 600, a: 'start', c: C.hi })) } },
  'way-near': { key: 2.5, draw: (k) => scene(k, 128) + chest(224, 170, 1.4) + mv('translate', [[0, '50 182'], [2, '164 182', 'io'], [3.6, '164 182'], [4, '50 182', 'io']], pawn(k)) + op([[0, 1], [1.2, 1], [2, 0, 'io'], [3.6, 0], [3.95, 1]], mark(224, 104, '', 1.7)) + focus(192, 132, 64, 46, 2, 3.4) }
}

// ── 对错对照：左边容易错，右边这样做 ──
const PANW: Frame[] = [[0, '96 150'], [0.8, '96 150'], [1.7, '230 150', 'io'], [3.4, '230 150'], [4, '96 150', 'io']]
const top = (deg: number): string => `<path d="M80 104L40 44Q80 24 120 44Z" fill="#fff" opacity=".09"/><circle cx="80" cy="104" r="11" fill="${C.hi}"/><path d="M80 98l5 10l-5 -3l-5 3z" fill="${C.bg}"/>${at(80, 172, diamond(1.2))}<g transform="translate(80 104)"><g transform="rotate(${deg})">${mv('translate', BOB, at(0, -28, at(0, 0, chev(0), 1.4)))}</g></g>`

export const PAIRS3: Record<string, Demo> = {
  'nav-ask': { key: 1.9, draw: (k) => { const base = tower(118, 116, 0.55) + walker(k, 44, 186, 1.2), way = trail([[62, 178], [78, 164], [92, 150], [104, 136], [112, 124]]); return pair(k, field(k, 114), base + beam(k, 118, 114, 8) + way + mark(118, 62, '80m') + edgeArrow(144, 130, 90), base + op([[1.1, 0], [1.3, 1, 'out'], [3.2, 1], [3.6, 0, 'io']], way) + at(134, 176, mv('scale', [[0.9, 1], [1, 0.82, 'out'], [1.2, 1, 'out']], cap('V')))) } },
  'nav-first': { key: 1.5, draw: (k) => { const me = walker(k, 80, 188, 1.2), P: [number, number][] = [[30, 84], [66, 62], [104, 96], [134, 66]]; return pair(k, field(k), me + P.map(([x, y]) => mark(x, y)).join(''), me + P.map(([x, y], i) => (i === 2 ? at(x, y, mv('translate', BOB, diamond(1.6)) + text(0, 28, '30m', { size: 13, w: 700, c: C.hi })) : mark(x, y, '', 0.7, 0.45))).join('')) } },
  'nav-edge': { key: 2.6, draw: (k) => { const t = mv('translate', PANW, tower(0, 0, 0.8) + at(0, -66, diamond(1.1))), me = walker(k, 60, 188, 1.2); return pair(k, mv('translate', [[0, '0 0'], [0.8, '0 0'], [1.7, '40 0', 'io'], [3.4, '40 0'], [4, '0 0', 'io']], field(k)), t + me + show(text(80, 100, '?', { size: 34, w: 700, c: C.dim }), 1.8, 3.2), t + me + show(edgeArrow(134, 96, 90), 1.6, 3.4)) } },
  'nav-behind': { key: 0.1, draw: (k) => pair(k, board(k), top(0), top(180)) },
  'nav-height': { key: 1, draw: (k) => { const b = floors(160) + chest(112, 104, 0.8) + at(46, 170, pawn(k)); return pair(k, board(k), b + mark(112, 62, '5m'), b + mark(104, 62, '5m') + at(126, 56, chev(0)) + at(126, 66, chev(0))) } },
  'nav-near': { key: 2.4, draw: (k) => { const c = chest(104, 168, 1.15) + mv('translate', [[0, '20 186'], [1.8, '56 186', 'io'], [3.6, '56 186'], [4, '20 186', 'io']], pawn(k)); return pair(k, field(k), c + mark(104, 150, '', 3), c + op([[0, 1], [1, 1], [1.8, 0, 'io'], [3.6, 0], [3.95, 1]], mark(104, 112, '', 1.4))) } },
  'nav-see': { key: 1, draw: (k) => { const pale = `<g fill="#fff"><path d="M80 66L98 88L80 110L62 88Z"/></g>${text(80, 134, '80m', { size: 16, w: 700, c: '#fff' })}`; return pair(k, bright, walker(k, 80, 190, 1.1) + pale, walker(k, 80, 190, 1.1) + `<g stroke="${C.bg}" stroke-width="6" stroke-linejoin="round" paint-order="stroke">${pale}</g>`) } }
}
