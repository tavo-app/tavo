// 游戏 · 伤害数字、任务追踪栏两个单元：样式、组成的演示，和「怎么做」的对错对照图。
import { C, H, W, at, focus, flash, mv, op, pawn, pill, fit, scene, shake, show, text, versus, type Demo, type Frame, type Kit } from './kit.ts'
import { count, hit } from './gameHud.ts'

// ── 伤害数字 ──
interface Pop { size?: number; c?: string; w?: number; /** 往哪飘 */ dx?: number; dy?: number; /** 停多久再淡出 */ hold?: number; edge?: boolean; kick?: number }
/** 弹出、上飘、淡出的一个数字 */
const pop = (t: number, s: string, x: number, y: number, o: Pop = {}): string => {
  const hold = o.hold ?? 0.55, end = Math.min(3.95, t + hold + 0.35), label = text(0, 0, s, { size: o.size ?? 20, w: o.w ?? 700, c: o.c ?? C.hi })
  return op([[t, 0], [t + 0.05, 1], [Math.min(3.85, t + hold), 1], [end, 0]], mv('translate', [[t, `${x} ${y}`], [Math.min(3.9, t + 0.35), `${x + (o.dx ?? 0) * 0.7} ${y + (o.dy ?? -34) * 0.7}`, 'out'], [end, `${x + (o.dx ?? 0)} ${y + (o.dy ?? -34)}`]],
    mv('scale', [[t, 0.5], [t + 0.14, o.kick ?? 1.15, 'out'], [t + 0.3, 1]], o.edge ? `<g stroke="${C.bg}" stroke-width="4" stroke-linejoin="round" paint-order="stroke">${label}</g>` : label)))
}
const foeAt = (k: Kit, ts: number[], x = 160, y = 158, s = 1.35): string => at(x, y, pawn(k, 'foe', flash(ts, 0.03, 0.1)), s) + ts.map((t, i) => hit(k, x + (i % 2 ? 10 : -8), y - 38 - (i % 3) * 6, t, 0.8)).join('')
const RAPID = [0.5, 0.75, 1, 1.25, 1.5]
const VALUES = ['28', '31', '26', '33', '29']
const TOTAL = [28, 59, 85, 118, 147]
const SCATTER: [number, number][] = [[-46, -38], [40, -46], [-18, -56], [54, -26], [-58, -20]]
const sum = (x: number, y: number, size: number): string => count(TOTAL, 0.5, 0.25, x, y, { size, w: 800, c: C.hi })

