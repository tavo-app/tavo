// 列表切换的滑动高亮（规格见 15a「列表滑动高亮」，判定见 slideHighlightModel.ts）。
//
// 做法：一个列表只有**一块**高亮，行与行之间移动的是它，不是每一行各自换底色。
//   · 高亮块 `<i class="slide-hl">` 由这里插进列表容器末尾，z-index:-1 + 容器 isolation —— 垫在所有行的内容下面。
//     不用行自己的 ::before：菜单行的入场动画会给每行建层叠上下文，上一行的块会盖住下一行的字
//   · 被高亮的行带 `data-hl`，字色 / 行内按钮这些跟着变的东西写 `[data-hl]`，**不写 `:hover`**：
//     `:hover` 在键盘翻页时还停在鼠标底下那行，会同时亮两行
//   · 高亮色由行自己的 `--slide-bg` 决定（危险项是红底），默认 --lift-2
//   · 只动 transform / opacity；位置用 offset 链算，弹层入场的缩放位移不影响落点
// 监听挂在 **window** 捕获阶段、应用启动就装：菜单自己在 window 捕获阶段处理方向键并 stopPropagation（ui/Menu.tsx），
// 挂在 document 上会收不到那次按键、误以为还是鼠标在操作。新增一种菜单只要在登记表里加一行，组件不用动。
import { DUR_MED_MS } from './motion/durations.ts'
import { INITIAL_INPUT, nextInput, scrollNearest, slideMode, SLIDE_LISTS, withoutTransition, type InputEvent, type InputState } from './slideHighlightModel.ts'

let input: InputState = INITIAL_INPUT
let prevKeyAt = -Infinity, keyAt = -Infinity, wheelAt = -Infinity
const feed = (e: InputEvent): void => { input = nextInput(input, e) }

/** 最近一次操作是鼠标还是键盘（自己管高亮下标的列表用：键盘之后停着的鼠标不许抢） */
export function lastInput(): 'pointer' | 'key' { return input.source }
/** 距上一次按键多久：按住方向键连翻时滑块瞬移 */
const sinceKey = (): number => keyAt - prevKeyAt

interface Box { x: number; y: number; w: number; h: number }
interface Lit { row: HTMLElement; box: Box; hold?: string; controlled?: boolean; watch: MutationObserver; size: ResizeObserver }
const lits = new Map<HTMLElement, Lit>()
let current: HTMLElement | null = null

function hlOf(list: HTMLElement): HTMLElement {
  let el = list.querySelector<HTMLElement>(':scope > .slide-hl')
  if (el) return el
  el = document.createElement('i')
  el.className = 'slide-hl'
  el.setAttribute('aria-hidden', 'true')
  if (getComputedStyle(list).position === 'static') list.style.position = 'relative'
  list.style.isolation = 'isolate'
  list.appendChild(el)
  return el
}

/** 行相对列表内容区左上角的位置（未缩放坐标）。offset 链不受 transform 影响；没有入场动画时再用 rect 补回小数 */
function boxIn(list: HTMLElement, row: HTMLElement): Box {
  let x = 0, y = 0
  let n: HTMLElement | null = row
  while (n && n !== list) {
    x += n.offsetLeft; y += n.offsetTop
    const p = n.offsetParent as HTMLElement | null
    if (p && p !== list && list.contains(p)) { x += p.clientLeft - p.scrollLeft; y += p.clientTop - p.scrollTop }
    n = p
  }
  let w = row.offsetWidth, h = row.offsetHeight
  const lr = list.getBoundingClientRect()
  let k = list.offsetWidth ? lr.width / list.offsetWidth : 1
  if (Math.abs(k - 1) < 0.005) k = 1 // offsetWidth 是取整的：差千分之一，行一多就放大成十几像素
  if (k > 0) {
    const r = row.getBoundingClientRect()
    const fx = (r.left - lr.left) / k - list.clientLeft + list.scrollLeft, fy = (r.top - lr.top) / k - list.clientTop + list.scrollTop
    if (Math.abs(fx - x) < 1 && Math.abs(fy - y) < 1) { x = fx; y = fy; w = r.width / k; h = r.height / k }
  }
  return { x, y, w, h }
}

/** 颜色与圆角跟着行走。亮着的时候行换了状态（点一下变选中 / 取消选中）也要重取 */
function paint(hl: HTMLElement, row: HTMLElement): void {
  const cs = getComputedStyle(row), bg = cs.getPropertyValue('--slide-bg') || 'var(--lift-2)'
  if (hl.style.getPropertyValue('--slide-bg') !== bg) hl.style.setProperty('--slide-bg', bg)
  hl.style.borderRadius = cs.borderRadius
}

