// PDF 查看器页入口（打进 viewer-pdf-*.pack 的 viewer.js，由 scripts/build-viewer-deps.mjs 构建；文件预览适配器 Task 6）。
// 跑在 easview://v/page/<票据>（viewer-sandbox 分区，CSP 见 viewerHandler.viewerCsp()）：只能取 easview: / data: / blob:。
//
// 只读（spec 第六节 5）：纵向连续滚动、按可见页懒渲染、页码、放大 / 缩小 / 适应宽度。不做文字层（计划层取法 7，textOf 只给验收）、
// 不打印、不批注、不跑表单 / XFA / PDF 里的脚本；页面跳不走、开不了窗（viewerGuest 的闸）。
//
// 读文件：不把 easview 地址交给 pdf.js（它对非 http(s) 走一次不带 Range 的 XHR、整份进内存），用 transport.mjs 的范围传输——
// 先取头 64 KiB，之后 pdf.js 要哪段 fetch 哪段（Range），配合 disableAutoFetch + disableStream：300 页的文件跳到第 250 页只读那几块。
// worker：包里的 worker.js，`{ type: 'module' }`（Task 0 WORKER=module），经 GlobalWorkerOptions.workerPort 交给 pdf.js。
// cmaps / 标准字体 / wasm / ICC 都从 cfg.libBase 取（worker 里直接 fetch easview），不去系统按名字找字体、不联网。
//
// 懒渲染：每页一个占位块（尺寸先按第 1 页，取到真实尺寸再改、视口顶那页不跳）；滚动 / 尺寸变化时算 visibleRange → renderSet
// （cap 12，适应宽度时 7）→ budgetSet（总像素预算 CANVAS_BUDGET_PIXELS，看得见的页一律留），集合内的页画（画布 = CSS 尺寸 ×
// devicePixelRatio，单张不超 MAX_CANVAS_PIXELS、单边不超 32767），集合外的页取消渲染、画布宽高置 0 释放、page.cleanup()；
// 申请新画布前先腾位置（makeRoom），重画期间活着的画布也不超数量上限与预算。
// 缩放：命令以视口中线为锚（当前页不变）、⌃ 滚轮 / 捏合以指针为锚；先拉伸旧画布，停下 150 毫秒再按新倍数重画。
// 就绪 = 第一张「画完时还看得见」的页（不一定是第 1 页：第 1 页没画完就滚走也照样就绪）；任何读不下去 / 文件没了 / 文件被改写 /
// worker 起不来都当场报错码（classifyPdfError），不让宿主干等 120 秒。
//
// 与宿主的约定（Task 7 用）：window.__fp = { state, code?, frames, cmd(c), page() → {current, total}, scale(), rendered() → 有画布的页（1 起）,
// textOf(n) → Promise<string>, options() → 传给 getDocument 的选项, layout(), stats() }；
// 事件 { t:'state', state } · { t:'error', code } · { t:'page', current, total } · { t:'zoom', scale }（page / zoom 就绪时各报一次，之后变了才报，≤ 10 次/秒）。
// 命令 zoom / fitWidth / reset（= 适应宽度）/ zoomBy / active / theme（bridge.mjs 校验过才到这里）。页面里不存任何东西（所有查看器页同源同会话）。
import { getDocument, GlobalWorkerOptions, PDFDataRangeTransport } from 'pdfjs-dist'
import { createBridge, readConfig } from '../shared/bridge.mjs'
import {
  RENDER_CAP, FIT_RENDER_CAP, CANVAS_BUDGET_PIXELS,
  clampScale, nextZoom, fitWidthScale, currentPage, visibleRange, renderSet, layoutPages, anchorScroll, outputScale, pageCost, budgetSet, wheelZoomFactor
} from './layout.mjs'
import { classifyPdfError } from './errors.mjs'
import { fetchInitial, createRangeTransport } from './transport.mjs'

/** 宿主没给 #bg= 时页间空隙的底色（暗色主题的 --bg）。宿主用 `#bg=<6 位小写十六进制>` 或 theme 命令改。 */
const DEFAULT_BG = '0d0d0d'
/** 同时在画的页数：看得见的先画，前后预取的排后面。 */
const RENDER_CONCURRENCY = 2
/** 缩放停下多久才按新倍数重画（捏合时每个滚轮事件都在改倍数，期间只拉伸旧画布）。 */
const RERENDER_DELAY_MS = 150
/** page / zoom 事件的节流（尾沿：停下来后的最后一个值一定会报）。 */
const EVENT_THROTTLE_MS = 100
/** 最后一个滚动事件之后多久算「停下来了」，才开画前后预取的页。 */
const SCROLL_IDLE_MS = 120

