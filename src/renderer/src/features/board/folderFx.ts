// 列收进文件夹 / 从文件夹拿出来的过场。先量旧的、让 React 当场换好、再按新位置飞（flushSync），不写 effect。
// 飞的是卡片的克隆，夹在文件夹的背板和前盖之间，落下时自然被前盖挡住。只动合成属性和克隆自己的宽度。
import { flushSync } from 'react-dom'
import { motionTokens } from '../canvas/bornMotion.ts'

const GAP = 45, FLY = 440, MAX = 7, CARD_W = 166
const POP = 'cubic-bezier(0.2, 1.25, 0.4, 1)' // WAAPI 不认 var()，同 --ease-pop
type Box = { x: number; y: number; width: number; height: number }

const still = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches
const folderOf = (col: string): HTMLElement | null => document.querySelector(`.board-folder[data-col="${CSS.escape(col)}"]`)
const cardsOf = (col: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(`.board-cell[data-col="${CSS.escape(col)}"] .board-chat`)]
/** 滚到外面去的不飞 */
function visible(els: HTMLElement[]): { el: HTMLElement; r: Box }[] {
  const v = document.querySelector('.board-swim')?.getBoundingClientRect()
  return els.map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => !v || (r.y < v.bottom && r.bottom > v.top)).slice(0, MAX)
}
const mouth = (F: Box): string => `translate(${(F.width - CARD_W) / 2}px, -34px)`
const inside = (F: Box): string => `translate(${(F.width - CARD_W) / 2}px, 42px)`

function tuck(folder: HTMLElement, node: HTMLElement): HTMLElement {
  node.classList.add('board-fly')
  node.setAttribute('aria-hidden', 'true')
  node.querySelectorAll('[tabindex]').forEach((n) => n.removeAttribute('tabindex'))
  node.removeAttribute('tabindex')
  node.removeAttribute('data-drop')
  folder.insertBefore(node, folder.querySelector('.board-folder-lid'))
  return node
}
const run = (el: Element, k: Keyframe[] | PropertyIndexedKeyframes, o: KeyframeAnimationOptions, done?: () => void): void => {
  const a = el.animate(k, o)
  if (done) { a.onfinish = done; a.oncancel = done }
}
function openLid(folder: HTMLElement, ms: number): void {
  folder.setAttribute('data-open', '')
  setTimeout(() => folder.removeAttribute('data-open'), ms)
}
/** 列一多一少，剩下的列滑到新宽度 */
function slideColumns(before: Map<string, Box>): void {
  const { ease } = motionTokens()
  document.querySelectorAll<HTMLElement>('[data-colbox]').forEach((el) => {
    const a = before.get(el.dataset.colbox!)
    if (!a) { run(el, { opacity: [0, 1] }, { duration: 300, easing: 'ease-out' }); return }
    const b = el.getBoundingClientRect()
    if (Math.abs(a.x - b.x) + Math.abs(a.width - b.width) > 1) run(el, { marginLeft: [a.x - b.x + 'px', '0px'], width: [a.width + 'px', b.width + 'px'] }, { duration: 420, easing: ease })
  })
}
const columnBoxes = (): Map<string, Box> => new Map([...document.querySelectorAll<HTMLElement>('[data-colbox]')].map((el) => [el.dataset.colbox!, el.getBoundingClientRect()]))

