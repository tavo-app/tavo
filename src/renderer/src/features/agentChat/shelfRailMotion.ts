// The shared list owns pointer/keyboard aim. This rail only adds acknowledgements for explicit activation.
import { useCallback, useLayoutEffect, useRef, type MouseEvent, type PointerEvent, type RefObject } from 'react'
import type { ShelfGroup, ShelfView } from '../../../../shared/conversationShelf'
import { lastInput, slideTo } from '../../ui/slideHighlight'
import { railPlateFrom, railPlateIndex, syncRailPlate } from './shelfRailPlate.ts'

type Action = ShelfGroup | 'more'
type Intent = { target: Action; dots?: string; arrow?: string }

export function useShelfRailMotion(shown: boolean, expanded: boolean, view: ShelfView | null) {
  const nav = useRef<HTMLElement>(null),
    pending = useRef<Intent | null>(null),
    // 这次是用户在窄轨上点的哪一组（自动换组传 arm(null)）：只给选中底板判「滑不滑」，底板的 layout effect 读完就清
    picked = useRef<Action | null>(null)
  const arm = useCallback((target: Action | null) => {
    picked.current = target
    pending.current = null
    if (!target) return
    const row = nav.current?.querySelector('button[data-rail-key="' + target + '"]')
    if (!row || (target !== 'more' && row.getAttribute('aria-pressed') === 'true')) return
    const intent: Intent = { target }
    if (target === 'more') {
      // Sample the visible mix before React changes the state, including a reversal mid-fade.
      const opacity = (selector: string) => getComputedStyle(row.querySelector(selector)!).opacity
      intent.dots = opacity('.cs-more-dots')
      intent.arrow = opacity('.cs-more-arrow')
    }
    pending.current = intent
  }, [])
  useLayoutEffect(() => {
    const intent = pending.current,
      list = nav.current
    pending.current = null
    if (!list) return
    if (!shown || list.querySelector('[aria-hidden="true"] button[data-hl]')) slideTo(list, null)
    if (!intent || !shown) return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (media.matches) return
    const { target } = intent
    const row = list.querySelector<HTMLButtonElement>('button[data-rail-key="' + target + '"]')
    // JSX visibility is committed now; the parent's layout effect sets DOM inert just after this hook.
    if (!row || row.closest('[aria-hidden="true"]')) return
    const style = getComputedStyle(row)
    const ms = (token: string) => {
      const t = style.getPropertyValue(token).trim()
      return parseFloat(t) * (t.endsWith('ms') ? 1 : 1000)
    }
    const easing = style.getPropertyValue('--ease-out').trim()
    const active: Animation[] = []
    const play = (el: Element | null, id: string, frames: Keyframe[], duration = ms('--dur-med')) => {
      if (el && duration > 0) active.push(el.animate(frames, { id: 'shelf-rail-' + id, duration, easing }))
    }
    if (target === 'more') {
      const to = expanded ? 0 : 1
      play(
        row.querySelector('.cs-more-dots'),
        'dots',
        [{ opacity: intent.dots }, { opacity: to }],
        ms('--dur-fast')
      )
      play(
        row.querySelector('.cs-more-arrow'),
        'arrow',
        [{ opacity: intent.arrow }, { opacity: 1 - to }],
        ms('--dur-fast')
      )
    }
    // 「更多」confirms when it expands (Task 5: it opens no view of its own); a group when its panel is the one shown
    if (target === 'more' ? expanded : target === view) {
      play(row.querySelector('.cs-rail-glyph'), 'confirm', [
        { transform: 'scale(var(--press-sm))' },
        { transform: 'scale(1)' }
      ])
      if (target === 'assets' || target === 'plugins') {
        const part = target === 'assets' ? 'lid' : 'pins'
        play(row.querySelector('[data-rail-part="' + part + '"]'), part, [
          {
            transform: target === 'assets' ? 'translateY(2px)' : 'translateY(-2px)'
          },
          { transform: 'none' }
        ])
      }
      if (target === 'crew')
        for (const link of row.querySelectorAll('.cs-sk-link')) {
          play(link, 'links', [{ opacity: 0.3 }, { opacity: 1 }])
        }
    }
    if (!active.length) return
    const cancel = () => {
      for (const a of active) a.cancel()
    }
    media.addEventListener('change', cancel)
    void Promise.allSettled(active.map((a) => a.finished)).then(() =>
      media.removeEventListener('change', cancel)
    )
    return () => {
      media.removeEventListener('change', cancel)
      cancel()
    }
  }, [shown, expanded, view])
  useLayoutEffect(() => {
    const list = nav.current
    return () => {
      if (list) slideTo(list, null)
    }
  }, [])
  // 选中底板（shelfRailPlate.ts）：开着哪一组，底板就在哪个钮底下；位置由 CSS 按「第几个钮」算，这里不量。
  // 只有用户在窄轨上换组（arm 记下的 picked）才在两钮之间滑；自动换组（看板返回、插件提醒点名…）直接到位
  const plateAt = useRef<number | null>(null)
  useLayoutEffect(() => {
    const list = nav.current,
      next = shown ? railPlateIndex(view) : null,
      byUser = picked.current === view
    picked.current = null
    if (list) plateAt.current = syncRailPlate(list, railPlateFrom(plateAt.current, next, byUser), next)
  }, [shown, view])
  return { nav, arm }
}

// Keep native navigation semantics; do not drag focus out of an editor, panel or another conversation.
export function followRailPointer(e: MouseEvent<HTMLElement>): void {
  const list = e.currentTarget
  if (lastInput() !== 'pointer' || list.hasAttribute('data-touch') || !list.contains(document.activeElement))
    return
  const row =
    e.target instanceof Element ? e.target.closest<HTMLButtonElement>('button[data-hl="pointer"]') : null
  if (row && row !== document.activeElement && !row.closest('[inert]')) row.focus({ preventScroll: true })
}
export function railPointerKind(e: PointerEvent<HTMLElement>): void {
  e.currentTarget.toggleAttribute('data-touch', e.pointerType === 'touch')
}

/**
 * Ring ↔ capsule (conversationShelf.css `[data-long]`) changes the progress number one type step. Layout takes the new
 * size at once (SmoothWidth measures it and slides the width); the number is scaled from the old size back to 1, so the
 * type eases instead of jumping — a transform, like every state-transition piece (15a「状态过渡小件」). Not on first
 * render or when the ring reappears, not when the chat size tier changes (all chat type jumps with it), not under
 * reduced motion.
 */
export function useMeterTypeFlip(meter: RefObject<HTMLElement | null>, long: boolean | null, tier: string): void {
  const memo = useRef<{ long: boolean | null; tier: string; size: number }>({ long: null, tier, size: 0 })
  useLayoutEffect(() => {
    const num = meter.current?.querySelector<HTMLElement>('.cs-plan-num') ?? null,
      style = num ? getComputedStyle(num) : null,
      size = style ? parseFloat(style.fontSize) : 0,
      prev = memo.current,
      from = prev.size
    memo.current = { long, tier, size }
    if (prev.long === null || prev.long === long || prev.tier !== tier) return
    if (!num || !style || !from || !size || from === size) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const t = style.getPropertyValue('--dur-med').trim(),
      duration = parseFloat(t) * (t.endsWith('ms') ? 1 : 1000)
    if (duration > 0)
      num.animate([{ transform: `scale(${from / size})` }, { transform: 'none' }], {
        id: 'shelf-meter-type',
        duration,
        easing: style.getPropertyValue('--ease-out').trim()
      })
  }, [meter, long, tier])
}
