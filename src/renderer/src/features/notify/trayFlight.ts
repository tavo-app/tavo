// 通知卡收进状态列表的那段动画：卡片缩成自己的图标，飞到标题栏状态胶囊的铃铛上，落下时胶囊亮一下 —— 告诉人之后去哪找。
// 每一帧都重新量铃铛在哪：胶囊原来不在的话是这一下才冒出来的，标题栏会跟着挪。只动 transform / opacity，播完即删。
// 减弱动态效果、窗口不可见时不飞，只让胶囊亮着停一会儿。
import { TRAY_FLIGHT_MS, trayPose } from './trayFlightModel.ts'

const LIT_MS = 1400
const bell = (): HTMLElement | null => document.querySelector<HTMLElement>('.sp-cap .sp-cap-tray')

function light(): void {
  const cap = bell()?.closest<HTMLElement>('.sp-cap')
  if (!cap) return
  cap.setAttribute('data-landed', '')
  window.setTimeout(() => cap.removeAttribute('data-landed'), LIT_MS)
}

function ghostOf(el: HTMLElement, cls: string, r: DOMRect): HTMLElement {
  const g = el.cloneNode(true) as HTMLElement
  // 身份都摘掉：别的卡按 data-* 判断要不要让开，读屏也不该再念一遍
  for (const n of [g, ...g.querySelectorAll('*')]) for (const a of [...n.attributes]) if (/^(data-(?!kind)|id$|role$|aria-(?!hidden))/.test(a.name)) n.removeAttribute(a.name)
  g.className = cls
  g.setAttribute('aria-hidden', 'true')
  Object.assign(g.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` })
  document.body.appendChild(g)
  return g
}

/** 在把卡收起之前调用（要趁它还在屏幕上量位置、留副本） */
export function flyToTray(card: HTMLElement | null): void {
  const icon = card?.querySelector<HTMLElement>('.cliupd-ic')
  const from = card?.getBoundingClientRect(), at = icon?.getBoundingClientRect()
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden
  if (!card || !icon || !from || !at || at.width < 2 || still) { window.setTimeout(light, 60); return }
  const ghost = ghostOf(card, 'cliupd-ghost', from), puck = ghostOf(icon, 'cliupd-ic cliupd-puck', at)
  ghost.style.transformOrigin = `${at.left + at.width / 2 - from.left}px ${at.top + at.height / 2 - from.top}px`
  card.setAttribute('data-tucked', '') // 真的那张立刻让位，不和副本叠着退场（workspace.css）
  const t0 = performance.now()
  let raf = 0, target: HTMLElement | null = null, over = false
  const end = (landed: boolean): void => {
    if (over) return
    over = true
    cancelAnimationFrame(raf); clearTimeout(timer)
    ghost.remove(); puck.remove(); card.removeAttribute('data-tucked'); target?.removeAttribute('data-fly')
    if (landed) light()
  }
  const frame = (now: number): void => {
    const t = Math.min(1, Math.max(0, (now - t0) / TRAY_FLIGHT_MS))
    const el = bell()
    if (el && el !== target) { target = el; if (el.dataset.n === '1') el.setAttribute('data-fly', '') } // 头一条：铃铛等图标落下再露面
    const to = el?.querySelector('svg')?.getBoundingClientRect()
    if (!to?.width) { if (t > 0.3) { end(false); return } raf = requestAnimationFrame(frame); return }
    const p = trayPose(at, to, t)
    ghost.style.opacity = `${p.cardOpacity}`
    ghost.style.transform = `translate(${p.x - at.left - at.width / 2}px, ${p.y - at.top - at.height / 2}px) scale(${p.cardScale})`
    puck.style.opacity = `${p.puckOpacity}`
    puck.style.transform = `translate(${p.x - at.left - at.width / 2}px, ${p.y - at.top - at.height / 2}px) scale(${p.puckScale})`
    if (t >= 1) end(true); else raf = requestAnimationFrame(frame)
  }
  raf = requestAnimationFrame(frame)
  // 窗口被遮住 / 切后台时 rAF 不来，副本不能一直挂在屏幕上
  const timer = window.setTimeout(() => end(true), TRAY_FLIGHT_MS + 400)
}
