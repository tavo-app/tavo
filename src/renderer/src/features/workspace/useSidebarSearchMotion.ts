import { useCallback, useLayoutEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import { lastInput } from '../../ui/slideHighlight.ts'
import { DUR_MED_MS } from '../../ui/motion/durations.ts'

export interface SearchRect { x: number; y: number; width: number; height: number }
export interface SearchRow<T> { key: string; item: T; exiting: boolean }

export const searchIdentity = (project: string, history: string): string => JSON.stringify([project, history])
const valid = (r: SearchRect | null): r is SearchRect => !!r &&
  [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width > 0 && r.height > 0
const contained = (a: SearchRect, b: SearchRect): boolean => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 &&
  a.x + a.width <= b.x + b.width + 0.5 && a.y + a.height <= b.y + b.height + 0.5

export function searchTransform(from: SearchRect, to: SearchRect): { x: number; y: number; sx: number; sy: number } | null {
  return valid(from) && valid(to) ? { x: from.x - to.x, y: from.y - to.y, sx: from.width / to.width, sy: from.height / to.height } : null
}
export function searchMotionMode(from: SearchRect | null, to: SearchRect | null, viewport: SearchRect | null,
  known: boolean, reduced: boolean, targetViewport = viewport): 'snap' | 'fade' | 'move' {
  return !known || !valid(from) || !valid(to) || !valid(viewport) || !valid(targetViewport) || !contained(from, viewport) || !contained(to, targetViewport)
    ? 'snap' : reduced ? 'fade' : 'move'
}
export function mergeSearchRows<T>(previous: readonly SearchRow<T>[], next: readonly T[], key: (item: T) => string): SearchRow<T>[] {
  const live = next.map(item => ({ key: key(item), item, exiting: false }))
  const keys = new Set(live.map(row => row.key))
  return [...live, ...previous.filter(row => !keys.has(row.key)).map(row => ({ ...row, exiting: true }))]
}
export function retireSearchRow<T>(rows: SearchRow<T>[], key: string): SearchRow<T>[] {
  return rows.some(row => row.key === key && row.exiting) ? rows.filter(row => row.key !== key || !row.exiting) : rows
}
interface Sample { rect: SearchRect; opacity: number }
interface Capture {
  shell: SearchRect | null
  root: SearchRect | null
  content: number
  radius: string
  viewport: SearchRect | null
  flow: Map<HTMLElement, SearchRect>
  rows: Map<string, Sample>
}
const rect = (el: Element | null): SearchRect | null => {
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { x: r.x, y: r.y, width: r.width, height: r.height }
}
const transform = (from: SearchRect, to: SearchRect): string => {
  const k = searchTransform(from, to)!
  return `translate(${k.x}px,${k.y}px) scale(${k.sx},${k.sy})`
}
const clearPosition = (el: HTMLElement): void => {
  for (const p of ['position', 'left', 'top', 'width', 'height', 'margin']) el.style.removeProperty(p)
}

/** Local continuity only: one real input, one decorative frame, and keyed real result rows. */
export function useSidebarSearchMotion<T>(open: boolean, rows: readonly SearchRow<T>[],
  trigger: RefObject<HTMLButtonElement>, prepareRef: MutableRefObject<(() => void) | null>,
  retire: (key: string) => void, reset: () => void) {
  const root = useRef<HTMLDivElement>(null), field = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null), frame = useRef<HTMLElement>(null), results = useRef<HTMLDivElement>(null)
  const [holding, setHolding] = useState(false)
  const current = useRef({ open, retire, reset })
  current.current = { open, retire, reset }
  const pending = useRef<Capture | null>(null)
  const flights = useRef(new Map<Animation, { group: 'shell' | 'flow' | 'row'; holdClip: boolean }>())
  const capture = useCallback(() => {
    const host = trigger.current?.closest('.sidebar')
    const moving = root.current?.dataset.searchMoving === 'true'
    const origin = moving ? frame.current : current.current.open ? input.current : trigger.current
    pending.current = {
      shell: rect(origin), root: rect(root.current),
      content: input.current ? Number(getComputedStyle(input.current).opacity) : 0,
      radius: origin ? getComputedStyle(origin).borderRadius : '0px',
      viewport: rect(results.current),
      flow: new Map([...host?.children ?? []].filter((e): e is HTMLElement => e instanceof HTMLElement &&
        e !== root.current && !e.classList.contains('sidebar-top')).map(el => [el, rect(el)!])),
      rows: new Map([...results.current?.querySelectorAll<HTMLElement>('[data-search-key]') ?? []]
        .map(el => [el.dataset.searchKey!, { rect: rect(el)!, opacity: Number(getComputedStyle(el).opacity) }]))
    }
  }, [trigger])
  const clearRowClip = useCallback(() => {
    delete root.current?.dataset.searchRowsMoving
    for (const p of ['overflow', 'padding-right', 'clip-path', '--search-paint-height']) results.current?.style.removeProperty(p)
  }, [])
  const stop = useCallback((group?: 'shell' | 'flow' | 'row') => {
    for (const [a, owner] of flights.current) if (!group || owner.group === group) {
      a.cancel(); flights.current.delete(a)
    }
    if (!group || group === 'row') clearRowClip()
  }, [clearRowClip])
  const play = useCallback((el: HTMLElement, keys: Keyframe[], options: KeyframeAnimationOptions,
    group: 'shell' | 'flow' | 'row', done?: () => void): Animation => {
    const a = el.animate(keys, { fill: 'both', ...options })
    a.id = group === 'shell' && el === frame.current ? 'sidebar-search-shell' : 'sidebar-search-' + group
    flights.current.set(a, { group, holdClip: group === 'row' &&
      (el.dataset.searchExiting === 'true' || keys.some(k => k.transform !== undefined)) })
    a.onfinish = () => {
      if (!flights.current.has(a)) return // A cancelled flight no longer owns the current frame.
      flights.current.delete(a); a.cancel(); done?.()
      if (group === 'row' && ![...flights.current.values()].some(x => x.holdClip)) clearRowClip()
    }
    return a
  }, [clearRowClip])
  const settle = useCallback(() => {
    pending.current = null; stop()
    if (root.current) { clearPosition(root.current); delete root.current.dataset.searchMoving }
    for (const el of results.current?.querySelectorAll<HTMLElement>('[data-search-key]') ?? []) {
      clearPosition(el)
      if (el.dataset.searchExiting === 'true') current.current.retire(el.dataset.searchKey!)
    }
    if (!current.current.open) { setHolding(false); current.current.reset() }
  }, [stop])
  const flow = useCallback((before: Capture, duration: number, reduced: boolean) => {
    stop('flow')
    if (reduced) return
    for (const [el, from] of before.flow) {
      if (!el.isConnected) continue
      const to = rect(el)!
      if (Math.abs(from.y - to.y) > 0.5) play(el, [
        { transform: `translateY(${from.y - to.y}px)` }, { transform: 'none' }
      ], { duration, easing: 'ease-in-out' }, 'flow')
    }
  }, [play, stop])

  useLayoutEffect(() => {
    prepareRef.current = capture
    const pref = matchMedia('(prefers-reduced-motion: reduce)')
    const onScroll = (e: Event): void => {
      if (e.target === document || (e.target instanceof Element &&
        (e.target.contains(root.current) || e.target === results.current))) settle()
    }
    window.addEventListener('resize', settle)
    window.addEventListener('scroll', onScroll, true)
    pref.addEventListener('change', settle)
    return () => {
      if (prepareRef.current === capture) prepareRef.current = null
      stop(); pending.current = null
      window.removeEventListener('resize', settle)
      window.removeEventListener('scroll', onScroll, true)
      pref.removeEventListener('change', settle)
    }
  }, [capture, prepareRef, settle, stop])

  useLayoutEffect(() => {
    const el = root.current, plate = frame.current, control = input.current
    const before = pending.current; pending.current = null
    if (!el || !plate || !control) return
    stop('shell')
    delete el.dataset.searchMoving
    clearPosition(el)
    if (open) { setHolding(true); control.focus({ preventScroll: true }) }
    const host = trigger.current?.closest<HTMLElement>('.sidebar'), view = rect(host ?? null)
    const destination = open ? rect(control) : rect(trigger.current)
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const mode = searchMotionMode(before?.shell ?? null, destination, view, !!before, reduced)
    if (mode === 'snap' || !before || !view || !host || typeof plate.animate !== 'function') { settle(); return }
    if (!open && before.root) {
      // Remove from flow once, at the real old coordinate. Never animate a layout property.
      Object.assign(el.style, { position: 'absolute', left: `${before.root.x - view.x - host.clientLeft}px`,
        top: `${before.root.y - view.y - host.clientTop}px`, width: `${before.root.width}px`,
        height: `${before.root.height}px`, margin: '0px' })
    }
    const base = rect(control)!
    const cs = getComputedStyle(control)
    // Opaque backing only during travel: composite the original input fill over its own sidebar.
    Object.assign(plate.style, { backgroundColor: 'var(--bg)',
      backgroundImage: `linear-gradient(${cs.backgroundColor},${cs.backgroundColor})`,
      borderColor: cs.borderColor, borderWidth: cs.borderWidth, borderRadius: cs.borderRadius })
    el.dataset.searchMoving = 'true'
    const duration = mode === 'fade' ? 150 : lastInput() === 'key' ? 160 : DUR_MED_MS
    const ease = getComputedStyle(el).getPropertyValue('--ease-out').trim() || 'cubic-bezier(.32,.72,0,1)'
    const content: Keyframe[] = open ? [
      { opacity: before.content }, { opacity: before.content, offset: 0.5 }, { opacity: 1 }
    ] : [{ opacity: before.content }, { opacity: 0, offset: 0.3 }, { opacity: 0 }]
    play(control, content, { duration, easing: 'linear' }, 'shell')
    if (results.current) play(results.current, content, { duration, easing: 'linear' }, 'shell')
    flow(before, duration, reduced)
    const keys: Keyframe[] = mode === 'fade' ? [{ opacity: open ? 0 : 1 }, { opacity: open ? 1 : 0 }] : [
      { transform: transform(before.shell!, base), borderRadius: before.radius },
      { transform: transform(destination!, base), borderRadius: open ? cs.borderRadius : getComputedStyle(trigger.current!).borderRadius }
    ]
    play(plate, keys, { duration, easing: ease }, 'shell', () => {
      delete el.dataset.searchMoving
      if (!current.current.open) settle()
    })
  }, [open, trigger, flow, play, settle, stop])

  useLayoutEffect(() => {
    const before = pending.current; pending.current = null
    const list = results.current
    if (!before || !list || !open || typeof list.animate !== 'function') return
    stop('row')
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const elements = [...list.querySelectorAll<HTMLElement>('[data-search-key]')]
    for (const el of elements) {
      clearPosition(el)
      const old = before.rows.get(el.dataset.searchKey!)
      // Fixed to its sampled viewport coordinate for the short exit: absolute children would
      // still inflate scrollHeight and leave the WRONG scrollbar in the measured final layout.
      if (el.dataset.searchExiting === 'true' && old) Object.assign(el.style, { position: 'fixed',
        left: `${old.rect.x}px`, top: `${old.rect.y}px`,
        width: `${old.rect.width}px`, height: `${old.rect.height}px` })
    }
    const viewport = rect(list)!
    // Keep the OLD visible paint area while the flow takes its final size. No height animation,
    // copied row, or changing scrollbar width at handoff. Scrolled lists retain native clipping.
    if (!list.scrollTop && before.viewport) {
      const gutter = list.offsetWidth - list.clientWidth
      Object.assign(list.style, { overflow: 'visible', paddingRight: `${gutter}px`,
        clipPath: `inset(0px 0px ${Math.min(0, viewport.height - before.viewport.height)}px 0px)` })
      list.style.setProperty('--search-paint-height', `${Math.max(viewport.height, before.viewport.height)}px`)
      root.current!.dataset.searchRowsMoving = 'true'
    }
    let entering = 0
    for (const el of elements) {
      const key = el.dataset.searchKey!, old = before.rows.get(key), to = rect(el)!
      if (el.dataset.searchExiting === 'true') {
        if (!old || !before.viewport || !contained(old.rect, before.viewport)) { current.current.retire(key); continue }
        play(el, [{ opacity: old.opacity }, { opacity: 0 }], { duration: reduced ? 150 : 45 }, 'row', () => current.current.retire(key))
      } else if (old) {
        const mode = searchMotionMode(old.rect, to, before.viewport, true, reduced, viewport)
        if (mode === 'snap') {
          // A match outside the OLD viewport is visually new, not a visible source to fly from.
          if (contained(to, viewport)) play(el, [{ opacity: 0 }, { opacity: 1 }],
            { duration: reduced ? 150 : 75, delay: reduced ? 0 : 75 + entering++ * 25 }, 'row')
          continue
        }
        const keys: Keyframe[] = mode === 'fade' ? [{ opacity: old.opacity }, { opacity: 1 }] : [
          { transform: transform(old.rect, to), opacity: old.opacity },
          { transform: 'none', opacity: 1 }
        ]
        play(el, keys, { duration: 150, easing: 'ease-in-out' }, 'row')
      } else {
        play(el, [{ opacity: 0 }, { opacity: 1 }], { duration: reduced ? 150 : 75, delay: reduced ? 0 : 75 + entering++ * 25 }, 'row')
      }
    }
    if (![...flights.current.values()].some(x => x.holdClip)) clearRowClip()
    flow(before, 150, reduced)
  }, [rows, open, flow, play, stop, clearRowClip])
  return { present: open || holding, root, field, input, frame, results, capture }
}
