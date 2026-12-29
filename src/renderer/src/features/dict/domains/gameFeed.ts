// 游戏 · 击杀播报（键 = kill-feed）和界面怎么放（键 = hud）两个单元：样式、组成的演示，和「怎么做」的对错对照图。
import { C, ICON, an, at, bar, fit, flash, focus, mv, op, pawn, pill, scene, show, text, type Demo, type Frame, type Kit } from './kit.ts'
import { cross, hit, hotbar, minimap, portrait, swordIcon } from './gameHud.ts'
import { bright, field, pair } from './gameFeedback.ts'

// ── 击杀播报 ──
const gunIcon = `<path d="M-8 -3H8V0H2L1 3H-2L-3 0H-5L-7 5H-10L-8 0Z" fill="${C.hi}"/>`
const boltIcon = at(0, 0, ICON.bolt, 0.6)
const headIcon = `<g stroke="${C.red}" stroke-width="1.6" fill="none" stroke-linecap="round"><circle r="4.6"/><path d="M0 -7.4V-3M0 3V7.4M-7.4 0H-3M3 0H7.4"/></g>`
interface Line { icon?: string; self?: boolean; head?: boolean; more?: string; w?: number; mark?: boolean }
const RW = 120
/** 一行：谁 + 用什么 + 打倒谁。左上角是原点 */
const line = (k: Kit, a: string, b: string, o: Line = {}): string => {
  const w = o.w ?? RW
  return `<rect width="${w}" height="20" rx="6" fill="${o.self ? '#5b6270' : '#0b0c0f'}" fill-opacity="${o.self ? 1 : 0.8}" stroke="#fff" stroke-opacity="${o.self ? 0.7 : 0.14}"/>`
    + text(9, 13.6, k.L(a) + (o.more ? ` + ${k.L(o.more)}` : ''), { a: 'start', w: 600, c: C.hi }) + at(w / 2 + (o.more ? 14 : 0) - (o.head ? 11 : 0), 10, o.icon ?? swordIcon, 0.95) + (o.head ? at(w / 2 + 11, 10, headIcon) : '') + text(w - 9, 13.6, k.L(b), { a: 'end', w: 600, c: o.self ? C.hi : C.mid })
}
/** 新的从最上面进，旧的往下让；stay = 每行留几秒 */
const stack = (rows: string[], ts: number[], x: number, y: number, o: { s?: number; gap?: number; stay?: number } = {}): string => {
  const gap = o.gap ?? 25
  return rows.map((r, i) => {
    const f: Frame[] = [[ts[i], `${x} ${y - 8}`], [ts[i] + 0.22, `${x} ${y}`, 'out']]
    ts.slice(i + 1).forEach((t, j) => f.push([t, `${x} ${y + j * gap}`], [t + 0.22, `${x} ${y + (j + 1) * gap}`, 'out']))
    return show(mv('translate', f, at(0, 0, r, o.s ?? 1)), ts[i], Math.min(3.7, ts[i] + (o.stay ?? 9)))
  }).join('')
}
const fight = (k: Kit, ts: number[], x = 196): string => scene(k) + at(76, 160, pawn(k), 1.2) + at(x, 160, pawn(k, 'foe', flash(ts)), 1.2) + ts.map((t) => hit(k, x - 8, 124, t, 0.7)).join('')
const three = (k: Kit): string[] => [line(k, 'ally', 'grunt', { icon: gunIcon }), line(k, 'you', 'elite'), line(k, 'grunt', 'ally', { icon: boltIcon })]
/** 场景左移，月亮别垫在字后面 */
const plain = (k: Kit): string => at(-160, 0, scene(k))
const big = (k: Kit, rows: string[]): string => plain(k) + rows.map((r, i) => at(52, 44 + i * 42, r, 1.8)).join('')