const bridge = createBridge()
const fp = globalThis.__fp
const cfg = readConfig()

let loadingTask = null
let pdf = null
let transport = null
let docOptions = null
let total = 0
let scale = 1
let fitMode = true // 打开默认适应宽度；用户 / 宿主一缩放就退出，fitWidth / reset 回来
let active = true
let ready = false
let failed = false
let holdRenders = false
let holdTimer = null
let inFlight = 0
let renders = 0
/** 让页面就绪的那一页（验收用：第 1 页没画完就滚走时它不是 1）。 */
let readyPage = 0
let lastScrollAt = -Infinity
let idleTimer = null
/** 每页 scale 1 时的尺寸（PDF 单位）；known[i] = 已从那一页取到真实尺寸（没取到时按第 1 页）。 */
let sizes = []
let known = []
let L = layoutPages([], 1, 0)
/** 每页：{ n, el, canvas（显示中的）, pending（正在画的）, task, gen（作废号）, renderedScale, busy, failed, proxy } */
const pages = []
/** 有画布 / 在画的页（释放与计数只看它们，不扫全部页）。 */
const live = new Set()
let wanted = new Set()
let visible = { first: 0, last: 0 }
let scroller = null
let sheet = null

const viewportH = () => (scroller ? scroller.clientHeight : 0)
const viewportW = () => (scroller ? scroller.clientWidth : 0)
const currentNow = () => (total ? currentPage(L.tops, L.heights, scroller.scrollTop, viewportH()) : 0)

fp.page = () => ({ current: currentNow(), total })
fp.scale = () => scale
fp.rendered = () => [...live].filter((p) => p.canvas).map((p) => p.n).sort((a, b) => a - b)
fp.textOf = async (n) => {
  if (!pdf || !Number.isInteger(n) || n < 1 || n > total) return ''
  const content = await (await pdf.getPage(n)).getTextContent()
  return content.items.map((i) => (typeof i.str === 'string' ? i.str + (i.hasEOL ? '\n' : '') : '')).join('')
}
fp.options = () => (docOptions ? { ...docOptions, transport: 'range', fileUrl: cfg.fileUrl } : null)
/** 验收用：版式与滚动位置（tops / heights 是 CSS 像素）。 */
fp.layout = () => ({ tops: L.tops, heights: L.heights, width: L.width, height: L.height, scrollTop: scroller?.scrollTop ?? 0, scrollLeft: scroller?.scrollLeft ?? 0, viewportWidth: viewportW(), viewportHeight: viewportH(), fit: fitMode })
/** 验收用：活着的画布（显示中 + 正在画）与它们的设备像素总数（× 4 = 字节）、在画的任务、累计画完几次、范围传输取了几段几字节。 */
fp.stats = () => {
  let canvases = 0, pixels = 0
  for (const p of live) {
    for (const c of [p.canvas, p.pending]) {
      if (!c) continue
      canvases++
      pixels += c.width * c.height
    }
  }
  return { liveCanvases: canvases, canvasPixels: pixels, cap: capNow(), budget: CANVAS_BUDGET_PIXELS, rendered: fp.rendered().length, inFlight, renders, readyPage, wanted: [...wanted].sort((a, b) => a - b), range: transport ? transport.stats() : null }
}
/** 当前的画布数量上限：适应宽度时 7、否则 12（Review Focus 5）。 */
const capNow = () => (fitMode ? FIT_RENDER_CAP : RENDER_CAP)
/** 宿主经 dpr 命令发来的页画布像素比（Task 8）：宿主像素比 × 累计 CSS zoom × min(1, 画布 transform)——画布缩小时少画，放大时不白画
 *  （本页合成出来的分辨率就是自己的 devicePixelRatio，transform 放大时多画的也会先按它合成；最大化不糊靠宿主 CSS 用 transform 抵消画布缩放）。
 *  0 = 还没收到，退回本页自己的。 */
let hostDpr = 0
const dprNow = () => hostDpr || globalThis.devicePixelRatio || 1
const isVisible = (n) => n >= visible.first && n <= visible.last

