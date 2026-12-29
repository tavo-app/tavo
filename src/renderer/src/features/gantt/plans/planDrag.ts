// 日程条的拖动 / 拉伸 / 画新的：全程直接写这一条自己的样式，不 setState（甘特图「手势中不 setState」那条规矩）。
// 松手才把结果交出去；Esc 或真失焦 = 还原到拖动前、不落盘。位移不过阈值 = 点击。
import { attachBlurGuard } from '../../../blurGuard'
import { isImeComposing } from '../../../ui/imeEnter'
import { DRAG_MOVE_THRESHOLD_PX } from '../GanttNavigator'
import type { GanttPlan } from '../../../../../shared/ganttPlan'
import { dragPlan, drawRange, type DragMode, type NewRange, type Range } from './planModel'

/** 时间轴的几何快照：一次拖动里不变（拖动中轮询是停的，now 冻结） */
export interface DragView {
  t0: number
  span: number
}

type End = 'commit' | 'click' | 'cancel'
/** 手势结束时鼠标在哪（还没动过 = null） */
export type Point = { x: number; y: number } | null

/** 通用的一次拖动会话。返回收尾函数（组件中途卸载时调，等同取消）。 */
function track(startX: number, on: { first: () => void; move: (dx: number, x: number) => void; end: (how: End, at: Point) => void }): () => void {
  let moved = false
  let done = false
  let at: Point = null
  const finish = (how: End): void => {
    if (done) return
    done = true
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
    window.removeEventListener('keydown', onKey, { capture: true })
    detachBlur()
    on.end(how, at)
  }
  const onMove = (e: MouseEvent): void => {
    at = { x: e.clientX, y: e.clientY }
    const dx = e.clientX - startX
    if (!moved) {
      if (Math.abs(dx) <= DRAG_MOVE_THRESHOLD_PX) return
      moved = true
      on.first()
    }
    on.move(dx, e.clientX)
  }
  const onUp = (): void => finish(moved ? 'commit' : 'click')
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || isImeComposing(e)) return
    e.preventDefault()
    e.stopPropagation()
    finish('cancel')
  }
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
  window.addEventListener('keydown', onKey, { capture: true })
  const detachBlur = attachBlurGuard(() => finish('cancel'))
  return () => finish('cancel')
}

/** 跟着鼠标走的起止提示。挂在 body 上、不归 React 管，用完就摘。 */
function makeTip(): { show: (text: string, x: number, top: number) => void; drop: () => void } {
  let el: HTMLDivElement | null = null
  return {
    show: (text, x, top) => {
      if (!el) {
        el = document.createElement('div')
        el.className = 'gantt-plan-tip'
        document.body.appendChild(el)
      }
      el.textContent = text
      const left = Math.min(Math.max(8, x - el.offsetWidth / 2), window.innerWidth - el.offsetWidth - 8)
      el.style.transform = `translate(${Math.round(left)}px, ${Math.round(Math.max(8, top - el.offsetHeight - 8))}px)`
    },
    drop: () => { el?.remove(); el = null }
  }
}

const place = (el: HTMLElement, r: Range, v: DragView): void => {
  const l = Math.max(0, ((r.startAt - v.t0) / v.span) * 100)
  const right = Math.min(100, ((r.endAt - v.t0) / v.span) * 100)
  el.style.left = `${l}%`
  el.style.width = `${Math.max(0, right - l)}%`
}

/** 手势期间给整个时间轴区标上在干什么：光标、哪些条不接鼠标都由 plans.css 按它来。
 *  一开始就把那个元素记住：拖到一半条被换掉的话，再从条往上找就找不到了，标会永远留在那儿 */
function marker(from: HTMLElement): (what: 'move' | 'size' | 'draw' | null) => void {
  const stage = from.closest<HTMLElement>('.gantt-scroll')
  return (what) => { if (what) stage?.setAttribute('data-plan-drag', what); else stage?.removeAttribute('data-plan-drag') }
}

/** 拖一条已有的日程 */
export function dragBar(o: {
  startX: number
  plan: GanttPlan
  mode: DragMode
  bar: HTMLElement
  view: DragView
  /** 这个项目各行里的「时段投影」，跟着一起动 */
  bands: () => Iterable<HTMLElement>
  text: (r: Range) => string
  /** 落点出图就停在边上（planModel keepOnChart） */
  limit: (r: Range) => Range
  /** 开始 / 结束。结束时带上鼠标在哪：松手后鼠标没动，界面别因为条换了位置就弹悬停卡 */
  onActive: (active: boolean, at?: Point) => void
  onClick: () => void
  onCommit: (r: Range) => void
}): () => void {
  const width = o.bar.parentElement?.getBoundingClientRect().width ?? 0
  const saved = { left: o.bar.style.left, width: o.bar.style.width }
  const mark = marker(o.bar)
  const tip = makeTip()
  let last: Range = { startAt: o.plan.startAt, endAt: o.plan.endAt }
  return track(o.startX, {
    first: () => {
      o.bar.classList.add('is-drag')
      mark(o.mode === 'move' ? 'move' : 'size')
      o.onActive(true)
    },
    move: (dx, x) => {
      if (width <= 0) return
      last = o.limit(dragPlan(o.plan, o.mode, (dx / width) * o.view.span, o.view.span))
      place(o.bar, last, o.view)
      for (const b of o.bands()) place(b, last, o.view)
      tip.show(o.text(last), x, o.bar.getBoundingClientRect().top)
    },
    end: (how, at) => {
      tip.drop()
      // 先还原成 React 上次写的值再交结果：React 只比对「上次渲染的值」和「这次的值」，
      // 不看 DOM 现在是什么 —— 不还原的话，结果恰好等于原值时手写的样式就永远留在那儿了
      o.bar.classList.remove('is-drag')
      mark(null)
      o.bar.style.left = saved.left
      o.bar.style.width = saved.width
      if (how === 'click') { o.onClick(); return }
      o.onActive(false, at)
      if (how === 'commit' && (last.startAt !== o.plan.startAt || last.endAt !== o.plan.endAt)) o.onCommit(last)
    }
  })
}

/** 在日程行的空白处拖出一段新的 */
export function drawBar(o: {
  startX: number
  lane: HTMLElement
  view: DragView
  label: string
  text: (r: NewRange) => string
  onActive: (active: boolean, at?: Point) => void
  onCommit: (r: NewRange) => void
}): () => void {
  const rect = o.lane.getBoundingClientRect()
  const timeAt = (x: number): number => o.view.t0 + ((x - rect.left) / Math.max(rect.width, 1)) * o.view.span
  const from = timeAt(o.startX)
  const mark = marker(o.lane)
  const tip = makeTip()
  let ghost: HTMLDivElement | null = null
  let last: NewRange | null = null
  return track(o.startX, {
    first: () => {
      ghost = document.createElement('div')
      ghost.className = 'gantt-plan is-active is-drag'
      const label = document.createElement('span')
      label.className = 'gantt-plan-label'
      label.textContent = o.label
      ghost.appendChild(label)
      o.lane.appendChild(ghost)
      mark('draw')
      o.onActive(true)
    },
    move: (_dx, x) => {
      last = drawRange(from, timeAt(x), o.view.span)
      if (ghost) place(ghost, last, o.view)
      tip.show(o.text(last), x, rect.top)
    },
    end: (how, at) => {
      tip.drop()
      ghost?.remove()
      mark(null)
      if (how === 'click') return
      o.onActive(false, at)
      if (how === 'commit' && last) o.onCommit(last)
    }
  })
}