export const DAMAGE: Record<string, Demo> = {
  'damage-float': { key: 0.95, draw: (k) => { const ts = [0.5, 1.5, 2.5]; return shake(ts, scene(k) + foeAt(k, ts), 1.5) + ts.map((t, i) => pop(t, VALUES[i], 160, 90, { size: 26, dy: -50 })).join('') } },
  'damage-scatter': { key: 1.4, draw: (k) => shake(RAPID, scene(k) + foeAt(k, RAPID), 1.2) + RAPID.map((t, i) => pop(t, VALUES[i], 160, 96, { size: 23, dx: SCATTER[i][0], dy: SCATTER[i][1], hold: 1 })).join('') },
  'damage-total': { key: 1.8, draw: (k) => shake(RAPID, scene(k) + foeAt(k, RAPID), 1.2) + sum(160, 80, 40) },
  'damage-side': { key: 1.5, draw: (k) => { const col = (x: number, c: string, list: string[], t0: number): string => list.map((s, i) => { const t = t0 + i * 0.65; return op([[t, 0], [t + 0.12, 1], [t + 1.1, 1], [t + 1.5, 0]], mv('translate', [[t, `${x} 134`], [t + 1.5, `${x} 44`]], text(0, 0, s, { size: 18, w: 700, c }))) }).join(''); return scene(k) + at(160, 160, pawn(k), 1.4) + `<path d="M64 36V140M256 36V140" stroke="#fff" stroke-opacity=".1"/>` + col(64, C.red, ['-12', '-9', '-15', '-8'], 0.2) + col(256, C.hi, ['28', '31', '26', '33'], 0.45) + pill(64, 184, k.L('taken'), fit(k.L('taken')), C.red) + pill(256, 184, k.L('dealt'), fit(k.L('dealt')), C.hi) } },
  'damage-crit': { key: 2.3, draw: (k) => shake([0.6, 2], scene(k) + foeAt(k, [0.6, 2]), 2.5) + pop(0.6, '28', 160, 88, { size: 22 }) + pop(2, '96!', 160, 88, { size: 46, w: 800, c: C.focus, kick: 1.45, hold: 1.1, dy: -26 }) },
  'damage-type': { key: 1.9, draw: (k) => scene(k) + at(90, 158, pawn(k), 1.2) + at(264, 158, pawn(k, 'foe', flash([0.6, 2])), 1.2) + [0.6, 2].map((t) => hit(k, 256, 116, t, 0.8) + pop(t, '-28', 264, 90, { size: 24, hold: 0.8 })).join('') + op([[1.2, 0], [1.4, 0.5, 'out'], [2.2, 0, 'io']], `<circle cx="90" cy="130" r="36" fill="${C.green}" filter="url(#${k.p}soft)"/>`) + pop(1.3, '+40', 90, 92, { size: 24, c: C.green, hold: 1.1 }) },
  'damage-miss': { key: 1.1, draw: (k) => { const s = (t: number, key: string): string => pop(t, k.L(key), 160, 88, { size: 20, w: 600, c: C.mid, hold: 0.9, kick: 1 }); return scene(k) + at(160, 158, mv('translate', [[0.5, '0 0'], [0.7, '22 0', 'out'], [1.3, '0 0', 'io']], pawn(k, 'foe', op([[2.1, 0], [2.2, 1], [3.2, 1], [3.5, 0]], `<ellipse cy="-22" rx="24" ry="32" fill="${C.blue}" fill-opacity=".14" stroke="${C.blue}" stroke-width="1.8"/>`))), 1.35) + s(0.6, 'miss') + s(2.2, 'immune') } }
}

// ── 任务追踪 ──
/** 一条任务：圈 + 文字 + 右边的进度；宽度给到右边界 */
const row = (y: number, s: string, w: number, right = '', o = 1): string => `<g opacity="${o}"><circle cx="12" cy="${y}" r="4.4" fill="none" stroke="${C.mid}" stroke-width="1.5"/>${text(23, y + 3.6, s, { a: 'start', size: 10, c: C.hi })}</g>${right.replaceAll('{x}', String(w - 9)).replaceAll('{y}', String(y + 3.6))}`
const num = (s: string): string => text(0, 0, s, { a: 'end', size: 10, w: 600, c: C.hi }).replace('x="0" y="0"', 'x="{x}" y="{y}"')
const panel = (w: number, h: number, inner: string): string => `<rect width="${w}" height="${h}" rx="9" fill="#0b0c0f" fill-opacity=".78" stroke="#fff" stroke-opacity=".14"/>${inner}`
const tick = (y: number, t: number, b = 3.7): string => op([[t, 0], [t + 0.15, 1, 'out'], [b, 1], [Math.min(4, b + 0.2), 0]], at(12, y, mv('scale', [[t, 0.4], [t + 0.2, 1.3, 'out'], [t + 0.35, 1]], `<circle r="6" fill="${C.green}"/><path d="M-3 0l2.2 2.4l4 -4.6" stroke="#fff" stroke-width="1.7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`)))
const steps = (y: number, w: number): string => count(['1/3', '2/3', '3/3'], 0.01, 1, w - 18, y + 3.6, { size: 10, w: 600, c: C.hi })
const WALK: Frame[] = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4].map((t, i): Frame => [t, i % 2 ? '0 -3' : '0 0', 'io'])
const world = (k: Kit): string => mv('translate', [[0, '0 0'], [4, '-30 0']], scene(k)) + at(78, 164, mv('translate', WALK, pawn(k)), 1.35)
export const cap = (s: string): string => `<rect x="-13" y="-11" width="26" height="22" rx="5" fill="${C.hi}"/>${text(0, 5, s, { size: 13, w: 700, c: C.bg })}`