function throttled(fn, ms) {
  let t = null
  return () => {
    if (t) return
    t = setTimeout(() => {
      t = null
      fn()
    }, ms)
  }
}
let reportedPage = 0
let reportedScale = 0
function emitPage(force = false) {
  if (!ready || failed) return
  const current = currentNow()
  if (!force && current === reportedPage) return
  reportedPage = current
  bridge.report({ t: 'page', current, total })
}
function emitZoom(force = false) {
  if (!ready || failed) return
  if (!force && scale === reportedScale) return
  reportedScale = scale
  bridge.report({ t: 'zoom', scale })
}
const emitPageSoon = throttled(() => emitPage(), EVENT_THROTTLE_MS)
const emitZoomSoon = throttled(() => emitZoom(), EVENT_THROTTLE_MS)

function fail(code) {
  if (failed) return
  failed = true
  for (const p of [...live]) release(p)
  try {
    loadingTask?.destroy()
  } catch {
    // 已经坏了，销毁失败不影响报错
  }
  bridge.report({ t: 'error', code })
}

const bgFromHash = () => {
  const m = /^#bg=([0-9a-f]{6})$/.exec(location.hash)
  return m ? m[1] : DEFAULT_BG
}
const setBg = (hex) => {
  document.documentElement.style.background = '#' + hex
  document.body.style.background = '#' + hex
}

function buildDom() {
  const style = document.createElement('style')
  style.textContent =
    '#fp-scroller{position:absolute;inset:0;overflow-x:auto;overflow-y:scroll;overscroll-behavior:contain;outline:none}' +
    '#fp-sheet{position:relative}' +
    '.fp-page{position:absolute;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.14),0 1px 4px rgba(0,0,0,.22)}' +
    '.fp-page canvas{position:absolute;left:0;top:0;width:100%;height:100%;display:block}'
  document.head.appendChild(style)
  scroller = document.createElement('div')
  scroller.id = 'fp-scroller'
  scroller.tabIndex = 0 // 点一下就能用方向键 / 翻页键滚
  sheet = document.createElement('div')
  sheet.id = 'fp-sheet'
  scroller.appendChild(sheet)
  document.body.appendChild(scroller)
  setBg(bgFromHash())
}

function place(i) {
  const s = pages[i].el.style
  s.top = L.tops[i] + 'px'
  s.left = L.lefts[i] + 'px'
  s.width = L.widths[i] + 'px'
  s.height = L.heights[i] + 'px'
}

/** 按当前 sizes / scale 重新排版；anchorY / anchorX：视口里哪条线下面的文档位置保持不动（见 layout.anchorScroll）。 */
function relayout(anchorY = 0, anchorX = null) {
  const old = L
  L = layoutPages(sizes, scale, viewportW())
  sheet.style.width = L.width + 'px'
  sheet.style.height = L.height + 'px'
  for (let i = 0; i < total; i++) place(i)
  if (old.tops.length) {
    scroller.scrollTop = anchorScroll(old, L, scroller.scrollTop, anchorY)
    if (anchorX !== null && old.width > 0) scroller.scrollLeft = Math.max(0, ((scroller.scrollLeft + anchorX) * L.width) / old.width - anchorX)
  }
}

const dropCanvas = (c) => {
  c.width = 0
  c.height = 0
  c.remove()
}

/** 作废这一页在画的那次：结果不要了，正在画的画布当场放掉（不等任务的 finally——等的那一下活着的画布会多出来）。 */
function cancelRender(p) {
  p.gen++
  if (p.task) {
    try {
      p.task.cancel()
    } catch {
      // 已经画完 / 已经取消
    }
  }
  if (p.pending) {
    dropCanvas(p.pending)
    p.pending = null
  }
}

/** 这一页出了集合：取消在画的、释放画布（宽高置 0）、让 pdf.js 丢掉这页的绘制缓存。 */
function release(p) {
  cancelRender(p)
  if (p.canvas) {
    dropCanvas(p.canvas)
    p.canvas = null
  }
  p.renderedScale = 0
  if (!p.busy) {
    live.delete(p)
    p.proxy?.cleanup()
  }
}

/**
 * 下一张该画的：集合里倍数不对的页，看得见的优先，再按离当前页的远近。缩放刚停的 150 毫秒里一张都不开；
 * 正在滚（上一个滚动事件不到 SCROLL_IDLE_MS）时只画看得见的，前后预取等停下来再画——一路甩过去不给路过的页白画、白取块。
 */
