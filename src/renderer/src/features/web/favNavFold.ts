
/** 与 web.css 的 --favorites-nav-open / --favorites-nav-closed 同值（favNavFold.test.ts 钉着） */
export const NAV_OPEN = 46
export const NAV_CLOSED = 20

const STORAGE_KEY = 'eas-fav-nav-folded'
const listeners = new Set<() => void>()
let folded = load()
paint()

function load(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}
function paint(): void {
  if (typeof document === 'undefined') return
  if (folded) document.documentElement.dataset.favNav = 'folded'
  else delete document.documentElement.dataset.favNav
}

export const favNavFolded = (): boolean => folded
export function subscribeFavNav(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}
export function setFavNavFolded(v: boolean): void {
  if (v === folded) return
  folded = v
  try {
    localStorage.setItem(STORAGE_KEY, v ? '1' : '0')
  } catch {
    /* 存不了就只在这次运行里有效 */
  }
  paint()
  listeners.forEach((f) => f())
}

/** 逐个弹出的错峰：前几个拉开，之后不再累加——分类再多也不让最后一个等太久 */
export const POP_STEP_MS = 28
export const POP_MAX = 8
export const popDelay = (i: number): number => Math.min(i, POP_MAX) * POP_STEP_MS

/** 滑动一次。done 在动画跑完（或起不来）时**异步**调一次；装饰动画永远不抛错。
 *  返回的 cancel 撤掉动画：调用方必须放在「换版式那次提交」的布局阶段清理里，
 *  早一帧晚一帧条子和网页框就会错开一整个高差（收起时实测闪过一帧 26px）。 */
export function slideFavNav(root: HTMLElement, opening: boolean, done: () => void): () => void {
  const anims: Animation[] = []
  let over = false
  const finish = (): void => {
    if (over) return
    over = true
    done()
  }
  const cancel = (): void => {
    over = true
    anims.forEach((a) => a.cancel())
  }
  try {
    const cs = getComputedStyle(document.documentElement)
    const easing = cs.getPropertyValue('--ease-out').trim() || 'ease-out'
    const raw = cs.getPropertyValue('--dur-slow').trim(), n = parseFloat(raw)
    const duration = n > 0 ? (raw.endsWith('ms') ? n : n * 1000) : 350
    const d = NAV_OPEN - NAV_CLOSED
    const play = (el: Element | null | undefined, key: 'translate' | 'clipPath', from: string, to: string): void => {
      if (!el) return
      anims.push(el.animate([{ [key]: opening ? from : to }, { [key]: opening ? to : from }], { duration, easing, fill: 'both' }))
    }
    play(root.querySelector(':scope > .favorites-bar'), 'clipPath', `inset(0 0 ${d}px 0)`, 'inset(0 0 0 0)')
    play(root.querySelector(':scope > .favorites-bar > .favorites-fold'), 'translate', `0 ${-d / 2}px`, '0 0')
    play(root.querySelector(':scope > .favorites-content'), 'translate', `0 ${-d}px`, '0 0')
    const body = root.parentElement
    for (const s of ['.web-frame', '.web-sleep-cover']) play(body?.querySelector(':scope > ' + s), 'translate', '0 0', `0 ${d}px`)
    if (anims.length) void anims[0].finished.then(finish, () => {})
    else queueMicrotask(finish)
  } catch {
    queueMicrotask(finish)
  }
  return cancel
}

export const prefersReducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches
