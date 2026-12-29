import type { WheelOwner } from './gestureOwner.ts'

/** 净横向比净竖向多走这么多（px）：横着滑，归画板 */
const SIDE = 10
/** 净竖向比净横向多走这么多：竖着滑，归内容 */
const DOWN = 12
/** 两个方向加起来走了这么多还分不出来：归内容 */
const UNSURE = 80
/** 停这么久（ms）算下一次滑动 */
const REST = 150
/** 内容横滚到头以后，这么久内再往外划仍算在滚它（ms） */
const EDGE = 1000
/** 溢出不超过这么多（px）的不算能横滚：多半是样式算出来的零头 */
const SLACK = 8

type Swipe = Extract<WheelOwner, 'canvas' | 'content' | 'swallow'>
/** 落点上自己能横滚的内容；more：往这个方向还有没有得滚 */
type SideRoom = { el: object; more: boolean } | null

interface Move {
  /** 什么时候（ms） */
  at: number
  dx: number
  dy: number
  /** 普通鼠标的横向滚轮拨了一格 */
  notch: boolean
  /** 浏览器还让不让拦 */
  cancelable: boolean
  /** 惰性：要把横滑从内容手里拿走时才问，一次滑动问一回 */
  room: (dir: 1 | -1) => SideRoom
}

export function createWheelAxis(): { judge: (m: Move) => Swipe; reset: () => void } {
  let state: 'open' | 'canvas' | 'down' | 'side' = 'open' // 没定 / 归画板 / 竖着滚内容 / 内容自己在横滚
  let x = 0, y = 0
  let keep = -Infinity // 这次滑动最近一个算数的动作
  let free = true // 上一个事件还让不让拦
  let slider: object | null = null // 这次在横滚谁
  const slidAt = new WeakMap<object, number>() // 最近一次真的横滚它

  const reset = (): void => { state = 'open'; x = y = 0; keep = -Infinity; slider = null }

  const judge = (m: Move): Swipe => {
    // 没拦过的滑动，浏览器从第二个事件起都标成不可拦；又让拦了 = 手指重新放上去了
    if (m.at - keep > REST || (m.cancelable && !free)) reset()
    free = m.cancelable
    // 开头被扣过一下的滑动一直可拦，没有上面那个信号：看竖向动作，连着 REST 都在横着走就当另一次
    if (state !== 'down' || !m.cancelable || Math.abs(m.dy) >= Math.abs(m.dx)) keep = m.at
    x += m.dx
    y += m.dy
    if (state === 'open') {
      const ax = Math.abs(x), ay = Math.abs(y), side = m.notch || ax - ay >= SIDE
      if (!side && (ay - ax >= DOWN || ax + ay >= UNSURE)) state = 'down'
      else if (side || (ax && ax >= ay)) {
        const r = m.room(x < 0 ? -1 : 1)
        if (r && (r.more || m.at - (slidAt.get(r.el) ?? -Infinity) <= EDGE)) {
          state = 'side'
          if (r.more) slider = r.el
        } else if (side) state = 'canvas'
        else return 'swallow'
      }
    }
    if (slider && Math.abs(x) >= SIDE) slidAt.set(slider, m.at)
    return state === 'canvas' ? 'canvas' : 'content'
  }
  return { judge, reset }
}

/**
 * 从落点往外找到 root 为止，有没有自己能横滚的内容（代码块、表格、标签条）。先找这个方向还滚得动的，都到头了就报最里面那个。
 * 自己用脚本处理横向滚轮的（代码地图、矢量编辑）在外框上写 `data-wheel-x`。
 */
export function sideRoom(from: Element | null, root: Element, dir: 1 | -1): SideRoom {
  let end: Element | null = null
  for (let el = from; el; el = el === root ? null : el.parentElement) {
    if (el.hasAttribute('data-wheel-x')) return { el, more: true }
    const over = el.scrollWidth - el.clientWidth
    if (over <= SLACK || !/auto|scroll/.test(getComputedStyle(el).overflowX)) continue
    if (dir > 0 ? over - el.scrollLeft > 1 : el.scrollLeft > 1) return { el, more: true }
    end ??= el
  }
  return end && { el: end, more: false }
}

/**
 * 把落点外面每一层能竖着滚的都锁住，返回放开的函数。只有浏览器已经在滚、又不让拦的那种滑动才用得着（wheelPassthrough.ts）。
 * hidden 不丢滚动位置；页面正卡着时浏览器会抢在锁生效前滚走一截，放回锁住那一刻的位置；滚动条占宽度的地方留着那道槽，正文不会重新折行。
 */
export function lockScroll(from: Element | null): () => void {
  const undo: (() => void)[] = []
  for (let el = from; el; el = el.parentElement) {
    if (!(el instanceof HTMLElement) || el.scrollHeight <= el.clientHeight || !/auto|scroll/.test(getComputedStyle(el).overflowY)) continue
    const style = el.style, { overflowY, scrollbarGutter } = style, top = el.scrollTop, had = el.getAttribute('style')
    style.overflowY = 'hidden'
    style.scrollbarGutter = 'stable'
    const back = (): void => { if (el.scrollTop !== top) el.scrollTop = top }
    el.addEventListener('scroll', back, { passive: true })
    undo.push(() => {
      el.removeEventListener('scroll', back)
      style.overflowY = overflowY
      style.scrollbarGutter = scrollbarGutter
      if (had === null && !style.length) el.removeAttribute('style')
    })
  }
  return () => undo.forEach((f) => f())
}

const axis = createWheelAxis()
const judged = new WeakMap<WheelEvent, Swipe>()

/** 放行给内容之前问：这一下归画板、归内容，还是先扣着。同一个事件只算一次（画板那条路捕获、冒泡各问一遍）。root 是滚轮监听所在的元素 */
export function wheelAxis(e: WheelEvent, root: Element): Swipe {
  // 按着鼠标键（拖选文字时滚动）、脚本自己派发的滚轮（终端把一格放大成两格）：不是一次新的滑动
  if (!e.isTrusted || e.buttons) return 'content'
  let v = judged.get(e)
  if (!v) {
    // 普通鼠标一格的 wheelDelta 是 120 的倍数，哪怕慢拨一格只走 4 像素
    const ticks = (e as WheelEvent & { wheelDeltaX: number }).wheelDeltaX
    v = axis.judge({
      at: performance.now(), // 不用 e.timeStamp：有的来源不带时间戳，那样永远等不到「停下」
      dx: e.deltaX,
      dy: e.deltaY,
      notch: !e.deltaY && !!ticks && ticks % 120 === 0,
      cancelable: e.cancelable,
      room: (dir) => sideRoom(e.target as Element | null, root, dir)
    })
    judged.set(e, v)
  }
  return v
}

if (typeof window !== 'undefined') window.addEventListener('pointerdown', axis.reset, { capture: true, passive: true })