export const QUEST: Record<string, Demo> = {
  'quest-list': { key: 1.2, draw: (k) => world(k) + at(166, 30, panel(142, 92, text(12, 18, k.L('quest'), { a: 'start', size: 10, w: 600, c: C.dim }) + row(36, k.L('collect'), 142, num('1/3')) + row(56, k.L('findSmith'), 142) + row(76, k.L('fixBridge'), 142, num('0/2')))) },
  'quest-single': { key: 2.6, draw: (k) => world(k) + at(160, 26, op([[0, 1], [1.8, 1], [2, 0], [3.8, 0], [4, 1]], pill(0, 0, k.L('collect'), fit(k.L('collect')) + 22, C.hi)) + op([[0, 0], [2, 0], [2.2, 1], [3.7, 1], [3.9, 0]], mv('translate', [[2, '0 8'], [2.3, '0 0', 'out']], pill(0, 0, k.L('findSmith'), fit(k.L('findSmith')) + 22, C.hi)))) + focus(92, 12, 136, 28, 0.4, 1.7) },
  'quest-fade': { key: 1.8, draw: (k) => world(k) + op([[0.8, 0], [1.1, 1, 'out'], [2.8, 1], [3.3, 0, 'io']], at(180, 40, mv('translate', [[0.8, '16 0'], [1.1, '0 0', 'out']], panel(126, 32, row(16, k.L('collect'), 126, num('2/3')))))) + op([[0, 1], [0.7, 1], [0.9, 0], [3.2, 0], [3.5, 1]], pill(236, 184, k.L('cleanView'), fit(k.L('cleanView')))) },
  'quest-progress': { key: 1.5, draw: (k) => scene(k) + at(70, 84, panel(180, 38, row(19, k.L('collect'), 180, steps(19, 180))), 1) + at(78, 134, `<rect width="164" height="7" rx="3.5" fill="#0b0c0f" fill-opacity=".8"/><rect height="7" rx="3.5" fill="${C.hi}" width="55"><animate attributeName="width" values="55;55;109;109;164;164;55" keyTimes="0;.25;.3;.5;.55;.95;1" dur="4s" repeatCount="indefinite"/></rect>`) + focus(212, 88, 36, 30, 1.05, 2) },
  'quest-done': { key: 1.7, draw: (k) => scene(k) + op([[0, 1], [2.4, 1], [2.8, 0, 'in'], [3.8, 0], [4, 1]], mv('translate', [[2.4, '0 0'], [2.8, '60 0', 'in'], [3.8, '0 0']], at(70, 80, panel(180, 38, row(19, k.L('collect'), 180, num('3/3')) + tick(19, 1, 2.8))))) + op([[2.8, 0], [3.1, 1, 'out'], [3.8, 1], [4, 0]], mv('translate', [[2.8, '-24 0'], [3.1, '0 0', 'out']], at(70, 80, panel(180, 38, row(19, k.L('findSmith'), 180))))) },
  'quest-optional': { key: 1.5, draw: (k) => scene(k) + at(66, 62, panel(188, 84, row(22, k.L('collect'), 188, num('1/3')) + `<path d="M12 42H176" stroke="#fff" stroke-opacity=".12"/>` + text(12, 58, k.L('optional'), { a: 'start', size: 9, w: 600, c: C.dim }) + row(72, k.L('noHit'), 188, '', 0.7))) + focus(70, 108, 180, 34, 0.5, 3.4) }
}

