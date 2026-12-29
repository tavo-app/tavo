// 流式回复里新到的字淡入：DOM 与接入那一半（背景和纯逻辑在 streamFade.ts）。
//
// 只给正在流式的那一轮助手正文（MessageTurn 传 active）。每次正文被整段重写（或者芯片表变了重包）之后、绘制之前：
//   ① 清掉上一轮留下的包裹（DOM 没被重写时它们还在；清理函数也做这件事，让芯片重包时看到的是没拆过的文本节点）
//   ② planFade 算出这次要包的几段：老批次按内容找回、新到的字成为新批次
//   ③ 从正文末尾往前走文本节点，只走到最早那段的起点（新字都在末尾，长回答不必整篇走），按 planWraps 包进 span.ac-fresh，
//      写负的 animation-delay 接着上一次的进度播
// 最后一段淡完后拆掉包裹、并回文本节点，DOM 回到和没淡入时一样。
//
// 什么时候不开新的淡入（已经在淡的照样播完，新字直接显示）：系统「减弱动态效果」；应急开关 localStorage['eas.streamFade']='0'；
// 窗口隐藏或没焦点（后台暂停中）；画布上缩小看全局、又没选中这个对话（chatFlushMs 不是全速 —— 那时字小、刷新也放慢了，
// 而动画每跳一帧都要让整页走一遍生命周期，见 03b「画布再优化」最后一条）。屏外的对话由调用方挡掉（PaneHiddenContext）。
import { useEffect, useRef, type RefObject } from 'react'
import { useBeforePaint } from './useBeforePaint.ts'
import { clearFade, FRESH, planFade, planWraps, parseDurationMs, type FadeRange, type FadeState, type TextSpan } from './streamFade.ts'
import { chatFlushMs, FULL_RATE_MS } from './chatRate.ts'

/** 组件第一次见到正文时，多长以内算「这一轮刚到的第一块」（淡入）；更长说明是流式到一半才挂载（比如切回这个对话），已有的字不淡 */
const FIRST_CHUNK_MAX = 160
/** 读不到 --dur-med 时的兜底（和 base.css 里的值一致） */
const FALLBACK_MS = 240
/** 拆包裹比动画结束晚一点，别在最后一帧之前拆 */
const SETTLE_SLACK_MS = 40

/** 淡入时长取设计令牌 --dur-med。第一次开新淡入时读一次就记住：减弱动态效果下令牌会变成 0.01s，那时根本不开淡入、也不会来读 */
let fadeMsCache = 0
function fadeMs(): number {
  if (!fadeMsCache) fadeMsCache = parseDurationMs(getComputedStyle(document.documentElement).getPropertyValue('--dur-med'), FALLBACK_MS)
  return fadeMsCache
}

function canStartFade(el: HTMLElement): boolean {
  try {
    if (localStorage.getItem('eas.streamFade') === '0') return false
  } catch { /* 读不到 localStorage 就当没关 */ }
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false
  // 窗口隐藏或没焦点（ui/motion/useBackgroundVisuals.ts 给 <html> 挂的 data-visual-paused）：全应用的装饰动画都停了省电，
  // 这时开淡入，它就成了唯一每帧都在跑的动画、让整页每帧走一遍生命周期（前台时忙碌胶囊的跳动点等本来就每帧在跑，淡入只多几个 span）。
  // 字直接显示；已经在淡的声明了 --anim-when-paused: running，照常播完，不会停在透明帧
  if (document.documentElement.hasAttribute('data-visual-paused')) return false
  return chatFlushMs(el) <= FULL_RATE_MS
}

