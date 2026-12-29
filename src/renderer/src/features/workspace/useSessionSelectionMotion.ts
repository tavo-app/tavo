import { useLayoutEffect, useRef } from 'react'
import { lastInput } from '../../ui/slideHighlight.ts'

interface Box { x: number; y: number; width: number; height: number }

function visible(r: Box, viewport: Box): boolean {
  return r.width > 0 && r.height > 0 && r.y >= viewport.y - 0.5 && r.y + r.height <= viewport.y + viewport.height + 0.5 &&
    r.x >= viewport.x - 0.5 && r.x + r.width <= viewport.x + viewport.width + 0.5
}

export function selectionMode(a: Box, b: Box, viewport: Box, known: boolean, reduced: boolean): 'snap' | 'fade' | 'move' {
  return !known || !visible(a, viewport) || !visible(b, viewport) ? 'snap' : reduced ? 'fade' : 'move'
}

/** The leading vertical edge gets ahead of the centre; the trailing edge catches up. */
export function sessionFrames(a: Box, b: Box): [Box, Box, Box] {
  const w = (a.width + b.width) / 2, h = (a.height + b.height) / 2
  const width = w * 0.85, height = Math.max(a.height, b.height) + Math.min(h * 0.42, Math.abs(a.y - b.y) / 4)
  return [a, { x: (a.x + b.x + w - width) / 2, y: (a.y + b.y + h - height) / 2, width, height }, b]
}

export function useSessionSelectionMotion(project: string, active: string | null, rows: readonly { tabId: string }[]) {
  const list = useRef<HTMLDivElement>(null)
  const marker = useRef<HTMLElement>(null)
  const previous = useRef<{ project: string; row: HTMLElement | null; rows: typeof rows } | null>(null)
  const flight = useRef<Animation | null>(null)
  useLayoutEffect(() => {
    const cancel = () => { flight.current?.cancel(); flight.current = null; list.current?.removeAttribute('data-selection-moving') }
    const onScroll = (event: Event) => {
      if (event.target === document || (event.target instanceof Element && event.target.contains(list.current))) cancel()
    }
    const pref = matchMedia('(prefers-reduced-motion: reduce)')
    window.addEventListener('resize', cancel)
    window.addEventListener('scroll', onScroll, true)
    pref.addEventListener('change', cancel)
    return () => {
      cancel()
      previous.current = null
      window.removeEventListener('resize', cancel)
      window.removeEventListener('scroll', onScroll, true)
      pref.removeEventListener('change', cancel)
    }
  }, [])
  useLayoutEffect(() => {
    const root = list.current, plate = marker.current
    if (!root || !plate || !CSS.supports('anchor-scope: --selected-session') || !CSS.supports('top: anchor(top)')) {
      previous.current = null
      return
    }
    const next = root.querySelector<HTMLElement>(':scope > .session-item.active[data-tab-id]')
    const prev = previous.current
    previous.current = { row: next, rows, project }
    if (next && next === prev?.row && next.hasAttribute('data-selection-anchor')) return
    const old = root.querySelector<HTMLElement>(':scope > [data-selection-anchor]')
    // Read the presentation rectangle BEFORE changing the CSS anchor or cancelling the old animation.
    const from = old && plate.getBoundingClientRect()
    const opacity = flight.current ? Number(getComputedStyle(plate).opacity) : 1
    flight.current?.cancel()
    flight.current = null
    root.removeAttribute('data-selection-moving')
    old?.removeAttribute('data-selection-anchor')
    if (!next) return
    next.setAttribute('data-selection-anchor', '')
    const view = root.closest('.project-list')
    if (!view || !old || !from) return
    const to = plate.getBoundingClientRect()
    const known = prev?.row === old && prev.project === project && prev.rows.some(r => r.tabId === active)
    const rect = view.getBoundingClientRect()
    const mode = selectionMode(from, to, rect, known && visible(old.getBoundingClientRect(), rect),
      matchMedia('(prefers-reduced-motion: reduce)').matches)
    if (mode === 'snap') return
    const fade = mode === 'fade'
    const frames: Keyframe[] = fade ? [{ opacity: opacity < 1 ? opacity : 0 }, { opacity: 1 }] :
      sessionFrames(from,to).map(r => ({ transform: `translate(${r.x-to.x}px,${r.y-to.y}px) scale(${r.width/to.width},${r.height/to.height})` }))
    root.setAttribute('data-selection-moving', '')
    const anim = plate.animate(frames, { duration: fade ? 150 : lastInput() === 'key' ? 160 : 270, easing: 'ease-in-out' })
    anim.id = 'session-selection'
    flight.current = anim
    anim.onfinish = () => { if (flight.current === anim) { flight.current = null; root.removeAttribute('data-selection-moving') } }
  }, [active, project, rows])
  return { list, marker }
}
