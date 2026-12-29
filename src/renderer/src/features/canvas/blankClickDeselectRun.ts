// 空白点击取消选中：挂窗口监听、读写 store 的那一半（纯判定在 blankClickDeselect.ts，有单测）。
// 四种模块（文件 / 组件 / 自由文件 / 终端·对话）的 onMouseDownCapture 都在选中**之前**调一次 armBlankDeselect，
// 所以「按下之前是否已选中」天然是对的；真正的取消发生在松手 + BLANK_CLICK_DEFER_MS 之后。
import { useStore } from '../../store'
import {
  BLANK_CLICK_DEFER_MS, BLANK_CLICK_PENDING_ATTR, POPUP_SELECTOR, inScrollbarGutter, isCleanBlankClick, popupDismissed, pressedInsidePopup, shouldArmBlankDeselect,
  type PopupSnap, type PressInfo
} from './blankClickDeselect.ts'

let disarm: (() => void) | null = null

// 弹层快照（2026-11-02）：很多弹层在 pointerdown / 窗口捕获阶段就被点掉了，比模块的 onMouseDownCapture 还早，
// 所以在 window 上**最早**的捕获 pointerdown 里记一份「按下那一刻开着的弹层」，武装时取用（只在恰好选中一个模块时才扫，平时零开销）。
const shown = (el: HTMLElement): boolean => el.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
function openPopups(): PopupSnap[] {
  const out: PopupSnap[] = []
  for (const el of document.querySelectorAll<HTMLElement>(POPUP_SELECTOR)) {
    if (!shown(el) || el.closest('[role="tooltip"], [data-pop-ghost]')) continue // 退场副本不是开着的弹层
    // 菜单触发器的「开着」是 aria-expanded，其余是元素还在且看得见
    const trigger = el.hasAttribute('aria-haspopup') && el.getAttribute('aria-expanded') === 'true'
    out.push({ el, stillOpen: trigger ? () => el.isConnected && el.getAttribute('aria-expanded') === 'true' : () => shown(el) })
  }
  return out
}
let snap: { at: number; popups: PopupSnap[] } = { at: 0, popups: [] }
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => {
    snap = { at: e.timeStamp, popups: useStore.getState().canvasSel.length === 1 ? openPopups() : [] }
  }, true)
}

function hitScrollbar(target: HTMLElement, root: HTMLElement | null, x: number, y: number): boolean {
  for (let el: HTMLElement | null = target; el && el !== root?.parentElement; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth) continue
    const r = el.getBoundingClientRect()
    if (inScrollbarGutter({
      rect: r, offsetWidth: el.offsetWidth, offsetHeight: el.offsetHeight,
      clientWidth: el.clientWidth, clientHeight: el.clientHeight, clientLeft: el.clientLeft, clientTop: el.clientTop
    }, x, y)) return true
  }
  return false
}

export function armBlankDeselect(
  e: PressInfo & { target: EventTarget | null; clientX: number; clientY: number; currentTarget?: EventTarget | null },
  key: string,
  maximized: boolean
): void {
  disarm?.()
  const target = e.target as HTMLElement | null
  if (!target || !shouldArmBlankDeselect(useStore.getState().canvasSel, key, e, target, maximized)) return
  // 这次按下的弹层快照：pointerdown 里记过就用那份（它在任何弹层的关闭逻辑之前）；没有（比如合成事件只有 mousedown）就现扫
  const popups = (e as { timeStamp?: number }).timeStamp !== undefined && Math.abs(((e as { timeStamp?: number }).timeStamp ?? 0) - snap.at) < 500 ? snap.popups : openPopups()
  if (pressedInsidePopup(popups, target)) return
  if (hitScrollbar(target, (e.currentTarget as HTMLElement | null) ?? null, e.clientX, e.clientY)) return
  const x0 = e.clientX, y0 = e.clientY
  // 模块根元素：事件分发一结束 currentTarget 就被置空，要趁现在（同步）取下来，松手时给它打「待取消」标记（canvas.css 据此淡出高亮）
  const root = (e.currentTarget as HTMLElement | null) ?? null
  const unmark = (): void => root?.removeAttribute(BLANK_CLICK_PENDING_ATTR)
  let timer = 0
  // 摘监听（不动标记）。真取消成功时标记要等 .sel 摘掉之后再撤，所以和 off 分开
  const detach = (): void => {
    window.clearTimeout(timer)
    window.removeEventListener('mouseup', onUp, true)
    window.removeEventListener('mousedown', off, true)
    window.removeEventListener('keydown', off, true)
    window.removeEventListener('scroll', off, true)
    window.removeEventListener('wheel', off, true)
    if (disarm === off) disarm = null
  }
  // 作废（新的按下 / 键盘 / 滚动 / 位移太大…）：摘监听，也把标记摘了——高亮淡回来
  const off = (): void => { detach(); unmark() }
  const onUp = (up: MouseEvent): void => {
    window.removeEventListener('mouseup', onUp, true)
    const hasText = !(window.getSelection()?.isCollapsed ?? true)
    if (!isCleanBlankClick(up.clientX - x0, up.clientY - y0, up.detail, hasText)) { off(); return }
    if (!popupDismissed(popups)) root?.setAttribute(BLANK_CLICK_PENDING_ATTR, '')
    timer = window.setTimeout(() => {
      const cur = useStore.getState().canvasSel
      detach() // 标记先留着：真取消之后再摘，高亮不会在「标记没了、.sel 还在」的那一帧闪回来
      if (popupDismissed(popups)) { unmark(); return }
      if (cur.length === 1 && cur[0] === key) {
        useStore.getState().clearCanvasSel()
        window.requestAnimationFrame(() => window.requestAnimationFrame(unmark)) // .sel 摘掉、画面提交之后再撤标记
      } else unmark()
    }, BLANK_CLICK_DEFER_MS)
  }
  disarm = off
  window.addEventListener('mouseup', onUp, true)
  // 任何新的按下 / 键盘 / 滚动 / 滚轮都作废（含双击的第二下）
  window.addEventListener('mousedown', off, true)
  window.addEventListener('keydown', off, true)
  window.addEventListener('scroll', off, true)
  window.addEventListener('wheel', off, true)
}

