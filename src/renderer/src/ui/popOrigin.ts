// 弹层从鼠标点的地方长出来（15a「弹层动效契约」，2026-12-21）。判定与换算在 popOriginModel.ts，样式是 ui-controls.css 的 [data-pop][data-pop-at]。
//
// 做法：全局记着用户最近按在哪、鼠标在哪、什么时候敲过键；弹层一挂出来（下一次绘制之前）就量它停稳后的框，把那一点换算成它的
// transform-origin。缩放以那一点为不动点，看起来就是从鼠标那里长出来的。
//   · 挂到 body 上、根节点带 data-pop 的（PopExit / Popover / 右键菜单 / 确认框……）什么都不用做，这里守着；
//   · 写在页面里、不挂到 body 的：包一层 PopExit 也是什么都不用做（它会来报到）；自己管关闭动画、没用 PopExit 的，接一行 usePopOrigin(ref, 开着没有)；
//   · 鼠标说不清时（网页里的右键由主进程转来、用键盘打开）用根节点上的 data-pop-from="x y"，按触发钮算用 popFrom（popOriginModel.ts）；
//   · 通知条（role="status"）不是点出来的，照旧从屏幕边上长出来。
// 位置要在挂出来的同一次提交里摆好（useLayoutEffect），下一帧才摆的会先按错的位置算。
// 入场期间要量弹层里某个元素的位置，用 settledRect：直接 getBoundingClientRect 量到的是缩小、挪开的样子。
import { useLayoutEffect, type RefObject } from 'react'
import { originOf, popSpot, settledBox, settledIn, type Act, type Box, type Pose, type Spot } from './popOriginModel.ts'

let press: Act | null = null
let pointer: Act | null = null
let typedAt = -Infinity

const px = (v: string | undefined): number => parseFloat(v ?? '') || 0

/** 弹层此刻的样子；还没有尺寸（没 showModal 的 <dialog>）、或自己带缩放 / 旋转的返回 null */
function poseOf(el: HTMLElement): Pose | null {
  const rect = el.getBoundingClientRect()
  if (!rect.width || !rect.height) return null
  const cs = getComputedStyle(el)
  const m = new DOMMatrixReadOnly(cs.transform)
  if (m.a !== 1 || m.b !== 0 || m.c !== 0 || m.d !== 1) return null
  const [ox, oy] = cs.transformOrigin.split(' ')
  const [tx, ty] = cs.translate === 'none' ? [] : cs.translate.split(' ')
  const scale = cs.scale === 'none' ? 1 : px(cs.scale)
  const wide = rect.width / scale
  return {
    rect, scale, translate: { x: px(tx), y: px(ty) }, origin: { x: px(ox), y: px(oy) }, own: { x: m.e, y: m.f },
    zoom: Math.abs(wide - el.offsetWidth) < 1 ? 1 : wide / el.offsetWidth // offsetWidth 是取整的，差不到 1px 就是没缩放
  }
}

/** 一个元素停稳后在哪。它所在的弹层还在播入场时，按弹层此刻的缩放、位移还原；不在弹层里、或已经停稳，就是现在的位置 */
export function settledRect(el: Element): Box {
  const pop = el.closest<HTMLElement>('[data-pop]')
  const pose = pop && poseOf(pop)
  const r = el.getBoundingClientRect()
  return pose ? settledIn(pose, r) : r
}

function spotFor(el: HTMLElement, box: Box): Spot | null {
  const [x, y] = (el.dataset.popFrom ?? '').split(' ').map(Number)
  return popSpot({
    tier: el.dataset.pop === 'panel' ? 'panel' : 'small', box, now: performance.now(), press, pointer, typedAt,
    anchor: el.dataset.popFrom ? { x, y } : null
  })
}

/** 给一个刚挂出来的弹层定原点，入场期间一直对着同一点：内容晚到、长高后被挪回窗口里，或 <dialog> 先挂上去之后才 showModal，都要重算。
 *  事件驱动，不逐帧；入场播完就停，原点还回原样（之后自己会缩放的、关闭动画要用自己原点的，都不受影响） */
