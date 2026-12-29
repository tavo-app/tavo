// 团队面板里点一条内容 → 镜头居中到那张卡并让它的外圈闪一下（只动镜头与一个临时 class，不改任何数据）。
import { useStore } from '../../../store'
import { CARD_W, centerOnCard } from './cardLayout.ts'
import { resolveSheetInset, waitForCard } from './cardFocusModel.ts'
import { getPositions } from './cardPositions.ts'

export type FocusResult = 'ok' | 'no-card'

/** 右侧半屏任务面板（开着时）盖住的宽度：定位卡片时要给它留白，免得卡片被面板挡在后面（D69） */
function sheetInset(): number {
  const el = document.querySelector('[data-task-sheet].open') as HTMLElement | null
  return resolveSheetInset(document.documentElement.style.getPropertyValue('--task-sheet-w'), el ? el.getBoundingClientRect().width : null)
}

export function focusCard(spaceId: string, id: string, isCurrent: () => boolean = () => true): FocusResult {
  if (!isCurrent()) return 'no-card'
  const p = getPositions(spaceId).pos[id]
  if (!p) return 'no-card' // D90：找不到不再静默失败，把原因交给调用方（「去验收」据此提示）
  const s = useStore.getState()
  const vp = s.canvas.viewport
  const el = document.querySelector('.canvas-viewport') as HTMLElement | null
  const w = el?.clientWidth || window.innerWidth, h = el?.clientHeight || window.innerHeight
  const card = document.querySelector(`.team-card[data-card-id="${CSS.escape(id)}"]`) as HTMLElement | null
  const ch = card?.offsetHeight ?? 120
  if (!isCurrent()) return 'no-card'
  s.setViewport(centerOnCard({ card: { x: p.x, y: p.y, w: CARD_W, h: ch }, view: { w, h }, vp, rightInset: sheetInset() }), { glide: true })
  const flash = (): void => {
    if (!isCurrent()) return
    const c = document.querySelector(`.team-card[data-card-id="${CSS.escape(id)}"]`)
    if (!c) return
    c.classList.add('is-flash')
    window.setTimeout(() => c.classList.remove('is-flash'), 1600)
  }
  window.setTimeout(flash, 120)
  return 'ok'
}

/** 带「先切到团队空间 / 画布视图」的版本（D90）：不在那个团队空间时先切过去，再轮询等卡片位置出现（最多 CARD_WAIT_MS）；
 *  本来就在那里且位置已读好却没有这张卡 → 立刻 no-card（不白等） */
export function focusTeamCard(spaceId: string, id: string, isCurrent: () => boolean = () => true): Promise<FocusResult> {
  if (!isCurrent()) return Promise.resolve('no-card')
  const s = useStore.getState()
  const away = s.canvas.activeSpaceId !== spaceId || s.viewMode !== 'canvas'
  if (s.canvas.activeSpaceId !== spaceId && isCurrent()) s.setActiveSpace(spaceId)
  if (s.viewMode !== 'canvas' && isCurrent()) s.setViewMode('canvas')
  return waitForCard(() => {
    if (!isCurrent()) return 'absent'
    const snap = getPositions(spaceId)
    if (snap.pos[id]) return 'found'
    return snap.loaded && !away ? 'absent' : 'pending'
  }, { now: () => Date.now(), sleep: (ms) => new Promise((r) => { window.setTimeout(r, ms) }) }).then((r) => (r === 'ok' && isCurrent() ? focusCard(spaceId, id, isCurrent) : 'no-card'))
}