/** 作废待执行的那一次「点空白取消选中」。
 *  给插件面板用：面板里的按下宿主文档收不到，所以下面那些 window 监听兜不住「同一个面板里紧接着又按了一下」——
 *  注入桥每一条 canvas-select 进来时都先调它，双击的第二下（以及任何被判成 drop 的后续按下）才能把第一下作废掉。 */
export function cancelBlankDeselect(): void {
  disarm?.()
}

/** 上一次「面板空白按下」是哪个模块、什么时候（判双击用，见 deselectAfterPanelBlank） */
let lastPanelBlank: { key: string; at: number } | null = null

export function deselectAfterPanelBlank(key: string, root: HTMLElement | null = null): void {
  // 双击（面板里选词、面板自己的双击动作）不取消选中。**不能靠桥报的 detail**：
  // Chromium 的 `pointerdown` 上 `detail` 恒为 0（真机实测，V22-dblclick 第一版就是这么漏的）——
  // click count 只在 mousedown / click 上才对，而桥刻意挂的是 pointerdown（首击直达面板，不拦面板自己的处理）。
  // 所以在宿主这头按时间判：同一个模块在 BLANK_CLICK_DEFER_MS 内第二次报「按在空白上」= 双击，作废、不再排。
  // 这个窗口正好是对的边界：超过它第一下已经执行完了，第二下看到的是「未选中」，走的是另一条路（选中）。
  const now = performance.now()
  const twice = !!lastPanelBlank && lastPanelBlank.key === key && now - lastPanelBlank.at < BLANK_CLICK_DEFER_MS
  lastPanelBlank = { key, at: now }
  disarm?.()
  if (twice) return
  const popups = useStore.getState().canvasSel.length === 1 ? openPopups() : []
  let timer = 0
  const unmark = (): void => root?.removeAttribute(BLANK_CLICK_PENDING_ATTR)
  const detach = (): void => {
    window.clearTimeout(timer)
    window.removeEventListener('mousedown', off, true)
    window.removeEventListener('keydown', off, true)
    window.removeEventListener('scroll', off, true)
    window.removeEventListener('wheel', off, true)
    if (disarm === off) disarm = null
  }
  const off = (): void => { detach(); unmark() }
  if (!popupDismissed(popups)) root?.setAttribute(BLANK_CLICK_PENDING_ATTR, '')
  timer = window.setTimeout(() => {
    const cur = useStore.getState().canvasSel
    detach() // 标记先留着：真取消之后再摘，高亮不会在「标记没了、.sel 还在」的那一帧闪回来
    if (popupDismissed(popups)) { unmark(); return }
    if (cur.length === 1 && cur[0] === key) {
      useStore.getState().clearCanvasSel()
      window.requestAnimationFrame(() => window.requestAnimationFrame(unmark))
    } else unmark()
  }, BLANK_CLICK_DEFER_MS)
  disarm = off
  window.addEventListener('mousedown', off, true)
  window.addEventListener('keydown', off, true)
  window.addEventListener('scroll', off, true)
  window.addEventListener('wheel', off, true)
}
