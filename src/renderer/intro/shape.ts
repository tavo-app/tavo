export type P = [number, number]

export const clamp = (x: number): number => Math.min(1, Math.max(0, x))
export const mix = (a: number, b: number, p: number): number => a + (b - a) * p
export type Ease = (q: number) => number
export function bezier(x1: number, y1: number, x2: number, y2: number): Ease {
  const at = (t: number, a: number, b: number): number => 3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t
  return (q) => {
    if (q <= 0 || q >= 1) return clamp(q)
    let l = 0, r = 1
    for (let j = 0; j < 23; j++) { const m = (l + r) / 2; if (at(m, x1, x2) < q) l = m; else r = m }
    return at((l + r) / 2, y1, y2)
  }
}
const soft = bezier(.4, 0, .2, 1), inOut = bezier(.65, 0, .2, 1), pullIn = bezier(.55, 0, .75, .35), out = bezier(.2, .8, .25, 1)
/** AV-03 的 velvet：变形各段共用 */
const velvet = bezier(1 / 3, 0, 2 / 3, 1)
export const seg = (x: number, a: number, b: number, e: Ease = soft): number => e(clamp((x - a) / (b - a)))

/** 图标 / 字标在画布上的缩放 */
const ICON = .47, WORD = 1.81
const icon = ([x, y]: P): P => [600 + (x - 512) * ICON, 337.5 + (y - 512) * ICON]
const word = ([x, y]: P, dx: number): P => [600 + (x + dx - 147.5) * WORD, 337.5 + (y - 50) * WORD]
const iconT: P[] = [[292, 383.2], [499.5, 383.2], [499.5, 441.3], [424.8, 441.3], [424.8, 648.8], [366.7, 648.8], [366.7, 441.3], [292, 441.3]]
const wordT: P[] = [[7, 18], [57, 18], [57, 28.6], [37.3, 28.6], [37.3, 82], [26.7, 82], [26.7, 28.6], [7, 28.6]]
const LAMBDA = 'M64,82L85.87,18L94.13,18L116,82L104.8,82L90,38.69L75.2,82Z'
const VEE = 'M124,18L145.87,82L154.13,82L176,18L164.8,18L150,61.31L135.2,18Z'
export const LETTER_O = 'M205,18H214A21,21 0 0 1 235,39V61A21,21 0 0 1 214,82H205A21,21 0 0 1 184,61V39A21,21 0 0 1 205,18ZM205,28.6A10.4,10.4 0 0 0 194.6,39V61A10.4,10.4 0 0 0 205,71.4H214A10.4,10.4 0 0 0 224.4,61V39A10.4,10.4 0 0 0 214,28.6Z'
export const LETTERS = LAMBDA + VEE + LETTER_O
export const poly = (p: P[]): string => 'M' + p.map((q) => q.map((v) => +v.toFixed(3)).join(',')).join('L') + 'Z'
export const roundRect = (x: number, y: number, w: number, h: number, r: number): string =>
  `M${x + r},${y}h${w - 2 * r}a${r},${r} 0 0 1 ${r},${r}v${h - 2 * r}a${r},${r} 0 0 1 ${-r},${r}h${-(w - 2 * r)}a${r},${r} 0 0 1 ${-r},${-r}v${-(h - 2 * r)}a${r},${r} 0 0 1 ${r},${-r}Z`
export const LETTER_T = poly(wordT)
export const CURSOR = roundRect(248, 71.4, 40, 10.6, 3.5)
export const WORD_TRANSFORM = `translate(600 337.5) scale(${WORD}) translate(-147.5 -50)`

