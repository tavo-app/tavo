// 文字：语言判定、阅读时长、按字 / 词 / 行切分、CJK 避头尾断行、字号适配。
// 纯函数，面板与 node 共用；测量函数由调用方注入（面板用 Canvas measureText，node 用估算）。

export const NO_LINE_START = '，。、；：？！）》」』】〕〉…—～·,.;:?!)]}%'
export const NO_LINE_END = '（《「『【〔〈([{'
const CJK_FUNCTION = '的了在是和与把被之也都就又还很最更从向对给让将为以于及而或并着过吗呢吧啊'
const CJK_RE = /[぀-ヿ㐀-䶿一-鿿豈-﫿＀-￯]/

export function isCJK(ch) { return CJK_RE.test(ch) }
export function textLang(s) { const t = String(s || ''); let c = 0, l = 0; for (const ch of t) { if (isCJK(ch)) c++; else if (/[A-Za-z]/.test(ch)) l++ } return c >= l ? 'zh' : 'en' }

// 阅读时长（秒）：中文按字、英文按词。速度来自 catalog.SPEC.read
export function readSeconds(s, spec) {
  const t = String(s || '').trim(); if (!t) return 0
  let cjk = 0, words = 0
  for (const ch of t) if (isCJK(ch)) cjk++
  words = (t.replace(CJK_RE, ' ').match(/[A-Za-z0-9][A-Za-z0-9'’.-]*/g) || []).length
  return cjk / spec.zhCharsPerSec + words / spec.enWordsPerSec
}

// 切成动画单元：char（中文逐字、英文逐字母，空格并入前一个）、word（中文按「词」：
// 两字一组近似，有 Intl.Segmenter 时用它；英文按空格）、line（整行）、block（整体）
export function splitUnits(line, unit) {
  const s = String(line || '')
  if (unit === 'block' || unit === 'line') return s ? [s] : []
  if (unit === 'char') {
    const out = []
    for (const ch of s) { if (ch === ' ' && out.length) out[out.length - 1] += ch; else if (NO_LINE_START.includes(ch) && out.length) out[out.length - 1] += ch; else out.push(ch) }
    return out
  }
  // word
  const Seg = globalThis.Intl?.Segmenter
  if (Seg) {
    const seg = new Seg(textLang(s) === 'zh' ? 'zh' : 'en', { granularity: 'word' })
    const out = []
    for (const { segment, isWordLike } of seg.segment(s)) { if (!isWordLike && out.length) out[out.length - 1] += segment; else out.push(segment) }
    return out.filter((x) => x.length)
  }
  return s.split(/(?<=\s)/).filter(Boolean)
}

// 断行：把字符串切成「不可分段」再贪心装行。有 Intl.Segmenter 时按词切（中文不把「编辑器」拆开），
// 否则中文按字、英文按词。禁则：行首标点贴前一段，开括号贴后一段。
function breakable(s) {
  const Seg = globalThis.Intl?.Segmenter
  let raw
  if (Seg) raw = [...new Seg(textLang(s) === 'zh' ? 'zh' : 'en', { granularity: 'word' }).segment(s)].map((x) => x.segment)
  else { raw = []; for (const ch of s) { const last = raw[raw.length - 1]; if (last !== undefined && /[A-Za-z0-9'’.%-]/.test(ch) && /[A-Za-z0-9'’.%-]/.test(last[last.length - 1])) raw[raw.length - 1] += ch; else raw.push(ch) } }
  const toks = []
  for (const seg of raw) {
    const last = toks[toks.length - 1]
    // 分词器常把「浏览器」切成「浏览|器」：单个非虚词汉字并到前一个汉字词上
    const HAN = /[\u3400-\u9fff]/
    const glue = last !== undefined && [...seg].length === 1 && HAN.test(seg) && !CJK_FUNCTION.includes(seg) && HAN.test(last[last.length - 1]) && !CJK_FUNCTION.includes(last[last.length - 1])
    if (last !== undefined && (glue || NO_LINE_START.includes(seg[0]) || /^\s+$/.test(seg) || NO_LINE_END.includes(last[last.length - 1]))) toks[toks.length - 1] += seg
    else toks.push(seg)
  }
  return toks
}

// 按分句合并：以顿号、逗号、句号等结尾的一小句如果整句放得下一行，就当成一个不可拆的段（优先在标点处断行）
const CLAUSE_END = '，。、；：？！,.;:?!'
function clauses(toks, maxWidth, measure) {
  const out = []; let buf = []
  const flush = () => { if (!buf.length) return; const joined = buf.join(''); if (buf.length > 1 && measure(joined.trim()) <= maxWidth) out.push(joined); else out.push(...buf); buf = [] }
  for (const t of toks) { buf.push(t); if (CLAUSE_END.includes(t.trimEnd().slice(-1))) flush() }
  flush()
  return out
}

export function wrapText(s, maxWidth, measure) {
  const lines = []
  for (const para of String(s || '').split('\n')) {
    let cur = ''
    for (const tok of clauses(breakable(para), maxWidth, measure)) {
      const next = cur + tok
      if (cur && measure(next.trimEnd()) > maxWidth) { lines.push(cur.trimEnd()); cur = tok.trimStart() }
      else cur = next
    }
    if (cur || !lines.length) lines.push(cur.trimEnd())
  }
  // 末行只有一个字（孤字）时，从上一行借一个
  if (lines.length > 1) {
    const last = [...lines[lines.length - 1]], prev = [...lines[lines.length - 2]]
    if (last.length === 1 && prev.length > 2 && isCJK(last[0])) { lines[lines.length - 1] = prev.pop() + last.join(''); lines[lines.length - 2] = prev.join('') }
  }
  return lines
}

// 均衡断行：先算单行总宽，按行数均分（留 6% 余量），装不下再逐步放宽到 maxWidth。
// 避免「你每天在切换 / 窗口」这种上长下短的断法。
export function balancedWrap(s, maxWidth, measure, maxLines = 4) {
  const one = measure(String(s).trim())
  if (one <= maxWidth) return [String(s).trim()]
  const L = Math.min(maxLines, Math.ceil(one / maxWidth))
  // 有分句标点时优先整句成行（「注意力， / 被切成了碎片」而不是「注意力，被 / 切成了碎片」）：
  // 每句都放得下一行、总行数不超过 L+1、最短行不短于最长行的 35% 才采用
  const parts = clauses(breakable(String(s).trim()), maxWidth, measure)
  if (parts.length > 1 && parts.every((p) => measure(p.trim()) <= maxWidth)) {
    const lines = []; let cur = ''
    for (const p of parts) { const next = cur + p; if (cur && measure(next.trim()) > maxWidth) { lines.push(cur.trim()); cur = p.trimStart() } else cur = next }
    if (cur) lines.push(cur.trim())
    const ws = lines.map((l) => measure(l))
    if (lines.length <= Math.min(maxLines, L + 1) && Math.min(...ws) >= 0.35 * Math.max(...ws) && lines.every((l) => CLAUSE_END.includes(l.slice(-1)) || l === lines[lines.length - 1])) return lines
  }
  for (let target = (one / L) * 1.06; target <= maxWidth * 1.0001; target += maxWidth * 0.03) {
    const lines = wrapText(s, Math.min(target, maxWidth), measure)
    if (lines.length <= L && lines.every((l) => measure(l) <= maxWidth + 0.5)) return lines
  }
  return wrapText(s, maxWidth, measure)
}

// 在盒子里找能放下的最大字号（二分）。measureAt(size) 返回测量函数。
export function fitText(s, box, { maxSize, minSize, lineHeight, maxLines = 4, measureAt }) {
  let lo = minSize, hi = maxSize, best = null
  for (let i = 0; i < 18 && hi - lo > 0.5; i++) {
    const size = (lo + hi) / 2, lines = wrapText(s, box.w, measureAt(size))
    const h = lines.length * size * lineHeight
    if (lines.length <= maxLines && h <= box.h && lines.every((l) => measureAt(size)(l) <= box.w + 0.5)) { best = { size, lines }; lo = size } else hi = size
  }
  if (!best) { const lines = wrapText(s, box.w, measureAt(minSize)); return { size: minSize, lines, overflow: true } }
  return { ...best, overflow: false }
}

// node 侧估算：中文 1em、英文字母约 0.56em、空格 0.3em、数字 0.6em（用于静态校验，不用于绘制）
export function estimateMeasure(size, tracking = 0) {
  return (s) => { let w = 0, n = 0; for (const ch of String(s)) { n++; w += isCJK(ch) ? 1 : ch === ' ' ? 0.3 : /[0-9]/.test(ch) ? 0.6 : /[A-Z]/.test(ch) ? 0.66 : 0.56 } return (w + Math.max(0, n - 1) * tracking) * size }
}
