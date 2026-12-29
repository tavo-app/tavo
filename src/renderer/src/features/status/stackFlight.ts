import { cubicBezier, flightPose, type RectLike } from './flightMath'

const DUR_MS = 420
const STAGGER_MS = 110
const ease = cubicBezier(0.16, 1, 0.3, 1)

const esc = (s: string): string => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s.replace(/"/g, '\\"'))
const valid = (r: RectLike | null | undefined): r is RectLike => !!r && r.width >= 2 && r.height >= 2

interface FlightOpts {
  clone: HTMLElement
  /** 开飞前量好的起点（副本就按它摆放；之后每帧的起点位置由 startLive 给） */
  a0: RectLike
  /** 起点此刻的位置；起点元素会被 React 拿掉（待办挂上）就不给，用 a0 */
  startLive?: () => RectLike | null
  /** 落点此刻的位置：返回 null / 太小 = 落点没了，立刻落地 */
  target: () => RectLike | null
  delay: number
  /** 弧高：正 = 中途往下沉（飞进底栏），负 = 往上扬 */
  dip: number
  maxScale: number
  onLand: () => void
}

/** 起一次飞行，返回「撤掉」函数（面板卸载 / 又变了的时候用）。撤掉不触发 onLand，由调用方自己还原 */
function runFlight(o: FlightOpts): () => void {
  let raf = 0, timer = 0, done = false
  let lastFrom: RectLike = o.a0
  const t0 = performance.now() + o.delay
  const finish = (): void => {
    if (done) return
    done = true
    cancelAnimationFrame(raf); clearTimeout(timer)
    o.onLand()
  }
  const frame = (now: number): void => {
    if (done) return
    const u = Math.min(1, Math.max(0, (now - t0) / DUR_MS))
    const live = o.startLive?.()
    if (valid(live)) lastFrom = { left: live.left, top: live.top, width: o.a0.width, height: o.a0.height }
    const to = o.target()
    if (!valid(to)) { finish(); return }
    const p = flightPose(lastFrom, to, ease(u), o.dip, o.maxScale)
    // 副本的 left/top 固定在 a0，位姿是相对「这一帧的起点」的，换算回相对 a0
    o.clone.style.transform = `translate(${p.tx + lastFrom.left - o.a0.left}px, ${p.ty + lastFrom.top - o.a0.top}px) scale(${p.scale})`
    if (u >= 1) finish(); else raf = requestAnimationFrame(frame)
  }
  raf = requestAnimationFrame(frame)
  // 兜底：窗口被遮住 / 切后台时 rAF 不来，副本不能一直挂在屏幕上
  timer = window.setTimeout(finish, o.delay + DUR_MS + 300)
  return () => { done = true; cancelAnimationFrame(raf); clearTimeout(timer) }
}

function placeClone(clone: HTMLElement, a: RectLike): void {
  clone.removeAttribute('role')
  clone.setAttribute('aria-hidden', 'true')
  Object.assign(clone.style, { position: 'fixed', left: `${a.left}px`, top: `${a.top}px`, margin: '0', pointerEvents: 'none', zIndex: '9999', transformOrigin: '0 0', visibility: 'visible' })
  document.body.appendChild(clone)
}

/** ids：要飞的行（自下而上排好）。返回清理函数（面板卸载 / 又变了的时候撤掉没飞完的副本） */
export function flyIntoStack(panel: HTMLElement, ids: readonly string[]): () => void {
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const stops: Array<() => void> = []
  const clones: HTMLElement[] = []
  const minis: HTMLElement[] = []
  if (reduced) return () => undefined
  ids.forEach((id, i) => {
    const tile = panel.querySelector<HTMLElement>(`[data-row="${esc(id)}"] .st-dg`)
    const mini = panel.querySelector<HTMLElement>(`[data-mini="${esc(id)}"]`)
    if (!tile || !mini) return
    const a = tile.getBoundingClientRect(), b = mini.getBoundingClientRect()
    if (a.width < 2 || b.width < 2) return
    const clone = tile.cloneNode(true) as HTMLElement
    placeClone(clone, a)
    mini.setAttribute('data-fly', '') // 落地前先藏着
    clones.push(clone); minis.push(mini)
    stops.push(runFlight({
      clone, a0: a, delay: i * STAGGER_MS, dip: 10, maxScale: 1,
      startLive: () => tile.getBoundingClientRect(), // 行在折叠、往上挪：副本跟着它的真实位置走
      target: () => mini.getBoundingClientRect(), // 面板在缩短、底栏在往上走：落点是迷你团子此刻的真实位置
      onLand: () => {
        clone.remove()
        mini.removeAttribute('data-fly')
        mini.setAttribute('data-landed', '')
        window.setTimeout(() => mini.removeAttribute('data-landed'), 400)
      }
    }))
  })
  return () => {
    for (const s of stops) s()
    for (const c of clones) c.remove()
    for (const m of minis) m.removeAttribute('data-fly')
  }
}

/** 一枚团子从 from（量好的起点）飞到 target（落点元素里的那只团子 .st-dg 所在的容器）。待办挂上 / 摘下用（P2b）。
 *  clone：起点那只团子的副本（飞之前就 cloneNode 好，因为起点元素随后会被 React 拿掉）。
 *  target 落地前带 data-fly（CSS 藏着里面的团子），落地后摘掉。落点同样逐帧重量。返回清理函数。 */
export function flyTileTo(from: DOMRect, clone: HTMLElement, target: HTMLElement): () => void {
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const rectOfTarget = (): DOMRect => (target.querySelector<HTMLElement>('.st-dg') ?? target).getBoundingClientRect()
  if (reduced || from.width < 2 || rectOfTarget().width < 2) return () => undefined
  placeClone(clone, from)
  target.setAttribute('data-fly', '')
  const land = (): void => { clone.remove(); target.removeAttribute('data-fly') }
  const stop = runFlight({ clone, a0: from, delay: 0, dip: -12, maxScale: 1.2, target: rectOfTarget, onLand: land })
  return () => { stop(); land() }
}