// ---- 图标 → 字标。帧号是 60fps 成片里的编号，开场按 OPENING_MS 压快着走 ----
const OPEN = 88, TYPE = [142, 154, 167]
// TO = 最后一个字落位收完的那一帧（167 + 16）：早停一帧，换成变形时字标就会横跳一下
const FROM = 22, TO = 183
/** 图标到字标打完要多久 */
export const OPENING_MS = 1200
export const openingFrame = (ms: number): number => mix(FROM, TO, clamp(ms / OPENING_MS))
export const HOLD_MS = 200
/** 光标眨眼一整圈（毫秒），前半亮后半灭 */
const BLINK_MS = 1060
export const cursorOn = (ms: number): boolean => ms < OPENING_MS || (ms - OPENING_MS) % BLINK_MS < BLINK_MS / 2

export interface Ring { on: boolean; opacity: number; line: number; fill: number }
export interface Opening {
  tee: string; cursor: string; teeStroke: number; cursorStroke: number; color: string
  outer: Ring; inner: Ring; ringShape: string
  letters: string; wipe: number
}
export function opening(f: number): Opening {
  const m = seg(f, OPEN + 2, OPEN + 44, inOut)
  const typed = TYPE.reduce((n, a) => n + seg(f, a, a + 8, out), 0)
  const dx = 90 - 30 * TYPE.reduce((n, a) => n + seg(f, a, a + 16), 0)
  const T = iconT.map((p, i): P => { const a = icon(p), b = word(wordT[i], dx); return [mix(a[0], b[0], m), mix(a[1], b[1], m)] })
  const a = icon([565.96, 610.48]), b = word([68 + 60 * typed, 71.4], dx)
  const cursor = roundRect(mix(a[0], b[0], m), mix(a[1], b[1], m), mix(166.04 * ICON, 40 * WORD, m), mix(38.35 * ICON, 10.6 * WORD, m), mix(14.75 * ICON, 3.5 * WORD, m))
  // 波纹被收进去时，字形轻轻鼓一下
  const gulp = (at: number): number => { const d = f - at; return d < 0 || d > 16 ? 0 : Math.sin(Math.PI * Math.pow(d / 16, .6)) }
  const fat = 9 * gulp(71) + 13 * gulp(82)
  // 起手微微外扩再收。外圈最多扩 1.5：再多，T 与光标之间那个缺口会挤成一截断线
  const swell = seg(f, 8, 42)
  const ring = (off: number, grow: number, from: number, to: number, opacity: number): Ring => {
    const k = seg(f, from, to, pullIn), d = (off + grow * swell) * (1 - k)
    return { on: d > .5, opacity: mix(opacity, 1, k), line: (2 * d + 8) * ICON, fill: Math.max(0, 2 * d - 8) * ICON }
  }
  const tee = poly(T)
  return {
    tee, cursor, teeStroke: mix((4 + fat) * ICON, 1.9 * WORD, m), cursorStroke: fat * ICON,
    color: `rgb(${[245, 243, 238].map((v) => Math.round(mix(v, 250, m))).join()})`,
    outer: ring(84, 1.5, 52, 84, .5), inner: ring(42, 5, 46, 73, 1), ringShape: tee + cursor,
    letters: `translate(600 337.5) scale(${WORD}) translate(${dx - 147.5} -50)`, wipe: Math.max(0, 60 * typed + 3)
  }
}

