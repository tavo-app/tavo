// 启动开场：图标 → 波纹收进字里 → 打出 TΛVO_ → 停在字标上等主界面 → 变成指针飞到真实鼠标的位置 → 交还给真鼠标。
// 住在自己的进程里（main/startupIntro/startupIntro.ts 建、播完立刻关），主界面再忙也不影响它；这里只会报「播完了」。
import './intro.css'
import type { IntroApi } from '../../preload/intro'
import {
  ARROW_A, ARROW_V, clamp, CURSOR, cursorOn, FLY_MS, flight, LETTER_O, LETTER_T, LETTERS, morph, MORPH_MS, morphTip, opening, HOLD_MS, OPENING_MS, openingFrame,
  poly, seg, WORD_TRANSFORM, type Pt, type Ring
} from './shape.ts'

const api = (window as unknown as { intro: IntroApi }).intro
const el = (id: string): SVGElement => document.getElementById(id) as unknown as SVGElement
const set = (id: string, o: Record<string, string | number>): void => { const e = el(id); for (const k in o) e.setAttribute(k, String(o[k])) }
const back = document.getElementById('back') as HTMLElement

set('letters', { d: LETTERS }); set('fadeT', { d: LETTER_T }); set('fadeO', { d: LETTER_O }); set('fadeCur', { d: CURSOR }); set('fade', { transform: WORD_TRANSFORM })
for (const p of document.querySelectorAll('#arrow path')) p.setAttribute('d', poly(p.hasAttribute('data-a') ? ARROW_A : ARROW_V))

let mouse: Pt | null = null
let phase: 'opening' | 'fly' | 'fade' | 'done' = 'opening'
let readyInfo: { chase: boolean } | null = null
let start = 0, since = 0
let click: Pt | null = null

function ring(id: string, r: Ring, d: string): void {
  set(id, { visibility: r.on ? 'visible' : 'hidden', opacity: r.opacity })
  if (r.on) { set(id + 'Line', { d, 'stroke-width': r.line }); set(id + 'Fill', { d, 'stroke-width': r.fill }) }
}
function drawOpening(ms: number): void {
  const o = opening(openingFrame(ms))
  set('tee', { d: o.tee, fill: o.color, stroke: o.color, 'stroke-width': o.teeStroke })
  set('cur', { d: o.cursor, fill: o.color, stroke: o.color, 'stroke-width': o.cursorStroke, opacity: cursorOn(ms) ? 1 : 0 })
  ring('outer', o.outer, o.ringShape); ring('inner', o.inner, o.ringShape)
  set('rest', { transform: o.letters }); set('wipe', { width: o.wipe })
}
function drawFly(ms: number, to: Pt): void {
  back.style.opacity = String(1 - seg(ms, 160, 560))
  if (ms < MORPH_MS) {
    const m = morph(ms / MORPH_MS)
    set('word', { visibility: 'hidden' }); set('morph', { visibility: 'visible' })
    set('glyph', { transform: m.transform })
    set('head', { d: m.head, fill: m.ice, stroke: m.ice }); set('fin', { d: m.fin, fill: m.blue, stroke: m.blue })
    set('fade', { opacity: m.fade }); set('fadeT', { transform: `translate(${-m.spread} 0)` }); set('fadeEnd', { transform: `translate(${m.spread} 0)` }); set('fadeCur', { fill: m.curColor })
    return
  }
  set('morph', { visibility: 'hidden' }); set('fly', { visibility: 'visible' })
  const at = morphTip(1), box = el('stage').getBoundingClientRect(), k = box.width / 1200
  const f = flight(clamp((ms - MORPH_MS) / FLY_MS), { x: box.left + at.x * k, y: box.top + at.y * k, scale: at.scale * k, tilt: at.tilt }, to)
  set('arrow', { transform: `translate(${f.x} ${f.y}) rotate(${f.tilt}) scale(${f.scale})` })
  for (const e of document.querySelectorAll('.edge')) e.setAttribute('opacity', String(f.edge))
}
function finish(): void {
  if (phase === 'done') return
  phase = 'done'
  api.done({ at: mouse, click })
}
function fadeOut(now: number): void { if (phase === 'opening') { phase = 'fade'; since = now } }

function frame(now: number): void {
  if (phase === 'done') return
  if (phase === 'opening') {
    // 不定死时长：画板没好就停在字标上等。但再快也有保底：字标按原速打完、停一小拍，才往下走
    drawOpening(now - start)
    if (readyInfo && now - start >= OPENING_MS + HOLD_MS) {
      if (readyInfo.chase && mouse) { phase = 'fly'; since = now } else fadeOut(now)
    }
  } else if (phase === 'fly' && mouse) {
    drawFly(now - since, mouse)
    if (now - since >= MORPH_MS + FLY_MS) return finish()
  } else {
    const p = seg(now - since, 0, 220)
    document.body.style.opacity = String(1 - p)
    if (p >= 1) return finish()
  }
  requestAnimationFrame(frame)
}

addEventListener('pointermove', (e) => { mouse = { x: e.clientX, y: e.clientY } })
document.documentElement.addEventListener('pointerleave', () => { if (phase === 'opening') mouse = null })
// 还在加载：点一下 = 跳过。已经在飞：立刻结束，把这一下交给底下的工作台
addEventListener('click', (e) => {
  mouse = { x: e.clientX, y: e.clientY }
  if (phase === 'fly') { click = mouse; finish() } else fadeOut(performance.now())
})
api.onSkip(() => fadeOut(performance.now()))
// 位置以主进程这一刻问系统的为准：窗口弹出时还在缩放，那会儿收到的移动事件差好几像素，用户不再动鼠标就一直错着
api.onReady((r) => { mouse = r.mouse; readyInfo = { chase: r.chase } })

requestAnimationFrame((now) => { start = now; frame(now); requestAnimationFrame(() => api.painted()) })
