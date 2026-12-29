// 灵动岛「过程动效」里碰 DOM 的小件（2026-11-26 第三批）：量位置、旧内容的副本、飞行、图标级换状态。
// 什么时候播哪几样在 MotionStage.tsx，纯计算在 motionPlan.ts。
//
// **全部是 WAAPI 一次性动画**，两个原因：
//   · 岛每 200~250ms 收一次推送就重渲染一次，靠类名 / 属性触发的 CSS 动画会被下一次渲染摘掉类名掐断；
//   · 动效验收的抓帧工具（scripts/lib/motionCapture.mjs）只定得住 Animation 对象，requestAnimationFrame 逐帧驱动的定不住。
// 临时件（旧内容的副本、飞行的团子、换状态时垫在下面的旧样子、荡开的那一圈）都挂在 React 不往里渲染、
// 或者不会去删它的地方，动画的 finished 一到就删。
import { centerOf, EASE_IN, EASE_OUT, FAST_MS, MED_MS, SLOW_MS, SPRING, TRAIL_MS, type Box } from './motionPlan.ts'

/** 外壳此刻的参照系：上沿中点（视口坐标），以及外壳自己被缩放了多少（进场时带纵向缩放，量出来的矩形要还原） */
export interface Frame {
  cx: number
  top: number
  kx: number
  ky: number
  w: number
  h: number
}

export function frameOf(shell: HTMLElement): Frame {
  const r = shell.getBoundingClientRect()
  const kx = shell.offsetWidth ? r.width / shell.offsetWidth : 1
  const ky = shell.offsetHeight ? r.height / shell.offsetHeight : 1
  return { cx: r.left + r.width / 2, top: r.top, kx: kx || 1, ky: ky || 1, w: shell.offsetWidth, h: shell.offsetHeight }
}

/** 元素相对外壳上沿中点的位置。量的是看得见的位置：它自己身上正在播的位移也算进去（从哪儿起步就该从看得见的地方起） */
export function boxIn(el: Element, f: Frame): Box {
  const r = el.getBoundingClientRect()
  return { x: (r.left - f.cx) / f.kx, y: (r.top - f.top) / f.ky, w: r.width / f.kx, h: r.height / f.ky }
}

const STRIP = ['id', 'name', 'role', 'tabindex', 'autofocus', 'title', 'aria-label', 'data-tip', 'data-fk']

/** 只留样子的副本：去掉身份、读屏和定位用的属性（免得被 querySelector 当成真的那一个），停掉自己身上的 CSS 动画。
 *  通知 id 改名成 data-ghost-nid 留着：编排时要在旧一屏的副本里找到「正要飞走的那只」藏掉 */
export function inertClone<T extends Element>(el: T): T {
  const c = el.cloneNode(true) as T
  const strip = (n: Element): void => {
    const keepId = n.closest('svg') !== null // svg 里的渐变 / 遮罩靠 url(#id) 引用
    for (const a of STRIP) if (!(a === 'id' && keepId)) n.removeAttribute(a)
    const nid = n.getAttribute('data-nid')
    if (nid !== null) {
      n.removeAttribute('data-nid')
      n.setAttribute('data-ghost-nid', nid)
    }
    if (n instanceof HTMLElement || n instanceof SVGElement) {
      n.style.animation = 'none'
      n.style.transition = 'none'
    }
  }
  strip(c)
  c.querySelectorAll('*').forEach(strip)
  c.setAttribute('aria-hidden', 'true')
  return c
}

const drop = (el: Element) => (): void => el.remove()