export function foldColumn(col: string, apply: () => void): void {
  if (still()) { apply(); return }
  const cards = visible(cardsOf(col)).map(({ el, r }) => ({ node: el.cloneNode(true) as HTMLElement, r }))
  const cols = columnBoxes(), head = document.querySelector(`.board-colh[data-col="${CSS.escape(col)}"] .board-colh-name`)?.getBoundingClientRect()
  flushSync(apply)
  const f = folderOf(col)
  slideColumns(cols)
  if (!f) return
  const { ease } = motionTokens(), F = f.getBoundingClientRect(), n = cards.length, end = 120 + (n ? (n - 1) * GAP + FLY : 200)
  f.querySelectorAll('.board-folder-back, .board-folder-lid').forEach((el) => run(el, { opacity: [0, 1], translate: ['0 36px', '0 0'] }, { duration: 300, easing: POP }))
  openLid(f, end - 90)
  f.querySelectorAll('.board-folder-paper').forEach((el, i) => run(el, { transform: ['translateY(34px)', 'none'], opacity: [0, 1] }, { duration: 320, delay: end - 160 + i * 40, easing: POP, fill: 'backwards' }))
  const name = f.querySelector<HTMLElement>('.board-folder-name')
  if (head && name) {
    // 列名飞到前盖上：前盖有透视，直接搬原元素字会歪，飞的是平的一份
    const to = name.getBoundingClientRect(), t = tuck(f, Object.assign(document.createElement('b'), { textContent: name.textContent, className: 'board-folder-namefx' }))
    run(name, { opacity: [0, 0] }, { duration: 360 })
    run(t, { transform: [`translate(${head.x - F.x}px, ${head.y - F.y}px)`, `translate(${to.x - F.x}px, ${to.y - F.y}px)`] }, { duration: 360, easing: ease, fill: 'both' }, () => t.remove())
  }
  cards.forEach(({ node, r }, i) => {
    tuck(f, node)
    run(node, [
      { transform: `translate(${r.x - F.x}px, ${r.y - F.y}px)`, width: r.width + 'px', easing: 'cubic-bezier(0.4, 0, 0.2, 1)' },
      { transform: mouth(F), width: CARD_W + 'px', offset: 0.7, easing: 'cubic-bezier(0.4, 0, 1, 1)' },
      { transform: inside(F), width: CARD_W + 'px' }
    ], { duration: FLY, delay: 120 + i * GAP, fill: 'both' }, () => node.remove())
  })
}

export function unfoldColumn(col: string, apply: () => void): void {
  const old = folderOf(col)
  if (still() || !old) { apply(); return }
  const F = old.getBoundingClientRect(), f = old.cloneNode(true) as HTMLElement, cols = columnBoxes()
  flushSync(apply)
  slideColumns(cols)
  Object.assign(f.style, { position: 'fixed', left: F.x + 'px', top: F.y + 'px', width: F.width + 'px' })
  f.classList.add('is-leaving')
  f.setAttribute('aria-hidden', 'true')
  document.body.append(f)
  document.querySelector(`.board-colh[data-col="${CSS.escape(col)}"]`)?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  void f.offsetWidth
  f.setAttribute('data-open', '')
  const list = visible(cardsOf(col)), n = list.length
  list.forEach(({ el, r }, i) => {
    const x = tuck(f, el.cloneNode(true) as HTMLElement), delay = 90 + i * GAP
    run(el, { opacity: [0, 0] }, { duration: delay + FLY })
    run(x, [
      { transform: inside(F), width: CARD_W + 'px', easing: 'cubic-bezier(0, 0, 0.3, 1)' },
      { transform: mouth(F), width: CARD_W + 'px', offset: 0.3, easing: 'cubic-bezier(0.4, 0, 0.1, 1)' },
      { transform: `translate(${r.x - F.x}px, ${r.y - F.y}px)`, width: r.width + 'px' }
    ], { duration: FLY, delay, fill: 'both' }, () => x.remove())
  })
  const gone = 90 + Math.max(0, n - 1) * GAP + 150
  f.querySelectorAll('.board-folder-back, .board-folder-paper, .board-folder-lid').forEach((el) => run(el, { opacity: [1, 0], translate: ['0 0', '0 26px'] }, { duration: 240, delay: gone, easing: 'ease-in', fill: 'forwards' }))
  setTimeout(() => f.remove(), gone + FLY + 120)
}

/** 手里那张落进文件夹。el 是被拖的卡，在 store 更新之前调 */
export function dropIntoFolder(col: string, el: Element | null, x: number, y: number): void {
  const f = folderOf(col)
  if (still() || !f || !el) return
  const F = f.getBoundingClientRect(), node = tuck(f, el.cloneNode(true) as HTMLElement)
  node.removeAttribute('data-lift')
  openLid(f, 300)
  run(node, [
    { transform: `translate(${x - F.x}px, ${y - F.y}px)`, width: CARD_W + 'px', easing: 'ease-out' },
    { transform: mouth(F), width: CARD_W + 'px', offset: 0.5, easing: 'ease-in' },
    { transform: inside(F), width: CARD_W + 'px' }
  ], { duration: 380, fill: 'both' }, () => node.remove())
}
