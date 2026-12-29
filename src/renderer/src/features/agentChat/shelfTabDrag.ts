// 工作栏连体页签的拖拽换位（规格第六节）：一个闭包状态机 idle → armed → dragging → dropping → idle，页签条（ShelfTabStrip.tsx）只管接线。
// 按下只记位置：不 preventDefault、不捕获指针，点击与焦点照常；横向走过 DRAG_THRESHOLD 屏幕像素才拖起——没选中的先同步选中，
// 被拖的页签收成胶囊、略缩、抬起、跟手，其余页签用内联 translate 让位，选中形状的三段收起、两只脚在原位淡出缩回
// （样式在 shelfTabStrip.css，认 data-drag / data-sorting / data-lift / data-feet-in）。松手滑到新槽位、胶囊圆回页签、脚在新槽位长回来，
// 等这些 CSS 过渡都放完（Animation.finished）才把新顺序写回（直接到位、不播补位），再把内联 translate 全部清掉。
// Esc 或窗口失焦放回原位、不写回。贴着页签条左右边缘时按帧自动滚动，只在拖着时跑、松手即停。收尾只认 finished，不估时长。
// 量布局只在拖起那一刻：页签宽度用页签条自己的量法（host.model()），页签条的可见区量一次屏幕矩形；之后每次摆位都是纯计算。
import { useMemo, useRef } from 'react'
import { SHELF_GEOM } from '../../../../shared/conversationShelf.ts'
import {
  DRAG_THRESHOLD,
  clampDragLeft,
  dragLeft,
  dropIndex,
  edgeScrollVelocity,
  moveTab,
  sameOrder,
  tabSlots,
  type StripMetrics,
  type StripModel,
  type TabSlot
} from './shelfTabGeometry.ts'
import { prefersReduced } from './shelfPageSwap.ts'
import { cancelShift } from './shelfTabMotion.ts'
// 浏览器里就是 React 的 useLayoutEffect；页签条的组件测试在服务端渲染，React 18 在服务端用 useLayoutEffect 会报警告，所以经 useBeforePaint 取
import { useBeforePaint as useLayoutEffect } from './useBeforePaint.ts'

/** 拖拽进行中 <body> 上的类：工作栏的 Esc 让路、全应用的 iframe 不接指针，都认它 */
export const TAB_DRAG_BODY_CLASS = 'cs-tab-dragging'
/** 拖起时抬高多少（布局像素，规格 3px）；减弱动态下不抬 */
export const DRAG_LIFT = 3

/** 页签条给拖拽用的几样东西（全由 ShelfTabStrip 提供） */
export interface TabDragHost {
  track(): HTMLElement | null
  scroller(): HTMLElement | null
  /** 此刻的模型（顺序、选中、宽度）；量不到返回 null */
  model(): StripModel | null
  /** 最前面固定页签的个数 */
  fixed(): number
  /** 同步选中（flushSync），形状与页签直接到位、不滑 */
  selectNow(id: string): void
  /** 同步写回新顺序（flushSync），直接到位、不播补位 */
  reorderNow(ids: string[]): void
  /** 把选中形状直接摆到某个槽位（不带过渡） */
  placeShape(slot: TabSlot): void
}
/** 可替换的环境（测试用假的；缺省用真的 window / document.body / matchMedia / 槽的 --aside-s） */
export interface TabDragEnv {
  win: Pick<Window, 'addEventListener' | 'removeEventListener' | 'requestAnimationFrame' | 'cancelAnimationFrame'>
  body: { classList: Pick<DOMTokenList, 'add' | 'remove'> }
  reduced(): boolean
  /** 焦点还在本页面树里（含子 iframe；缺省 document.hasFocus()）：拖着时窗口 blur 而这里为真，就不当失焦取消 */
  hasFocus(): boolean
  /** 屏幕像素 / 布局像素：槽的 --aside-s 与 SHELF_GEOM.minScale 取大 */
  scale(track: HTMLElement): number
}
export type TabDragPhase = 'idle' | 'armed' | 'dragging' | 'dropping'
export interface TabDrag {
  down(id: string, e: { pointerId: number; clientX: number; button: number; target: EventTarget | null }): void
  /** buttons 给了且主键已松开（松手发生在页签外、没收到 pointerup）：还没拖起就作罢，拖着就按此刻的位置落下 */
  move(e: { pointerId: number; clientX: number; buttons?: number }): void
  /** pointerup / pointercancel 走它 */
  up(e: { pointerId: number }): void
  /**
   * lostpointercapture 走它：只认外壳自己丢了捕获（target 就是挂监听的那个外壳），之后同 up。
   * 触屏 / 笔按下时浏览器把指针隐式捕获在按下的子元素（标签 / 按钮）上，拖起时捕获转给外壳，子元素那一下 lostpointercapture
   * 会冒泡到外壳——它不是松手，当成松手就刚拖起就被放下
   */
  lost(e: { pointerId: number; target: EventTarget | null; currentTarget: EventTarget | null }): void
  /** 把没收完的落下立刻收掉（任何新操作之前调） */
  flush(): void
  /**
   * 页签条每次摆完后调：被拖的页签没了、页签集合变了、量不到宽度 → 拖着时放弃（不写回）；已经松手（落下中）而被拖的页签还在，
   * 照落点写回再清痕迹（等价 flush，排在微任务里）；被拖的页签没了才放弃。还没拖起时不管
   */
  reconcile(ids: readonly string[]): void
  /** 无条件放弃（卸载时）：不写回顺序，把自己留下的痕迹全清掉 */
  abort(): void
  phase(): TabDragPhase
  /**
   * 页签按钮的 click 先问它：是刚结束的那次真拖拽在这个页签上合成的那一下 → 返回 true（记号随之清掉），页签条什么都不做
   * （尤其不 flush，否则每次拖完落下动画都被立刻掐断）；否则 false，照常处理点击。记号在下一次 down、收尾、放弃时清掉：
   * 外壳持有捕获时那一下 click 多半发给外壳、按钮收不到，记号不能一直留着，吞掉之后读屏「按下」/ 脚本 .click() 对它的点击
   */
  consumeClick(id: string): boolean
}

