import { useEffect, useState } from 'react'

// 「首屏先出，其余按帧补齐」（2026-11-24）。
//
// 候选弹层 / 插入选择器一次最多要画 200～3000 行：整批同一帧渲染，打开的那一刻主线程被占住，用户看到的是
// 一段空白再突然涌出一大屏。这里让列表只先画第一屏，剩下的每帧再补一批（批量逐级放大，几帧内补完），
// 总行数、顺序、键盘选择都不变——只是把「一次画完」拆成「先画能看见的，再画看不见的」。
//
// 约定：
// · resetKey 变了（换了关键字 / 分类 / 视图）就回到首屏，同一次渲染里生效（不会先闪一帧旧的全量）；
// · 数据后到（总数从 0 涨到 200）同样走「先首屏再补齐」；
// · ensure：键盘选中的那一行一定要画出来（按「上」从第一行绕到最后一行时，不能指向一个还没画的行）。

export const PROGRESSIVE_FIRST = 30
/** 每批最少补多少行；批量逐级放大（见 nextGrown），但单批不超过 PROGRESSIVE_MAX_STEP，免得最后一批又成了一大坨 */
export const PROGRESSIVE_STEP = 60
export const PROGRESSIVE_MAX_STEP = 240
/** 页面被节流（后台 / 遮挡）时 requestAnimationFrame 可能不来；用定时器兜底，最迟这么久也要补下一批 */
export const PROGRESSIVE_FALLBACK_MS = 60

export interface ProgressiveOpts {
  first?: number
  step?: number
  maxStep?: number
  /** 至少画到第几行（含），通常是键盘选中的下标 + 1 */
  ensure?: number
}

/** 已画的行数 grown 往后补一批：批量随已画的行数翻倍，下限 step、上限 maxStep，不超过 total */
export function nextGrown(grown: number, total: number, step = PROGRESSIVE_STEP, maxStep = PROGRESSIVE_MAX_STEP): number {
  const batch = Math.min(maxStep, Math.max(step, grown))
  return Math.min(total, grown + batch)
}

/** 这一次渲染实际画多少行 */
export function visibleCount(total: number, grown: number, ensure = 0): number {
  return Math.max(0, Math.min(total, Math.max(grown, ensure)))
}

/** 从首屏补到 total 要几批（单测 / 文档用） */
export function batchesToFinish(total: number, first = PROGRESSIVE_FIRST, step = PROGRESSIVE_STEP, maxStep = PROGRESSIVE_MAX_STEP): number {
  let n = 0
  for (let g = Math.min(total, first); g < total; g = nextGrown(g, total, step, maxStep)) n++
  return n
}

export function useProgressiveCount(total: number, resetKey: unknown, opts: ProgressiveOpts = {}): number {
  const first = opts.first ?? PROGRESSIVE_FIRST
  const step = opts.step ?? PROGRESSIVE_STEP
  const maxStep = opts.maxStep ?? PROGRESSIVE_MAX_STEP
  const [state, setState] = useState({ key: resetKey, grown: first })
  const sameKey = Object.is(state.key, resetKey)
  // key 变了：这一次渲染就按首屏算，不等 effect（否则会先用旧的 grown 画一帧全量）
  const grown = sameKey ? state.grown : first
  useEffect(() => {
    if (!sameKey) { setState({ key: resetKey, grown: first }); return }
    if (grown >= total) return
    let done = false
    const run = (): void => {
      if (done) return
      done = true
      cancelAnimationFrame(raf)
      clearTimeout(timer)
      setState((s) => (Object.is(s.key, resetKey) ? { key: resetKey, grown: nextGrown(s.grown, total, step, maxStep) } : s))
    }
    const raf = requestAnimationFrame(run)
    const timer = setTimeout(run, PROGRESSIVE_FALLBACK_MS)
    return () => { done = true; cancelAnimationFrame(raf); clearTimeout(timer) }
  }, [sameKey, resetKey, grown, total, first, step, maxStep])
  return visibleCount(total, grown, opts.ensure ?? 0)
}