function place(list: HTMLElement, row: HTMLElement, b: Box, slide: boolean): void {
  const hl = hlOf(list)
  const put = (): void => {
    hl.style.width = `${b.w}px`
    hl.style.height = `${b.h}px`
    paint(hl, row)
    hl.style.transform = `translate(${b.x}px, ${b.y}px)`
    hl.setAttribute('data-on', '')
  }
  if (slide) { put(); return }
  // 瞬移时字色也瞬移：反相高亮（浅底深字）的底已经到位、字还在渐变，按住方向键连翻会一直是浅底浅字。
  // 读一次布局让「无过渡」先生效，再还原成行上原来的行内 transition（不清成 ''，见 withoutTransition）
  withoutTransition([hl, row], () => { put(); void hl.offsetHeight })
}

/** 把高亮移到某一行；row 为 null 收起。第一次亮直接到位，不从别处飞进来。返回这次有没有滑。
 *  controlled：高亮行由组件自己定（@ 列表），置灰行照亮、离开不收 */
export function slideTo(list: HTMLElement, row: HTMLElement | null, opts: { hold?: string; controlled?: boolean } = {}): boolean {
  const was = lits.get(list)
  if (!row) {
    if (!was) return false
    was.watch.disconnect()
    was.size.disconnect()
    was.row.removeAttribute('data-hl')
    const hl = list.querySelector<HTMLElement>(':scope > .slide-hl')
    hl?.removeAttribute('data-on')
    // 淡出完就拿掉：留着的话列表之后变短（搜索），这块看不见的会把滚动区撑长
    if (hl) window.setTimeout(() => { if (!hl.hasAttribute('data-on')) hl.remove() }, was.row.isConnected ? DUR_MED_MS : 0)
    lits.delete(list)
    if (current === list) current = null
    return false
  }
  if (was?.row === row) { row.setAttribute('data-hl', input.source); return false }
  // 原来那行已经不在了（打字换了一批结果）也算第一次：没有「从哪滑来」
  const first = !was || !was.row.isConnected
  was?.row.removeAttribute('data-hl')
  row.setAttribute('data-hl', input.source) // 值 = 谁点亮的：鼠标点亮的行不画焦点环（焦点是跟过来的，见 followFocus）
  hlOf(list) // 先保证容器是定位元素，再量
  const box = boxIn(list, row)
  const slide = slideMode({ first, source: input.source, sinceKeyMs: sinceKey(), sinceWheelMs: performance.now() - wheelAt, rows: was ? Math.abs(box.y - was.box.y) / Math.max(1, box.h) : 0 }) === 'slide'
  place(list, row, box, slide)
  if (was) { was.size.unobserve(was.row); was.row = row; was.box = box; was.size.observe(row); return slide }
  for (const l of lits.keys()) if (!l.isConnected) slideTo(l, null) // 关掉的菜单 / 下钻换掉的那一级：别攥着旧节点
  // 亮着的时候列表内容或尺寸变了（搜索、折叠展开、子菜单关掉、弹层跟着窗口变宽）：行还在就不带动画地跟过去，不在了就收起
  const watch = new MutationObserver(() => sync(list))
  watch.observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'disabled', 'aria-disabled', 'aria-pressed', 'aria-selected', 'aria-checked'] })
  const size = new ResizeObserver(() => sync(list))
  lits.set(list, { row, box, hold: opts.hold, controlled: opts.controlled, watch, size })
  size.observe(list)
  size.observe(row)
  return slide
}

/** 键盘把高亮带到看不见的行：最少滚多少滚多少。滑着走的那次列表内容同曲线补位移 ——
 *  看上去高亮停在边上、内容滑过去，不是整屏跳一下。view = 滚动容器，lane = 里面装行的那层 */
export function revealRow(view: HTMLElement, lane: HTMLElement, row: HTMLElement, animate: boolean): void {
  const running = lane.getAnimations().filter((a) => a.id === 'slide-lane')
  const shift = running.length ? new DOMMatrix(getComputedStyle(lane).transform).m42 : 0
  running.forEach((a) => a.cancel())
  const pad = parseFloat(getComputedStyle(view).paddingTop) || 0
  const before = view.scrollTop
  // 用布局偏移，不用 rect：弹层入场有缩放，按比例还原会把误差放大到几百行上
  const laneTop = lane.offsetParent === view ? lane.offsetTop : lane.offsetTop - view.offsetTop - view.clientTop
  const top = laneTop + boxIn(lane, row).y
  view.scrollTop = scrollNearest({ top: top - pad, height: row.offsetHeight + pad * 2, scrollTop: before, view: view.clientHeight })
  const d = view.scrollTop - before + shift
  if (!animate || !d) return
  const root = getComputedStyle(document.documentElement)
  const ms = parseFloat(root.getPropertyValue('--dur-fast')) * 1000
  // WAAPI 而不是行内 transform：逐级下钻的入场动画带 both，会一直压住行内的
  lane.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], { id: 'slide-lane', duration: ms || 0, easing: root.getPropertyValue('--ease-out').trim() || 'ease-out' })
}

const isOff = (row: Element): boolean => !!row.closest(':disabled, [aria-disabled="true"]')

