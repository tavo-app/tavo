import { useLayoutEffect, useRef } from 'react'

// 「退场幽灵」：弹层卸载的那一刻，把它的视觉副本留在原地放大渐隐，播完即删（规格见 15a「弹层动效契约」）。
//
// 为什么不是让每个弹层「延后卸载」（usePresence）：
//   · 菜单 / 确认框的挂载由调用方控制（CanvasContextMenu 有 46 个导入方），改成延后卸载要动每一处；
//   · 真元素在卸载那一刻就消失了 —— 焦点归还、点外关闭、模态判断、aria-modal 都照「已关」处理，没有退场中的半死元素；
//   · 菜单的沿边滚动条、子菜单是独立定位的兄弟节点，打包成一组一起缩放才不会错位（见 base.css「沿边滚动条」）。
//
// 省资源：只在卸载那一刻 cloneNode 一次；副本是 inert + pointer-events:none 的纯视觉层；只动 transform / opacity；
// 副本里所有元素的动画、过渡、backdrop-filter 一律关掉（逐帧只走合成器）；节点过多（> GHOST_MAX_NODES）直接不播；
// 删除由 animationend 驱动，只有一个兜底定时器；减弱动态效果 / 页面不可见 / 没有尺寸时不播。

export const GHOST_MAX_NODES = 800 // 设置面板约 314 个节点：一次性静态克隆，不到 800 个都划算（P4 由 300 提到 800）
export const GHOST_FALLBACK_MS = 400
/** 卸载那一刻看得见的不到这么多就不放副本：副本从完全不透明起步，会把已经淡掉的弹层又闪回来一下（自己有一段关闭过渡的灯箱；刚冒头就被关掉的菜单） */
export const GHOST_MIN_SEEN = 0.5

export interface GhostBox { left: number; top: number; right: number; bottom: number }

/** 一组元素的包围盒并集；没有可见元素返回 null。 */
export function unionBox(boxes: GhostBox[]): GhostBox | null {
  const live = boxes.filter((b) => b.right - b.left >= 2 && b.bottom - b.top >= 2)
  if (!live.length) return null
  return {
    left: Math.min(...live.map((b) => b.left)), top: Math.min(...live.map((b) => b.top)),
    right: Math.max(...live.map((b) => b.right)), bottom: Math.max(...live.map((b) => b.bottom))
  }
}

/** 缩放原点：包围盒中心（放大是「向四周散开」，不是朝某个角）。 */
export function ghostOrigin(box: GhostBox): { x: number; y: number } {
  return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 }
}

export type GhostSkip = 'reduced' | 'hidden' | 'nobox' | 'heavy' | 'gone' | null

/** 要不要播。返回跳过的原因（null = 播）。 */
export function ghostSkipReason(i: { reduced: boolean; hidden: boolean; box: GhostBox | null; nodes: number; seen?: number }): GhostSkip {
  if (i.reduced) return 'reduced'
  if (i.hidden) return 'hidden'
  if (!i.box) return 'nobox'
  if (i.nodes > GHOST_MAX_NODES) return 'heavy'
  if ((i.seen ?? 1) < GHOST_MIN_SEEN) return 'gone'
  return null
}

export interface GhostOptions {
  /** 只让整层淡出（遮罩类：全屏遮罩放大没意义），并把 cardSelector 命中的卡片单独放大渐隐 */
  scrim?: boolean
  cardSelector?: string
  /** 写在页面里的弹层（没挂到 body）：副本放回它原来的父节点。样式变量、容器查询、父级选择器、外层缩放都在那里，搬到 body 会变样又跑位 */
  inside?: HTMLElement | null
}

const SCALE_OUT = 'ui-pop-vanish var(--dur-fast) var(--ease-in) both'
const FADE_OUT = 'ui-pop-fade-out var(--dur-fast) var(--ease-in) both'
const STRIP = ['id', 'name', 'role', 'tabindex', 'autofocus', 'data-rp-portal', 'data-rp-popover', 'aria-modal', 'aria-activedescendant', 'data-esc-claim']

