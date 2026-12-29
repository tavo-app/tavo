import { joinSpeech, type SpokenTake } from '../../shared/islandDrop.ts'

export interface Span {
  id: number
  start: number
  end: number
  /** 这个落点的定稿已经有多少字落进正文了 */
  used: number
  /** 听到过字没有（没听到之前，范围是用户选中的原文，不能画成浅色） */
  heard: boolean
  /** 上一句落在句子中间，去掉了句尾的句号 */
  cut: boolean
  dead: boolean
}
export interface SpokenDoc {
  text: string
  sel: [number, number]
  spans: Span[]
  /** 用过的最大落点号 */
  top: number
}

export const newDoc = (text = ''): SpokenDoc => ({ text, sel: [text.length, text.length], spans: [], top: 0 })

const WORD = /[\w]/
const word = (c: string | undefined): boolean => !!c && WORD.test(c)

/** [a, b) 换成 len 个字之后，原来在 p 的位置挪到哪。newer：p 属于更晚的落点（两边都是空范围、叠在同一处时排在后面） */
function shift(p: number, a: number, b: number, len: number, newer: boolean): number {
  if (a === b && p === a) return newer ? p + len : p
  return p >= b ? p + len - (b - a) : p <= a ? p : a + len
}

/** 在光标 / 选区这里下一个新落点 */
export function anchor(doc: SpokenDoc): SpokenDoc {
  const [a, b] = doc.sel
  const id = doc.top + 1
  const spans = doc.spans.map((s) => (s.heard && a < s.end && b > s.start ? { ...s, dead: true } : s))
  return { ...doc, top: id, spans: [...spans, { id, start: a, end: b, used: 0, heard: false, cut: false, dead: false }] }
}

/** 用户改了字 */
export function edit(doc: SpokenDoc, text: string, sel: [number, number]): SpokenDoc {
  if (text === doc.text) return { ...doc, sel }
  const old = doc.text
  // 光标后面的字没动过：靠它定住改动的右边界（连着几个一样的字时，只比首尾会认错地方）
  let tail = text.length - sel[1]
  if (old.length < tail || old.slice(old.length - tail) !== text.slice(text.length - tail)) {
    tail = 0
    while (tail < old.length && tail < text.length && old[old.length - 1 - tail] === text[text.length - 1 - tail]) tail++
  }
  let a = 0
  const most = Math.min(old.length, text.length) - tail
  while (a < most && old[a] === text[a]) a++
  const b = old.length - tail
  const len = text.length - tail - a
  const spans = doc.spans.map((s) => {
    const hit = a < s.end && b > s.start
    return { ...s, dead: s.dead || hit, start: shift(s.start, a, b, len, false), end: shift(s.end, a, b, len, false) }
  })
  return { ...doc, text, sel, spans }
}

/** 听写有了新结果 */
export function hear(doc: SpokenDoc, takes: readonly SpokenTake[]): SpokenDoc {
  let d = doc
  for (const t of takes) {
    if (t.id > d.top) d = { ...d, top: t.id, spans: [...d.spans, { id: t.id, start: d.text.length, end: d.text.length, used: 0, heard: false, cut: false, dead: false }] }
    const s = d.spans.find((x) => x.id === t.id)
    if (s && !s.dead) d = put(d, s, t)
  }
  return d
}

function put(d: SpokenDoc, s: Span, t: SpokenTake): SpokenDoc {
  let fixed = t.settled.slice(s.used)
  if (!s.heard && !fixed && !t.interim) return d
  const left = d.text[s.start - 1]
  const right = d.text[s.end]
  let cut = s.cut
  if (fixed) {
    if (cut) fixed = (word(left) ? ', ' : '，') + fixed.trimStart() // i18n-allow: 补回两句之间的停顿，不是界面文字
    // 插在一句话中间：听写模型给每句都加的句号会把原来的句子断开
    const inside = !!right && right !== '\n'
    const bare = inside ? fixed.replace(/[。.]$/, '') : fixed
    cut = bare !== fixed
    fixed = bare
  }
  const lead = left && joinSpeech(left, fixed + t.interim).length > 1 + (fixed + t.interim).length ? ' ' : ''
  const body = joinSpeech(fixed, t.interim)
  // 这一句已经定稿、还没有新的字：补在后面的那个空格要留着
  const tip = body ? body[body.length - 1] : s.used ? left : undefined
  const trail = word(right) && word(tip) ? ' ' : ''
  const next = lead + body + trail
  if (s.heard && !fixed && d.text.slice(s.start, s.end) === next) return d
  const len = next.length
  const done = fixed ? lead.length + fixed.length : 0
  const live = s.id === d.top
  const spans = d.spans.map((x) =>
    x === s ? { ...s, start: s.start + done, end: s.start + len, used: t.settled.length, heard: true, cut }
      : { ...x, start: shift(x.start, s.start, s.end, len, x.id > s.id), end: shift(x.end, s.start, s.end, len, x.id > s.id) })
  const at = s.start + len - trail.length
  const sel: [number, number] = live ? [at, at] : [shift(d.sel[0], s.start, s.end, len, true), shift(d.sel[1], s.start, s.end, len, true)]
  return { ...d, text: d.text.slice(0, s.start) + next + d.text.slice(s.end), sel, spans }
}

/** 一次录音结束：眼前的字都算定了 */
export const settle = (doc: SpokenDoc): SpokenDoc => (doc.spans.length ? { ...doc, spans: [] } : doc)

export interface Piece { text: string; ghost: boolean }
/** 画的时候：哪几段还没定稿（浅色） */
export function pieces(doc: SpokenDoc): Piece[] {
  const out: Piece[] = []
  let at = 0
  for (const s of doc.spans.filter((x) => x.heard && !x.dead && x.end > x.start).sort((a, b) => a.start - b.start)) {
    if (s.start < at) continue
    if (s.start > at) out.push({ text: doc.text.slice(at, s.start), ghost: false })
    out.push({ text: doc.text.slice(s.start, s.end), ghost: true })
    at = s.end
  }
  if (at < doc.text.length) out.push({ text: doc.text.slice(at), ghost: false })
  return out
}
