// 游戏 · 小地图单元：各种样式、组成与状态的演示。同一座城、同一条路线（往上走，再右转），只变小地图的做法。
import { C, H, T, W, an, at, board, fit, focus, mv, op, pawn, pill, scene, text, type Demo, type Frame, type Kit } from './kit.ts'

const DARK = '#15181d'
/** 一座小城：路、房子、湖。原点是十字路口 */
const LAKE = `<ellipse cx="86" cy="-96" rx="40" ry="26" fill="${C.blue}" fill-opacity=".28"/>`
const HOUSES = ([[-78, -84, 44, 30], [-86, -34, 50, 22], [22, 26, 34, 40], [70, 28, 44, 26], [-88, 30, 46, 48], [24, -66, 30, 24], [130, -70, 34, 34], [-84, 98, 52, 30], [24, 92, 60, 32], [128, 26, 36, 50]] as const)
  .map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="#363b46"/>`).join('')
const ROADS = 'M0 -190V190M-190 0H190M112 0V190M-108 -190V0'
const town = `<rect x="-260" y="-260" width="520" height="520" fill="${DARK}"/>${LAKE}${HOUSES}<path d="${ROADS}" stroke="${C.line}" stroke-width="13" fill="none" stroke-linejoin="round"/>`
const arrow = `<path d="M0 -10L7.5 8L0 3.6L-7.5 8Z" fill="${C.hi}" stroke="${C.bg}" stroke-width="1.2" stroke-linejoin="round"/>`
/** 敌人菱形、队友圆点：不只靠颜色分 */
const foe = `<path d="M0 -6L6 0L0 6L-6 0Z" fill="${C.red}" stroke="${C.bg}" stroke-width="1"/>`
const mate = `<circle r="4.6" fill="${C.green}" stroke="${C.bg}" stroke-width="1"/>`
const flag = `<path d="M0 -8.5L7.5 0L0 8.5L-7.5 0Z" fill="${C.focus}"/><path d="M0 -3.6L3.2 0L0 3.6L-3.2 0Z" fill="${C.bg}"/>`
/** 「怎么做」的活画面也用这几个图标 */
export const PARTS = { arrow, foe, mate, flag }
const people = at(0, -62, foe) + at(56, 0, mate) + at(112, 44, foe)
/** 走法：0.3–1.6 秒往上，1.6–2.1 秒右转，2.1–3.5 秒往右 */
const WALK: Frame[] = [[0.3, '0 -84'], [1.6, '0 0', 'io'], [2.1, '0 0'], [3.5, '-84 0', 'io']]
const turn = (deg: number): Frame[] => [[1.6, 0], [2.1, deg, 'io']]
const loop = (inner: string): string => op([[0, 0], [0.2, 1, 'out'], [3.75, 1], [T, 0]], inner)
const disc = (k: Kit, x: number, y: number, r: number, inner: string, over = ''): string =>
  at(x, y, `<clipPath id="${k.p}disc"><circle r="${r}"/></clipPath><circle r="${r + 3}" fill="#0b0c0f" fill-opacity=".85"/><g clip-path="url(#${k.p}disc)">${inner}</g><circle r="${r}" fill="none" stroke="#fff" stroke-opacity=".34" stroke-width="2"/>${over}`)
const frame = (k: Kit, x: number, y: number, r: number, inner: string, over = ''): string =>
  at(x, y, `<clipPath id="${k.p}frame"><rect x="${-r}" y="${-r}" width="${2 * r}" height="${2 * r}" rx="8"/></clipPath><rect x="${-r - 3}" y="${-r - 3}" width="${2 * r + 6}" height="${2 * r + 6}" rx="10" fill="#0b0c0f" fill-opacity=".85"/><g clip-path="url(#${k.p}frame)">${inner}</g><rect x="${-r}" y="${-r}" width="${2 * r}" height="${2 * r}" rx="8" fill="none" stroke="#fff" stroke-opacity=".34" stroke-width="2"/>${over}`)
/** 北标。地图转时跟着边框走，字用 spin 转回来，始终是正的 */
const badge = (k: Kit, r: number, hot = false, spin = false): string => at(0, -r, `<circle r="10" fill="${hot ? C.focus : C.fill}" stroke="${C.bg}" stroke-width="2"/>${((s: string): string => (spin ? mv('rotate', turn(90), s) : s))(text(0, 3.6, k.L('north'), { size: 10, w: 700, c: hot ? C.bg : C.hi }))}`)
const walking = (inner = town + people): string => loop(mv('translate', WALK, inner))
/** 站在画面里的人，走路时轻轻起伏 */
const walker = (k: Kit, x: number, s = 1.3): string => at(x, 164, mv('translate', [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4].map((t, i): Frame => [t, i % 2 ? '0 -3' : '0 0', 'io']), pawn(k)), s)

export const MINIMAP: Record<string, Demo> = {
  'minimap-north': { key: 2.6, draw: (k) => board(k) + disc(k, 160, 100, 84, walking() + loop(mv('rotate', turn(90), arrow)), badge(k, 84)) + focus(142, 82, 36, 36, 1.5, 2.8) },
  'minimap-rotate': { key: 2.6, draw: (k) => board(k) + disc(k, 160, 100, 84, mv('rotate', turn(-90), walking()) + arrow, mv('rotate', turn(-90), badge(k, 84, false, true))) },
  'minimap-circle': { key: 2.6, draw: (k) => scene(k, 150) + walker(k, 86) + disc(k, 236, 78, 58, mv('rotate', turn(-90), walking()) + arrow, Array.from({ length: 24 }, (_, i) => `<path transform="rotate(${i * 15})" d="M0 -58v${i % 6 ? 5 : 10}" stroke="${i % 6 ? C.dim : C.hi}" stroke-width="1.6"/>`).join('')) },
  'minimap-square': { key: 2.6, draw: (k) => scene(k, 150) + walker(k, 70) + frame(k, 230, 82, 62, walking() + loop(mv('rotate', turn(90), arrow)), op([[0.8, 0], [1.2, 1, 'out'], [3.5, 1], [3.8, 0]], `<path fill-rule="evenodd" d="M-54 -62H54A8 8 0 0 1 62 -54V54A8 8 0 0 1 54 62H-54A8 8 0 0 1 -62 54V-54A8 8 0 0 1 -54 -62ZM0 -62A62 62 0 1 0 0 62A62 62 0 1 0 0 -62Z" fill="${C.focus}" fill-opacity=".3"/><circle r="62" fill="none" stroke="${C.focus}" stroke-width="1.6" stroke-dasharray="5 4"/>`)) + pill(230, 168, k.L('cornersMore'), fit(k.L('cornersMore')), C.focus) },
  'minimap-radar': { key: 1.3, draw: (k) => board(k) + disc(k, 160, 92, 74, `<rect x="-90" y="-90" width="180" height="180" fill="${DARK}"/>` + [25, 50].map((r) => `<circle r="${r}" fill="none" stroke="#fff" stroke-opacity=".12"/>`).join('') + '<path d="M-74 0H74M0 -74V74" stroke="#fff" stroke-opacity=".1"/>' + `<circle fill="none" stroke="${C.hi}" stroke-width="1.6" r="4">${an('r', [[0, 4], [2, 74, 'out'], [2.01, 4], [T, 74, 'out']])}${an('opacity', [[0, 0.5], [2, 0], [2.01, 0.5], [T, 0]])}</circle>` + op([[0.3, 0], [0.5, 1], [1.8, 1], [2.2, 0], [2.9, 0], [3.1, 1], [3.8, 1], [T, 0]], mv('translate', [[0.4, '-46 -44'], [1.8, '-8 -34', 'io'], [2.9, '-8 -34'], [3.8, '18 -14', 'io']], foe)) + mv('translate', [[0, '40 34'], [2, '30 48', 'io'], [T, '40 34', 'io']], mate) + arrow) + pill(160, 185, k.L('onlyMoving'), fit(k.L('onlyMoving'))) },
  'minimap-overlay': { key: 2, draw: (k) => mv('translate', [[0, '0 0'], [T, '-24 0']], scene(k, 150)) + walker(k, 160) + at(238, 156, pawn(k, 'foe')) + op([[0.6, 0], [0.9, 1, 'out'], [3.3, 1], [3.6, 0, 'io']], `<clipPath id="${k.p}over"><rect x="24" y="12" width="272" height="176" rx="10"/></clipPath><g clip-path="url(#${k.p}over)">` + at(160, 88, mv('translate', [[0.6, '40 0'], [3.4, '-40 0']], `<g fill="none" stroke="${C.hi}" stroke-opacity=".8" stroke-width="1.6">${HOUSES.replaceAll('fill="#363b46"', '')}<path d="M-190 -8H-8V-190M8 -190V-8H190M-190 8H-8V190M8 190V8H104V190M120 190V8H190"/></g>` + people)) + `</g>${at(160, 88, `<g transform="rotate(90)">${arrow}</g>`)}`) },
  'minimap-world': { key: 2.2, draw: (k) => { const go: Frame[] = [[0.4, '0 0'], [1.5, '22.7 -17.3', 'io'], [2.2, '22.7 -17.3'], [3.4, '0 0', 'io']]; const mini = `<g transform="scale(.27)">${town}${at(-108, 120, mate, 2.4)}${at(-140, 60, mate, 2.4)}${at(140, -120, foe, 2.4)}${at(60, -130, foe, 2.4)}</g>` + mv('translate', go, `<rect x="-35.3" y="-6" width="57.6" height="36" rx="2" fill="#fff" fill-opacity=".1" stroke="${C.focus}" stroke-width="2"/>`); return `<g>${mv('translate', [[0.4, '196 34'], [1.5, '70 130', 'io'], [2.2, '70 130'], [3.4, '196 34', 'io']], `<g transform="scale(1.5)">${town}${people}</g>`)}</g>` + `<rect width="${W}" height="${H}" fill="${C.bg}" opacity=".35"/>` + frame(k, 66, 134, 50, mini) } },
  'minimap-north-mark': { key: 2.6, draw: (k) => board(k) + disc(k, 160, 100, 82, `<g opacity=".45">${mv('rotate', turn(-90), walking())}</g>${arrow}`, mv('rotate', turn(-90), badge(k, 82, true, true))) },
  'minimap-edge': { key: 1, draw: (k) => { const goal: Frame[] = [], size: Frame[] = []; for (let i = 0; i <= 12; i++) { const t = 0.4 + (i / 12) * 2.8, x = 112 - 100 * (i / 12), y = -60, d = Math.hypot(x, y), f = Math.min(1, 68 / d); goal.push([t, `${(x * f).toFixed(1)} ${(y * f).toFixed(1)}`]); size.push([t, f < 1 ? 0.75 : 1.15]) } return board(k) + disc(k, 160, 100, 82, loop(mv('translate', [[0.4, '0 0'], [3.2, '-100 0']], town)) + `<g transform="rotate(90)">${arrow}</g>`) + loop(at(160, 100, mv('translate', goal, mv('scale', size, `<circle r="13" fill="${C.focus}" fill-opacity=".22"/>${flag}`)))) } },
  'minimap-zoom': { key: 2.4, draw: (k) => { const swap = (a: string, b: string): string => op([[0, 1], [1.2, 1], [1.4, 0], [3.3, 0], [3.5, 1]], pill(160, 185, a, fit(a))) + op([[0, 0], [1.2, 0], [1.4, 1], [3.3, 1], [3.5, 0]], pill(160, 185, b, fit(b), C.focus)); const z: Frame[] = [[1.2, 1.5], [2, 0.62, 'io'], [3.2, 0.62], [3.9, 1.5, 'io']]; return board(k) + disc(k, 160, 90, 74, mv('scale', z, mv('translate', [[0, '0 -20'], [1.2, '0 -6'], [3.2, '0 66'], [T, '0 -20', 'io']], town)) + arrow) + swap(k.L('walking'), k.L('driving')) } }
}
