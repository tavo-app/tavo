import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { activeQuestion, allowOutsideRail, drawerOwnsRail, insideRailInset, layoutScale, questionEntries, railPlacement, QUESTION_SCROLL_INSET, QuestionTopMeasure } from './questionIndex'
import type { Turn } from './reduce'
import { useCanvasWheelPassthrough } from '../canvas/wheelPassthrough'
import './questionNavigator.css'
import { PopExit } from '../../ui/PopExit'
import { usePopOrigin } from '../../ui/popOrigin.ts'

export function QuestionNavigator({ turns, scrollRef, leafId, onNavigate, ensureRendered }: {
  turns: Turn[]; scrollRef: RefObject<HTMLDivElement>; leafId?: string; onNavigate: () => void
  /** 长对话只渲染一个窗口（MessageList 的 CHAT_WINDOW_TURNS）：要跳的提问在窗口之外时，先让它把窗口拉到该轮 */
  ensureRendered?: (turnIndex: number) => void
}): JSX.Element | null {
  const t = useT()
  // The reducer mutates turns in place. Recompute on every render, never memo by its reference.
  const entries = questionEntries(turns)
  const entriesRef = useRef(entries)
  entriesRef.current = entries
  const [active, setActive] = useState(0)
  const [hover, setHover] = useState<number | null>(null)
  const [placement, setPlacement] = useState<(NonNullable<ReturnType<typeof railPlacement>> & { zIndex: number }) | null>(null)
  const railRef = useRef<HTMLElement>(null)
  const previewRef = useRef<HTMLButtonElement>(null)
  usePopOrigin(previewRef, hover !== null)
  const [previewTop, setPreviewTop] = useState(0)
  // 刻度条挂在 body 上，滚轮传不到画板：横着滑到选中的对话，指针先碰到的就是它，画板当场停住（2026-12-21）。画板停着时照旧不管它的滚轮
  const onCanvas = useStore((s) => s.viewMode === 'canvas')
  useCanvasWheelPassthrough(railRef, onCanvas && !!placement && entries.length > 0, () => true)
  const ticksRef = useRef<HTMLDivElement>(null)
  const [canScrollUp, setCanScrollUp] = useState(false)
  // Keep the current question visible, but do not fight manual rail scrolling.
  useEffect(() => {
    const ticks = ticksRef.current
    if (!ticks) return
    const button = ticks.children[active] as HTMLElement | undefined
    if (button) {
      const top = button.offsetTop - ticks.offsetTop
      if (top < ticks.scrollTop) ticks.scrollTop = top
      else if (top + button.offsetHeight > ticks.scrollTop + ticks.clientHeight)
        ticks.scrollTop = top + button.offsetHeight - ticks.clientHeight
    }
    setCanScrollUp(ticks.scrollTop > 1)
  }, [active, entries.length, placement?.height])

  useEffect(() => {
    const root = scrollRef.current
    if (!root || !entries.length) return
    let raf = 0
    let last = ''
    const topMeasure = new QuestionTopMeasure()
    const clearRail = (): void => {
      if (root.dataset.questionRail || root.style.getPropertyValue('--ac-question-rail-inset')) topMeasure.invalidate()
      delete root.dataset.questionRail
      root.style.removeProperty('--ac-question-rail-inset')
    }
    const measure = (): void => {
      raf = 0
      const pane = root.closest<HTMLElement>('.pane')
      const drawer = document.querySelector<HTMLElement>('.canvas-drawer')
      const r = root.getBoundingClientRect()
      const layerEl = pane?.closest<HTMLElement>('.pane-layer')
      const layer = layerEl?.getBoundingClientRect()
      // 镜头滑行（canvas/cameraGlide.ts）把 FLIP 动画挂在 .pane-layer 上，不在 pane 上：只看 pane 自己的动画会在滑行中途停止采样，
      // 导航条就停在滑行起点那一帧的位置（用户跳到另一个对话后，刻度压在正文中间）。pane、画布抽屉、活内容层三处任一在动就继续逐帧测
      const animating = (): boolean => [pane, drawer, layerEl].some(el => el?.getAnimations().some(animation => animation.playState === 'running'))
      const clipped = { left: Math.max(r.left, layer?.left ?? 0), right: Math.min(r.right, layer?.right ?? innerWidth), top: Math.max(r.top, layer?.top ?? 0), bottom: Math.min(r.bottom, layer?.bottom ?? innerHeight) }
      // PaneView owns selection: .sel in canvas, .active in split mode.
      if (!pane || !pane.matches('.sel, .active') || getComputedStyle(pane).display === 'none' || clipped.right - clipped.left < 80 || clipped.bottom - clipped.top < 100) {
        if (last !== 'hidden') { last = 'hidden'; setPlacement(null); setHover(null) }
        clearRail()
        if (pane && getComputedStyle(pane).display !== 'none' && animating()) raf = requestAnimationFrame(measure)
        return
      }
      const paneRect = pane.getBoundingClientRect()
      // The rail belongs to this chat module: 26px rail + 12px screen-space gap.
      // A frame can contain independently positioned modules; its bounds are not an anchor.
      const left = paneRect.left
      const isMax = getComputedStyle(pane).zIndex === '200'
      const isCanvas = layerEl?.classList.contains('canvas-mode') ?? false
      let outside = allowOutsideRail(isMax, isCanvas, left, layer?.left ?? 0)
      const candidate = railPlacement({ ...clipped, left }, innerWidth, innerHeight, outside, isCanvas)
      if (candidate?.outside) {
        const hit = document.elementsFromPoint(candidate.left + 12, candidate.top + candidate.height / 2).find(el => !railRef.current?.contains(el))
        if (hit?.closest('.pane, .canvas-drawer, .sidebar, .ac-question-nav')) outside = false
      }
      let next = railPlacement({ ...clipped, left: outside ? left : clipped.left }, innerWidth, innerHeight, outside, isCanvas)
      // An open resource drawer can cover both the outside and inside positions.
      // Let the drawer own that region instead of putting chat ticks over its files.
      if (next && drawer && drawerOwnsRail(next, drawer.getBoundingClientRect(), drawer.classList.contains('open'))) { next = null; setHover(null) }
      // Resource drawers are at 45. Only a maximized pane (200), which hides
      // those drawers, needs the raised rail. Normal canvas/split stays below them.
      const positioned = next && { ...next, zIndex: isMax ? 220 : 40 }
      const signature = JSON.stringify(positioned)
      if (signature !== last) { last = signature; setPlacement(positioned) }
      const scale = layoutScale(r.width, root.offsetWidth)
      if (next) {
        const mode = next.outside ? 'outside' : 'inside'
        // Stabilize subpixel translation noise so a pure pan keeps anchor caches.
        const inset = next.outside ? '' : insideRailInset(r.left, next.left, scale).toFixed(3) + 'px'
        // Changing the reading width also reflows question anchors, even if the
        // scroller's border box and scrollTop have not changed.
        if (root.dataset.questionRail !== mode || root.style.getPropertyValue('--ac-question-rail-inset') !== inset) {
          topMeasure.invalidate()
          root.dataset.questionRail = mode
          if (inset) root.style.setProperty('--ac-question-rail-inset', inset)
          else root.style.removeProperty('--ac-question-rail-inset')
        }
      } else clearRail()
      if (topMeasure.needsRead(scale, root.scrollTop)) {
        const els = Array.from(root.querySelectorAll<HTMLElement>('[data-question-index]'))
        const tops = els.map(el => (el.getBoundingClientRect().top - r.top) / scale + root.scrollTop)
        // 窗口化之后渲染出来的提问只是 entries 的后半段：按第一条渲染出来的提问换算偏移，当前第几问才对得上
        const first = els.length ? Number(els[0].dataset.questionIndex) : -1
        const base = Math.max(0, entriesRef.current.findIndex(e => e.turnIndex === first))
        setActive(root.scrollHeight - root.scrollTop - root.clientHeight <= 24 ? entriesRef.current.length - 1 : base + activeQuestion(tops, root.scrollTop))
      }
      // PaneView uses a short FLIP transform on maximize/restore. Layout observers see
      // its final box only; sample the animation until its last frame, then go idle.
      if (animating()) raf = requestAnimationFrame(measure)
    }
    // Invalidate on real geometry/content changes, never poll retained chat panes at idle.
    const schedule = (): void => { if (!raf) raf = requestAnimationFrame(measure) }
    const pane = root.closest<HTMLElement>('.pane')
    // Only the selected/active pane shows a rail, so only it carries the heavy observers below.
    // 2026-10-18: a long-running canvas had 48 retained chats each re-measuring synchronously on
    // every pan frame (ancestor style observer + flushSync), +55–78ms per frame. Unselected panes
    // now just watch their own class and arm when PaneView selects them.
    const arm = (): (() => void) => {
      const resize = new ResizeObserver(() => { topMeasure.invalidate(); schedule() })
      resize.observe(root)
      const mutations = new MutationObserver(() => { topMeasure.invalidate(); schedule() })
      mutations.observe(root, { subtree: true, childList: true, characterData: true })
      // Store notifications happen before React commits pane geometry. Waiting for
      // another RAF after that leaves the body portal one/two frames behind a pan.
      // Observe the committed anchor chain and update before the browser paints.
      const geometry = new MutationObserver(() => {
        cancelAnimationFrame(raf)
        flushSync(measure)
      })
      for (let anchor: HTMLElement | null = pane; anchor && anchor !== document.body; anchor = anchor.parentElement) {
        geometry.observe(anchor, { attributes: true, attributeFilter: ['style', 'class'] })
      }
      const unsubscribe = useStore.subscribe(schedule)
      topMeasure.invalidate()
      measure()
      window.addEventListener('resize', schedule)
      const onScroll = (): void => { topMeasure.invalidate(); schedule() }
      // Intrinsic media dimensions can shift later questions without a DOM mutation
      // or a resize of the fixed-height message scroller. `load` needs capture here.
      const onContentLoad = (): void => { topMeasure.invalidate(); schedule() }
      document.addEventListener('scroll', onScroll, true)
      root.addEventListener('load', onContentLoad, true)
      document.fonts?.addEventListener('loadingdone', onContentLoad)
      return () => { cancelAnimationFrame(raf); raf = 0; resize.disconnect(); mutations.disconnect(); geometry.disconnect(); unsubscribe(); window.removeEventListener('resize', schedule); document.removeEventListener('scroll', onScroll, true); root.removeEventListener('load', onContentLoad, true); document.fonts?.removeEventListener('loadingdone', onContentLoad) }
    }
    const hide = (): void => {
      if (last !== 'hidden') { last = 'hidden'; setPlacement(null); setHover(null) }
      clearRail()
    }
    let disarm: (() => void) | null = null
    const sync = (): void => {
      if (pane?.matches('.sel, .active')) { if (!disarm) disarm = arm() }
      else { if (disarm) { disarm(); disarm = null }; hide() }
    }
    const selection = new MutationObserver(sync)
    if (pane) selection.observe(pane, { attributes: true, attributeFilter: ['class'] })
    sync()
    return () => { selection.disconnect(); disarm?.(); cancelAnimationFrame(raf); clearRail() }
  }, [scrollRef, leafId, entries.length])

  const jump = (index: number): void => {
    const root = scrollRef.current
    const entry = entriesRef.current[index]
    const find = (): HTMLElement | null | undefined => root?.querySelector<HTMLElement>('[data-question-index="' + entry?.turnIndex + '"]')
    let target = find()
    // 窗口外的提问：先展开再跳，且**瞬间到位、不做平滑滚动**——展开是往滚动区上方插内容，Chrome 的滚动锚定会把 scrollTop 往下调以保住当前画面，
    // 随之而来的滚动事件会让「贴底跟随」重新开启，再被贴回底部（实测：点最早一问反而回到了底部）；而且从底部平滑滚几万像素本来就没意义
    let expanded = false
    if (!target && entry) {
      ensureRendered?.(entry.turnIndex)
      target = find()
      expanded = !!target
    }
    if (!root || !target) return
    onNavigate()
    const r = root.getBoundingClientRect()
    const scale = layoutScale(r.width, root.offsetWidth)
    root.scrollTo({ top: root.scrollTop + (target.getBoundingClientRect().top - r.top) / scale - QUESTION_SCROLL_INSET, behavior: expanded || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    setActive(index)
    setHover(null)
  }
  if (!placement || !entries.length) return null
  const preview = hover === null ? null : entries[hover]
  const previewWidth = Math.min(320, innerWidth - placement.left - 48)
  return createPortal(<PopExit><nav ref={railRef} className={'ac-question-nav' + (placement.outside ? ' outside' : ' inside')}
    data-leaf={leafId} aria-label={t('chat.nav.railAria')}
    style={{ left: placement.left, top: placement.top, height: placement.height, zIndex: placement.zIndex }}
    onMouseLeave={() => setHover(null)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setHover(null) }}>
    <div ref={ticksRef} className={"ac-question-ticks" + (canScrollUp ? " has-history" : "")} onScroll={e => setCanScrollUp(e.currentTarget.scrollTop > 1)}>
      {entries.map((entry, index) => <button key={entry.turnIndex} type="button" aria-label={t('chat.nav.jumpAria', { n: index + 1, title: entry.title })}
        aria-current={active === index ? 'location' : undefined}
        onFocus={e => { setHover(index); setPreviewTop(e.currentTarget.getBoundingClientRect().top) }}
        onMouseEnter={e => { setHover(index); setPreviewTop(e.currentTarget.getBoundingClientRect().top) }}
        onClick={() => jump(index)}><span /></button>)}
    </div>
    {preview && <button type="button" ref={previewRef} className="ac-question-preview" data-pop onClick={() => jump(hover!)}
      style={{ left: placement.left + 24, top: Math.max(12, Math.min(innerHeight - 190, previewTop - 26)), width: previewWidth }}>
      <strong>{preview.title}</strong><span>{preview.preview || t('chat.nav.noReply')}</span>
    </button>}
  </nav></PopExit>, document.body)
}