/** 旧内容的副本留在原位淡出（放进外壳里 React 不往里渲染的 .isl-ghosts），播完即删 */
export function ghostAt(layer: HTMLElement, clone: HTMLElement, b: Box, opt: { duration: number; scale?: number }): Animation {
  const g = document.createElement('div')
  g.className = 'isl-ghost'
  g.setAttribute('aria-hidden', 'true')
  g.setAttribute('inert', '')
  Object.assign(g.style, { left: `calc(50% + ${b.x}px)`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` })
  // 副本铺满自己的格子：原来的外边距 / 最小宽度不再参与
  Object.assign(clone.style, { margin: '0', width: '100%', minWidth: '0' })
  g.appendChild(clone)
  layer.appendChild(g)
  const end = opt.scale ? `scale(${opt.scale})` : 'none'
  const a = g.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: end }], { duration: opt.duration, easing: EASE_IN, fill: 'forwards' })
  a.finished.then(drop(g), drop(g))
  return a
}

/**
 * 一只团子从 from 飞到 to（两个盒子都相对外壳上沿中点）。图层是外壳里的 .isl-flights，原点就在上沿中点。
 * 横、纵两轴分在两层元素上播、各用各的曲线（轨迹是一道弧）；大小从起点的盒子缩放到终点的盒子。
 * look 是起点那只的副本（inertClone）。fadeBadge：起点带角标、终点没有（行 → 摞），角标在前半程淡掉。
 * fadeIn：起飞前不露面、起飞时淡入 —— 起点本身在动（摞正被挤着滑），停在原地等起飞的副本会和它错开成重影
 */
export function fly(layer: HTMLElement, look: HTMLElement, from: Box, to: Box, opt: { delay: number; xEase: string; fadeBadge?: boolean; fadeIn?: boolean }): Animation {
  const outer = document.createElement('div')
  outer.className = 'isl-fly'
  const inner = document.createElement('div')
  inner.className = 'isl-fly-in'
  Object.assign(inner.style, { width: `${from.w}px`, height: `${from.h}px`, marginLeft: `${-from.w / 2}px`, marginTop: `${-from.h / 2}px` })
  // 副本离开了原来的容器（摞里的团子被摞的样式压成 22），按起点量到的大小摆，起飞前和原来那只严丝合缝
  Object.assign(look.style, { width: `${from.w}px`, height: `${from.h}px` })
  inner.appendChild(look)
  outer.appendChild(inner)
  layer.appendChild(outer)
  const a = centerOf(from)
  const b = centerOf(to)
  const s = from.w > 0 ? to.w / from.w : 1
  const timing = { duration: SLOW_MS, delay: opt.delay, fill: 'both' as const }
  const ax = outer.animate([{ transform: `translateX(${a.x}px)` }, { transform: `translateX(${b.x}px)` }], { ...timing, easing: opt.xEase })
  inner.animate([{ transform: `translateY(${a.y}px) scale(1)` }, { transform: `translateY(${b.y}px) scale(${s})` }], { ...timing, easing: EASE_OUT })
  if (opt.fadeBadge) look.querySelector('.st-dg-b')?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: SLOW_MS / 2, delay: opt.delay, easing: EASE_OUT, fill: 'both' })
  if (opt.fadeIn) look.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FAST_MS, delay: opt.delay, easing: EASE_OUT, fill: 'backwards' })
  ax.finished.then(drop(outer), drop(outer))
  return ax
}

export function flashThenGo(el: HTMLElement, go: () => void): void {
  let done = false
  const fire = (): void => {
    if (done) return
    done = true
    go()
  }
  el.querySelector<HTMLElement>(':scope > .isl-flash')?.animate(
    [{ opacity: 0 }, { opacity: 1, offset: 0.18 }, { opacity: 0 }],
    { duration: TRAIL_MS, easing: EASE_OUT }
  )
  el.querySelector('.st-dg')?.animate([{ transform: 'scale(1.22)' }, { transform: 'none' }], { duration: MED_MS, easing: SPRING })
  const pause = el.animate([{}, {}], { duration: SLOW_MS })
  pause.finished.then(fire, fire)
  const backstop = (): void => {
    if (done) return
    if (pause.playState === 'paused') window.setTimeout(backstop, SLOW_MS)
    else fire()
  }
  window.setTimeout(backstop, SLOW_MS + MED_MS)
}

/** 飞行期间把终点那只藏起来（它已经画在终点了，飞过去的是副本），落地时露出来、弹一下 */
export function holdThenLand(target: Element, landAt: number): Animation[] {
  return [
    target.animate([{ opacity: 0 }, { opacity: 0 }], { duration: landAt }),
    target.animate([{ transform: 'scale(1.22)' }, { transform: 'none' }], { duration: MED_MS, delay: landAt, easing: SPRING })
  ]
}

const SWAP_NEW: Keyframe[] = [{ opacity: 0 }, { opacity: 0, offset: 0.14 }, { opacity: 1, offset: 0.38 }, { opacity: 1 }]
const SWAP_OLD: Keyframe[] = [{ opacity: 1 }, { opacity: 1, offset: 0.34 }, { opacity: 0, offset: 0.58 }, { opacity: 0 }]
/** 点头：压扁（26% 处到底，也就是换脸的那一刻）→ 回弹略过头 → 落稳 */
const NOD: Keyframe[] = [
  { transform: 'none', easing: EASE_IN },
  { transform: 'scale(1.1, 0.84)', offset: 0.26, easing: SPRING },
  { transform: 'scale(0.96, 1.07)', offset: 0.6, easing: EASE_OUT },
  { transform: 'none' }
]

/** 一笔描出来。hold = 开头按住不动的比例（等角标弹出来再描） */
function strokeIn(p: SVGGeometryElement, hold: number): void {
  if (typeof p.getTotalLength !== 'function') return
  const L = `${Math.ceil(p.getTotalLength()) + 1}`
  p.animate(
    [{ strokeDasharray: L, strokeDashoffset: L }, { strokeDasharray: L, strokeDashoffset: L, offset: hold, easing: EASE_OUT }, { strokeDasharray: L, strokeDashoffset: '0' }],
    { duration: SLOW_MS, fill: 'backwards' }
  )
}

/**
 * 一只状态团子（StatusDangoView 的 .st-dg，已经按新状态画好）从旧样子变过来。
 * old 是改 DOM 之前留下的旧样子副本（inertClone），垫在新样子下面 —— 靠 island.css 的 z-index（.st-dg-box 1、.st-dg-old 0），
 * **不靠文档顺序**：副本带着和真团子一样的类名，插在前面的话，按类名查（验收脚本、下一次编排）先碰到的是副本
 */
export function morphDango(dg: HTMLElement, old: HTMLElement): void {
  if (old.getAttribute('data-tone') === dg.getAttribute('data-tone')) return
  dg.querySelectorAll(':scope > .st-dg-old').forEach((n) => n.remove())
  old.classList.add('st-dg-old')
  dg.appendChild(old)
  const box = dg.querySelector<HTMLElement>(':scope > .st-dg-box')
  box?.animate(SWAP_NEW, { duration: SLOW_MS, fill: 'backwards' })
  const out = old.animate(SWAP_OLD, { duration: SLOW_MS, fill: 'both' })
  out.finished.then(drop(old), drop(old))
  dg.animate(NOD, { duration: SLOW_MS })
  const b = box?.querySelector<HTMLElement>(':scope > .st-dg-b')
  if (!box || !b) return
  // 角标：缩成一点（这时看到的是垫在下面的旧角标）→ 弹开 → 落稳；对勾等它弹到一半再描；弹到最大时外面荡开一圈
  b.animate(
    [
      { transform: 'scale(0.3)', opacity: 0 },
      { transform: 'scale(0.3)', opacity: 0, offset: 0.26, easing: SPRING },
      { transform: 'scale(1.22)', opacity: 1, offset: 0.68, easing: EASE_OUT },
      { transform: 'none', opacity: 1 }
    ],
    { duration: SLOW_MS, fill: 'backwards' }
  )
  b.querySelectorAll<SVGGeometryElement>('svg path').forEach((p) => strokeIn(p, 0.45))
  const ring = document.createElement('i')
  ring.className = 'st-dg-ring'
  ring.setAttribute('aria-hidden', 'true')
  box.appendChild(ring)
  const r = ring.animate(
    [{ transform: 'scale(1)', opacity: 0 }, { transform: 'scale(1)', opacity: 0.75, offset: 0.12, easing: EASE_OUT }, { transform: 'scale(2.6)', opacity: 0 }],
    { duration: SLOW_MS, delay: SLOW_MS * 0.4, fill: 'backwards' }
  )
  r.finished.then(drop(ring), drop(ring))
}

/**
 * 折叠条左耳那只主团子换状态：同一套点头 + 换脸换色。旧样子的副本摆在它身上（左耳是定位元素，副本跟着左耳走 ——
 * 换状态时那句话常常一起变、折叠条在变宽变窄，左耳在挪），播完即删。
 * 副本插在真团子**后面**：它是绝对定位，照样画在上面；按类名查（.isl-dango）先碰到的仍是真团子。
 * 调用方查真团子时要排除副本（MotionStage 的 MAIN_DANGO），连着换两次状态时上一次的副本可能还在
 */
export function swapMain(svg: SVGElement, old: SVGElement, f: Frame): void {
  const ear = svg.parentElement
  if (!ear) return
  ear.querySelectorAll(':scope > .isl-dango-old').forEach((n) => n.remove())
  const sr = svg.getBoundingClientRect()
  const er = ear.getBoundingClientRect()
  old.classList.add('isl-dango-old')
  old.style.left = `${(sr.left - er.left) / f.kx}px`
  old.style.top = `${(sr.top - er.top) / f.ky}px`
  ear.insertBefore(old, svg.nextSibling)
  svg.animate(SWAP_NEW, { duration: SLOW_MS, fill: 'backwards' })
  svg.animate(NOD, { duration: SLOW_MS })
  old.animate(NOD, { duration: SLOW_MS })
  const out = old.animate(SWAP_OLD, { duration: SLOW_MS, fill: 'both' })
  out.finished.then(drop(old), drop(old))
}
