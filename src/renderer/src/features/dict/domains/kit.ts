
export const W = 320
export const H = 200
export const T = 4
export const C = {
  hi: '#f0f2f6', mid: '#b6bcc8', dim: '#8a909c', line: '#474d58', fill: '#2c3038', bg: '#0e0f12',
  focus: '#f0b65a', red: '#e8695f', green: '#4fb98a', blue: '#6ea8fe'
} as const

/** 画一张图要的上下文。up / dn 是涨跌色：中文界面红涨绿跌，英文界面反过来 */
export interface Kit { p: string; L: (key: string) => string; up: string; dn: string }
export interface Demo { /** 减弱动效时停在第几秒 */ key: number; draw: (k: Kit) => string; sound?: boolean }

export type Ease = 'lin' | 'out' | 'in' | 'io'
export type Frame = [number, string | number, Ease?]
const EASE: Record<Ease, string> = { lin: '0 0 1 1', out: '.2 .75 .2 1', in: '.5 0 .9 .5', io: '.45 0 .2 1' }
const num = (v: string | number): string => (typeof v === 'number' ? String(+v.toFixed(3)) : v)

function track(frames: Frame[]): string {
  const f = [...frames]
  if (f[0][0] > 0) f.unshift([0, f[0][1]])
  if (f[f.length - 1][0] < T) f.push([T, f[f.length - 1][1]])
  return `values="${f.map((x) => num(x[1])).join(';')}" keyTimes="${f.map((x) => num(x[0] / T)).join(';')}" calcMode="spline" keySplines="${f.slice(1).map((x) => EASE[x[2] ?? 'lin']).join(';')}" dur="${T}s" repeatCount="indefinite"`
}
/** 属性动画；帧 = [秒, 值, 进入这一帧的缓动] */
export const an = (attr: string, frames: Frame[]): string => `<animate attributeName="${attr}" ${track(frames)}/>`
export const tf = (type: 'translate' | 'rotate' | 'scale', frames: Frame[]): string => `<animateTransform attributeName="transform" type="${type}" ${track(frames)}/>`
export const at = (x: number, y: number, inner: string, s = 1): string => `<g transform="translate(${x} ${y})${s === 1 ? '' : ` scale(${s})`}">${inner}</g>`
/** 会动的一组：anims 只放一条 tf（几条叠加就套几层） */
export const mv = (type: 'translate' | 'rotate' | 'scale', frames: Frame[], inner: string): string => `<g>${tf(type, frames)}${inner}</g>`
export const op = (frames: Frame[], inner: string): string => `<g opacity="${num(frames[0][1])}">${an('opacity', frames)}${inner}</g>`
export const show = (inner: string, a: number, b = 3.7, d = 0.18): string => op([[a, 0], [a + d, 1, 'out'], [b, 1], [Math.min(b + 0.25, T), 0, 'io']], inner)
export const text = (x: number, y: number, s: string | number, o: { size?: number; w?: number; c?: string; a?: string } = {}): string =>
  `<text x="${x}" y="${y}" font-size="${o.size ?? 10}" font-weight="${o.w ?? 500}" fill="${o.c ?? C.mid}" text-anchor="${o.a ?? 'middle'}">${s}</text>`
export const shake = (ts: number[], inner: string, k = 3): string =>
  mv('translate', ts.flatMap((t): Frame[] => [[t, '0 0'], [t + 0.05, `${k} ${-k * 0.5}`], [t + 0.11, `${-k} ${k * 0.4}`], [t + 0.17, `${k * 0.5} 0`], [t + 0.24, '0 0']]), inner)

