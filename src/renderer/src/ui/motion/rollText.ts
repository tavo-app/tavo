// 数字滚动 / 文案淡化的纯计算部分（2026-11-26，状态过渡小件）。渲染在 RollingNumber.tsx / SwapText.tsx。

export type RollCell =
  /** 一段不滚动的文字（原样输出） */
  | { kind: 'text'; key: string; text: string }
  /** 一位数字：digit 决定滚到第几格 */
  | { kind: 'digit'; key: string; digit: number }

/**
 * 把一段文字拆成「数字位 + 其余文字」。**key 从右往左数**：「9/10」变「10/10」时个位和后面的「/10」是同一批元素，
 * 只有新多出来的十位是新挂载的 —— 从左数的话每一位都会错位，整串一起乱滚。
 */
export function rollCells(text: string): RollCell[] {
  const parts = text.match(/\d|[^\d]+/g) ?? []
  const n = parts.length
  return parts.map((p, i) => {
    const key = String(n - 1 - i)
    return /^\d$/.test(p) ? { kind: 'digit', key: 'd' + key, digit: Number(p) } : { kind: 'text', key: 't' + key, text: p }
  })
}

export type RollPiece =
  /** 普通文字：断行交给浏览器，和纯文本一样 */
  | { kind: 'text'; key: string; text: string }
  /** 一个「词」：数字连同紧挨着它的字，渲染成不换行的一段（rollText.css 的 .ui-roll-w） */
  | { kind: 'word'; key: string; cells: RollCell[] }

// 纯文本里本来就会在两侧断开的字：空白、中日韩文字。词不跨过它们，整句里这些地方照常能折行
const WORD = /[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]*\d[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]*/gu

export function rollPieces(text: string): RollPiece[] {
  const raw: Array<{ word: boolean; text: string }> = []
  let at = 0
  for (const m of text.matchAll(WORD)) {
    if (m.index > at) raw.push({ word: false, text: text.slice(at, m.index) })
    raw.push({ word: true, text: m[0] })
    at = m.index + m[0].length
  }
  if (at < text.length) raw.push({ word: false, text: text.slice(at) })
  const n = raw.length
  return raw.map((p, i) => {
    const key = String(n - 1 - i)
    return p.word ? { kind: 'word', key: 'w' + key, cells: rollCells(p.text) } : { kind: 'text', key: 't' + key, text: p.text }
  })
}

/** 文案的「骨架」：数字段抹成 #。骨架没变 = 只是数字变了，滚数字就够；骨架变了才整句淡化替换 */
export const textSkeleton = (text: string): string => text.replace(/\d+/g, '#')

export type SwapState = { cur: string; prev: string | null; n: number }

export const swapInit = (text: string): SwapState => ({ cur: text, prev: null, n: 0 })

/** 同一个「接力标识」下，上一个实例最后显示的文案。live = 那个实例此刻还挂着（新实例渲染时旧的还没卸载）；at = 它卸载的时刻 */
export type SwapCarry = { text: string; live: boolean; at: number }

/** 旧实例卸载后多久之内挂上来的新实例还算「接着它换」。同一次提交里换位置是 0ms；留一点余量给分两次提交的情况 */
export const CARRY_MS = 200

/**
 * 带接力的初始状态：组件被**重挂**（换了父节点 / 换了标签类型）而不是原地更新时，新实例不知道上一句是什么，
 * 文案就又成了一帧换掉。给了接力记录、且它还新鲜、且文案骨架真的变了，就从「正在换」的状态起步。
 * roll = false（数字不滚，SmoothWidth 截断档）：只变数字也算变了，整句换（见 swapNext）。
 */
export function swapInitFrom(text: string, carried: SwapCarry | undefined, now: number, roll = true): SwapState {
  if (!carried || carried.text === text) return swapInit(text)
  if (!carried.live && now - carried.at > CARRY_MS) return swapInit(text)
  if (roll && textSkeleton(carried.text) === textSkeleton(text)) return swapInit(text)
  return { cur: text, prev: carried.text, n: 1 }
}

/**
 * 文案变了之后的下一个状态；不需要变时**返回原对象**（调用方靠引用相等判断要不要 setState）。
 * roll = false（数字不滚：SmoothWidth 截断档里只许有纯行内文字，SwapText.tsx 文件头）：没有数字自己滚这条路，只变数字也整句淡化替换，换字照样有过渡。
 */
export function swapNext(s: SwapState, text: string, roll = true): SwapState {
  if (s.cur === text) return s
  if (roll && textSkeleton(s.cur) === textSkeleton(text)) return { ...s, cur: text } // 只有数字变：不播淡化，n 不动（元素不重挂，数字才滚得起来）
  return { cur: text, prev: s.cur, n: s.n + 1 }
}

/** 退场那层播完了 */
export const swapSettled = (s: SwapState): SwapState => (s.prev === null ? s : { ...s, prev: null })