export const FEED: Record<string, Demo> = {
  'feed-corner': { key: 2.4, draw: (k) => fight(k, [0.4, 1.1, 1.8]) + stack(three(k), [0.45, 1.15, 1.85], 190, 14) + focus(184, 6, 132, 82, 2.2, 3.4) },
  'feed-center': { key: 1.6, draw: (k) => fight(k, [1], 244) + at(160, 78, cross()) + show(mv('translate', [[1.05, '160 114'], [1.3, '160 104', 'out']], pill(0, 0, `${k.L('downed')} ${k.L('elite')}`, fit(`${k.L('downed')} ${k.L('elite')}`) + 8, C.hi)), 1.05, 2.9) },
  'feed-medal': { key: 1.8, draw: (k) => plain(k) + at(104, 172, pawn(k), 1.2) + at(196, 172, pawn(k, 'foe', flash([0.5, 1.1])), 1.2) + [0.5, 1.1].map((t) => hit(k, 188, 136, t, 0.7)).join('') + show(at(160, 60, mv('scale', [[1.15, 0.3], [1.35, 1.2, 'out'], [1.5, 1, 'io']], `<path d="M0 -30L26 -15V15L0 30L-26 15V-15Z" fill="#2c3038" stroke="${C.hi}" stroke-width="2.4"/>${at(0, 0, ICON.star.replace(C.mid, C.hi), 1.25)}`)) + text(160, 112, k.L('double'), { size: 16, w: 700, c: C.hi }), 1.15, 3.2) },
  'feed-banner': { key: 1.8, draw: (k) => plain(k) + at(104, 172, pawn(k), 1.1) + at(216, 172, pawn(k, 'foe'), 1.1) + show(mv('translate', [[0.6, '0 -20'], [0.9, '0 0', 'out']], `<rect x="40" y="34" width="240" height="56" rx="14" fill="#0b0c0f" fill-opacity=".86" stroke="#fff" stroke-opacity=".25"/>` + portrait(k, 70, 62, 18) + `<circle cx="250" cy="62" r="18" fill="#20232a" stroke="${C.red}"/>${at(250, 74, pawn(k, 'foe', '', false), 0.58)}` + text(160, 68, k.L('firstBlood'), { size: 20, w: 800, c: C.hi })), 0.6, 3.3) },
  'feed-self': { key: 1.8, draw: (k) => big(k, [line(k, 'ally', 'grunt', { icon: gunIcon }), line(k, 'you', 'elite', { self: true }), line(k, 'grunt', 'ally', { icon: boltIcon })]) + focus(46, 80, 228, 48, 0.5) },
  'feed-weapon': { key: 1.8, draw: (k) => big(k, three(k)) + focus(136, 38, 48, 132, 0.5) },
  'feed-head': { key: 1.8, draw: (k) => big(k, [line(k, 'ally', 'grunt', { icon: gunIcon }), line(k, 'you', 'elite', { icon: gunIcon, head: true }), line(k, 'grunt', 'ally', { icon: boltIcon })]) + focus(164, 84, 36, 40, 0.5) },
  'feed-assist': { key: 1.8, draw: (k) => plain(k) + [line(k, 'ally', 'grunt', { icon: gunIcon, w: 146 }), line(k, 'you', 'elite', { more: 'ally', w: 146 }), line(k, 'grunt', 'ally', { icon: boltIcon, w: 146 })].map((r, i) => at(28, 44 + i * 42, r, 1.8)).join('') + focus(34, 80, 122, 48, 0.5) }
}

// ── 界面怎么放 ──
const tag = (x: number, y: number, w: number, h: number): string => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="#0b0c0f" fill-opacity=".78" stroke="#fff" stroke-opacity=".14"/>`
const tasks = (k: Kit, x: number, y: number): string => tag(x, y, 84, 34) + text(x + 8, y + 14, k.L('collect'), { a: 'start', size: 9, c: C.hi }) + text(x + 8, y + 27, k.L('reach'), { a: 'start', size: 9 })
const life = (k: Kit, w = 74): string => portrait(k, 14, 14) + bar(k, 34, 10, w, 8, C.red)
/** 可调大小、可挪位置用的滑杆 */
const slider = (x: number, y: number, w: number, knob: string): string => `<path d="M${x} ${y}h${w}" stroke="${C.line}" stroke-width="5" stroke-linecap="round"/>${knob}`
const dash = (x: number, y: number, w: number, h: number): string => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="none" stroke="${C.focus}" stroke-width="1.6" stroke-dasharray="6 5"/>`
const hand = `<path d="M0 0L0 17L4.6 13L8 20L11 18.6L7.8 11.8L14 11.4Z" fill="#fff" stroke="#0e0f12" stroke-width="1.4" stroke-linejoin="round"/>`