// ---- 字标 → 指针（AV-03 hinge）。g：0 = 字标原样，1 = 合成好的指针 ----
const glyphA: P[] = [[-26, 64], [-4.13, 0], [4.13, 0], [26, 64], [14.8, 64], [0, 20.69], [-14.8, 64]]
const glyphV: P[] = [[-26, -64], [-4.13, 0], [4.13, 0], [26, -64], [14.8, -64], [0, -20.69], [-14.8, -64]]
/** 指针的两块，尖端在原点。和应用里的指针 SVG 是同一组点（shape.test.ts 比对） */
export const ARROW_A: P[] = [[-31, 61], [-.65, 0], [.65, 0], [31, 61], [17, 48], [0, 33], [-17, 48]]
export const ARROW_V: P[] = [[-16, 53], [-1.6, 73], [1.6, 73], [16, 53], [10, 49], [0, 61], [-10, 49]]
const between = (a: P[], b: P[], t: number): P[] => a.map(([x, y], i) => [mix(x, b[i][0], t), mix(y, b[i][1], t)])
const tint = (u: number, to: number[]): string => `rgb(${to.map((c) => Math.round(mix(250, c, u))).join()})`
/** AV-03 里字标是 1.31 倍，这里 1.81 倍：整套动作按同一比例放大 */
const K = WORD / 1.31
export interface Morph { transform: string; head: string; fin: string; ice: string; blue: string; fade: number; spread: number; curColor: string }
export function morph(g: number): Morph {
  const s = (a: number, b: number): number => seg(g, a, b, velvet)
  const shape = s(.07, .87), x = s(.243, .956), y = s(.045, .552)
  // V 先变短，两个尖从 Λ 右脚外侧绕过去
  const dip = 22.5 * s(.188, .491) * (1 - s(.538, .988))
  const tail = ARROW_V.map(([px, py]): P => [px, py - 73])
  const fin = between(glyphV, tail, y).map(([px, py]): P => [px + 60 * (1 - x), py + 64 + 9 * y + dip])
  const tip = morphTip(g)
  const gone = s(.04, .94), warm = s(0, .3) * (1 - s(.38, .93))
  return {
    transform: `translate(${tip.x} ${tip.y}) rotate(${tip.tilt}) scale(${tip.scale})`,
    head: poly(between(glyphA, ARROW_A, shape)), fin: poly(fin),
    ice: tint(shape, [247, 249, 255]), blue: tint(s(0, .52), [155, 181, 255]),
    fade: 1 - s(.08, .89), spread: 20 * gone, curColor: tint(.58 * warm, [160, 185, 255])
  }
}
export function morphTip(g: number): { x: number; y: number; scale: number; tilt: number } {
  const s = (a: number, b: number): number => seg(g, a, b, velvet)
  // AV-03 的坐标（字标 1.31 倍）绕画面中心放大
  const x = mix(600 + (90 - 147.5) * 1.31, 548, s(0, 1)), y = mix(337.5 - 32 * 1.31, 259, s(0, .93))
  return { x: 600 + (x - 600) * K, y: 337.5 + (y - 337.5) * K, scale: mix(1.31, .99, s(.08, .95)) * K, tilt: -7 * s(.42, 1) }
}

// ---- 飞向真实鼠标（屏幕像素）。终点每帧取实时位置，所以途中晃鼠标也追得上 ----
export const MORPH_MS = 360
export const FLY_MS = 420
/** 与 tavo-av.svg 的 rotate / scale 一致，落地那一帧才能和真指针对上 */
export const LAND = { scale: .231, tilt: -29 }
export interface Pt { x: number; y: number }
export function flight(q: number, from: Pt & { scale: number; tilt: number }, to: Pt): Pt & { scale: number; tilt: number; edge: number } {
  const p = bezier(.42, 0, .2, 1)(q), dx = to.x - from.x, side = dx >= 0 ? 1 : -1
  // 先顺着箭头朝向冲出去，再拐向鼠标
  const lift = Math.min(150, 60 + Math.hypot(dx, to.y - from.y) * .18)
  const on = (a: number, b: number, c: number, d: number): number => (1 - p) ** 3 * a + 3 * p * (1 - p) ** 2 * b + 3 * p * p * (1 - p) * c + p ** 3 * d
  return {
    x: on(from.x, from.x + side * lift * .35, to.x + side * lift * .45, to.x),
    y: on(from.y, from.y - lift, to.y - lift * .25, to.y),
    scale: mix(from.scale, LAND.scale, bezier(.3, 0, .25, 1)(q)),
    tilt: mix(from.tilt, LAND.tilt, p) + side * 26 * Math.sin(Math.PI * q) * (1 - q),
    edge: seg(q, .45, .9)
  }
}