const defs = (p: string): string => `<defs><linearGradient id="${p}sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1a1d24"/><stop offset=".72" stop-color="#2d323d"/><stop offset="1" stop-color="#3a404d"/></linearGradient><linearGradient id="${p}gnd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2e37"/><stop offset="1" stop-color="#121418"/></linearGradient><radialGradient id="${p}moon"><stop offset="0" stop-color="#dfe5f2" stop-opacity=".34"/><stop offset="1" stop-color="#dfe5f2" stop-opacity="0"/></radialGradient><radialGradient id="${p}board" cx=".5" cy=".3" r=".9"><stop offset="0" stop-color="#1e2128"/><stop offset="1" stop-color="${C.bg}"/></radialGradient><linearGradient id="${p}hero" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".45" stop-color="#c9ceda"/><stop offset="1" stop-color="#767d8c"/></linearGradient><linearGradient id="${p}foe" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8b92a1"/><stop offset=".5" stop-color="#565c69"/><stop offset="1" stop-color="#2b2f37"/></linearGradient><linearGradient id="${p}blade" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#9aa1af"/><stop offset="1" stop-color="#fff"/></linearGradient><linearGradient id="${p}gloss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".32"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".22"/></linearGradient><linearGradient id="${p}area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".2"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><linearGradient id="${p}trail" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity=".95"/></linearGradient><radialGradient id="${p}hit"><stop offset="0" stop-color="#fff"/><stop offset=".35" stop-color="${C.focus}" stop-opacity=".75"/><stop offset="1" stop-color="${C.focus}" stop-opacity="0"/></radialGradient><radialGradient id="${p}hurt" cx=".5" cy=".5" r=".72"><stop offset=".45" stop-color="${C.red}" stop-opacity="0"/><stop offset="1" stop-color="${C.red}" stop-opacity=".9"/></radialGradient><filter id="${p}soft" x="-120%" y="-120%" width="340%" height="340%"><feGaussianBlur stdDeviation="7"/></filter><filter id="${p}sh" x="-40%" y="-40%" width="180%" height="200%"><feDropShadow dx="0" dy="4" stdDeviation="5" flood-color="#000" flood-opacity=".5"/></filter></defs>`
export const wrap = (k: Kit, inner: string): string =>
  `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" font-family="-apple-system,BlinkMacSystemFont,'PingFang SC','Helvetica Neue',sans-serif">${defs(k.p)}${inner}</svg>`

// ── 底景：战斗场景 / 平板，只有这两种 ──
const GROUND = '#606877'
export const sky = (k: Kit, gy = 146): string => `<rect x="-220" y="-10" width="760" height="${H + 20}" fill="url(#${k.p}sky)"/><circle cx="228" cy="52" r="70" fill="url(#${k.p}moon)"/><circle cx="228" cy="52" r="13" fill="#dfe5f2" opacity=".5"/><path d="M-220 ${gy}V${gy - 44}L-150 ${gy - 70}L-96 ${gy - 34}L-40 ${gy - 58}L0 ${gy - 38}L38 ${gy - 62}L70 ${gy - 40}L112 ${gy - 78}L158 ${gy - 34}L196 ${gy - 56}L240 ${gy - 28}L282 ${gy - 60}L340 ${gy - 34}L392 ${gy - 72}L452 ${gy - 36}L540 ${gy - 60}V${gy}Z" fill="#262a33"/><path d="M-220 ${gy}V${gy - 14}L-120 ${gy - 28}L-40 ${gy - 12}L52 ${gy - 30}L104 ${gy - 12}L170 ${gy - 24}L236 ${gy - 10}L290 ${gy - 26}L380 ${gy - 12}L460 ${gy - 28}L540 ${gy - 14}V${gy}Z" fill="#1e2129"/>`
export const ground = (k: Kit, gy = 146): string => `<rect x="-220" y="${gy}" width="760" height="${H + 10 - gy}" fill="url(#${k.p}gnd)"/><path d="M-220 ${gy}H540" stroke="${GROUND}" stroke-opacity=".6"/><path d="M118 ${gy}L70 200M202 ${gy}L250 200M160 ${gy}V200M50 ${gy}L-60 200M270 ${gy}L380 200" stroke="#fff" stroke-opacity=".045"/>`
export const scene = (k: Kit, gy = 146): string => sky(k, gy) + ground(k, gy)
export const board = (k: Kit): string => `<rect width="${W}" height="${H}" fill="url(#${k.p}board)"/>`
export const grid = (x: number, y: number, w: number, h: number, rows = 4): string =>
  Array.from({ length: rows + 1 }, (_, i) => `<path d="M${x} ${y + (h / rows) * i}h${w}" stroke="#fff" stroke-opacity=".06"/>`).join('')

