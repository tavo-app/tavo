// A single host pointer gesture. The ghost is only an existing thumbnail or SVG; no guest, decoder or canvas state is cloned.
type Point = { x: number; y: number }
type Rect = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>
export interface DropTarget<T> {
  el: HTMLElement
  value: T
  key: string
}
export interface DropEffects {
  target: HTMLElement
  fresh: boolean
}
type Callbacks<T> = {
  hit: (p: Point) => DropTarget<T> | null
  hover: (t: DropTarget<T> | null) => void
  drop: (t: T, active: () => boolean) => Promise<DropEffects | null>
  cancel: () => void
}
const reduced = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches
function time(prop: string, fallback: number): number {
  const s = getComputedStyle(document.documentElement).getPropertyValue(prop).trim()
  const v = parseFloat(s) * (s.endsWith('ms') ? 1 : 1000)
  return v > 0 && Number.isFinite(v) ? v : fallback
}
const curve = (): string =>
  getComputedStyle(document.documentElement).getPropertyValue('--ease-out').trim() || 'ease-out'
let activeStop: (() => void) | null = null
export function beginAssetTransfer<T>(ev: PointerEvent, source: HTMLElement, cb: Callbacks<T>): () => void {
  if (!ev.isPrimary || ev.button !== 0) return () => {}
  activeStop?.()
  const pid = ev.pointerId,
    start = { x: ev.clientX, y: ev.clientY }
  let point = start
  let raised = false,
    submitted = false,
    closed = false,
    frame = 0,
    hit: DropTarget<T> | null = null,
    ghost: HTMLDivElement | null = null,
    art: HTMLDivElement | null = null,
    lift: Animation | null = null
  let scale = 1,
    base = { left: 0, top: 0 },
    screenChip = 24,
    flight: Animation | null = null,
    birth: Animation | null = null,
    ownedClass = false
  const listeners = new AbortController(),
    opts = { capture: true, signal: listeners.signal },
    capture = source
  const draw = () => {
    frame = 0
    if (!raised || submitted || !ghost) return
    ghost.style.transform =
      'translate3d(' +
      (point.x + 9 - base.left) / scale +
      'px,' +
      (point.y + 10 - base.top) / scale +
      'px,0)'
    const t = cb.hit(point)
    if (t?.key !== hit?.key) {
      hit?.el.classList.remove('asset-shelf-targeted')
      t?.el.classList.add('asset-shelf-targeted')
      cb.hover(t)
    }
    hit = t
  }
  function unmask() {
    hit?.el.classList.remove('asset-shelf-targeted')
    source.classList.remove('asset-shelf-lifted')
    if (ownedClass) {
      document.body.classList.remove('asset-shelf-carrying')
      ownedClass = false
    }
  }
  function cleanup() {
    if (closed) return
    closed = true
    listeners.abort()
    cancelAnimationFrame(frame)
    try {
      if (capture.hasPointerCapture(pid)) capture.releasePointerCapture(pid)
    } catch {
      /* source may have unmounted */
    }
    unmask()
    lift?.cancel()
    flight?.cancel()
    birth?.cancel()
    ghost?.remove()
    if (activeStop === stop) activeStop = null
  }
  const stop = () => {
    if (raised && !submitted && !closed) {
      fence()
      cb.cancel()
    }
    cleanup()
  }
  activeStop = stop
  function retire(from: Rect, home: HTMLElement, fresh: boolean, returning: boolean) {
    const g = ghost
    if (closed || !g || reduced() || document.hidden || !home.isConnected) {
      cleanup()
      return
    }
    const dest = home.getBoundingClientRect()
    if (!dest.width || !dest.height || !from.width || !from.height) {
      cleanup()
      return
    }
    lift?.cancel()
    g.style.transform = 'none'
    g.style.width = from.width / scale + 'px'
    g.style.height = from.height / scale + 'px'
    const o = g.getBoundingClientRect()
    const translate = (r: Rect) =>
      'translate(' + (r.left - o.left) / scale + 'px,' + (r.top - o.top) / scale + 'px)'
    const options = {
      duration: returning ? time('--dur-med', 240) : time('--dur-slow', 350),
      easing: curve()
    }
    if (fresh) {
      const z = dest.width / (home.offsetWidth || dest.width)
      birth = home.animate(
        [
          {
            transformOrigin: '0 0',
            transform:
              'translate(' +
              (from.left - dest.left) / z +
              'px,' +
              (from.top - dest.top) / z +
              'px) scale(' +
              from.width / dest.width +
              ',' +
              from.height / dest.height +
              ')',
            opacity: 0.65
          },
          { transformOrigin: '0 0', transform: 'none', opacity: 1 }
        ],
        options
      )
      birth.id = 'asset-shelf-land'
    }
    flight = g.animate(
      [
        { transform: translate(from), opacity: 1 },
        {
          transform:
            translate(dest) + ' scale(' + dest.width / from.width + ',' + dest.height / from.height + ')',
          opacity: 0
        }
      ],
      { ...options, fill: 'both' }
    )
    flight.id = returning ? 'asset-shelf-return' : 'asset-shelf-handoff'
    flight.onfinish = cleanup
  }
  function raise() {
    const src = source.getBoundingClientRect()
    if (!src.width || !source.isConnected) {
      cleanup()
      return
    }
    raised = true
    screenChip = Math.max(15, Math.min(30, Math.min(src.width, src.height) * 0.6))
    const g = document.createElement('div'),
      a = document.createElement('div')
    g.className = 'asset-shelf-flight'
    g.setAttribute('aria-hidden', 'true')
    a.className = 'asset-shelf-flight-art'
    const icon = source.querySelector('img,svg')
    if (icon) {
      const clone = icon.cloneNode(true) as Element
      clone.removeAttribute('id')
      clone.querySelectorAll('[id]').forEach((i) => i.removeAttribute('id'))
      a.append(clone)
    }
    g.append(a)
    g.style.width = g.style.height = '100px'
    document.body.append(g)
    scale = g.getBoundingClientRect().width / 100 || 1
    g.style.width = g.style.height = screenChip / scale + 'px'
    base = g.getBoundingClientRect()
    ghost = g
    art = a
    source.classList.add('asset-shelf-lifted')
    document.body.classList.add('asset-shelf-carrying')
    ownedClass = true
    try {
      capture.setPointerCapture(pid)
    } catch {
      /* window listeners still cover the host */
    }
    draw()
    if (!reduced()) {
      const r = g.getBoundingClientRect()
      lift = a.animate(
        [
          {
            transform:
              'translate(' +
              (src.left - r.left) / scale +
              'px,' +
              (src.top - r.top) / scale +
              'px) scale(' +
              src.width / r.width +
              ',' +
              src.height / r.height +
              ')'
          },
          { transform: 'none' }
        ],
        { duration: time('--dur-med', 240), easing: curve() }
      )
      lift.id = 'asset-shelf-lift'
    }
  }
  // Swallow the compatibility click from THIS drag, even if Escape happened before physical release.
  function fence() {
    const ac = new AbortController()
    const clear = () => {
      clearTimeout(timer)
      ac.abort()
    }
    const timer = window.setTimeout(clear, 10000)
    window.addEventListener('pointerdown', clear, { capture: true, once: true, signal: ac.signal })
    window.addEventListener(
      'click',
      (e) => {
        if (e.detail !== 0) {
          e.preventDefault()
          e.stopImmediatePropagation()
          clear()
        }
      },
      { capture: true, signal: ac.signal }
    )
  }
  async function finish(cancel: boolean) {
    if (closed || submitted) return
    if (!raised) {
      cleanup()
      return
    }
    cancelAnimationFrame(frame)
    draw()
    submitted = true
    fence()
    const r = art!.getBoundingClientRect(),
      t = hit
    unmask()
    try {
      if (capture.hasPointerCapture(pid)) capture.releasePointerCapture(pid)
    } catch {}
    if (cancel || !t) {
      cb.cancel()
      retire(r, source, false, true)
      return
    }
    // Freeze at the exact released size while the host validates, even if released mid-shrink.
    lift?.pause()
    try {
      const placed = await cb.drop(t.value, () => !closed)
      if (!closed) retire(r, placed?.target ?? source, placed?.fresh ?? false, !placed)
    } catch {
      if (!closed) retire(r, source, false, true)
    }
  }
  window.addEventListener(
    'pointermove',
    (e) => {
      if (submitted || e.pointerId !== pid) return
      point = { x: e.clientX, y: e.clientY }
      if (!raised) {
        if (Math.hypot(point.x - start.x, point.y - start.y) < (ev.pointerType === 'touch' ? 9 : 6)) return
        raise()
      }
      if (raised) {
        e.preventDefault()
        if (!frame) frame = requestAnimationFrame(draw)
      }
    },
    { ...opts, passive: false }
  )
  window.addEventListener(
    'pointerup',
    (e) => {
      if (e.pointerId === pid && !submitted) {
        point = { x: e.clientX, y: e.clientY }
        if (raised) e.preventDefault()
        void finish(false)
      }
    },
    { ...opts, passive: false }
  )
  window.addEventListener(
    'pointercancel',
    (e) => {
      if (e.pointerId === pid && !submitted) void finish(true)
    },
    opts
  )
  capture.addEventListener(
    'lostpointercapture',
    (e) => {
      if ((e as PointerEvent).pointerId === pid && !submitted) void finish(true)
    },
    opts
  )
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && raised && !submitted) {
        e.preventDefault()
        e.stopImmediatePropagation()
        void finish(true)
      }
    },
    opts
  )
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerId !== pid && !submitted) void finish(true)
    },
    opts
  )
  window.addEventListener(
    'wheel',
    (e) => {
      if ((e.ctrlKey || e.metaKey) && !submitted) void finish(true)
    },
    { ...opts, passive: true }
  )
  window.addEventListener(
    'blur',
    (e) => {
      if (e.target === window) stop()
    },
    opts
  )
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) stop()
    },
    opts
  )
  return stop
}