function stripLive(el: Element): void {
  // svg 内部元素的 id 要留着：渐变 / 蒙版靠 url(#id) 引用，原元素卸载后副本里的图标不能变空
  const keepId = el.closest('svg') !== null
  for (const a of STRIP) if (!(a === 'id' && keepId)) el.removeAttribute(a)
  const s = (el as HTMLElement).style
  if (s) { s.animation = 'none'; s.transition = 'none'; s.backdropFilter = 'none' }
}

/** cloneNode 带不走的「活」状态：表单当前值、canvas 画面；iframe / webview / video 换成同尺寸空白块（克隆会重新加载并重跑插件脚本 / 重新请求文件） */
function copyLiveState(src: HTMLElement, dst: HTMLElement): void {
  try { copyLiveStateUnsafe(src, dst) } catch { /* 文件输入框等设不了值的：副本里留空，不能让退场副本的异常打掉真界面 */ }
}
function copyLiveStateUnsafe(src: HTMLElement, dst: HTMLElement): void {
  if (src instanceof HTMLInputElement && src.type === 'file') return
  if (src instanceof HTMLTextAreaElement || src instanceof HTMLSelectElement) (dst as HTMLTextAreaElement).value = src.value
  else if (src instanceof HTMLInputElement) { (dst as HTMLInputElement).value = src.value; (dst as HTMLInputElement).checked = src.checked }
  else if (src instanceof HTMLCanvasElement) {
    try { (dst as HTMLCanvasElement).getContext('2d')?.drawImage(src, 0, 0) } catch { /* 污染的 canvas 读不了：留空白 */ }
  } else if (src instanceof HTMLIFrameElement || src instanceof HTMLVideoElement || src.tagName === 'WEBVIEW') {
    const r = src.getBoundingClientRect()
    const ph = document.createElement('div')
    ph.style.cssText = `width:${r.width}px;height:${r.height}px;display:block;background:${getComputedStyle(src).backgroundColor}`
    dst.replaceWith(ph)
  }
}

/** <dialog> 的克隆不在顶层：UA 的 :modal 居中和 ::backdrop 都没了。改成按原位置固定定位，并补一层同样颜色的遮罩 */
function fixDialogClone(src: HTMLDialogElement, dst: HTMLDialogElement, host: HTMLElement): void {
  const r = src.getBoundingClientRect()
  dst.removeAttribute('open')
  Object.assign(dst.style, { display: 'block', position: 'fixed', margin: '0', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, inset: 'auto' })
  dst.style.left = `${r.left}px`; dst.style.top = `${r.top}px`
  const bd = getComputedStyle(src, '::backdrop')
  if (bd.backgroundColor && bd.backgroundColor !== 'rgba(0, 0, 0, 0)') {
    const back = document.createElement('div')
    Object.assign(back.style, { position: 'fixed', inset: '0', background: bd.backgroundColor, backdropFilter: 'none' })
    host.insertBefore(back, dst)
  }
}