function nextToRender() {
  if (holdRenders || failed) return null
  const cur = currentNow()
  const vis = (n) => (n >= visible.first && n <= visible.last ? 0 : 1)
  const scrolling = performance.now() - lastScrollAt < SCROLL_IDLE_MS
  const order = [...wanted].sort((a, b) => vis(a) - vis(b) || Math.abs(a - cur) - Math.abs(b - cur) || a - b)
  for (const n of order) {
    if (scrolling && vis(n)) break
    const p = pages[n - 1]
    if (!p.busy && !p.failed && p.renderedScale !== scale) return p
  }
  return null
}

function pump() {
  while (inFlight < RENDER_CONCURRENCY) {
    const p = nextToRender()
    if (!p) return
    renderPage(p)
  }
}

/**
 * 申请一张 cost 像素的新画布之前腾位置：活着的画布（显示中 + 在画）张数 + 1 ≤ 上限、像素 + cost ≤ 预算。不够就先放掉这一页自己的
 * 旧画布（它就是要被这次重画换掉的），再放掉别的倍数不对的旧画布（离当前页远的先，停 150 毫秒后反正要重画）。
 * 倍数对的画布都在集合里，集合本身已按张数与预算裁过，所以腾完一定放得下（看得见的页超预算时照画，见 budgetSet）。
 */
function makeRoom(p, cost) {
  const fits = () => {
    let n = 0, px = 0
    for (const q of live) {
      for (const c of [q.canvas, q.pending]) {
        if (!c) continue
        n++
        px += c.width * c.height
      }
    }
    return n + 1 <= capNow() && px + cost <= CANVAS_BUDGET_PIXELS
  }
  if (fits()) return
  const cur = currentNow()
  const stale = [...live].filter((q) => q !== p && q.canvas && q.renderedScale !== scale).sort((a, b) => Math.abs(b.n - cur) - Math.abs(a.n - cur))
  for (const q of [p, ...stale]) {
    if (fits()) return
    if (!q.canvas) continue
    dropCanvas(q.canvas)
    q.canvas = null
    q.renderedScale = 0
    if (!q.busy) live.delete(q)
  }
}

/** 第一次拿到这页：真实尺寸和假设的（第 1 页的）不一样就改，并保持视口顶那页不跳。 */
function learnSize(p) {
  const i = p.n - 1
  if (known[i]) return
  known[i] = true
  const vp = p.proxy.getViewport({ scale: 1 })
  if (Math.abs(sizes[i].w - vp.width) < 0.01 && Math.abs(sizes[i].h - vp.height) < 0.01) return
  sizes[i] = { w: vp.width, h: vp.height }
  relayout(0)
  update()
}

async function renderPage(p) {
  const gen = ++p.gen
  const atScale = scale
  p.busy = true
  inFlight++
  live.add(p)
  let canvas = null
  try {
    p.proxy ??= await pdf.getPage(p.n)
    if (gen !== p.gen || failed) return
    learnSize(p)
    if (gen !== p.gen || !wanted.has(p.n) || atScale !== scale) return
    const viewport = p.proxy.getViewport({ scale: atScale })
    const os = outputScale(viewport.width, viewport.height, dprNow())
    const w = Math.max(1, Math.floor(viewport.width * os)), h = Math.max(1, Math.floor(viewport.height * os))
    makeRoom(p, w * h)
    canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    p.pending = canvas
    const task = p.proxy.render({ canvas, viewport, transform: os !== 1 ? [os, 0, 0, os, 0, 0] : undefined })
    p.task = task
    // 不等 rAF 续画：pdf.js 的显示渲染每段（约 15 毫秒）之间都等 requestAnimationFrame，webview 不出帧时（visibility:hidden、
    // 窗口最小化、离屏）第 1 页永远画不完、永远不报就绪——真机实测 visibility:hidden 的 webview 里 document.visibilityState 仍是
    // 'visible'，所以不能按 document.hidden 判。改成每段之间用一个宏任务让出主线程（公开的 onContinue 钩子），
    // 微任务续跑那条路由内部字段关掉 rAF；字段名是 pdf.js 内部的，pdfStatic.test.mjs 钉着当前版本里还在。
    const internal = task._internalRenderTask
    if (internal && typeof internal._useRequestAnimationFrame === 'boolean') internal._useRequestAnimationFrame = false
    task.onContinue = (cont) => setTimeout(cont, 0)
    await task.promise
    if (gen !== p.gen || failed) return
    if (p.canvas) dropCanvas(p.canvas)
    p.el.appendChild(canvas)
    p.canvas = canvas
    canvas = null
    p.renderedScale = atScale
    fp.frames++
    renders++
    // 就绪 = 第一张画完时还看得见的页（评审 Minor 4：第 1 页没画完就滚走，它被作废后不会再画，只认第 1 页就永远不就绪）
    if (!ready && isVisible(p.n)) {
      ready = true
      readyPage = p.n
      bridge.report({ t: 'state', state: 'ready' })
      emitPage(true)
      emitZoom(true)
    }
  } catch (e) {
    if (gen !== p.gen || failed || e?.name === 'RenderingCancelledException') return
    p.failed = true
    // 还没就绪时看得见的页画不出来 = 这份文件读不下去；就绪之后某页坏了只空着那一页，其余照看
    if (!ready && isVisible(p.n)) fail(classifyPdfError(e))
    else console.warn('[fp] page ' + p.n + ' failed: ' + (e?.name ?? typeof e))
  } finally {
    if (canvas) dropCanvas(canvas)
    p.pending = null
    p.task = null
    p.busy = false
    inFlight--
    if (!p.canvas) live.delete(p)
    if (!wanted.has(p.n)) p.proxy?.cleanup()
    pump()
  }
}