function sync(list: HTMLElement): void {
  const l = lits.get(list)
  if (!l) return
  const gone = !list.isConnected || !list.contains(l.row) || !l.row.getClientRects().length
  const dropped = !l.controlled && (isOff(l.row) || (list !== current && !!l.hold && !l.row.classList.contains(l.hold)))
  if (gone || dropped) { slideTo(list, null); return }
  paint(hlOf(list), l.row)
  // 位置没变就别碰：选中态换 class 也会走到这，重新放一次会把正在滑的那一下掐断
  const b = boxIn(list, l.row), o = l.box
  if (Math.abs(b.x - o.x) < 1 && Math.abs(b.y - o.y) < 1 && Math.abs(b.w - o.w) < 1 && Math.abs(b.h - o.h) < 1) return
  l.box = b
  place(list, l.row, b, false)
}

/** 离开一个列表：子菜单开着的父行留着亮（鼠标已经进了子菜单），其余收起 */
function leave(list: HTMLElement): void {
  const l = lits.get(list)
  if (!l) return
  const held = l.hold ? list.querySelector<HTMLElement>('.' + l.hold) : null
  if (current === list) current = null
  slideTo(list, held)
}

const ANY_ROW = SLIDE_LISTS.map((s) => s.row).join(', ')
function find(t: EventTarget | null): { list: HTMLElement; row: HTMLElement; hold?: string } | null {
  if (!(t instanceof Element) || !t.closest(ANY_ROW)) return null
  for (const s of SLIDE_LISTS) {
    const row = t.closest<HTMLElement>(s.row)
    const list = row?.parentElement?.closest<HTMLElement>(s.list)
    if (row && list) return { list, row, hold: s.hold }
  }
  return null
}

/** 焦点走在行上的菜单：鼠标换了行，焦点跟过去 —— 否则亮的是鼠标那行，Enter 执行的、方向键接着走的却是焦点那行。
 *  只在焦点本来就在这个列表的某一行上时跟（搜索框里打字、右键输入框的菜单不碰焦点） */
function followFocus(list: HTMLElement, row: HTMLElement): void {
  const a = document.activeElement
  if (input.source !== 'pointer' || a === row || !row.matches('[role^="menuitem"]') || !list.contains(a)) return
  if (find(a)?.list === list) row.focus({ preventScroll: true })
}

/** 指到 / 聚焦到 t 上：该亮谁 */
function aim(t: EventTarget | null): void {
  // 菜单亮着的时候关掉：列表整个没了，不会再有事件，顺手清掉别攥着旧节点
  for (const l of lits.keys()) if (!l.isConnected) slideTo(l, null)
  const hit = find(t)
  if (hit && !isOff(hit.row)) {
    if (current && current !== hit.list) leave(current)
    current = hit.list
    slideTo(hit.list, hit.row, { hold: hit.hold })
    followFocus(hit.list, hit.row)
    return
  }
  if (!current) return
  // 行与行之间的缝、分隔线、分组小字：高亮留在原处，别闪一下；置灰项、列表里别的控件、列表外面：收起
  const inGap = !hit && t instanceof Element && current.contains(t) && !t.closest('button, input, textarea, a, [role="button"]')
  if (!inGap) leave(current)
}

/** Home/End can land on the already-focused button: no focusin fires. Route the real key through
 *  the same list arbiter so pointer aim (including another list) never stays lit in its place. */
export function aimFocusedRow(row: HTMLElement): void {
  if (input.source === 'key' && document.activeElement === row) aim(row)
}

let installed = false
export function installSlideHighlight(): void {
  if (installed || typeof document === 'undefined') return
  installed = true
  const on = <K extends keyof WindowEventMap>(k: K, f: (e: WindowEventMap[K]) => void): void => window.addEventListener(k, f, { capture: true, passive: true })
  on('mousemove', (e) => {
    const before = input.source
    feed({ k: 'move', x: e.screenX, y: e.screenY })
    // 键盘操作之后鼠标第一次真动：这时不会再有 mouseover（它本来就停在这一行上），要在这里接手
    if (before === 'key' && input.source === 'pointer') aim(e.target)
  })
  on('mousedown', (e) => feed({ k: 'down', x: e.screenX, y: e.screenY }))
  on('wheel', (e) => { feed({ k: 'wheel' }); wheelAt = e.timeStamp })
  // 单按修饰键不算在用键盘选（⌘ 点、截图快捷键的前半截）
  on('keydown', (e) => { if (/^(Meta|Shift|Control|Alt)$/.test(e.key)) return; feed({ k: 'key' }); prevKeyAt = keyAt; keyAt = e.timeStamp })
  on('blur', (e) => { if (e.target === window && current) leave(current) })
  on('mouseover', (e) => { if (input.source === 'pointer') aim(e.target) })
  // 置灰按钮自己不发 mouseover，从它的上一行离开时用 relatedTarget 认出来；null = 出了窗口
  on('mouseout', (e) => { if (input.source === 'pointer') aim(e.relatedTarget) })
  // 键盘走焦点的菜单（方向键 / Tab）。鼠标打开菜单时程序会把焦点放到第一项，那不是用户在选，不亮
  on('focusin', (e) => { if (input.source === 'key') aim(e.target) })
}