// ── 棋子 ──
const BODY = 'M-13 0C-13 -7 -8 -11 -7 -24C-7 -31 7 -31 7 -24C8 -11 13 -7 13 0C13 4 -13 4 -13 0Z'
export const shadow = `<ellipse cx="2" cy="3" rx="19" ry="4.5" fill="#000" opacity=".45"/>`
export const pawn = (k: Kit, who: 'hero' | 'foe' = 'hero', over = '', sh = true): string =>
  `${sh ? shadow : ''}<path d="${BODY}" fill="url(#${k.p}${who})"/><path d="M-9 -28C-6 -25 6 -25 9 -28L8 -24C5 -22 -5 -22 -8 -24Z" fill="url(#${k.p}${who})"/><circle cy="-37" r="9" fill="url(#${k.p}${who})"/>${who === 'foe' ? `<path d="M-7.6 -38.5h7" stroke="${C.red}" stroke-width="2.2" stroke-linecap="round"/>` : ''}<path d="M-6 -41a7.2 7.2 0 0 1 6 -3.4" stroke="#fff" stroke-opacity=".55" stroke-width="1.2" fill="none" stroke-linecap="round"/>${over}`
/** 只有轮廓的棋子（透视描边、判定、剪影） */
export const shape = (attrs: string): string => `<g ${attrs}><path d="${BODY}"/><circle cy="-37" r="9"/></g>`
/** 受击变白：叠在棋子上 */
export const flash = (ts: number[], hold = 0.05, d = 0.16): string =>
  `<g fill="#fff" opacity="0">${an('opacity', ts.flatMap((t): Frame[] => [[t - 0.01, 0], [t, 0.95], [t + hold, 0.95], [t + hold + d, 0, 'in']]))}<path d="${BODY}"/><circle cy="-37" r="9"/></g>`
const blade = (k: Kit): string => `<path d="M-7 -1.6h9v3.2h-9z" fill="#5a606d"/><path d="M1 -5h3v10H1z" fill="#8f96a4"/><path d="M4 -2.6L44 -2L51 .4L44 2.6L4 2.6Z" fill="url(#${k.p}blade)"/>`
/** 拿刀的手：放进棋子的组里；under 画在刀下面（刀光） */
export const arm = (k: Kit, frames: Frame[], under = ''): string => at(7, -20, under + mv('rotate', frames, blade(k)))
export const SPIKES = (r0: number, r1: number, r2: number, sw = 1.8): string =>
  [8, 62, 118, 172, 238, 300].map((a, i) => `<path transform="rotate(${a})" d="M${r0} 0H${i % 2 ? r1 : r2}" stroke="#fff" stroke-width="${sw}" stroke-linecap="round"/>`).join('')
/** 命中：光团 + 圈 + 放射短线 */
export const impact = (k: Kit, x: number, y: number, t: number, s = 1): string =>
  at(x, y, `<g opacity="0">${an('opacity', [[t - 0.01, 0], [t, 1], [t + 0.42, 0, 'in']])}<circle r="${26 * s}" fill="url(#${k.p}hit)"/><circle r="6" fill="none" stroke="${C.focus}" stroke-width="2">${an('r', [[t, 6], [t + 0.42, 32 * s, 'out']])}</circle>${SPIKES(15 * s, 27 * s, 34 * s)}</g>`)