/** 滚动 / 尺寸 / 倍数变了：重算看得见的页与该有画布的页（张数上限 + 像素预算），释放集合外的，开画集合里缺的。 */
function update() {
  if (!total || failed) return
  visible = visibleRange(L.tops, L.heights, scroller.scrollTop, viewportH())
  const dpr = dprNow()
  const set = renderSet(visible.first, visible.last, total, 2, capNow())
  wanted = new Set(budgetSet(set, visible.first, visible.last, (n) => pageCost(sizes[n - 1], scale, dpr), CANVAS_BUDGET_PIXELS))
  for (const p of [...live]) if (!wanted.has(p.n)) release(p)
  pump()
}

/** 改倍数：在画的作废（结果是旧倍数），按锚点重排，旧画布先拉伸着，停 150 毫秒再按新倍数重画。 */
function zoomTo(next, anchorY = viewportH() / 2, anchorX = viewportW() / 2) {
  if (!total || failed) return
  const s = clampScale(next)
  if (s === scale) return
  scale = s
  for (const p of live) if (p.busy) cancelRender(p)
  holdRenders = true
  clearTimeout(holdTimer)
  holdTimer = setTimeout(() => {
    holdRenders = false
    pump()
  }, RERENDER_DELAY_MS)
  relayout(anchorY, anchorX)
  update()
  emitZoomSoon()
  emitPageSoon()
}

const fitScale = () => fitWidthScale(sizes[Math.max(0, currentNow() - 1)]?.w ?? 0, viewportW())

function onResize() {
  if (!total || failed) return
  if (fitMode) {
    const s = fitScale()
    if (s !== scale) return zoomTo(s, 0, 0)
  }
  relayout(0)
  update()
}

