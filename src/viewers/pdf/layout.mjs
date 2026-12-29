// PDF 查看器页的版式数学（文件预览适配器 Task 6）：纯函数、不引 pdf.js，node 里直接测（layout.test.mjs）。
//
// 坐标：一律是查看器页里的 CSS 像素。scale = 每个 PDF 单位（1/72 英寸）画成几个 CSS 像素——fitWidthScale(612, 800) 就是
// (800 − 2·16) / 612，不再乘 96/72（页面上不显示「100%」这种绝对比例，宿主只拿 scale 做放大缩小）。
// 纵向连续：页与页、页与上下边之间都隔 PAGE_GAP；每页水平居中，页比视口宽时出横向滚动条。页码 1 起。

export const SCALE_MIN = 0.25
export const SCALE_MAX = 4
export const SCALE_STEP = 1.2
export const PAGE_GAP = 16
/** 同时活着的页面画布上限（Review Focus 5：≤ 12）。「活着」= 显示中的 + 正在画的，重画期间也算（页面先腾位置再申请新画布）。 */
export const RENDER_CAP = 12
/** 适应宽度时的上限（Review Focus 5：≤ 7）：renderSet 的 cap 直接用它，由构造保证，不靠视口形状碰巧。 */
export const FIT_RENDER_CAP = 7
/** 一张页面画布最多多少设备像素（4096² ≈ 1678 万，RGBA 64 MB）；放大到 4 倍再乘 2 倍屏会远超，超了就降这一张的输出倍率（字会略糊，不会把内存吃满）。 */
export const MAX_CANVAS_PIXELS = 4096 * 4096
/** Blink 画布单边上限：很长的单页（收据、整页网页截图，页高可到 14400 pt）适应宽度后会超，超了这一页画不出来。 */
export const MAX_CANVAS_EDGE = 32767
/**
 * 一个查看器所有活着的画布加起来的设备像素预算：12 张 Letter 页、在 800 css 宽的视口里适应宽度、2 倍屏
 * （每张 1536 × 1988）≈ 3664 万像素 ≈ 140 MiB。高倍缩放时每张都顶到单张上限（64 MiB），只靠数量上限会到 12 × 64 MiB；
 * 有了总量预算，4 倍缩放下是「看得见的 1–2 页 + 至多 1 页预取」。
 */
export const CANVAS_BUDGET_PIXELS = 12 * 1536 * 1988

/** 倍数夹到 [0.25, 4]；不是有限数 → 1。 */
export function clampScale(s) {
  if (!Number.isFinite(s)) return 1
  return Math.min(SCALE_MAX, Math.max(SCALE_MIN, s))
}

/** 放大 = ×1.2、缩小 = ÷1.2，再夹到范围里。 */
export function nextZoom(scale, dir) {
  return clampScale(dir === 'in' ? scale * SCALE_STEP : scale / SCALE_STEP)
}

/** 适应宽度：页宽 + 左右各一个间距正好铺满容器。页宽或容器还没有（0）→ 1，等尺寸变化时再算。 */
export function fitWidthScale(pageWidth, containerWidth, gap = PAGE_GAP) {
  if (!(pageWidth > 0) || !(containerWidth > 0)) return 1
  return clampScale((containerWidth - 2 * gap) / pageWidth)
}

/** 最后一个页顶 ≤ y 的页（0 起）；y 在第一页之上 → 0；没有页 → −1。tops 递增，二分。 */
function pageIndexAt(tops, y) {
  if (!tops.length) return -1
  let lo = 0, hi = tops.length - 1
  if (y < tops[0]) return 0
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (tops[mid] <= y) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** 视口中线落在哪页（1 起）；中线在两页之间的空隙里 → 算上面那页；滚过头 → 最后一页；没有页 → 0。 */
export function currentPage(tops, heights, scrollTop, viewportHeight) {
  return pageIndexAt(tops, scrollTop + viewportHeight / 2) + 1
}

/** 和视口 [scrollTop, scrollTop + viewportHeight) 相交的第一页与最后一页（1 起）。整个视口落在空隙里 → 下面那页；没有页 → 0。 */
export function visibleRange(tops, heights, scrollTop, viewportHeight) {
  const n = tops.length
  if (!n) return { first: 0, last: 0 }
  // 第一页：页底 > scrollTop 的最小下标
  let lo = 0, hi = n - 1, first = n - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (tops[mid] + heights[mid] > scrollTop) { first = mid; hi = mid - 1 } else lo = mid + 1
  }
  // 最后一页：页顶 < 视口底的最大下标
  const bottom = scrollTop + viewportHeight
  let last = -1
  lo = 0; hi = n - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (tops[mid] < bottom) { last = mid; lo = mid + 1 } else hi = mid - 1
  }
  if (last < first) last = first
  return { first: first + 1, last: last + 1 }
}

/**
 * 该有画布的页：可见页前后各多 overscan 页，夹在 [1, total]；超过上限时按离可见范围中心的远近裁（同样远取页码小的），回升序。
 * 上限 = max(cap, 看得见的页数)：看得见的页一律有画布（窄高节点里的 16:9 幻灯片一屏能有 8 页以上，固定卡 7 会让后面的页永远白着），
 * 预取页仍只在 cap 以内补。集合外的页由页面取消渲染、释放画布。「同时活着的画布」由三处一起守：这里的上限（适应宽度时
 * FIT_RENDER_CAP）、budgetSet 的像素预算（同样「看得见的页一律留」）、页面重画前先腾位置（旧画布先放掉再申请新的，见 index.mjs 的 makeRoom）。
 */