// ── 通用零件 ──
/** 「看这里」：四个角标收拢到位。一张图最多一处 */
export const focus = (x: number, y: number, w: number, h: number, a: number, b = 3.6): string => {
  const c = (cx: number, cy: number, r: number): string => `<path transform="translate(${cx} ${cy}) rotate(${r})" d="M0 8V3Q0 0 3 0H8"/>`
  return at(x + w / 2, y + h / 2, op([[a, 0], [a + 0.22, 1, 'out'], [b, 1], [b + 0.25, 0]], `<g fill="none" stroke="${C.focus}" stroke-width="2" stroke-linecap="round">${tf('scale', [[a, 1.25], [a + 0.36, 1, 'out']])}${c(-w / 2, -h / 2, 0)}${c(w / 2, -h / 2, 90)}${c(w / 2, h / 2, 180)}${c(-w / 2, h / 2, 270)}</g>`))
}
export const bar = (k: Kit, x: number, y: number, w: number, h: number, c: string, width?: Frame[], under = ''): string => {
  const a = width ? an('width', width) : ''
  return `<rect x="${x - 2}" y="${y - 2}" width="${w + 4}" height="${h + 4}" rx="${h / 2 + 2}" fill="#0b0c0f" fill-opacity=".82" stroke="#fff" stroke-opacity=".14"/>${under}<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${c}">${a}</rect><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="url(#${k.p}gloss)">${a}</rect>`
}
export const slot = (k: Kit, x: number, y: number, s: number, icon: string, o = 1): string =>
  at(x, y, `<g opacity="${o}"><rect width="${s}" height="${s}" rx="${s * 0.24}" fill="#20232a" stroke="#fff" stroke-opacity=".16"/>${at(s / 2, s / 2, icon, s / 40)}<rect width="${s}" height="${s}" rx="${s * 0.24}" fill="url(#${k.p}gloss)" opacity=".5"/></g>`)
