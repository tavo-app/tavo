// 面板层排版镜头的 React 一侧（规则见 paneLayoutVp.ts）。
//
// 返回给 PaneLayer 排版用的镜头；镜头每次变化由这里的订阅决定：
//   · 排版镜头不变 → 只改 `.pane-layer` 的 transform（不走 React）
//   · 要换 → 写进本地外部 store，PaneLayer 经 useSyncExternalStore 重排；提交后的 layout effect 按新排版镜头把 transform 补齐（通常是清空）
// 冻结结束（canvasMotion 通知）时换成终值、撤 transform。
// 不加 will-change（03b「画布世界层不加 will-change」同理：面板跟着它缩放）。
//
// **必须走 useSyncExternalStore，不能用 useState**：zustand 订阅里调 setState，React 18 按默认优先级排到后面的任务里，
// 比原来 `useStore(s => s.canvas)`（同步优先级）晚一两帧——镜头滑行 / 跳转开始那一刻面板还在旧位置、反向 FLIP 动画已经按新位置算，
// 实测滑行逐帧对齐偏差 780~1020px、视口内空框 4 帧（measure-camera-glide B）。外部 store 的更新与原来同一优先级。

import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type RefObject } from 'react'
import { useStore } from '../../store'
import { flipTransform } from '../../store/canvas/glidePlan'
import { canvasMoving, subscribeCanvasMotion } from '../canvas/canvasMotion'
import { glideActive } from '../canvas/cameraGlide'
import { nextLayoutVp, type Vp } from './paneLayoutVp'

/** 与 PaneLayer 的视口裁剪余量一致 */
export const LAYOUT_MARGIN = 600

const same = (a: Vp, b: Vp): boolean => a === b || (a.x === b.x && a.y === b.y && a.scale === b.scale)

function vpStore(initial: Vp): { get: () => Vp; set: (v: Vp) => void; subscribe: (cb: () => void) => () => void } {
  let cur = initial
  const subs = new Set<() => void>()
  return {
    get: () => cur,
    set: (v) => {
      if (v === cur) return
      cur = v
      subs.forEach((cb) => cb())
    },
    subscribe: (cb) => {
      subs.add(cb)
      return () => subs.delete(cb)
    }
  }
}

export function usePaneLayoutVp(layerRef: RefObject<HTMLElement | null>, enabled: boolean): Vp {
  const store = useMemo(() => vpStore(useStore.getState().canvas.viewport), [])
  const layout = useSyncExternalStore(store.subscribe, store.get)
  // 已提交（屏幕上正在用）的排版镜头。订阅里只认它
  const committed = useRef<Vp>(layout)
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled

  const writeTransform = (vp: Vp): void => {
    const el = layerRef.current
    if (!el) return
    const t = same(vp, committed.current) ? '' : flipTransform(vp, committed.current)
    if (el.style.transform !== t) el.style.transform = t
  }

  // 这次渲染实际用来排版的镜头：不许冻结（最大化 / 浮窗 / 滑行 / 非画布）时就是实时镜头
  const eff = enabled ? layout : useStore.getState().canvas.viewport

  // 提交后：排版镜头已经落到 DOM，登记它并按当前镜头补齐 transform（相同 = 清空）
  useLayoutEffect(() => {
    committed.current = eff
    writeTransform(useStore.getState().canvas.viewport)
    // 不冻结期间让本地 store 跟上，恢复冻结时从对的地方开始
    if (!enabled) store.set(eff)
  })

  useEffect(() => {
    const update = (): void => {
      const vp = useStore.getState().canvas.viewport
      const el = layerRef.current
      const next = enabledRef.current
        ? nextLayoutVp(committed.current, vp, {
            moving: canvasMoving(),
            glide: glideActive(),
            w: el?.clientWidth ?? window.innerWidth,
            h: el?.clientHeight ?? window.innerHeight,
            margin: LAYOUT_MARGIN
          })
        : vp
      if (next === committed.current) writeTransform(vp)
      else store.set(next)
    }
    let last = useStore.getState().canvas.viewport
    const offStore = useStore.subscribe((s) => {
      if (s.canvas.viewport === last) return
      last = s.canvas.viewport
      update()
    })
    const offMotion = subscribeCanvasMotion(update)
    const layer = layerRef.current
    return () => {
      offStore()
      offMotion()
      if (layer) layer.style.transform = ''
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return eff
}
