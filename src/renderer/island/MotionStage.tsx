// 灵动岛「过程动效」的舞台（2026-11-26 第三批，方案页动效表）：在 React 改 DOM 之前拍一张，改完、画出来之前编排过渡。
//
// 管的都是「同一个东西从旧样子 / 旧位置变到新的」，所以都要改 DOM 之前那一刻的样子：
//   · 换屏（列表 ↔ 详情 ↔ 折叠条）：旧的一屏留副本原位淡出 150；新的一屏进场 —— 列表一行一行进（240，错峰 35），卡片淡入；
//   · 展开列表：摞里的团子飞到各自那一行的行首（350，错峰 70）；收起：行首 / 卡头的团子飞回摞里；
//   · 行 → 详情：卡片从那一行的位置铺开（clip-path，底色 150 先淡进来），团子从行首飞到卡头；
//   · 列表里增减、换分组：留下的行和分组标题从旧位置滑到新位置（240），新来的淡入，走掉的留副本原地淡出（150）；
//     在跑的那一行变成「完成 / 等你」：它自己滑进新的分组（350，压在别的行上面走），图标同时把状态换完（图标级过渡）；
//   · 折叠条左耳的主团子换状态：同一套图标级过渡。
//
// 为什么是类组件：改 DOM 之前拿旧样子只有 getSnapshotBeforeUpdate 这一个时机（提交的 before-mutation 阶段）；
// componentDidUpdate 在画出来之前跑，副本 / 飞行和新内容同一帧出现，不闪。
// 外壳自己的宽高过渡不在这里（useShellMorph，挂在 Island 上；子组件的提交回调先于父组件的 layout effect，所以这里量到的是
// 新内容的自然排版，外壳还没被钉回旧尺寸）。位置一律相对外壳上沿中点（motionPlan.ts 开头说了为什么）。
// 减弱动态效果、退场中：一样都不播，直接到位。
import { Component, type ReactNode, type RefObject } from 'react'
import {
  EASE_IN_OUT, EASE_OUT, expandFlightDelay, FAST_MS, MED_MS, pairFlights, planRelist, rowEnterDelay, slidingAt, SLOW_MS, STAGGER_MS, unfoldInset, type Box
} from './motionPlan.ts'
import { boxIn, fly, frameOf, ghostAt, holdThenLand, inertClone, morphDango, swapMain, type Frame } from './motionDom.ts'
import { GROW_DELAY_MS } from './shellMorph.ts'

/** 节点太多就不留旧一屏的副本（岛上一屏通常一两百个节点） */
const GHOST_MAX_NODES = 600
const NOTICE = 'notice:'
/** 折叠条两只耳朵里的东西（主团子、那句话、摞、月亮、数字、「N 个项目」、收成点按钮），按所在的耳朵 + 类名认 */
const TOP_ITEMS = ':scope > .isl-toprow .isl-ear > :not(.isl-dango-old)'
const topKey = (el: Element): string => (el.parentElement?.classList.contains('left') ? 'L.' : 'R.') + (el.classList[0] ?? el.tagName)
/** 折叠条上的东西被挤动时滑过去用的动画 id：下一次再被挤动时先撤掉上一段，从看得见的位置重新起步 */
const TOP_FLIP = 'isl-top-flip'
/** 左耳的主团子。**要排除换状态时摆在它旁边的旧样子副本**：副本带着同样的类名，连着换两次状态（审批 → 一边在跑一边完成）时
 *  上一次的副本还没删，查到的是副本，接着把它当旧副本删掉、再往它前面插 —— React 的树就此对不上，整个岛崩掉（2026-11-26 验收抓到） */
const MAIN_DANGO = ':scope > .isl-toprow .isl-ear.left > svg.isl-dango:not(.isl-dango-old)'