export const ICON = {
  bolt: `<path d="M3 -14L-9 3H-1L-3 14L9 -4H1Z" fill="${C.blue}"/>`,
  drop: `<path d="M0 -13C6 -5 9 -1 9 4A9 9 0 0 1 -9 4C-9 -1 -6 -5 0 -13Z" fill="${C.mid}"/>`,
  shield: `<path d="M0 -13L11 -8V1C11 7 6 11 0 14C-6 11 -11 7 -11 1V-8Z" fill="${C.mid}"/>`,
  star: `<path d="M0 -13L3.6 -4.4L13 -4L5.6 2L8 11L0 6L-8 11L-5.6 2L-13 -4L-3.6 -4.4Z" fill="${C.mid}"/>`,
  flame: `<path d="M1 -14C3 -7 10 -4 9 4A9 9 0 0 1 -9 5C-9 0 -5 -2 -4 -7C-1 -6 1 -9 1 -14Z" fill="${C.red}"/>`,
  boot: `<path d="M-12 -7L-4 0L-12 7M-2 -7L6 0L-2 7" stroke="${C.green}" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
} as const
export const pill = (x: number, y: number, s: string, w: number, c: string = C.mid): string =>
  `<rect x="${x - w / 2}" y="${y - 9}" width="${w}" height="18" rx="9" fill="#0b0c0f" fill-opacity=".72" stroke="${c}" stroke-opacity=".4"/>${text(x, y + 3.6, s, { c })}`
/** 按字数估胶囊宽度：中日韩一字 10、其余 5.8 */
export const fit = (s: string): number => Math.max(40, 20 + [...s].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e80 ? 10 : 5.8), 0))
export type Seg = [from: number, to: number, label: string, on?: boolean]
const TX = 28
const TS = (W - 56) / T
export const segRow = (k: Kit, y: number, segs: Seg[]): string =>
  `<rect x="${TX - 4}" y="${y - 4}" width="${W - 48}" height="18" rx="9" fill="#0b0c0f" fill-opacity=".8" stroke="#fff" stroke-opacity=".1"/>` + segs.map(([a, b, , on]) => `<rect x="${TX + a * TS + 1}" y="${y}" width="${(b - a) * TS - 2}" height="10" rx="5" fill="${on ? C.focus : C.line}"/><rect x="${TX + a * TS + 1}" y="${y}" width="${(b - a) * TS - 2}" height="10" rx="5" fill="url(#${k.p}gloss)" opacity=".6"/>`).join('')
const segText = (y: number, segs: Seg[]): string => segs.map(([a, b, s, on]) => (s ? text(TX + ((a + b) / 2) * TS, y, s, { c: on ? C.focus : C.dim, w: on ? 600 : 500 }) : '')).join('')
export const playhead = (y0: number, y1: number): string => mv('translate', [[0, `${TX} 0`], [T, `${W - TX} 0`]], `<path d="M0 ${y0}V${y1}" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cy="${y0 - 1}" r="3.2" fill="#fff"/>`)
/** 时间条：一条横条分几段，指针匀速走 */
export const timeline = (k: Kit, y: number, segs: Seg[]): string => segRow(k, y, segs) + segText(y + 27, segs) + playhead(y - 5, y + 15)
/** 左右对比。star = 想让人看的那一边 */
export const versus = (k: Kit, bg: string, left: string, right: string, la: string, ra: string, star: 'l' | 'r' | '' = 'r'): string =>
  `<clipPath id="${k.p}l"><rect width="159" height="${H}"/></clipPath><clipPath id="${k.p}r"><rect x="161" width="159" height="${H}"/></clipPath>${bg}<g clip-path="url(#${k.p}l)">${left}</g><g clip-path="url(#${k.p}r)">${at(160, 0, right)}</g><path d="M160 0V${H}" stroke="${C.bg}" stroke-width="3"/>${pill(80, 18, la, fit(la), star === 'l' ? C.focus : C.mid)}${pill(240, 18, ra, fit(ra), star === 'r' ? C.focus : C.mid)}`

// ── 走势图零件 ──
export type Bar4 = [open: number, close: number, high: number, low: number]
/** 价格（0–100）→ 纵坐标 */
export const Y = (v: number): number => 172 - v * 1.36
export const candle = (k: Kit, x: number, [o, c, hi, lo]: Bar4, w = 11, color?: string): string => {
  const col = color ?? (c >= o ? k.up : k.dn)
  const y = Y(Math.max(o, c))
  const h = Math.max(2, Math.abs(o - c) * 1.36)
  const r = `x="${x - w / 2}" y="${num(y)}" width="${w}" height="${num(h)}" rx="2"`
  return `<path d="M${x} ${num(Y(hi))}V${num(Y(lo))}" stroke="${col}" stroke-width="${w > 20 ? 3 : 1.6}" stroke-linecap="round"/><rect ${r} fill="${col}"/><rect ${r} fill="url(#${k.p}gloss)" opacity=".7"/>`
}
/** 一根接一根冒出来的 K 线 */
export const candles = (k: Kit, list: Bar4[], x0: number, dx: number, o: { w?: number; t0?: number; dt?: number; color?: (b: Bar4) => string } = {}): string =>
  list.map((b, i) => {
    const t = (o.t0 ?? 0.2) + i * (o.dt ?? 0.2)
    return op([[t, 0], [t + 0.18, 1, 'out'], [3.7, 1], [3.95, 0]], mv('translate', [[t, '0 8'], [t + 0.25, '0 0', 'out']], candle(k, x0 + i * dx, b, o.w ?? 11, o.color?.(b))))
  }).join('')
export type Pt = [x: number, v: number]
export const poly = (pts: Pt[]): string => 'M' + pts.map(([x, v]) => `${x} ${num(Y(v))}`).join('L')
/** 从左到右画出一条线 */
export const draw = (d: string, a: number, b: number, o: { c?: string; w?: number; ease?: Ease; end?: number } = {}): string =>
  `<path d="${d}" pathLength="1" fill="none" stroke="${o.c ?? C.hi}" stroke-width="${o.w ?? 2.6}" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1 2" opacity="0">${an('stroke-dashoffset', [[a, 1], [b, 0, o.ease ?? 'lin']])}${an('opacity', [[a, 0], [a + 0.04, 1], [o.end ?? 3.7, 1], [Math.min((o.end ?? 3.7) + 0.25, T), 0]])}</path>`
export const guide = (d: string, t: number, label?: { x: number; y: number; s: string; a?: string }, c: string = C.focus): string =>
  show(`<path d="${d}" stroke="${c}" stroke-width="1.8" stroke-dasharray="5 4" fill="none"/>${label ? text(label.x, label.y, label.s, { c, w: 600, a: label.a }) : ''}`, t)
export const dot = (x: number, v: number, t: number, c: string = C.hi): string => show(`<circle cx="${x}" cy="${num(Y(v))}" r="4.5" fill="${C.bg}" stroke="${c}" stroke-width="2"/>`, t)
