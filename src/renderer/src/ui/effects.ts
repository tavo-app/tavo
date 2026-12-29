// 五个公用 hook，代替直接写 useEffect（2026-12-22）。`npm run check` 里的 check-react-hooks 会拦新增的裸 effect，
// 本文件是唯一的例外。为什么要拦、存量怎么清：docs/architecture/03b-补充护栏详情.md「effect 只走公用 hook」。
//
//   取数                       → useRequest
//   主进程推送 / 窗口事件      → useSubscription（要的是「当前值」而不是「来了一条」时，用 React 自带的 useSyncExternalStore）
//   定时                       → useInterval
//   元素挂上后量尺寸 / 聚焦 / 接观察器 → useOnElement
//   在场时让别处变样          → 渲染一个 <RootMark>（它用 useRootMark）
//
// 都不合适先想两件事：能不能在渲染时直接算出来；是不是某个操作引起的（写进那个操作的处理函数）。
// 换了对象要把状态清空：给组件传 key。真是另一种用法，就在这里加一个 hook，别回到组件里写 effect。
import { useCallback, useEffect, useInsertionEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

/** 服务端渲染（renderToStaticMarkup 测试）里退回 useEffect：那边 useLayoutEffect 会报警告，两者反正都不执行 */
const useBeforePaintEffect: typeof useLayoutEffect = typeof document === 'undefined' ? useEffect : useLayoutEffect

/** 永远拿到最近一次渲染的那个函数。在所有 layout / 普通 effect 之前更新，渲染过程中不碰 ref */
export function useLatest<T>(value: T): RefObject<T> & { current: T } {
  const ref = useRef(value)
  useInsertionEffect(() => { ref.current = value })
  return ref
}

export interface RequestState<T> {
  /** 这个 key 最近一次成功的结果；重取期间、重取失败后都还在，换 key 就没了 */
  data: T | undefined
  /** 最近一次失败的原因；下一次成功后清掉 */
  error: unknown
  loading: boolean
  /** 再取一次。clear：旧结果已经不能信，先当没有 */
  reload: (opts?: { clear?: boolean }) => void
}

/** 取数。key 说明「取的是谁」，变了就重取，null = 先不取。换 key、重取、卸载之后才到的旧回执一律丢掉。
 *  load 可以是内联函数（不用 useCallback），但它用到的、会影响结果的值都要写进 key。 */
export function useRequest<T>(key: string | null, load: (signal: AbortSignal) => Promise<T>): RequestState<T> {
  const latest = useLatest(load)
  const [run, setRun] = useState({ n: 0, floor: 0 })
  const [got, setGot] = useState<{ key: string; n: number; dataAt: number; data?: T; error?: unknown } | null>(null)
  if (got && got.key !== key) setGot(null)
  const { n } = run
  useEffect(() => {
    if (key === null) return
    const ctl = new AbortController()
    void (async () => latest.current(ctl.signal))().then(
      (data) => { if (!ctl.signal.aborted) setGot({ key, n, dataAt: n, data }) },
      (error: unknown) => { if (!ctl.signal.aborted) setGot((old) => ({ key, n, dataAt: old?.dataAt ?? -1, data: old?.data, error: error ?? new Error('request failed') })) }
    )
    return () => ctl.abort()
  }, [key, n, latest])
  const reload = useCallback((opts?: { clear?: boolean }) => setRun((r) => ({ n: r.n + 1, floor: opts?.clear ? r.n + 1 : r.floor })), [])
  const mine = got?.key === key ? got : null
  return { data: mine && mine.dataAt >= run.floor ? mine.data : undefined, error: mine?.error, loading: key !== null && mine?.n !== n, reload }
}

/** 订阅「来了一条」这种推送。subscribe 返回退订函数；传 null = 先不订。
 *  subscribe 写成模块级函数或 window.api.xxx.onYyy；要按对象换订阅，把对象写进 key。onEvent 可以内联，收到时用的总是最新那个。 */
export function useSubscription<A extends unknown[]>(
  subscribe: ((emit: (...args: A) => void) => (() => void) | void) | null, onEvent: (...args: A) => void, key: string = ''
): void {
  const sub = useLatest(subscribe)
  const handler = useLatest(onEvent)
  const on = subscribe !== null
  useEffect(() => {
    if (!on) return
    let live = true
    const off = sub.current?.((...args) => { if (live) handler.current(...args) })
    return () => { live = false; off?.() }
  }, [on, key, sub, handler])
}

/** 「先问一次现状、之后听推送」合成一个订阅，交给 useSubscription 用。
 *  问的那次可能比推送回来得晚：推送已经到过，就不拿更旧的现状盖掉它。问失败就等推送。 */
export function snapshotThenPush<T>(read: () => Promise<T>, subscribe: (cb: (value: T) => void) => () => void): (emit: (value: T) => void) => () => void {
  return (emit) => {
    let pushed = false
    const off = subscribe((value) => { pushed = true; emit(value) })
    read().then((value) => { if (!pushed) emit(value) }, () => {})
    return off
  }
}

/** 每 ms 毫秒做一次；null = 停。不会一挂上就先做一次。fn 可以内联 */
export function useInterval(fn: () => void, ms: number | null): void {
  const latest = useLatest(fn)
  useEffect(() => {
    if (ms === null) return
    const id = window.setInterval(() => latest.current(), ms)
    return () => window.clearInterval(id)
  }, [ms, latest])
}

/** 元素挂上之后对它做点什么（量尺寸、接观察器、聚焦），返回的函数在卸载或 key 变时执行。
 *  默认在绘制之前做，量完改位置不会闪；聚焦传 afterPaint，免得抢在弹窗记下「原来焦点在哪」之前。
 *  元素是条件渲染的，把条件写进 key。 */
export function useOnElement<T extends Element>(
  ref: RefObject<T>, setup: (el: T) => (() => void) | void, opts: { key?: string; afterPaint?: boolean } = {}
): void {
  const latest = useLatest(setup)
  const { key = '', afterPaint = false } = opts
  useBeforePaintEffect(() => {
    if (!afterPaint && ref.current) return latest.current(ref.current)
  }, [key, afterPaint, ref, latest])
  useEffect(() => {
    if (afterPaint && ref.current) return latest.current(ref.current)
  }, [key, afterPaint, ref, latest])
}

function onPress(emit: (e: PointerEvent) => void): () => void {
  document.addEventListener('pointerdown', emit, true)
  return () => document.removeEventListener('pointerdown', emit, true)
}
/** 按在元素外面就收起。except：外面这些也不算（选择器），一般是打开它的那颗按钮，不然按一下先关又开。
 *  滚轮不算；挂在触发按钮旁的浮层用 ui/Popover，它自己带这一条。新写「点外面收起」用这个，别再手挂监听。 */
export function useOutsidePress(ref: RefObject<Element>, onOutside: () => void, except = ''): void {
  useSubscription(onPress, (e) => {
    const t = e.target instanceof Element ? e.target : null
    if (t && ref.current && !ref.current.contains(t) && !(except && t.closest(except))) onOutside()
  })
}

const rootMarks = new Map<string, { value: string }[]>()
/** 在场期间给 <html> 挂 data-on-<name>，样式写 `html[data-on-<name>] .别处的元素`。代替 body:has([…])：
 *  那种写法让页面里每插一个节点都要把整页翻一遍，AI 输出时能占满主线程（2026-12-22 实测）。
 *  同名的可以同时有几个，最后一个走了才摘。 */
export function useRootMark(name: string, value = ''): void {
  useBeforePaintEffect(() => {
    const attr = `data-on-${name}`, mine = { value }, list = rootMarks.get(name) ?? []
    rootMarks.set(name, list)
    const sync = (): void => {
      const top = list[list.length - 1]
      if (top) document.documentElement.setAttribute(attr, top.value)
      else document.documentElement.removeAttribute(attr)
    }
    list.push(mine); sync()
    return () => { list.splice(list.indexOf(mine), 1); sync() }
  }, [name, value])
}