/** 按下了、还没拖起 */
interface Press {
  id: string
  pointerId: number
  /** 按下时的 clientX（屏幕像素） */
  x0: number
  /** 最近一次的 clientX */
  x: number
}
/** 拖起之后（拖着 / 落下中）的全部状态：起始顺序与槽位按拖起那一刻、选中之后的模型记 */
interface Live extends Press {
  track: HTMLElement
  shell: HTMLElement
  sel: HTMLElement | null
  scroller: HTMLElement | null
  /** 拖起那一刻的每个页签外壳（让位与收尾都按它找） */
  shells: ReadonlyMap<string, HTMLElement>
  order: readonly string[]
  metrics: StripMetrics
  fixed: number
  /** 起始槽位 */
  from: Readonly<Record<string, TabSlot>>
  /** 被拖页签的起始左沿 */
  startX: number
  scale: number
  /** 抬高多少（减弱动态为 0） */
  lift: number
  /** 页签条的可见区（屏幕像素），只在拖起时量一次 */
  view: { left: number; right: number } | null
  scroll0: number
  /** 此刻要落成的顺序 */
  virt: string[]
  /** 上一帧的时间戳（自动滚动用） */
  ts: number | null
  /** 落下时等着放完的过渡 */
  waiting: readonly Animation[]
}

/** 千分之一像素取整；-0 写成 0 */
const px = (n: number): string => `${Math.round(n * 1000) / 1000 || 0}px`
const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && b.every((x) => a.includes(x))
/** 只在值变了时写内联 translate */
const put = (el: HTMLElement, v: string): void => {
  if (el.style.translate !== v) el.style.translate = v
}
/** 屏幕像素 / 布局像素：槽的缩放，不低于面板的最小显示比例（同 shelfPanelSize.ts） */
function slotScale(track: HTMLElement): number {
  const s = Number.parseFloat(track.closest<HTMLElement>('.pane-aside')?.style.getPropertyValue('--aside-s') ?? '')
  return Math.max(Number.isFinite(s) && s > 0 ? s : 1, SHELF_GEOM.minScale)
}