export const LAYOUT: Record<string, Demo> = {
  'hud-corners': { key: 1.6, draw: (k) => scene(k) + at(120, 160, pawn(k), 1.1) + at(200, 160, pawn(k, 'foe'), 1.1) + at(8, 8, life(k)) + minimap(k, 292, 28, 1.05) + tasks(k, 8, 158) + at(82, 0, hotbar(k, 116, 166, 25)) + at(160, 92, cross()) + show(`<ellipse cx="160" cy="98" rx="92" ry="50" fill="none" stroke="${C.focus}" stroke-width="1.8" stroke-dasharray="6 5"/>`, 0.6, 3.4) },
  'hud-safe': { key: 2.6, draw: (k) => { const go = (dx: number, dy: number, s: string): string => mv('translate', [[0.9, '0 0'], [1.7, `${dx} ${dy}`, 'io'], [3.4, `${dx} ${dy}`], [3.9, '0 0', 'io']], s); return scene(k) + at(160, 160, pawn(k), 1.1) + go(26, 22, at(-8, -10, life(k))) + go(-37, 28, minimap(k, 316, 8, 1.05)) + go(-26, -30, at(110, 22, hotbar(k, 100, 168, 25))) + show(dash(16, 10, 288, 180), 0.6, 3.4) + show(text(160, 30, '90%', { size: 13, w: 700, c: C.focus }), 1.2, 3.4) } },
  'hud-scale': { key: 2.4, draw: (k) => { const f: Frame[] = [[0.6, 1], [1.8, 1.75, 'io'], [3.2, 1.75], [3.8, 1, 'io']]; return plain(k) + at(230, 158, pawn(k), 1.1) + at(12, 14, mv('scale', f, life(k) + tasks(k, 2, 38))) + slider(110, 184, 100, mv('translate', [[0.6, '124 184'], [1.8, '192 184', 'io'], [3.2, '192 184'], [3.8, '124 184', 'io']], `<circle r="8" fill="${C.hi}"/>`)) + text(98, 187, 'A', { size: 9, w: 700 }) + text(224, 189, 'A', { size: 16, w: 700, c: C.hi }) } },
  'hud-move': { key: 2.4, draw: (k) => { const f: Frame[] = [[0.8, '286 36'], [2, '38 162', 'io'], [3.4, '38 162'], [3.9, '286 36', 'io']]; return scene(k) + at(160, 160, pawn(k), 1.1) + at(8, 8, life(k)) + `<circle cx="286" cy="36" r="25" fill="none" stroke="#fff" stroke-opacity=".4" stroke-width="1.4" stroke-dasharray="4 4"/>` + mv('translate', f, minimap(k, 0, 0, 1.25) + at(8, 6, hand)) } }
}

