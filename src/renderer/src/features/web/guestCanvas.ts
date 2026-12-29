
const BACKDROP_RE = /^rgb\((?:\d{1,3}), (?:\d{1,3}), (?:\d{1,3})\)$/

/** Chromium 的默认画布色：浅色白，深色 #121212 */
export const CANVAS_LIGHT = '#ffffff'
export const CANVAS_DARK = '#121212'

/** 在 guest 里执行的读取脚本：根元素的 color-scheme、meta 声明、系统是否深色，以及页面**自己声明的底色**（根元素优先、其次 body，
 *  纯色取 background-color，渐变取各色标的平均；半透明 / 没声明 = null）。四项都是只读 */
export const PROBE_SCRIPT = String.raw`(() => {
  const rgb = (s) => {
    const m = /rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)(?:[\s,/]+(\d*\.?\d+%?))?\s*\)/.exec(s || '')
    if (!m) return null
    const a = m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])
    return a >= 0.95 ? [+m[1], +m[2], +m[3]] : null
  }
  const solid = (el) => {
    if (!el) return null
    const cs = getComputedStyle(el)
    const c = rgb(cs.backgroundColor)
    if (c) return c
    const img = cs.backgroundImage
    if (!img || img === 'none') return null
    const stops = (img.match(/rgba?\([^)]*\)/g) || []).map(rgb).filter(Boolean)
    if (!stops.length) return null
    return [0, 1, 2].map((i) => Math.round(stops.reduce((a, s) => a + s[i], 0) / stops.length))
  }
  const c = solid(document.documentElement) || solid(document.body)
  return {
    css: getComputedStyle(document.documentElement).colorScheme || '',
    meta: (document.querySelector('meta[name="color-scheme" i]') || {}).content || '',
    prefersDark: matchMedia('(prefers-color-scheme: dark)').matches,
    bg: c ? 'rgb(' + c.join(', ') + ')' : null
  }
})()`

export interface SchemeProbe { css: string; meta: string; prefersDark: boolean; bg?: string | null }


/** 在 guest 里执行：等到页面画出第一帧内容（first-contentful-paint）就返回 true；超时（空白页 / 纯背景页 / 卡住）返回 false。
 *  不能无限等 —— 节点一直是透明的比闪一下更糟。 */
export const PAINT_READY_TIMEOUT_MS = 1500
export const PAINT_READY_SCRIPT = `new Promise((resolve) => {
  if (performance.getEntriesByName('first-contentful-paint').length) return resolve(true)
  const timer = setTimeout(() => resolve(false), ${PAINT_READY_TIMEOUT_MS})
  try {
    new PerformanceObserver((list, obs) => {
      if (list.getEntriesByName('first-contentful-paint').length) { obs.disconnect(); clearTimeout(timer); resolve(true) }
    }).observe({ type: 'paint', buffered: true })
  } catch { clearTimeout(timer); resolve(false) }
})`

/** 兜底：新建之后这么久还没揭开（dom-ready 不来 / 加载挂了），也强制揭开，别让节点一直是空的 */
export const REVEAL_FALLBACK_MS = 6000

/** 按 CSS Color Adjust 的规则算出页面实际用的方案：根元素的 color-scheme 优先，其次 meta；
 *  只声明 dark → 深色；同时声明 light 和 dark → 跟系统；都没声明（normal）→ 浅色 */
export function canvasColor(p: SchemeProbe | null | undefined): string {
  if (!p) return CANVAS_LIGHT
  // 页面自己给根元素 / body 声明了底（纯色或渐变）→ 露出元素底的那几帧也要和它一致，不然就是一块与页面毫不相干的白：
  // 新建后刚揭开、或画布大跨度缩放后 guest 表面重新嵌入的那 1~3 帧，实测整块网页节点瞬间变白（2026-10-12）。
  // 只认探针按数字拼出来的 rgb(r, g, b)，页面给的任何字符串都进不了 style。
  if (p.bg && BACKDROP_RE.test(p.bg)) return p.bg
  const css = p.css.trim().toLowerCase()
  const decl = css && css !== 'normal' ? css : (p.meta || '').trim().toLowerCase()
  const words = decl.split(/[\s,]+/)
  const dark = words.includes('dark'), light = words.includes('light')
  if (dark && !light) return CANVAS_DARK
  if (dark && light) return p.prefersDark ? CANVAS_DARK : CANVAS_LIGHT
  return CANVAS_LIGHT
}