interface Props {
  /** 视图身份（shellMorph.viewKeyOf）：换了才算换屏 */
  viewKey: string
  /** 列表的排法：分组标题和每一行的身份（data-fk）按顺序拼起来。同一屏里它变了，才在改 DOM 之前量一遍行的位置 */
  listSig: string
  /** 折叠条左耳主团子的状态（在跑 / 等你 / 完成）：变了就做图标级过渡 */
  mainState: string
  /** 折叠条两只耳朵里有哪几样（收成点按钮、摞、月亮、数字……）。变了才在改 DOM 之前给每一样留副本（走掉的那样要淡出） */
  topSig: string
  rootRef: RefObject<HTMLDivElement | null>
  enabled: boolean
  children?: ReactNode
}

/** 改 DOM 之前的样子。look = 只留样子的副本（inertClone），box = 相对外壳上沿中点的位置 */
interface Piece {
  box: Box
  look: HTMLElement
}

interface Snap {
  frame: Frame
  view: {
    from: string
    /** 旧的一屏整块的副本 */
    ghost: Piece | null
    /** 旧的一屏里每条待处理的团子（行首 / 卡头），按通知 id */
    dangos: Map<string, Piece>
    /** 摞里的迷你团子，按通知 id */
    minis: Map<string, Piece>
    /** 旧列表里每一行的位置（行 → 详情从这里铺开），按通知 id */
    rows: Map<string, Box>
  } | null
  /** 同一屏里重排：每一行 / 分组标题（data-fk）的位置、整行副本（走掉的用）、团子副本（换状态的用） */
  relist: Map<string, Piece & { dango: HTMLElement | null }> | null
  /** 主团子的旧样子 */
  main: SVGElement | null
  /** 折叠条耳朵里每一样此刻看得见的位置（每次都量，便宜：七八个矩形）；looks 只在有东西进出时留 */
  top: Map<string, Box>
  topLooks: Map<string, HTMLElement> | null
}

const reduced = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

export class MotionStage extends Component<Props> {
  /** 上一次换屏编排出来的动画：再换屏时先把它们一把播完（飞到一半的副本删掉、藏着的露出来），免得两套动作叠在一起 */
  private live: Animation[] = []

  getSnapshotBeforeUpdate(prev: Props): Snap | null {
    const p = this.props
    if (!p.enabled || reduced()) return null
    const viewChanged = prev.viewKey !== p.viewKey
    const relist = !viewChanged && p.viewKey === 'list' && prev.listSig !== p.listSig
    const mainChanged = prev.mainState !== p.mainState
    const shell = p.rootRef.current?.querySelector<HTMLElement>(':scope > .isl-shell')
    if (!shell) return null
    const f = frameOf(shell)
    const body = shell.querySelector<HTMLElement>(':scope > .isl-body')
    const piece = (el: Element): Piece => ({ box: boxIn(el, f), look: inertClone(el) as HTMLElement })
    // 折叠条每次都量：耳朵里的东西被挤动（展开时多出收成点按钮、数字多一位、月亮出现）不一定伴随换屏
    const top = new Map<string, Box>()
    const topLooks = prev.topSig !== p.topSig ? new Map<string, HTMLElement>() : null
    for (const el of shell.querySelectorAll(TOP_ITEMS)) {
      top.set(topKey(el), boxIn(el, f))
      topLooks?.set(topKey(el), inertClone(el) as HTMLElement)
    }
    const snap: Snap = { frame: f, view: null, relist: null, main: null, top, topLooks }

    if (viewChanged) {
      const ghost = body && body.offsetWidth && body.offsetHeight && body.querySelectorAll('*').length <= GHOST_MAX_NODES ? piece(body) : null
      const dangos = new Map<string, Piece>()
      const rows = new Map<string, Box>()
      if (body) {
        const holders = [...(body.matches('[data-nid]') ? [body] : []), ...body.querySelectorAll<HTMLElement>('[data-nid]')]
        for (const h of holders) {
          const id = h.dataset.nid!
          const dg = h.querySelector('.st-dg')
          if (dg) dangos.set(id, piece(dg))
          if (h.classList.contains('isl-row')) rows.set(id, boxIn(h, f))
        }
      }
      const minis = new Map<string, Piece>()
      for (const m of shell.querySelectorAll<HTMLElement>(':scope > .isl-toprow .isl-stack-mini[data-nid]')) {
        const dg = m.querySelector('.st-dg')
        if (dg) minis.set(m.dataset.nid!, piece(dg))
      }
      snap.view = { from: prev.viewKey, ghost, dangos, minis, rows }
    }

    if (relist && body) {
      snap.relist = new Map()
      for (const el of body.querySelectorAll<HTMLElement>(':scope > [data-fk]')) {
        const dg = el.querySelector('.st-dg')
        snap.relist.set(el.dataset.fk!, { ...piece(el), dango: dg ? (inertClone(dg) as HTMLElement) : null })
      }
    }

    if (mainChanged) {
      const svg = shell.querySelector<SVGElement>(MAIN_DANGO)
      if (svg) snap.main = inertClone(svg)
    }
    return snap
  }