// ── 对错对照：左边容易错，右边这样做 ──
const rowsAt = (rows: string[], x: number, y: number, gap = 27, s = 1.1): string => rows.map((r, i) => at(x, y + i * gap, r, s)).join('')
const three2 = [0.5, 1.1, 1.7]
const duo = (k: Kit): string => at(46, 184, pawn(k)) + at(114, 184, pawn(k, 'foe'))
const TX = 14
/** 敌我标记：颜色 +（可选）形状 */
const side = (c: string, foe: boolean, shaped: boolean): string => (shaped && foe ? `<path d="M0 -6L6 0L0 6L-6 0Z" fill="${c}"/>` : `<circle r="5" fill="${c}"/>`)
const sided = (k: Kit, a: string, b: string, foeFirst: boolean, shaped: boolean): string => `<rect width="${RW}" height="20" rx="6" fill="#0b0c0f" fill-opacity=".8"/>${at(11, 10, side(foeFirst ? C.red : C.green, foeFirst, shaped))}${text(21, 13.6, k.L(a), { a: 'start', w: 600, c: C.hi })}${at(57, 10, swordIcon, 0.8)}${text(99, 13.6, k.L(b), { a: 'end', w: 600, c: C.hi })}${at(109, 10, side(foeFirst ? C.green : C.red, !foeFirst, shaped))}`
const buttons = (k: Kit, x: number, y: number): string => at(x, y, [ICON.bolt, ICON.flame, ICON.shield].map((ic, i) => at([0, -34, -8][i], [0, 8, -34][i], `<circle r="15" fill="#20232a" stroke="#fff" stroke-opacity=".3"/>${at(0, 0, ic, 0.7)}`)).join(''))
/** 从右下角伸进来的拇指 */
const thumb = `<path d="M172 214L128 172C116 160 132 142 146 154L184 188Z" fill="#8f96a4" stroke="#b6bcc8" stroke-width="1.4"/>`
const badge = (k: Kit, x: number, y: number): string => at(x, y, `<g opacity="1">${an('opacity', [[0, 1], [0.5, 0.45, 'io'], [1, 1, 'io'], [1.5, 0.45, 'io'], [2, 1, 'io'], [2.5, 0.45, 'io'], [3, 1, 'io'], [3.5, 0.45, 'io'], [4, 1, 'io']])}${pill(0, 0, k.L('lowAmmo'), fit(k.L('lowAmmo')), C.red)}</g>`)

