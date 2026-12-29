import { SETTLE_MS } from './canvasMotion.ts'

let wheeling = false
let count = 0
let timer: ReturnType<typeof setTimeout> | undefined
const after: (() => void)[] = []

function set(on: boolean): void {
  if (wheeling === on) return
  wheeling = on
  document.body.classList.toggle('canvas-wheeling', on)
  if (!on) for (const f of after.splice(0)) f()
}

/** 滚轮刚带着画板走了一下（平移或缩放） */
export function noteCanvasWheel(): void {
  set(true)
  clearTimeout(timer)
  const mine = ++count
  timer = setTimeout(() => requestAnimationFrame(() => { if (mine === count) set(false) }), SETTLE_MS)
}

/** 这一次滑动停下时做一次收尾。画板正滑着时才能登记 */
export function whenCanvasStops(f: () => void): void {
  after.push(f)
}

export function canvasWheeling(): boolean {
  return wheeling
}

if (typeof window !== 'undefined') window.addEventListener('pointerdown', () => set(false), { capture: true, passive: true })