// ── 对错对照：左边容易错，右边这样做 ──
export const pair = (k: Kit, bg: string, l: string, r: string): string => versus(k, bg, l, r, k.L('wrong'), k.L('right'))
/** 场景右移，月亮让到边上，别压在数字和面板后面 */
export const field = (k: Kit, gy = 146): string => at(92, 0, scene(k, gy))
const questPair = (k: Kit, l: string, r: string): string => { const me = at(80, 184, mv('translate', WALK, pawn(k)), 1.15); return pair(k, field(k), me + l, me + r) }
const fightPair = (k: Kit, ts: number[], l: string, r: string): string => { const f = foeAt(k, ts, 80, 166, 1.25); return pair(k, field(k, 152), f + l, f + r) }
export const bright = `<rect width="${W}" height="${H}" fill="#e6eaf2"/><rect y="152" width="${W}" height="48" fill="#b6bcc8"/>`
const P = 132, PX = 14
const quest = (inner: string, h = 32, y = 62): string => at(PX, y, panel(P, h, inner))
export const PAIRS: Record<string, Demo> = {
  'dmg-crit': { key: 2.1, draw: (k) => { const ts = [0.5, 1.1, 1.8]; const n = (i: number, s: string, o: Pop = {}): string => pop(ts[i], s, 80 + [-22, 22, 0][i], 104, { size: 18, hold: 1.2, ...o }); return fightPair(k, ts, n(0, '28') + n(1, '31') + n(2, '96'), n(0, '28') + n(1, '31') + n(2, '96', { size: 38, w: 800, c: C.focus, kick: 1.4 })) } },
  'dmg-spread': { key: 1.5, draw: (k) => fightPair(k, RAPID, RAPID.map((t, i) => pop(t, VALUES[i], 80, 96, { size: 24, dy: -8, hold: 1.4 })).join(''), RAPID.map((t, i) => pop(t, VALUES[i], 80, 100, { size: 20, dx: SCATTER[i][0] * 0.85, dy: SCATTER[i][1] * 0.95, hold: 1.4 })).join('')) },
  'dmg-limit': { key: 1.6, draw: (k) => fightPair(k, RAPID, Array.from({ length: 18 }, (_, i) => pop(0.4 + i * 0.09, String(11 + ((i * 17) % 80)), 22 + ((i * 47) % 118), 64 + ((i * 29) % 76), { size: 19, dy: -14, hold: 1.5 })).join(''), [0.5, 1.1, 1.7].map((t, i) => pop(t, VALUES[i], 80 + [-34, 34, 0][i], 100, { size: 21, dy: -30, hold: 0.9 })).join('')) },
  'dmg-merge': { key: 1.8, draw: (k) => fightPair(k, RAPID, RAPID.map((t, i) => pop(t, VALUES[i], 80 + SCATTER[i][0] * 0.85, 92 + SCATTER[i][1] * 0.6, { size: 18, dy: -8, hold: 1.8 })).join(''), sum(80, 92, 34)) },
  'dmg-fade': { key: 2.6, draw: (k) => { const ts = [0.4, 1.2, 2]; const n = (i: number, hold: number): string => pop(ts[i], VALUES[i], 80, 104 - i * (hold > 1 ? 20 : 0), { size: 22, dy: hold > 1 ? -4 : -40, hold }); return fightPair(k, ts, [0, 1, 2].map((i) => n(i, 3)).join(''), [0, 1, 2].map((i) => n(i, 0.45)).join('')) } },
  'dmg-edge': { key: 0.9, draw: (k) => { const ts = [0.4, 1.8], f = foeAt(k, ts, 80, 166, 1.25), n = (edge: boolean): string => ts.map((t, i) => pop(t, VALUES[i], 80, 100, { size: 28, hold: 1, dy: -26, edge })).join(''); return pair(k, bright, f + n(false), f + n(true)) } },
  'dmg-type': { key: 1.4, draw: (k) => { const duo = at(46, 166, pawn(k), 1.1) + at(116, 166, pawn(k, 'foe', flash([0.5])), 1.1) + hit(k, 110, 126, 0.5, 0.7), o: Pop = { size: 24, hold: 2.4, dy: -22 }; return pair(k, field(k, 152), duo + pop(0.5, '28', 116, 100, { ...o, c: C.red }) + pop(0.9, '28', 46, 100, { ...o, c: C.green }), duo + pop(0.5, '-28', 116, 100, { ...o, c: C.red }) + pop(0.9, '+28', 46, 100, { ...o, c: C.green })) } },
  'quest-clear': { key: 2, draw: (k) => pair(k, field(k), quest(row(16, k.L('vague'), P)) + show(text(80, 164, '?', { size: 34, w: 700, c: C.dim }), 0.8), quest(row(16, k.L('findSmith'), P)) + show(at(80, 178, pawn(k), 1.3), 0.8)) },
  'quest-pin': { key: 2, draw: (k) => { const names = ['collect', 'findSmith', 'fixBridge', 'feedHorse', 'buyRope', 'reach', 'collect']; return pair(k, field(k), quest(names.map((n, i) => row(15 + i * 19, k.L(n), P, i % 2 ? '' : num(`${i}/9`))).join(''), 144, 40), quest(row(16, k.L('collect'), P, num('1/3')) + row(38, k.L('findSmith'), P), 54, 40) + at(PX + 13, 172, cap('J')) + text(PX + 34, 176, k.L('allQuests'), { a: 'start', size: 10, c: C.mid })) } },
  'quest-count': { key: 1.5, draw: (k) => questPair(k, quest(row(16, k.L('collect'), P)), quest(row(16, k.L('collect'), P, steps(16, P)))) },
  'quest-flash': { key: 2.1, draw: (k) => { const two = count(['1/3', '2/3'], 0.01, 1.8, P - 18, 19.6, { size: 10, w: 600, c: C.hi }), body = row(16, k.L('collect'), P, two); return questPair(k, quest(body), quest(body) + at(PX, 62, op([[1.8, 0], [1.9, 0.9, 'out'], [2.3, 0.35, 'io'], [2.6, 0.9, 'io'], [3.2, 0, 'io']], `<rect width="${P}" height="32" rx="9" fill="${C.focus}" fill-opacity=".2" stroke="${C.focus}" stroke-width="2"/>`))) } },
  'quest-finish': { key: 1.6, draw: (k) => questPair(k, op([[0, 1], [1.2, 1], [1.21, 0], [3.95, 0], [4, 1]], quest(row(16, k.L('collect'), P, num('3/3')))), op([[0, 1], [2.6, 1], [3, 0, 'in'], [3.95, 0], [4, 1]], mv('translate', [[2.6, '0 0'], [3, '50 0', 'in'], [3.95, '0 0']], quest(row(16, k.L('collect'), P, num('3/3')) + tick(16, 1.2, 3)))) + op([[3, 0], [3.25, 1, 'out'], [3.85, 1], [3.95, 0]], quest(row(16, k.L('findSmith'), P)))) },
  'quest-recall': { key: 2.6, draw: (k) => { const p = quest(row(16, k.L('collect'), P, num('1/3'))); const gone: Frame[] = [[0, 1], [0.8, 1], [1.2, 0, 'io'], [3.9, 0], [4, 1]]; return questPair(k, op(gone, p) + show(text(80, 122, '?', { size: 34, w: 700, c: C.dim }), 1.8), op([[0, 1], [0.8, 1], [1.2, 0, 'io'], [2.1, 0], [2.3, 1, 'out'], [4, 1]], p) + at(126, 150, mv('scale', [[1.9, 1], [2, 0.82, 'out'], [2.2, 1, 'out']], cap('J')))) } },
  'quest-back': { key: 1, draw: (k) => { const r = row(16, k.L('collect'), P, num('1/3')) + row(38, k.L('findSmith'), P); return pair(k, mv('translate', [[0, '0 0'], [2, '-20 0', 'io'], [4, '0 0', 'io']], `<rect x="-30" width="400" height="${H}" fill="#e6eaf2"/><path d="M-30 150L40 96L96 130L170 70L240 126L300 90L380 150V200H-30Z" fill="#b6bcc8"/>`), at(PX, 66, r), quest(r, 54, 66)) } }
}