  componentDidUpdate(_prev: Props, _state: unknown, snap: Snap | null): void {
    if (!snap) return
    const shell = this.props.rootRef.current?.querySelector<HTMLElement>(':scope > .isl-shell')
    const ghosts = shell?.querySelector<HTMLElement>(':scope > .isl-ghosts')
    const flights = shell?.querySelector<HTMLElement>(':scope > .isl-flights')
    if (!shell || !ghosts || !flights) return
    const f = frameOf(shell)
    if (snap.view) this.changeView(snap, shell, ghosts, flights, f)
    else if (snap.relist) this.relist(snap.relist, shell, ghosts, f)
    if (snap.main) {
      const svg = shell.querySelector<SVGElement>(MAIN_DANGO)
      if (svg) swapMain(svg, snap.main, f)
    }
    // 折叠条的那几样要等外壳被钉回旧尺寸之后再量（useShellMorph 是父组件的 layout effect，比这里晚跑）：
    // 过渡第一帧时折叠条跟着外壳还是旧宽度，从那个排版算位移，起步才和看得见的位置对得上。
    // 提交（含 layout effect）是同步跑完的，排在它后面的微任务仍在画出来之前
    queueMicrotask(() => this.flipTop(snap, shell, ghosts))
  }

  /** 折叠条耳朵里的东西：被挤动的从旧位置滑过去（和外壳同一段 350 缓出），新出现的淡入，走掉的留副本淡出 */
  private flipTop(snap: Snap, shell: HTMLElement, ghosts: HTMLElement): void {
    if (!shell.isConnected) return
    const f = frameOf(shell)
    const seen = new Set<string>()
    for (const el of shell.querySelectorAll<HTMLElement>(TOP_ITEMS)) {
      const k = topKey(el)
      seen.add(k)
      const b = snap.top.get(k)
      if (!b) {
        if (snap.topLooks) el.animate([{ opacity: 0, transform: 'scale(0.6)' }, { opacity: 1, transform: 'none' }], { duration: MED_MS, easing: EASE_OUT })
        continue
      }
      // 看得见的位置没变（包括上一段滑动还在播、这次排版没动）就别碰它
      const now = boxIn(el, f)
      if (Math.abs(now.x - b.x) < 0.5 && Math.abs(now.y - b.y) < 0.5) continue
      for (const a of el.getAnimations()) if (a.id === TOP_FLIP) a.cancel()
      const lay = boxIn(el, f)
      // 用独立的 translate 属性，不用 transform：主团子同时在点头（transform），两段要叠加而不是互相盖掉
      const a = el.animate([{ translate: `${b.x - lay.x}px ${b.y - lay.y}px` }, { translate: '0px 0px' }], { duration: SLOW_MS, easing: EASE_OUT })
      a.id = TOP_FLIP
    }
    if (!snap.topLooks) return
    for (const [k, look] of snap.topLooks) {
      const b = snap.top.get(k)
      if (!seen.has(k) && b) ghostAt(ghosts, look, b, { duration: FAST_MS, scale: 0.6 })
    }
  }

  componentWillUnmount(): void {
    this.settle()
  }

  render(): ReactNode {
    return this.props.children
  }

  private settle(): void {
    for (const a of this.live) {
      try { a.finish() } catch { /* 无限循环的 / 已被移除的：不管 */ }
    }
    this.live = []
  }