function follow(el: HTMLElement): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const was = el.style.transformOrigin
  let spot: Spot | null | undefined
  const place = (): void => {
    if (!el.isConnected) return stop()
    const pose = poseOf(el)
    if (!pose) return
    const box = settledBox(pose)
    if (spot === undefined) spot = spotFor(el, box)
    if (!spot) return stop()
    const o = originOf(spot, box, pose), origin = `${o.x} ${o.y}`
    if (el.dataset.popAt === origin) return
    el.dataset.popAt = origin
    el.style.transformOrigin = origin
    // 自己刚写的不算「被挪动了」：量到的框带一点取整误差，再算一遍可能差 0.1px、又写、又触发，微任务里停不下来，整个页面卡死
    moved.takeRecords()
  }
  const size = new ResizeObserver(place), moved = new MutationObserver(place)
  const ended = (e: Event): void => { if (e.target === el) stop() }
  const stop = (): void => {
    size.disconnect(); moved.disconnect()
    for (const k of ['animationend', 'animationcancel']) el.removeEventListener(k, ended)
    delete el.dataset.popAt
    el.style.transformOrigin = was
  }
  size.observe(el)
  moved.observe(el, { attributes: true, attributeFilter: ['style'] })
  for (const k of ['animationend', 'animationcancel']) el.addEventListener(k, ended)
  place()
}

/** 挂到 body 上的这个节点里，播入场的是哪一个 */
function popIn(node: Node): HTMLElement | null {
  if (!(node instanceof HTMLElement) || node.hasAttribute('data-pop-ghost')) return null
  // PopExit 的外壳（display:contents 的 span）里面才是弹层；铺满视口的根只淡入，放大的是里面的卡片
  const root = node.matches('[data-pop], [data-pop-scrim]') ? node : node.querySelector<HTMLElement>(':scope > [data-pop], :scope > [data-pop-scrim]')
  const pop = root?.hasAttribute('data-pop-scrim') ? root.querySelector<HTMLElement>(':scope > [data-pop]') : root
  return pop && pop.getAttribute('role') !== 'status' ? pop : null
}

/** PopExit 在页面里（不在 body 上）包了一个弹层时来报到。留在文档流里的根是头部插槽、芯片这类，不是弹层 */
export function followInPage(shell: HTMLElement): void {
  queueMicrotask(() => {
    const root = shell.firstElementChild, pop = popIn(shell)
    if (root && pop && /absolute|fixed/.test(getComputedStyle(root).position)) follow(pop)
  })
}

/** 不挂到 body、也没用 PopExit 的弹层自己接。ref 是带 data-pop 的那个元素；shown 是它此刻在不在（组件一直挂着、弹层按条件出现的要传） */
export function usePopOrigin(ref: RefObject<HTMLElement>, shown = true): void {
  // 微任务：父组件在自己的 useLayoutEffect 里摆位置，比这里晚；等这次提交全做完再量，仍在绘制之前
  useLayoutEffect(() => { if (shown) queueMicrotask(() => { if (ref.current) follow(ref.current) }) }, [ref, shown])
}

const CONTROL = 'button, a[href], summary, [role="button"], [role^="menuitem"], [role="option"], [role="tab"], [role="treeitem"]'

let installed = false
/** 应用启动时装一次（main.tsx） */
export function installPopOrigin(): void {
  if (installed || typeof document === 'undefined') return
  installed = true
  const act = (x: number, y: number): Act => ({ x, y, at: performance.now() })
  const on = <K extends keyof WindowEventMap>(k: K, f: (e: WindowEventMap[K]) => void): void => window.addEventListener(k, f, { capture: true, passive: true })
  const pressed = (e: MouseEvent): void => { press = pointer = act(e.clientX, e.clientY) }
  on('pointerdown', pressed); on('pointerup', pressed); on('contextmenu', pressed); on('drop', pressed)
  on('pointermove', (e) => { pointer = act(e.clientX, e.clientY) })
  on('keydown', (e) => {
    typedAt = performance.now()
    const at = document.activeElement
    if ((e.key !== 'Enter' && e.key !== ' ') || !at?.matches(CONTROL)) return // ime-allow: 只记「在按钮上按了一下」，不提交任何东西；焦点在文字框里不算
    const r = settledRect(at)
    press = { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2, at: typedAt }
  })
  // 微任务里回调：React 这次提交（含 useLayoutEffect 里摆位置）已经做完，还没绘制
  const seen = new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) {
      const pop = popIn(n)
      if (pop) follow(pop)
      // PopExit 的外壳留着、里面换成另一个弹层，也是新弹出来的
      if (m.target === document.body && n instanceof HTMLElement && n.style.display === 'contents') seen.observe(n, { childList: true })
    }
  })
  seen.observe(document.body, { childList: true })
}