export function renderSet(first, last, total, overscan = 2, cap = RENDER_CAP) {
  if (!(total >= 1) || !(first >= 1)) return []
  const lo = Math.max(1, first - overscan), hi = Math.min(total, last + overscan)
  const pages = []
  for (let p = lo; p <= hi; p++) pages.push(p)
  const limit = Math.max(cap, Math.min(total, last) - first + 1)
  if (pages.length <= limit) return pages
  const center = (first + last) / 2
  return pages.sort((a, b) => Math.abs(a - center) - Math.abs(b - center) || a - b).slice(0, limit).sort((a, b) => a - b)
}

/**
 * 按每页尺寸（scale 1 时的 PDF 单位）与倍数排版：tops / heights / widths / lefts（每页在画纸里的位置），画纸 width / height。
 * 画纸至少和视口一样宽，页在画纸里水平居中。
 */
export function layoutPages(sizes, scale, viewportWidth, gap = PAGE_GAP) {
  const tops = [], heights = [], widths = [], lefts = []
  let y = gap, maxW = 0
  for (const s of sizes) {
    const w = s.w * scale, h = s.h * scale
    tops.push(y); heights.push(h); widths.push(w)
    y += h + gap
    if (w > maxW) maxW = w
  }
  const width = Math.max(viewportWidth, sizes.length ? maxW + 2 * gap : 0)
  for (const w of widths) lefts.push((width - w) / 2)
  return { tops, heights, widths, lefts, width, height: sizes.length ? y : 0 }
}

/**
 * 重新排版（缩放 / 某页取到真实尺寸）后新的 scrollTop：锚点（视口里离顶 anchorOffset 像素的那条线）下面的文档位置不动——
 * 同一页、页内同一比例。anchorOffset = 0 → 视口顶的那页页顶不跳；= 视口高一半 → 当前页（中线那页）不变。
 */
export function anchorScroll(oldLayout, newLayout, scrollTop, anchorOffset = 0) {
  const { tops, heights } = oldLayout
  if (!tops.length || !newLayout.tops.length) return scrollTop
  const y = scrollTop + anchorOffset
  const i = Math.min(pageIndexAt(tops, y), newLayout.tops.length - 1)
  const off = y - tops[i]
  const nh = newLayout.heights[i], oh = heights[i]
  const newY = newLayout.tops[i] + (nh === oh || !(oh > 0) ? off : (off / oh) * nh)
  return Math.max(0, newY - anchorOffset)
}

/**
 * 一张画布的输出倍率：默认 devicePixelRatio（≥ 1 的整数屏或小数屏都行）；画布像素超 maxPixels 时按面积开方降下来，
 * 任何一边超 maxEdge（Blink 32767）时再按那一边降——两条取更小的。
 */
export function outputScale(cssWidth, cssHeight, dpr, maxPixels = MAX_CANVAS_PIXELS, maxEdge = MAX_CANVAS_EDGE) {
  const base = dpr > 0 && Number.isFinite(dpr) ? dpr : 1
  const area = cssWidth * cssHeight
  if (!(area > 0)) return base
  let s = area * base * base <= maxPixels ? base : Math.sqrt(maxPixels / area)
  const edge = Math.max(cssWidth, cssHeight)
  if (edge * s > maxEdge) s = maxEdge / edge
  return s
}

/** 这一页按倍数 scale 画出来的画布有多少设备像素（与页面真画时同一套 outputScale 与取整）。size = scale 1 时的 { w, h }。 */
export function pageCost(size, scale, dpr) {
  const w = size.w * scale, h = size.h * scale
  const os = outputScale(w, h, dpr)
  return Math.max(1, Math.floor(w * os)) * Math.max(1, Math.floor(h * os))
}

/**
 * 按像素预算裁 renderSet：看得见的页（first..last）一律留着（哪怕超预算——用户正看着）；前后预取的页按离可见范围的远近
 * （同样远取页码小的）一张张加，加到下一张放不下为止。cost(n) = 这一页的设备像素。回升序。
 */
export function budgetSet(pages, first, last, cost, budget = CANVAS_BUDGET_PIXELS) {
  const keep = pages.filter((n) => n >= first && n <= last)
  let used = keep.reduce((sum, n) => sum + cost(n), 0)
  const dist = (n) => (n < first ? first - n : n - last)
  const rest = pages.filter((n) => n < first || n > last).sort((a, b) => dist(a) - dist(b) || a - b)
  for (const n of rest) {
    const c = cost(n)
    if (used + c > budget) break
    used += c
    keep.push(n)
  }
  return keep.sort((a, b) => a - b)
}

/**
 * ⌃ 滚轮（触控板捏合也是 ⌃ 滚轮）的缩放倍数：一格滚轮（100 像素）= 一个 SCALE_STEP；捏合的小 delta 连续缩放；单个事件最多一步。
 * deltaMode：0 像素、1 行（按 40 像素一行）、2 页（按 800 像素）。往上滚（delta < 0）放大。
 */
export function wheelZoomFactor(deltaY, deltaMode = 0) {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 1
  const px = deltaMode === 1 ? deltaY * 40 : deltaMode === 2 ? deltaY * 800 : deltaY
  const steps = Math.max(-1, Math.min(1, -px / 100))
  return SCALE_STEP ** steps
}

/** 页码文案「3 / 12」（宿主外层控件按 page 事件自己排，这里给验收与日志用同一个写法）。 */
export const pageLabel = (current, total) => `${current} / ${total}`