  private changeView(snap: Snap, shell: HTMLElement, ghosts: HTMLElement, layer: HTMLElement, f: Frame): void {
    const v = snap.view!
    const to = this.props.viewKey
    this.settle()
    const live = this.live
    const body = shell.querySelector<HTMLElement>(':scope > .isl-body')
    const toNotice = to.startsWith(NOTICE) ? to.slice(NOTICE.length) : null
    // 外壳要比窗口现在大就晚 GROW_DELAY_MS 起步（等窗口先撑开，见 shellMorph.ts），跟着外壳的那几样一起往后挪
    const d0 = f.w > snap.frame.w + 0.5 || f.h > snap.frame.h + 0.5 ? GROW_DELAY_MS : 0

    // 这一次谁飞：起点（旧样子）→ 终点（新样子里那只）
    type Flight = { id: string; from: Box; to: Box; look: HTMLElement; target: Element }
    const plan: Flight[] = []
    const add = (src: Map<string, Piece>, targets: Map<string, Element>): void => {
      const boxes = new Map([...targets].map(([id, el]) => [id, boxIn(el, f)]))
      for (const p of pairFlights(new Map([...src].map(([id, s]) => [id, s.box])), boxes)) plan.push({ ...p, look: src.get(p.id)!.look, target: targets.get(p.id)! })
    }
    const dangosIn = (scope: ParentNode, sel: string): Map<string, Element> => {
      const m = new Map<string, Element>()
      for (const h of scope.querySelectorAll<HTMLElement>(sel)) {
        const dg = h.querySelector('.st-dg')
        if (dg && h.dataset.nid) m.set(h.dataset.nid, dg)
      }
      return m
    }
    const expanding = v.from === 'collapsed' && to === 'list'
    if (expanding && body) add(v.minis, dangosIn(body, ':scope > .isl-row[data-nid]'))
    else if (to === 'collapsed') add(v.dangos, dangosIn(shell, ':scope > .isl-toprow .isl-stack-mini[data-nid]'))
    else if (v.from === 'list' && toNotice && body && v.dangos.has(toNotice)) {
      const head = body.querySelector('.isl-chd .st-dg')
      if (head) add(new Map([[toNotice, v.dangos.get(toNotice)!]]), new Map([[toNotice, head]]))
    }

    // 旧的一屏：副本原位淡出。正要飞走的那几只在副本里藏掉，免得同时看到两只
    if (v.ghost) {
      for (const fl of plan) {
        const sel = `[data-ghost-nid="${CSS.escape(fl.id)}"]`
        const holder = v.ghost.look.matches(sel) ? v.ghost.look : v.ghost.look.querySelector(sel)
        const dg = holder?.querySelector<HTMLElement>('.st-dg')
        if (dg) dg.style.visibility = 'hidden'
      }
      live.push(ghostAt(ghosts, v.ghost.look, v.ghost.box, { duration: FAST_MS }))
    }

    // 新的一屏进场
    if (body && to === 'list') {
      ;[...body.children].forEach((el, n) => {
        live.push(el.animate([{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], {
          duration: MED_MS, delay: rowEnterDelay(n, expanding), easing: EASE_OUT, fill: 'backwards'
        }))
      })
    } else if (body && toNotice) {
      const row = v.from === 'list' ? v.rows.get(toNotice) : undefined
      if (row) this.unfold(body, row, f, d0)
      else live.push(body.animate([{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], { duration: MED_MS, delay: 60, easing: EASE_OUT, fill: 'backwards' }))
    }

    // 飞：展开时错峰、跟着外壳晚起步、横向缓入缓出画一道弧；收起时一起飞、两轴都用外壳那条缓出 ——
    // 外壳收短时底边前四成时间就走掉九成，晚起飞的、或者纵向比外壳慢的，会被往上收的底边裁掉，到快落地才冒出来。
    // 展开时摞正被多出来的收成点按钮挤着往左滑（flipTop）：副本起飞前不露面，起飞时从摞那一刻滑到的位置淡入着飞出去
    const minisNow = expanding ? dangosIn(shell, ':scope > .isl-toprow .isl-stack-mini[data-nid]') : null
    plan.forEach((fl, n) => {
      const collapsing = to === 'collapsed'
      const delay = expanding ? expandFlightDelay(n, d0) : collapsing ? 0 : d0
      const mini = minisNow?.get(fl.id)
      const from = mini ? slidingAt(fl.from, boxIn(mini, f), delay) : fl.from
      live.push(fly(layer, fl.look, from, fl.to, { delay, xEase: collapsing ? EASE_OUT : EASE_IN_OUT, fadeBadge: collapsing, fadeIn: expanding }))
      live.push(...holdThenLand(fl.target, delay + SLOW_MS))
    })
  }

  /** 行长成详情卡：卡片从那一行的位置和大小铺开到自己的位置。底色先淡进来（150），把那一行（旧一屏的副本里）的字慢慢盖过去；
   *  卡里的内容晚两拍淡入。外壳要先撑开时一起晚 d0 起步，免得卡片两侧被还没长宽的外壳切掉 */
  private unfold(card: HTMLElement, row: Box, f: Frame, d0: number): void {
    const ins = unfoldInset(row, boxIn(card, f))
    const r = getComputedStyle(card).borderTopLeftRadius || '0px'
    const clip = (t: number, rr: number, b: number, l: number): string => `inset(${t}px ${rr}px ${b}px ${l}px round ${r})`
    this.live.push(
      card.animate([{ clipPath: clip(ins.top, ins.right, ins.bottom, ins.left) }, { clipPath: clip(0, 0, 0, 0) }], { duration: SLOW_MS, delay: d0, easing: EASE_OUT, fill: 'backwards' }),
      card.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FAST_MS, delay: d0, easing: EASE_OUT, fill: 'backwards' })
    )
    for (const c of card.querySelectorAll(':scope > :not(.isl-flash)')) {
      this.live.push(c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MED_MS, delay: d0 + STAGGER_MS * 2, easing: EASE_OUT, fill: 'backwards' }))
    }
  }

  /** 同一屏里重排（FLIP）：留下的从旧位置滑到新位置，新来的淡入，走掉的留副本原地淡出；换了状态的那一行滑进新分组、图标换状态 */
  private relist(before: NonNullable<Snap['relist']>, shell: HTMLElement, ghosts: HTMLElement, f: Frame): void {
    const body = shell.querySelector<HTMLElement>(':scope > .isl-body')
    if (!body) return
    const els = new Map([...body.querySelectorAll<HTMLElement>(':scope > [data-fk]')].map((el) => [el.dataset.fk!, el]))
    const plan = planRelist(new Map([...before].map(([k, s]) => [k, s.box])), new Map([...els].map(([k, el]) => [k, boxIn(el, f)])))
    for (const m of plan.moved) {
      const el = els.get(m.fk)!
      // 用独立的 translate 属性：和进场的位移（transform）、按下的缩放（scale）、左滑（transform）各走各的，叠在一起不互相盖掉
      const from = `${m.dx}px ${m.dy}px`
      // 换了状态的那一行压在别的行上面走（行是定位元素，z-index 也交给这一段动画，播完自己撤）
      const kf: Keyframe[] = m.turned ? [{ translate: from, zIndex: 3 }, { translate: '0px 0px', zIndex: 3 }] : [{ translate: from }, { translate: '0px 0px' }]
      el.animate(kf, { duration: m.turned ? SLOW_MS : MED_MS, easing: EASE_OUT })
      const old = before.get(m.from)?.dango
      const dg = el.querySelector<HTMLElement>('.st-dg')
      if (m.turned && old && dg) morphDango(dg, old)
    }
    for (const fk of plan.entered) {
      els.get(fk)!.animate([{ opacity: 0, transform: 'translateY(-8px) scale(0.98)' }, { opacity: 1, transform: 'none' }], { duration: MED_MS, easing: EASE_OUT })
    }
    for (const fk of plan.left) {
      const s = before.get(fk)!
      ghostAt(ghosts, s.look, s.box, { duration: FAST_MS, scale: 0.98 })
    }
  }
}