async function main() {
  if (cfg.error) return bridge.report({ t: 'error', code: cfg.error })
  if (cfg.viewer !== 'pdf' || cfg.format !== 'pdf' || typeof cfg.fileUrl !== 'string' || typeof cfg.libBase !== 'string' || !(cfg.size >= 0)) {
    return bridge.report({ t: 'error', code: 'unknown' })
  }
  bridge.report({ t: 'state', state: 'loading' })
  buildDom()

  const worker = new Worker(cfg.libBase + 'worker.js', { type: 'module' })
  // worker.js 取不到 / 起不来：pdf.js 自己不会报，只会一直等 → 当场报 unknown。就绪之后 worker 里漏出来的异常不终止 worker、
  // pdf.js 照常应答，只记一笔，不把看得好好的页面翻成出错
  worker.addEventListener('error', (e) => {
    if (!ready) fail('unknown')
    else console.warn('[fp] worker error: ' + (e?.message ?? 'unknown'))
  })
  GlobalWorkerOptions.workerPort = worker

  const head = await fetchInitial(cfg.fileUrl, cfg.size)
  if (failed) return
  transport = createRangeTransport(PDFDataRangeTransport, {
    url: cfg.fileUrl,
    length: head.length,
    initial: head.initial,
    done: head.done,
    onFail: (e) => fail(classifyPdfError(e))
  })
  docOptions = {
    isEvalSupported: false, // pdf.js 6 已不读这个选项（上游不再用 eval）；照 spec 显式写上。真正的保证：pdf.js 里没有 eval、CSP 没有 'unsafe-eval'
    cMapUrl: cfg.libBase + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: cfg.libBase + 'standard_fonts/',
    wasmUrl: cfg.libBase + 'wasm/',
    iccUrl: cfg.libBase + 'iccs/',
    useWorkerFetch: true, // pdf.js 只对 http(s) 默认开；不开就退到主线程 XHR 取 cmaps / 字体
    useSystemFonts: false, // 标准 14 字体用包里的，各机器一样；没嵌入的非标准字体（如 STSong-Light）由浏览器按 Unicode 退到系统字体
    enableXfa: false,
    disableAutoFetch: true,
    disableStream: true, // 不关的话 pdf.js 仍会预取（见 pdf.js 文档 disableAutoFetch 的注）
    rangeChunkSize: 65536, // = transport.mjs 的 INITIAL_CHUNK（头一块正好是 pdf.js 的第 0 块）
    disableWorkerRendering: true, // 没带 pdf.renderer.mjs，主线程画
    verbosity: 0 // 只打错误：坏文件的警告别刷宿主的 console-message
  }
  loadingTask = getDocument({ ...docOptions, range: transport })
  pdf = await loadingTask.promise
  if (failed) return
  total = pdf.numPages
  const first = await pdf.getPage(1)
  if (failed) return
  const base = first.getViewport({ scale: 1 })
  sizes = Array.from({ length: total }, () => ({ w: base.width, h: base.height }))
  known = Array.from({ length: total }, (_, i) => i === 0)
  for (let n = 1; n <= total; n++) {
    const el = document.createElement('div')
    el.className = 'fp-page'
    pages.push({ n, el, canvas: null, pending: null, task: null, gen: 0, renderedScale: 0, busy: false, failed: false, proxy: n === 1 ? first : null })
    sheet.appendChild(el)
  }
  scale = fitWidthScale(base.width, viewportW())
  relayout()

  scroller.addEventListener(
    'scroll',
    () => {
      lastScrollAt = performance.now()
      update()
      emitPageSoon()
      clearTimeout(idleTimer)
      idleTimer = setTimeout(pump, SCROLL_IDLE_MS + 10) // 停下来了：补画前后预取的页
    },
    { passive: true }
  )
  // ⌃ 滚轮 / 触控板捏合 → 以指针为锚缩放（不让浏览器自己缩放页面）；普通滚轮照常滚动
  scroller.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      if (!active) return
      fitMode = false
      const r = scroller.getBoundingClientRect()
      zoomTo(scale * wheelZoomFactor(e.deltaY, e.deltaMode), e.clientY - r.top, e.clientX - r.left)
    },
    { passive: false }
  )
  new ResizeObserver(onResize).observe(scroller)
  update()
}

bridge.onCommand((c) => {
  if (c.type === 'theme') return setBg(c.bg)
  if (c.type === 'active') {
    active = c.value // 不活跃：不接捏合缩放（宿主在画板上没选中时本来就盖着遮罩）；页面本来就只在滚动 / 缩放时才画
    return
  }
  if (c.type === 'dpr') {
    // 宿主算好的页画布像素比（宿主像素比 × 累计 CSS zoom × min(1, 画布 transform)；dom-ready 时发一次，窗口挪屏 / 最大化 / 画布落定缩放变了再发）：
    // 先记下（还没打开文档时也记，dom-ready 那一条就在这时到）；已画好的页还是旧比例的分辨率——标成待重画（旧画布先留着显示，
    // 新的画完再换），下一张画布按它出图。同值不重画
    const prev = dprNow()
    hostDpr = c.value
    if (!total || failed || c.value === prev) return
    for (const p of live) if (p.canvas) p.renderedScale = 0
    update()
    return
  }
  if (c.type === 'goto') {
    // 终审 B1：静默重开（离屏回收后回来 / 换票重开）就绪后宿主补发上次的页码：滚到那页顶上（超过总页数夹到最后一页）。
    // 版式里没取到真实尺寸的页按第 1 页估，位置是「尽量」；滚动事件照常触发 update / 页码上报
    if (!total || failed) return
    const n = Math.min(total, c.page)
    scroller.scrollTop = L.tops[n - 1] ?? 0
    return
  }
  if (c.type === 'zoom') {
    fitMode = false
    zoomTo(nextZoom(scale, c.dir))
  } else if (c.type === 'zoomBy') {
    fitMode = false
    zoomTo(scale * c.factor)
  } else if (c.type === 'fitWidth' || c.type === 'reset') {
    fitMode = true
    zoomTo(fitScale())
    update() // 倍数正好没变时 zoomTo 什么都不做，但上限从 12 换成了 7：集合要按新上限重算
  }
})

main().catch((e) => fail(classifyPdfError(e)))