export function createTabDrag(host: TabDragHost, env: Partial<TabDragEnv> = {}): TabDrag {
  // 缺省环境到用的那一刻才取：建实例时不碰 window / document（页签条在没有 DOM 的组件测试里也会建它）
  const win = (): TabDragEnv['win'] => env.win ?? window
  const body = (): TabDragEnv['body'] => env.body ?? document.body
  const reduced = (): boolean => (env.reduced ? env.reduced() : prefersReduced())
  const scaleOf = (track: HTMLElement): number => (env.scale ? env.scale(track) : slotScale(track))

  let phase: TabDragPhase = 'idle'
  let press: Press | null = null
  let live: Live | null = null
  let raf = 0
  /** 收尾 / 放弃一次就加一：迟到的 allSettled 回调对不上就不再动 */
  let seq = 0
  /** 刚结束的那次真拖拽是哪个页签（consumeClick 认它）；下一次 down、收尾、放弃时清掉 */
  let endedOn: string | null = null

  const stopFrame = (): void => {
    if (raf) win().cancelAnimationFrame(raf)
    raf = 0
  }

  /** 别的页签按此刻要落成的顺序让位（相对起始槽位） */
  const shiftOthers = (s: Live): void => {
    const to = tabSlots(s.virt, s.id, s.metrics).slots
    for (const [id, el] of s.shells) if (id !== s.id) put(el, `${px((to[id]?.x ?? 0) - (s.from[id]?.x ?? 0))} 0px`)
  }

  /** 按此刻的指针与滚动摆一次：被拖的跟手（夹在固定页签之后与最后一格之间），别的按「它落在第 k 位」让位 */
  const place = (s: Live): void => {
    const scrolled = s.scroller ? s.scroller.scrollLeft - s.scroll0 : 0
    const left = clampDragLeft(dragLeft(s.startX, s.x0, s.x, s.scale, scrolled), s.id, s.order, s.fixed, s.id, s.metrics)
    s.virt = moveTab(s.order, s.id, dropIndex(s.order, s.id, left, s.fixed, s.id, s.metrics))
    shiftOthers(s)
    put(s.shell, `${px(left - s.startX)} ${px(-s.lift)}`)
  }

  const onFrame = (ts: number): void => {
    raf = 0
    const s = live
    if (phase !== 'dragging' || !s) return
    if (s.ts !== null && s.view && s.scroller) {
      const v = edgeScrollVelocity(s.x, s.view.left, s.view.right)
      if (v !== 0) {
        s.scroller.scrollLeft += (v * (ts - s.ts)) / 1000
        place(s)
      }
    }
    s.ts = ts
    raf = win().requestAnimationFrame(onFrame)
  }

  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || phase !== 'dragging') return
    e.preventDefault()
    e.stopImmediatePropagation()
    drop(true)
  }

  const hasFocus = (): boolean => (env.hasFocus ? env.hasFocus() : typeof document !== 'undefined' && document.hasFocus())

  /**
   * 拖着时窗口失焦（切走了应用；Windows 上 Alt+Tab 会丢 pointerup）：当 Esc 处理，放回原位、不写回。
   * 焦点只是进了本页面的子 iframe 不算（任务 11 裁定 8）：拖一个没选中的插件页签会先选中它，它的页一显示就可能抢焦点，
   * 窗口照样收到 blur，但 document.hasFocus() 仍为真
   */
  const onBlur = (): void => {
    if (phase === 'dragging' && !hasFocus()) drop(true)
  }

  /** 拖着期间挂上的东西全部摘掉（落下 / 放弃都走）；重复调用无害 */
  const release = (s: Live): void => {
    stopFrame()
    win().removeEventListener('keydown', onKey, true)
    win().removeEventListener('blur', onBlur)
    body().classList.remove(TAB_DRAG_BODY_CLASS)
    s.track.removeAttribute('data-esc-claim')
    try {
      if (s.shell.hasPointerCapture(s.pointerId)) s.shell.releasePointerCapture(s.pointerId)
    } catch {
      // 外壳已被摘下：捕获随之没了
    }
  }

  /** 清掉页签与形状上的拖拽标记和内联 translate */
  const wipe = (s: Live): void => {
    for (const el of s.shells.values()) if (el.style.translate) el.style.translate = ''
    s.shell.removeAttribute('data-drag')
    s.sel?.removeAttribute('data-lift')
    s.sel?.removeAttribute('data-feet-in')
    s.track.removeAttribute('data-sorting')
  }

  /** 拖起：没选中的先同步选中，之后再取模型记起始顺序与槽位（选中变了 ⋯ 会让宽度变）；量不到就作罢 */
  const lift = (p: Press): Live | null => {
    let m = host.model()
    if (m && m.selected !== p.id) {
      host.selectNow(p.id)
      m = host.model()
    }
    const track = host.track()
    if (!m || !track || m.selected !== p.id || !m.order.includes(p.id)) return null
    const shells = new Map<string, HTMLElement>()
    for (const id of m.order) {
      const el = track.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`)
      if (el) shells.set(id, el)
    }
    const shell = shells.get(p.id)
    if (!shell) return null
    const scroller = host.scroller()
    const view = scroller?.getBoundingClientRect()
    const from = tabSlots(m.order, p.id, m.metrics).slots
    return {
      ...p,
      track,
      shell,
      sel: track.querySelector<HTMLElement>('.cs-pagetabs-sel'),
      scroller,
      shells,
      order: [...m.order],
      metrics: m.metrics,
      fixed: host.fixed(),
      from,
      startX: from[p.id].x,
      scale: scaleOf(track),
      lift: reduced() ? 0 : DRAG_LIFT,
      view: view ? { left: view.left, right: view.right } : null,
      scroll0: scroller?.scrollLeft ?? 0,
      virt: [...m.order],
      ts: null,
      waiting: []
    }
  }

  /**
   * 按下（armed）期间在窗口的捕获阶段听同一个指针的松手 / 取消（终审 M2）：按下不捕获指针，用户按住页签纵向滑出页签条、
   * 在页面里松手，页签外壳收不到 pointerup；不清掉的话，之后另一个按着主键的手势（同一个 pointerId，比如从下面往上拖选文字）
   * 第一次划过页签，move 就把它当成这次按下拖起来、抢走指针。move 里「主键已松」的判断只在指针回到页签上时才有机会跑，补不上这一种。
   * 拖起那一刻（之后松手归持有捕获的外壳）、松手、作罢、放弃都摘掉
   */
  const onLoose = (e: { pointerId: number }): void => {
    if (phase === 'armed' && press && e.pointerId === press.pointerId) disarm()
  }
  const unwatch = (): void => {
    win().removeEventListener('pointerup', onLoose, true)
    win().removeEventListener('pointercancel', onLoose, true)
  }
  /** 还没拖起就作罢这次按下 */
  const disarm = (): void => {
    unwatch()
    press = null
    phase = 'idle'
  }

  const begin = (s: Live): void => {
    unwatch()
    press = null
    live = s
    phase = 'dragging'
    // 还在跑的补位（关页签 / 键盘挪位刚播的）会盖过下面写的内联 translate：按 shelfTabMotion 攥着的引用取消
    for (const el of s.shells.values()) cancelShift(el)
    try {
      s.shell.setPointerCapture(s.pointerId)
    } catch {
      // 指针已不在活动状态：照样摆位，松手由 buttons 判定收
    }
    s.shell.setAttribute('data-drag', 'lift')
    s.track.setAttribute('data-sorting', '')
    s.track.setAttribute('data-esc-claim', 'tab-drag')
    s.sel?.setAttribute('data-lift', '')
    body().classList.add(TAB_DRAG_BODY_CLASS)
    win().addEventListener('keydown', onKey, true)
    win().addEventListener('blur', onBlur)
    raf = win().requestAnimationFrame(onFrame)
    place(s)
  }

  /** 收尾：写回新顺序（变了才写，直接到位），清掉全部痕迹；这一帧关掉过渡，免得清 translate 时又滑一次 */
  const settle = (): void => {
    const s = live
    if (!s) return
    seq++
    live = null
    press = null
    phase = 'idle'
    // 合成的那一下 click 没到按钮上（发给了持有捕获的外壳）时记号还留着：收尾一并清掉。这之后再来的 click 落到按钮上也无害
    // （flush 已是空操作，被拖的页签又是选中的，页签条不会再 onSelect）
    endedOn = null
    s.track.setAttribute('data-no-tr', '')
    if (!sameOrder(s.virt, s.order)) host.reorderNow(s.virt)
    wipe(s)
    void s.track.offsetWidth
    s.track.removeAttribute('data-no-tr')
  }

  /** 落下：cancel = Esc / 窗口失焦（回原位）。滑到目标槽位、脚在那里长回来，过渡全放完再收尾 */
  const drop = (cancel: boolean): void => {
    const s = live
    if (phase !== 'dragging' || !s) return
    phase = 'dropping'
    endedOn = s.id
    release(s)
    if (cancel) s.virt = [...s.order]
    shiftOthers(s)
    const slot = tabSlots(s.virt, s.id, s.metrics).slots[s.id]
    s.shell.setAttribute('data-drag', 'drop')
    put(s.shell, `${px(slot.x - s.startX)} 0px`)
    host.placeShape(slot)
    s.sel?.setAttribute('data-feet-in', '')
    // 读一次布局：新样式落地、过渡生成，下面才拿得到它们
    void s.shell.offsetWidth
    s.waiting = [...s.shell.getAnimations(), ...(s.sel?.getAnimations({ subtree: true }) ?? [])]
    const token = ++seq
    void Promise.allSettled(s.waiting.map((a) => a.finished)).then(() => {
      if (token === seq) settle()
    })
  }

  const flush = (): void => {
    if (phase === 'dragging') drop(false)
    if (phase !== 'dropping' || !live) return
    for (const a of live.waiting) {
      try {
        a.finish()
      } catch {
        // 放不完的（已被取消等）：收尾那一帧的 data-no-tr 一样把它掐掉
      }
    }
    settle()
  }

  const abort = (): void => {
    seq++
    endedOn = null
    unwatch()
    const s = live
    press = null
    live = null
    phase = 'idle'
    if (!s) return
    release(s)
    wipe(s)
  }

  const up = (e: { pointerId: number }): void => {
    if (phase === 'armed' && press && e.pointerId === press.pointerId) disarm()
    else if (phase === 'dragging' && live && e.pointerId === live.pointerId) drop(false)
  }

  return {
    down(id, e) {
      endedOn = null
      flush()
      // 同一个指针又按下了：上一次按下必定已经结束（松手落在了收不到的地方，比如子 iframe 里），先作罢
      if (phase === 'armed' && press && e.pointerId === press.pointerId) disarm()
      if (e.button !== 0) return
      const t = e.target as { closest?(selector: string): unknown } | null
      if (t?.closest?.('.cs-pagetab-x, .cs-pagetab-more')) return
      const m = host.model()
      const at = m ? m.order.indexOf(id) : -1
      if (at < 0 || at < host.fixed()) return
      press = { id, pointerId: e.pointerId, x0: e.clientX, x: e.clientX }
      phase = 'armed'
      win().addEventListener('pointerup', onLoose, true)
      win().addEventListener('pointercancel', onLoose, true)
    },
    move(e) {
      const released = e.buttons !== undefined && (e.buttons & 1) === 0
      if (phase === 'armed' && press && e.pointerId === press.pointerId) {
        press.x = e.clientX
        if (released) {
          disarm()
          return
        }
        if (Math.abs(e.clientX - press.x0) < DRAG_THRESHOLD) return
        const s = lift(press)
        if (!s) {
          disarm()
          return
        }
        begin(s)
        return
      }
      if (phase === 'dragging' && live && e.pointerId === live.pointerId) {
        live.x = e.clientX
        place(live)
        if (released) drop(false)
      }
    },
    up,
    lost(e) {
      if (e.target === e.currentTarget) up(e)
    },
    flush,
    reconcile(ids) {
      const s = live
      if ((phase !== 'dragging' && phase !== 'dropping') || !s) return
      if (ids.includes(s.id) && sameSet(ids, s.order) && host.model()) return
      // 已经松手（落下中）而被拖的页签还在：换位在松手那一刻就算定了（终审 M1——松手后马上点窄轨换组，旧组 hidden、页签条量不到；
      // 落下途中 AI 接上新插件、页签集合变了）。照落点写回再清痕迹，等价 flush；放进微任务：sync 可能在绘制前的副作用里调它，
      // 那里不能 flushSync（写回走 flushSync）。集合里多了 / 少了别的页签，写回用的 reorderOpened / sortByKeys 本来就会合并
      if (phase === 'dropping' && ids.includes(s.id)) {
        queueMicrotask(flush)
        return
      }
      abort()
    },
    abort,
    phase: () => phase,
    consumeClick(id) {
      if (endedOn === null || endedOn !== id) return false
      endedOn = null
      return true
    }
  }
}

/** 组件里用：同一个 TabDrag 实例跟着组件活，卸载时 abort */
export function useTabDrag(host: TabDragHost): TabDrag {
  const ref = useRef(host)
  ref.current = host
  const drag = useMemo(
    () =>
      createTabDrag({
        track: () => ref.current.track(),
        scroller: () => ref.current.scroller(),
        model: () => ref.current.model(),
        fixed: () => ref.current.fixed(),
        selectNow: (id) => ref.current.selectNow(id),
        reorderNow: (ids) => ref.current.reorderNow(ids),
        placeShape: (slot) => ref.current.placeShape(slot)
      }),
    []
  )
  useLayoutEffect(() => () => drag.abort(), [drag])
  return drag
}