export const PAIRS4: Record<string, Demo> = {
  'feed-each': { key: 2.4, draw: (k) => { const one = line(k, 'you', 'grunt'); return pair(k, field(k), duo(k) + show(at(TX, 46, one, 1.1) + text(80, 98, '×3', { size: 20, w: 800, c: C.hi }), 1.7), duo(k) + stack([one, line(k, 'you', 'elite'), one], three2, TX, 46, { s: 1.1 })) } },
  'feed-clear': { key: 2, draw: (k) => { const base = at(80, 172, pawn(k, 'foe'), 1.35) + at(80, 128, cross()); return pair(k, field(k), base + rowsAt(three(k), TX, 90), base + rowsAt(three(k), 62, 34, 19, 0.76)) } },
  'feed-few': { key: 2.6, draw: (k) => { const r = three(k), l = [...r, r[1], r[0], r[2], r[1]]; return pair(k, field(k), rowsAt(l, TX, 36, 23), duo(k) + at(TX, 40, r[0], 1.1) + at(TX, 67, r[1], 1.1) + `<g opacity=".45">${at(TX, 94, r[2], 1.1)}</g>`) } },
  'feed-order': { key: 2.2, draw: (k) => { const r = three(k); return pair(k, field(k), duo(k) + r.map((x, i) => show(at(TX, 46 + i * 27, x, 1.1), three2[i])).join('') + show(at(80, 142, `<path d="M0 -8V6M-6 0L0 7L6 0" stroke="${C.dim}" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`), 1.9), duo(k) + stack(r, three2, TX, 46, { s: 1.1, gap: 27 })) } },
  'feed-fade': { key: 2.9, draw: (k) => { const r = three(k); return pair(k, field(k), duo(k) + rowsAt(r, TX, 46), duo(k) + r.map((x, i) => op([[0, 1], [2.4 - i * 0.6, 1], [2.8 - i * 0.6, 0, 'io'], [3.8, 0], [4, 1]], at(TX, 46 + i * 27, x, 1.1))).join('')) } },
  'feed-icon': { key: 1.5, draw: (k) => pair(k, field(k), duo(k) + [0, 1, 2].map((i) => `<rect x="8" y="${46 + i * 27}" width="144" height="22" rx="6" fill="#0b0c0f" fill-opacity=".8"/>${text(80, 60.5 + i * 27, k.L('feedText'), { size: 9, c: C.hi })}`).join(''), duo(k) + rowsAt([line(k, 'you', 'grunt'), line(k, 'you', 'elite', { icon: gunIcon }), line(k, 'you', 'grunt', { icon: boltIcon })], TX, 46)) },
  'feed-team': { key: 1.5, draw: (k) => { const v = (s: boolean): string => duo(k) + rowsAt([sided(k, 'ally', 'grunt', false, s), sided(k, 'elite', 'ally', true, s), sided(k, 'you', 'elite', false, s)], TX, 46); return pair(k, field(k), v(false), v(true)) } },
  'lay-now': { key: 1.5, draw: (k) => { const base = at(80, 162, pawn(k), 1.15), need = at(8, 36, life(k, 50)); return pair(k, field(k), base + need + minimap(k, 132, 56) + tasks(k, 8, 72) + tag(106, 84, 46, 40) + text(129, 100, '12 / 90', { size: 9, c: C.hi }) + text(129, 115, '1 240', { size: 9 }) + tag(8, 112, 60, 22) + text(38, 126.5, k.L('allQuests'), { size: 8.5 }) + at(20, 0, hotbar(k, 4, 172, 22)), base + need + at(20, 0, hotbar(k, 4, 172, 22))) } },
  'lay-center': { key: 1.5, draw: (k) => { const base = at(48, 176, pawn(k)) + at(112, 176, pawn(k, 'foe')); return pair(k, field(k), base + tasks(k, 38, 96) + at(26, 134, life(k, 66)) + minimap(k, 80, 72), base + at(8, 36, life(k, 46)) + minimap(k, 134, 54, 0.9) + `<ellipse cx="80" cy="134" rx="66" ry="48" fill="none" stroke="${C.focus}" stroke-width="1.6" stroke-dasharray="6 5"/>`) } },
  'lay-near': { key: 0.1, draw: (k) => { const base = at(80, 168, pawn(k, 'foe'), 1.15) + at(80, 100, cross()); return pair(k, field(k), base + at(40, 186, badge(k, 0, 0), 0.8), base + badge(k, 80, 72)) } },
  'lay-safe': { key: 1.5, draw: (k) => { const base = at(80, 146, pawn(k), 1.1); return pair(k, field(k), base + at(-12, 34, life(k, 50)) + minimap(k, 154, 44) + at(-14, 14, hotbar(k, 4, 172, 26)), base + at(16, 40, life(k, 40)) + minimap(k, 124, 58, 0.9) + hotbar(k, 24, 158, 24) + dash(8, 32, 144, 158)) } },
  'lay-size': { key: 1.5, draw: (k) => { const s = (n: number): string => at(12, 42, life(k, 40) + tasks(k, 2, 34), n), knob = (x: number): string => slider(46, 180, 68, `<circle cx="${x}" cy="180" r="7" fill="${C.hi}"/>`) + text(34, 183, 'A', { size: 9, w: 700 }) + text(128, 185, 'A', { size: 16, w: 700, c: C.hi }); return pair(k, field(k), s(0.62), s(1.55) + knob(104)) } },
  'lay-move': { key: 2, draw: (k) => pair(k, field(k), at(46, 170, pawn(k), 1.15) + buttons(k, 136, 166) + thumb, at(46, 170, pawn(k), 1.15) + mv('translate', [[0.5, '136 166'], [1.4, '112 118', 'io'], [3.4, '112 118'], [3.9, '136 166', 'io']], buttons(k, 0, 0)) + thumb) },
  'lay-see': { key: 1.5, draw: (k) => { const me = at(80, 188, pawn(k), 1.1), t = (y: number, s: string): string => text(24, y, s, { a: 'start', size: 13, w: 700, c: '#fff' }), words = t(74, k.L('collect')) + t(98, k.L('reach')); return pair(k, bright, me + words, me + `<rect x="12" y="52" width="136" height="60" rx="9" fill="#0b0c0f" fill-opacity=".86"/>` + words) } }
}