/** 在原位置放一份视觉副本并播放退场。els 是同一个弹层的一组元素（菜单 + 滚动条 + 子菜单等）。 */
export function playExitGhost(els: Array<HTMLElement | null | undefined>, opts: GhostOptions = {}): void {
  if (typeof document === 'undefined') return
  const live = els.filter((e): e is HTMLElement => !!e && e.isConnected)
  const rects = live.map((e) => e.getBoundingClientRect())
  const box = unionBox(rects)
  const nodes = live.reduce((n, e) => n + 1 + e.querySelectorAll('*').length, 0)
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  // 看得见多少：遮罩类要看里面的卡片，遮罩自己的不透明度一直是 1
  const cards = opts.cardSelector ? live.flatMap((e) => [...e.querySelectorAll(opts.cardSelector!)]) : []
  const seen = Math.max(0, ...(cards.length ? cards : live).map((e) => Number(getComputedStyle(e).opacity)))
  if (ghostSkipReason({ reduced, hidden: document.hidden, box, nodes, seen }) || !box) return
  // 在文档流里的插槽（pane 头部、芯片这类 static / relative / sticky 的根）：克隆塞进 fixed 的 host 会排到视口 (0,0)，闪一下就错位，宁可不放副本（2026-11-24 评审）
  if (live.some((e) => { const pos = getComputedStyle(e).position; return pos !== 'fixed' && pos !== 'absolute' })) return

  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'true')
  host.setAttribute('inert', '')
  host.setAttribute('data-pop-ghost', '')
  const z = Math.max(1000, ...live.map((e) => parseInt(getComputedStyle(e).zIndex, 10) || 0))
  const o = ghostOrigin(box)
  const out = opts.scrim ? FADE_OUT : SCALE_OUT
  // 放回页面里的：外壳不占位，动画写在副本自己身上，定位照它原来的样式来
  Object.assign(host.style, opts.inside ? { display: 'contents' } : { position: 'fixed', inset: '0', zIndex: String(z), pointerEvents: 'none', transformOrigin: `${o.x}px ${o.y}px`, animation: out })
  // cloneNode 不带滚动位置：滚过的列表（状态面板那个 5 行的窗口）在副本里会跳回顶部。先按顺序配好「原节点 ↔ 副本节点」，挂上文档有了布局再抄滚动位置
  const scrolled: Array<[HTMLElement, HTMLElement]> = []
  for (const el of live) {
    const g = el.cloneNode(true) as HTMLElement
    stripLive(g)
    g.querySelectorAll('*').forEach(stripLive)
    const src = [el, ...el.querySelectorAll<HTMLElement>('*')], dst = [g, ...g.querySelectorAll<HTMLElement>('*')]
    src.forEach((s, i) => { if (s.scrollTop || s.scrollLeft) scrolled.push([s, dst[i]]) })
    // 先抄表单值 / canvas，再替换 iframe / video（替换会改变 dst 数组对应的节点，所以倒着来）
    for (let i = src.length - 1; i >= 0; i--) copyLiveState(src[i], dst[i])
    // 副本里的 fixed 元素相对 host（host 在播 transform，所以会成为它们的包含块）：host 铺满视口且在 (0,0)，坐标不变
    host.appendChild(g)
    if (opts.inside) Object.assign(g.style, { animation: out, transformOrigin: 'center', pointerEvents: 'none' })
    if (el instanceof HTMLDialogElement && g instanceof HTMLDialogElement) fixDialogClone(el, g, host)
  }
  if (opts.scrim && opts.cardSelector) {
    host.querySelectorAll<HTMLElement>(opts.cardSelector).forEach((c) => { c.style.animation = SCALE_OUT; c.style.transformOrigin = 'center' })
  }
  const place = opts.inside ?? document.body
  place.appendChild(host)
  for (const [s, d] of scrolled) { d.scrollTop = s.scrollTop; d.scrollLeft = s.scrollLeft }
  const done = (): void => { clearTimeout(timer); host.remove() }
  const timer = window.setTimeout(done, GHOST_FALLBACK_MS)
  const last = opts.inside ? host.firstElementChild : host
  host.addEventListener('animationend', (e) => { if (e.target === last) done() })
}

/**
 * 弹层卸载时播退场幽灵。pick 在卸载那一刻取元素（子菜单 / 滚动条这种后出现的也要带上）。
 * 用 layout effect 的清理：React 删除时先跑父组件的 layout 清理、再卸载子宿主节点，所以此时 ref 还指着真元素、元素还在文档里。
 */
export function useExitGhost(pick: () => Array<HTMLElement | null | undefined>, opts?: GhostOptions): void {
  const latest = useRef({ pick, opts })
  latest.current = { pick, opts }
  useLayoutEffect(() => () => playExitGhost(latest.current.pick(), latest.current.opts), [])
}
