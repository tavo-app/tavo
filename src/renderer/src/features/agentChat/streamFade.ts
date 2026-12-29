// 流式回复里「新到的字淡入」的纯逻辑（2026-11-26，前端质感排查 P4；实验报告 docs/2026-11-26-流式文字淡入-实验报告.html）。
//
// 为什么不能直接给新元素加淡入：助手正文走 renderMarkdown + dangerouslySetInnerHTML，流式时每次合并刷新（约 100ms）
// 整段 HTML 重写、子节点全部换新，任何「新元素淡入」都会让早就出现的旧字跟着整段重播。
// 做法（实验里的「包裹续播 · 按内容找回」）：每次重写后，把还在淡入的那几段字按**内容**在原位置附近找回、
// 重新包进 span，用负的 animation-delay 接着上一帧的进度播，淡完拆掉。按位置找不行：加粗 / 行内代码一闭合，
// 标记符被吃掉、后面的字整体左移，按位置包会把别的字淡一遍（实验量到错位 12 字，按内容找回是 0）。
//
// 这里只管字符串和偏移：哪几段要包、各自播到第几毫秒、落在哪些文本节点上。不碰 React / store；DOM 只有文件末尾的 clearFade
// （拆包裹，只用几个最小接口，为了能单测），单测 streamFade.test.ts；其余 DOM 与接入在 useStreamFade.ts。

/** 一段正在淡入的字：[s, e) 是它在上次全文里的位置，text 是那段字本身（下次按它找回），t0 是它出现的时刻 */
export interface FadeBatch { s: number; e: number; text: string; t0: number }
/** prevText：上次重写后的全文（判断这次哪些字是新到的） */
export interface FadeState { prevText: string; batches: FadeBatch[] }
/** 这次要包的一段：age = 已经播了多少毫秒（写成负的 animation-delay） */
export interface FadeRange { s: number; e: number; age: number }

/** 找回时在原位置前后各看多少个字 */
const SLACK = 16
/** 判断新字起点时，拿旧全文末尾多少个字去新全文里找 */
const TAIL = 12
/** 末尾那几个字自己被改写了（比如「1」被认成列表编号消失）时，最多往前退几个字再找 */
const TAIL_DROP_MAX = 4
/** 旧全文末尾在新全文里的搜索范围（前后各多少个字） */
const TAIL_WINDOW = 32

