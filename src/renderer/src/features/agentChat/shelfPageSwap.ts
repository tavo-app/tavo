// 工作栏连体页签：换页面 / 换组时「旧页先退、新页后进」。动画一律走 WAAPI，收尾只认 Animation.finished
// （CSS 关键帧在窗口没焦点时会被暂停，页面会卡在透明；也不许用定时器估时长）。
import { Fragment, createElement, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { useBeforePaint } from './useBeforePaint.ts'

/** 现读的令牌：时长毫秒、曲线、两档位移像素（near = --sp-3 = 6，far = --sp-5 = 10） */
export interface SwapTokens {
  fast: number
  med: number
  ease: string
  easeIn: string
  near: number
  far: number
}
export type SwapKind = 'page' | 'group'
export interface SwapPlan {
  /** 旧页的退场；null = 不播（减弱动态） */
  out: { keyframes: Keyframe[]; options: KeyframeAnimationOptions } | null
  in: { keyframes: Keyframe[]; options: KeyframeAnimationOptions }
}

/** 减弱动态下换页面只留的淡变（规格原文 150ms） */
export const REDUCED_FADE_MS = 150
/** 本模块起的 WAAPI 动画都带这个 id（真机脚本与清理按它认） */
export const SWAP_ANIM_ID = 'shelf-page-swap'

/** '0.15s' → 150，'240ms' → 240，读不出 → 0 */
export function cssMs(value: string): number {
  const m = /^(-?\d*\.?\d+)(ms|s)$/.exec(value.trim())
  if (!m) return 0
  const n = parseFloat(m[1])
  return m[2] === 's' ? Math.round(n * 1000) : Math.round(n)
}

export function readSwapTokens(el: Element): SwapTokens {
  const cs = getComputedStyle(el)
  return {
    fast: cssMs(cs.getPropertyValue('--dur-fast')),
    med: cssMs(cs.getPropertyValue('--dur-med')),
    ease: cs.getPropertyValue('--ease-out').trim() || 'ease-out',
    easeIn: cs.getPropertyValue('--ease-in').trim() || 'ease-in',
    near: parseFloat(cs.getPropertyValue('--sp-3')) || 0,
    far: parseFloat(cs.getPropertyValue('--sp-5')) || 0
  }
}

/** 新页在旧页的后面（或 from 不在 order 里）→ 1，在前面 → -1 */
export function swapDirection(order: readonly string[], from: string, to: string): 1 | -1 {
  const a = order.indexOf(from)
  const b = order.indexOf(to)
  if (a < 0 || b < 0) return 1
  return b < a ? -1 : 1
}

export function swapPlan(dir: 1 | -1, kind: SwapKind, t: SwapTokens, reduced: boolean): SwapPlan {
  if (reduced) {
    return {
      out: null,
      in: { keyframes: [{ opacity: 0 }, { opacity: 1 }], options: { id: SWAP_ANIM_ID, duration: REDUCED_FADE_MS, easing: 'linear' } }
    }
  }
  const inDuration = t.med + 0.4 * t.fast
  const from = kind === 'page' ? `${dir * t.far}px 0px` : `0px ${t.near}px`
  const rest = '0px 0px'
  const inPlan = {
    keyframes: [
      { opacity: 0, translate: from },
      { opacity: 0, translate: from, offset: 0.3 },
      { opacity: 1, translate: rest }
    ],
    options: { id: SWAP_ANIM_ID, duration: inDuration, easing: t.ease }
  }
  const out =
    kind === 'page'
      ? {
          keyframes: [
            { opacity: 1, translate: rest },
            { opacity: 0, translate: `${-dir * t.near}px 0px` }
          ],
          options: { id: SWAP_ANIM_ID, duration: t.fast, easing: t.ease, fill: 'forwards' as const }
        }
      : {
          keyframes: [{ opacity: 1 }, { opacity: 0 }],
          options: { id: SWAP_ANIM_ID, duration: t.fast, easing: t.ease, fill: 'forwards' as const }
        }
  return { out, in: inPlan }
}

/** 被打断那页此刻的样子（取消它的动画之前读） */
export interface SwapFrame {
  opacity: number
  translate: string
}

/** computed 的 opacity / translate → SwapFrame：translate 补齐成「x y」两段，none / 空当 0px 0px；opacity 读不出当 1 */
export function swapFrame(opacity: string, translate: string): SwapFrame {
  const o = parseFloat(opacity)
  const t = translate.trim()
  const p = t === '' || t === 'none' ? [] : t.split(/\s+/)
  return { opacity: Number.isFinite(o) ? o : 1, translate: `${p[0] ?? '0px'} ${p[1] ?? '0px'}` }
}

/** 元素此刻（含在跑的动画）的不透明度与位移 */
function readFrame(el: Element): SwapFrame {
  const cs = getComputedStyle(el)
  return swapFrame(cs.opacity, cs.getPropertyValue('translate'))
}

/**
 * 从此刻的值接着走（2026-12-08 任务 8 修补第 1 轮，T4-m2「跳亮」）：动画没放完就又切时，被打断的页不先跳回自然样式。
 * from.out = 要退场的那页正在进场：退场第一帧换成它此刻的值（只淡出的那种，位置一路停在此刻的值）；
 * from.in = 要进场的那页正在退场（折返）：从此刻的值直接到 1 / 0px，没有前 30% 停在 0 的那段。
 * 没有 from 原样返回；减弱动态（plan.out === null，不留旧页）也原样返回。
 */
export function resumePlan(plan: SwapPlan, from: { out?: SwapFrame; in?: SwapFrame }): SwapPlan {
  const fo = from.out
  const fi = from.in
  if (!plan.out || (!fo && !fi)) return plan
  const out = fo
    ? {
        ...plan.out,
        keyframes: plan.out.keyframes.map((k, i) =>
          i === 0 ? { ...k, opacity: fo.opacity, translate: fo.translate } : { translate: fo.translate, ...k }
        )
      }
    : plan.out
  const inPlan = fi
    ? { ...plan.in, keyframes: [{ opacity: fi.opacity, translate: fi.translate }, { ...plan.in.keyframes[plan.in.keyframes.length - 1] }] }
    : plan.in
  return { out, in: inPlan }
}

export interface SwapEntry<T> {
  key: string
  data: T
}
export interface SwapState<T> {
  cur: SwapEntry<T>
  leaving: SwapEntry<T> | null
  dir: 1 | -1
  stamp: number
}

/** 当前页换成 next 之后的状态。retain = 旧页要不要多留一会儿（看得见、没开减弱动态、之前确实有一页） */
export function swapNext<T>(s: SwapState<T>, next: SwapEntry<T>, order: readonly string[], retain: boolean): SwapState<T> {
  if (s.cur.key === next.key) return { ...s, cur: next }
  return {
    cur: next,
    leaving: retain ? s.cur : null,
    dir: swapDirection(order, s.cur.key, next.key),
    stamp: s.stamp + 1
  }
}

/** 第 stamp 次切换的退场放完了：还是这一次就放掉旧页，已经被更新的切换顶掉就原样 */
export function swapSettled<T>(s: SwapState<T>, stamp: number): SwapState<T> {
  if (s.stamp !== stamp || !s.leaving) return s
  return { ...s, leaving: null }
}

/** 此刻开着减弱动态（连体页签几个文件共用这一份：页签条、拖拽、补位与幽灵都从这里取；没有 matchMedia 的环境当没开） */
export function prefersReduced(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * 退场中的那一页 / 那一组（带 data-cs-leaving）inert，别的摘掉（终审 M4）：退场那一个时长里读屏不会读到两个 tabpanel、
 * Tab 键进不去，关掉的页签留下的 aria-labelledby 也不在无障碍树里。只看 host 的直接子元素里带 attr 的那几个
 * （与 cancelOwn 同一层：换一组的面板里嵌着的资产页 / 插件页归它们自己那一层的钩子）；值变了才写。
 * 写 DOM 属性而不是 JSX：React 18 不认 inert 这个属性。插件页 inert 不卸载 iframe（03b「当前布局」①不受影响）
 */
export function markLeavingInert(host: ParentNode | null, attr: string): void {
  if (!host) return
  for (const el of Array.from(host.querySelectorAll<HTMLElement>(`:scope > [${attr}]`))) {
    const leaving = el.hasAttribute('data-cs-leaving')
    if (el.inert !== leaving) el.inert = leaving
  }
}

// 只认这一层：目标是 host 的直接子元素（各页是 .cs-pages-body 的、各组是 .cs-window 的直接子元素）。任务 14 起两层嵌套——
// 换一组的面板里还有资产页 / 插件页自己的换页面，同一个 id；连里面那层一起取消，它的退场没了，旧页会不透明地叠在新页上
function cancelOwn(host: HTMLElement): void {
  for (const a of host.getAnimations({ subtree: true }))
    if (a.id === SWAP_ANIM_ID && (a.effect as KeyframeEffect | null)?.target?.parentElement === host) a.cancel()
}

/**
 * 本钩子起的动画由它自己攥着、自己取消，不靠 getAnimations() 事后找回（2026-12-08 任务 7 修补第 1 轮）：
 * 放完的 fill:'forwards' 退场动画没有脚本引用时会被回收，回收以后 getAnimations() 里找不到它，可它停在 opacity 0
 * 的效果还留在元素上（Electron 148 独立复现：gc() 之后 getAnimations() 为 0，内联 opacity:1 也盖不住）。
 * 插件页 / 目录页一直挂着，切回来进场一放完又是透明的，跨进程 iframe 也收不到点击。所以旧页一放掉就取消退场那条。
 */
export class SwapAnimations {
  #own = new Set<Animation>()
  #out: Animation | null = null

  /** 记下一条动画（进场或退场）；out = 这是旧页的退场，旧页放掉时取消 */
  hold<A extends Animation | null | undefined>(a: A, out = false): A {
    if (a) {
      this.#own.add(a)
      if (out) this.#out = a
    }
    return a
  }

  /** el 上有本钩子起的、还没放完的动画：下一次切换打断它时，从它此刻的值接着走（放完的停在终值，照原计划走） */
  running(el: Element | null): boolean {
    if (!el) return false
    for (const a of this.#own) {
      const target = (a.effect as KeyframeEffect | null | undefined)?.target
      if (target === el && a.playState !== 'finished' && a.playState !== 'idle') return true
    }
    return false
  }

  /** 旧页放掉了（插件页已 hidden、资产页已卸载）：取消它那条退场动画，不留 forwards 效果 */
  release(): void {
    const a = this.#out
    if (!a) return
    this.#out = null
    this.#own.delete(a)
    a.cancel()
  }

  /** 取消攥着的全部；下一次切换时给 host，再按 id 扫一遍（别处起的同 id 动画，此刻还找得到的）。卸载给 null，不扫 */
  cancelAll(host: HTMLElement | null): void {
    for (const a of this.#own) a.cancel()
    this.#own.clear()
    this.#out = null
    if (host) cancelOwn(host)
  }
}

/**
 * 「旧页多留一会儿」。host 里带 `data-cs-page="<键>"`（kind 'group' 时是 `data-cs-group`）的元素是各页；
 * 调用方照常按 current 显隐 / 挂载，另外让 `leaving` 那一页继续显示（挂着）并带上 `data-cs-leaving`，
 * 本钩子负责给两页播动画、放完把 leaving 清掉。data 是调用方想跟着旧页留住的东西（资产页的文件条目），不用就传 null。
 * 约定（挂起项 T7-m4）：leaving 变回 null（旧页 / 旧组被放掉）的那一次提交里，调用方必须让它已 hidden 或已卸载——
 * 它那条停在 opacity 0 的退场动画会在那次提交绘制之前被取消，还显示着的话会先跳回不透明、闪一下。
 */
export function useShelfPageSwap<T>(o: {
  host: RefObject<HTMLElement | null>
  current: string
  data: T
  order: readonly string[]
  kind: SwapKind
  /** 面板此刻看得见；看不见时直接到位，不留旧页 */
  active: boolean
}): { leaving: SwapEntry<T> | null } {
  const { host, current, data, order, kind, active } = o
  const [state, setState] = useState<SwapState<T>>(() => ({ cur: { key: current, data }, leaving: null, dir: 1, stamp: 0 }))
  // 最近一次提交时的 data：旧页退场要带它离开那一刻的数据（同一个键下 data 可能换过）；只在提交后更新，不在渲染里写
  const committedData = useRef(data)
  let st = state
  if (state.cur.key !== current) {
    const retain = active && !!state.cur.key && !!current && !prefersReduced()
    const prev: SwapState<T> = { ...state, cur: { key: state.cur.key, data: committedData.current } }
    st = swapNext(prev, { key: current, data }, order, retain)
    setState(st)
  }
  useBeforePaint(() => {
    committedData.current = data
  })
  // 起的动画自己攥着（见 SwapAnimations）；useState 的惰性初值，渲染期不写 ref
  const [anims] = useState(() => new SwapAnimations())

  // 旧页放掉了（这一次提交里插件页已 hidden、资产页已卸载）：绘制前取消它那条停在 0 的退场动画
  useBeforePaint(() => {
    if (!state.leaving) anims.release()
  }, [state.leaving])

  // 退场中的旧页 / 旧组 inert，与 data-cs-leaving 同进同出：调用方在同一次提交里按 leaving / current 铺 data-cs-leaving，这里绘制前跟上
  useBeforePaint(() => {
    markLeavingInert(host.current, kind === 'group' ? 'data-cs-group' : 'data-cs-page')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.leaving?.key, st.cur.key])

  useBeforePaint(() => {
    const s = st
    const el = host.current
    if (s.stamp === 0 || !el) return
    const attr = kind === 'group' ? 'data-cs-group' : 'data-cs-page'
    const find = (key: string): HTMLElement | null => el.querySelector<HTMLElement>(`[${attr}="${CSS.escape(key)}"]`)
    // 动画没放完就又切（连切 A → B → A）：被打断的页（本钩子起的、还没放完的）取消之前先读下此刻的值，接着走，
    // 不先跳回自然样式（任务 8 真机 pages-rapid：B 整页一闪）
    const now = (page: HTMLElement | null): SwapFrame | undefined => (page && anims.running(page) ? readFrame(page) : undefined)
    const from = active ? { in: now(find(s.cur.key)), out: s.leaving ? now(find(s.leaving.key)) : undefined } : {}
    anims.cancelAll(el)
    if (!active) return
    const stamp = s.stamp
    const settle = (): void => setState((x) => swapSettled(x, stamp))
    const plan = resumePlan(swapPlan(s.dir, kind, readSwapTokens(el), prefersReduced()), from)
    anims.hold(find(s.cur.key)?.animate(plan.in.keyframes, plan.in.options))
    if (!s.leaving) return
    const old = plan.out ? find(s.leaving.key) : null
    if (!old || !plan.out) {
      settle()
      return
    }
    anims.hold(old.animate(plan.out.keyframes, plan.out.options), true).finished.then(settle, settle)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.stamp])

  // 卸载只取消自己攥着的，不扫 host：getAnimations() 会逼浏览器当场重算整页样式（切视图时占掉上百毫秒），而本模块的动画全都攥着
  useBeforePaint(() => () => anims.cancelAll(null), [anims])

  return { leaving: st.leaving }
}

/** 换一组时铺在各组内容容器上的东西（ShelfGroupSwap 交给 children） */
export interface GroupSwapApi {
  /** 这一组此刻要不要画出来：当前组，或正在退场的那一组 */
  shows(group: string): boolean
  /** 铺在这一组容器上的属性 */
  attrs(group: string): { hidden: boolean; 'data-cs-group': string; 'data-cs-leaving': '' | undefined }
}

/**
 * 纯函数：由当前组与退场组得到上面那两样。永远给出 hidden 布尔、不给「别渲染」——
 * 插件那一组靠它只改 hidden，插件页一卸载 iframe 就重连（03b「当前布局」①）。
 */
export function groupSwapApi(current: string | null, leaving: string | null): GroupSwapApi {
  const shows = (group: string): boolean => group === current || group === leaving
  return {
    shows,
    attrs: (group) => ({
      hidden: !shows(group),
      'data-cs-group': group,
      'data-cs-leaving': group === leaving && group !== current ? '' : undefined
    })
  }
}

/**
 * 面板里几组内容之间的先退后进（任务 14：点窄轨换一组）。不产生 DOM 节点（children 画什么就是什么）。
 * panel = `.cs-window`；它的直接子元素里带 `data-cs-group` 的是各组内容，`.cs-heading` 是标题行。
 * 动画复用 useShelfPageSwap 的 'group'：旧组只淡出，新组从下方 near（6px）进来。退场的那一组带 `data-cs-leaving`，
 * 样式（shelfTabStrip.css）把它绝对定位叠在标题行下面原来的位置；标题行的高度只在切换那一刻量一次、写成面板上的
 * `--cs-leave-top`，放完就摘（不跟随）。active 为假（面板看不见、正在弹出来、不是用户点窄轨换的）→ 旧组当场收起、新组直接到位。
 */
export function ShelfGroupSwap(p: {
  panel: RefObject<HTMLElement | null>
  group: string | null
  /** 面板此刻看得见且已经在场（不是正在弹出来） */
  active: boolean
  children(api: GroupSwapApi): ReactNode
}): JSX.Element {
  const { leaving } = useShelfPageSwap({ host: p.panel, current: p.group ?? '', data: null, order: [], kind: 'group', active: p.active })
  useBeforePaint(() => {
    const el = p.panel.current
    if (!el) return
    if (!leaving) {
      el.style.removeProperty('--cs-leave-top')
      return
    }
    const heading = el.querySelector<HTMLElement>(':scope > .cs-heading')
    el.style.setProperty('--cs-leave-top', (heading?.offsetHeight ?? 0) + 'px')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaving?.key])
  return createElement(Fragment, null, p.children(groupSwapApi(p.group, leaving?.key ?? null)))
}