/** 从正文末尾往前收集文本节点，收到覆盖 from 为止；芯片里的文本节点记下所属芯片（整颗淡入，不拆字） */
function tailTextNodes(root: HTMLElement, total: number, from: number): { nodes: Text[]; spans: TextSpan[]; atoms: HTMLElement[] } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  const spans: TextSpan[] = []
  const atoms: HTMLElement[] = []
  let end = total
  for (let n = walker.lastChild() as Text | null; n && end > from; n = walker.previousNode() as Text | null) {
    let chip: HTMLElement | null = null
    for (let p = n.parentElement; p && p !== root; p = p.parentElement) {
      if (p.dataset.pluginChip !== undefined) { chip = p; break }
    }
    let atom = -1
    if (chip) {
      atom = atoms.indexOf(chip)
      if (atom < 0) { atom = atoms.length; atoms.push(chip) }
    }
    const len = n.data.length
    nodes.unshift(n)
    spans.unshift({ start: end - len, len, blank: !/\S/.test(n.data), atom })
    end -= len
  }
  return { nodes, spans, atoms }
}

const delayOf = (age: number): string => `${-Math.round(age)}ms`

function applyFade(root: HTMLElement, total: number, ranges: readonly FadeRange[]): void {
  if (!ranges.length) return
  const { nodes, spans, atoms } = tailTextNodes(root, total, Math.min(...ranges.map((r) => r.s)))
  const plan = planWraps(spans, ranges)
  // planWraps 已经按「节点从后往前、同一节点偏移从大到小」排好：先拆后面的，前面的偏移不失效
  for (const w of plan.wraps) {
    let t = nodes[w.node]
    if (w.a > 0) t = t.splitText(w.a)
    if (w.b - w.a < t.data.length) t.splitText(w.b - w.a)
    const span = document.createElement('span')
    span.className = FRESH
    span.style.animationDelay = delayOf(w.age)
    t.parentNode?.insertBefore(span, t)
    span.appendChild(t)
  }
  for (const a of plan.atoms) {
    atoms[a.atom].classList.add(FRESH)
    atoms[a.atom].style.animationDelay = delayOf(a.age)
  }
}

/** 用户正在这段正文里选字：别动 DOM（拆包裹会把选区拆没），包裹留着——已经播完，看着和没包一样，下次重写自然清掉 */
function selecting(root: HTMLElement): boolean {
  const sel = window.getSelection()
  return !!sel && !sel.isCollapsed && sel.rangeCount > 0 && root.contains(sel.getRangeAt(0).commonAncestorContainer)
}

/**
 * @param ref    助手正文那个 div（dangerouslySetInnerHTML 的容器）
 * @param text   正文原文：变了就说明 DOM 刚被整段重写
 * @param active 这一轮正在流式（只有它开新的淡入）
 * @param redo   芯片 hook 的依赖（插件表）：芯片重包时这里要先清掉包裹、包完再接着淡。长度必须固定
 */
export function useStreamFade(ref: RefObject<HTMLElement>, text: string, active: boolean, redo: readonly unknown[]): void {
  const box = useRef<{ state: FadeState; seen: boolean; timer: ReturnType<typeof setTimeout> | undefined }>({
    state: { prevText: '', batches: [] }, seen: false, timer: undefined
  })

  useBeforePaint(() => {
    const el = ref.current
    if (!el) return
    const b = box.current
    clearFade(el)
    const full = el.textContent ?? ''
    if (!b.seen) {
      b.seen = true
      if (!(active && full.length <= FIRST_CHUNK_MAX)) b.state = { prevText: full, batches: [] }
    }
    const allowNew = active && canStartFade(el)
    if (!allowNew && !b.state.batches.length) {
      b.state = { prevText: full, batches: [] }
      return
    }
    const ms = fadeMs()
    const plan = planFade(b.state, full, performance.now(), ms, allowNew)
    b.state = plan.state
    applyFade(el, full.length, plan.ranges)
    clearTimeout(b.timer)
    if (plan.ranges.length) {
      const left = Math.max(...plan.ranges.map((r) => ms - r.age))
      b.timer = setTimeout(() => {
        b.state = { prevText: b.state.prevText, batches: [] }
        if (!selecting(el)) clearFade(el)
      }, left + SETTLE_SLACK_MS)
    }
    return () => { clearFade(el) }
  }, [ref, text, active, ...redo])

  useEffect(() => () => clearTimeout(box.current.timer), [])
}