/** Markdown 标记符：未闭合时原样显示，闭合后被吃掉 */
const strip = (t: string): string => t.replace(/[*`]/g, '')

/** needle 在 hay 里离 target（全文坐标）最近的出现位置，hay 从全文的 lo 处切出；没有返回 -1 */
function nearest(hay: string, needle: string, lo: number, target: number): number {
  let best = -1
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
    if (best < 0 || Math.abs(lo + i - target) < Math.abs(lo + best - target)) best = i
  }
  return best < 0 ? -1 : lo + best
}

/**
 * 一段字在新全文里现在在哪：只在原位置 [s, e) 前后各 slack 个字里找，先原样找、找不到再去掉 * 和 ` 找，挑离 s 最近的那处。
 * 找不回返回 null —— 调用方就不再淡它（宁可直接显示，也不去淡错位置上的旧字）。
 */
export function anchorText(full: string, s: number, e: number, text: string, slack = SLACK): [number, number] | null {
  const lo = Math.max(0, s - slack)
  const win = full.slice(lo, Math.min(full.length, e + slack))
  for (const needle of [text, strip(text)]) {
    if (!needle) continue
    const at = nearest(win, needle, lo, s)
    if (at >= 0) return [at, at + needle.length]
  }
  return null
}

/**
 * 这次重写后新到的字从哪开始。最常见的是旧全文就是新全文的开头；不是的话（前面的加粗闭合吃掉了 *、
 * 末尾的「1」被认成列表编号消失……），拿旧全文末尾一小段在新全文的原位置附近找回，新字紧跟在它后面。
 * 都对不上就退回旧长度。
 */
export function newTextStart(prev: string, full: string): number {
  if (!prev) return 0
  if (full.startsWith(prev)) return prev.length
  for (let drop = 0; drop <= Math.min(TAIL_DROP_MAX, prev.length - 1); drop++) {
    const end = prev.length - drop
    const tail = prev.slice(Math.max(0, end - TAIL), end)
    const expect = end - tail.length
    const lo = Math.max(0, expect - TAIL_WINDOW)
    const win = full.slice(lo, Math.min(full.length, end + TAIL_WINDOW))
    for (const needle of [tail, strip(tail)]) {
      if (!needle) continue
      const at = nearest(win, needle, lo, expect)
      if (at >= 0) return at + needle.length
    }
  }
  return Math.min(prev.length, full.length)
}

/**
 * 正文整段重写之后要包哪几段：老批次淡完的丢掉、其余按内容找回（找不回的丢掉），
 * allowNew 时新到的字成为一个新批次。返回的区间按位置排好、互不重叠（包两层 span 透明度会相乘）。
 */
export function planFade(state: FadeState, full: string, now: number, fadeMs: number, allowNew: boolean): { state: FadeState; ranges: FadeRange[] } {
  const found: FadeBatch[] = []
  for (const b of state.batches) {
    if (now - b.t0 >= fadeMs) continue
    const at = anchorText(full, b.s, b.e, b.text)
    if (at) found.push({ s: at[0], e: at[1], text: full.slice(at[0], at[1]), t0: b.t0 })
  }
  found.sort((x, y) => x.s - y.s)
  const kept: FadeBatch[] = []
  for (const b of found) {
    const s = Math.max(b.s, kept.length ? kept[kept.length - 1].e : 0)
    if (s < b.e) kept.push(s === b.s ? b : { ...b, s, text: full.slice(s, b.e) })
  }
  if (allowNew) {
    const s = Math.max(newTextStart(state.prevText, full), kept.length ? kept[kept.length - 1].e : 0)
    if (s < full.length) kept.push({ s, e: full.length, text: full.slice(s), t0: now })
  }
  return { state: { prevText: full, batches: kept }, ranges: kept.map((b) => ({ s: b.s, e: b.e, age: now - b.t0 })) }
}

/** 一个文本节点在全文里的位置。blank：全是空白（列表 / 表格结构里的换行，包了会塞进 ul / tr 里）；atom：属于第几颗芯片，-1 = 不是 */
export interface TextSpan { start: number; len: number; blank: boolean; atom: number }
/** 把第 node 个文本节点的 [a, b) 包起来，播到 age 毫秒 */
export interface WrapOp { node: number; a: number; b: number; age: number }

/**
 * 区间落到哪些文本节点上。空白节点不包；芯片里的字不拆（03b：芯片里只能有插件名这一个文字节点），
 * 改成整颗芯片淡入，被几段盖到时取最年轻的（芯片是名字完整到齐那一刻才出现的）。
 * 同一个节点上的几段按偏移从大到小排：DOM 那边从后往前拆节点，前面的偏移才不失效。
 */
export function planWraps(spans: readonly TextSpan[], ranges: readonly FadeRange[]): { wraps: WrapOp[]; atoms: { atom: number; age: number }[] } {
  const wraps: WrapOp[] = []
  const atomAge = new Map<number, number>()
  spans.forEach((sp, node) => {
    for (const r of ranges) {
      const a = Math.max(r.s, sp.start)
      const b = Math.min(r.e, sp.start + sp.len)
      if (a >= b || sp.blank) continue
      if (sp.atom >= 0) {
        const was = atomAge.get(sp.atom)
        if (was === undefined || r.age < was) atomAge.set(sp.atom, r.age)
        continue
      }
      wraps.push({ node, a: a - sp.start, b: b - sp.start, age: r.age })
    }
  })
  wraps.sort((x, y) => y.node - x.node || y.a - x.a)
  return { wraps, atoms: [...atomAge].map(([atom, age]) => ({ atom, age })) }
}

/** CSS 时长（'0.24s' / '240ms'）换成毫秒；读不出来用 fallback */
export function parseDurationMs(v: string, fallback: number): number {
  const m = /^\s*(\d*\.?\d+)\s*(ms|s)\s*$/.exec(v)
  if (!m) return fallback
  const n = parseFloat(m[1]) * (m[2] === 's' ? 1000 : 1)
  return Number.isFinite(n) ? Math.round(n) : fallback
}

/** 淡入包裹的类名（agentChat.css 的 `.ac-md .ac-fresh`） */
export const FRESH = 'ac-fresh'

/** 拆掉包裹、并回文本节点；芯片只摘类名（03b：芯片里只能有插件名这一个文字节点，我们没拆过它）。返回有没有拆东西。
 *  这是本文件唯一碰 DOM 的函数（放这里是为了单测，只用到下面几个最小接口，不引 React）。
 *  只对**被拆过的那几个父节点** normalize（2026-11-28 发版前修复）：新字都在末尾，以前每来一块都对整段正文 normalize，长回答 O(全文) */
export function clearFade(root: HTMLElement): boolean {
  const els = root.querySelectorAll<HTMLElement>(`.${FRESH}`)
  if (!els.length) return false
  const split = new Set<Node>()
  for (const el of els) {
    if (el.dataset.pluginChip !== undefined) {
      el.classList.remove(FRESH)
      el.style.removeProperty('animation-delay')
      if (!el.getAttribute('style')) el.removeAttribute('style') // 没有品牌色的芯片原来就没有 style 属性，别留个空的
    } else {
      if (el.parentNode) split.add(el.parentNode)
      el.replaceWith(...el.childNodes)
    }
  }
  // 父节点本身也可能是被拆掉的包裹（不该嵌套，防一手）：不在正文里的就不并
  for (const p of split) if (root.contains(p)) p.normalize()
  return true
}
