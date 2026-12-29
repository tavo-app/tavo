
export const DBLCLICK_MS = 400
export const DBLCLICK_SLOP = 6
/** 这些地方的按下不参与双击最大化：标题栏（双击=改名）、按钮、输入框、缩放手柄、对话的附属槽（右侧工作栏）。
 *  附属槽住在 `.pane` 外，但它在 React 树里挂在 PaneView 底下，按下照样进 PaneView 的捕获处理：在工作栏里双击不许
 *  最大化对话（2026-11-30 Task 4B 修补轮，负责人裁定；按下选中对话保留） */
export const DBLCLICK_EXCLUDE = '.cfile-head, .pane-header, .cfile-rz, .pane-rz, .pane-aside, button, input, textarea, select, [contenteditable="true"]'

interface Pending {
  key: string
  t: number
  x: number
  y: number
  armed: boolean
}

let pending: Pending | null = null
let detach: (() => void) | null = null

export function resetDblClick(): void {
  pending = null
  detach?.()
  detach = null
}

/** 鼠标在第一下之后挪动：超过容差就作废（拖拽视为选中，不是双击的第一下） */
export function noteMove(x: number, y: number): void {
  if (!pending) return
  if (Math.hypot(x - pending.x, y - pending.y) > DBLCLICK_SLOP) pending.armed = false
}

export interface DownInfo {
  clientX: number
  clientY: number
  button: number
  shiftKey: boolean
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
}

/** 一次按下进来。返回 true = 这是未选中模块上的第二下，调用方应进入最大化并吞掉这次按下。
 *  selectedBefore 必须是**这次按下之前**该模块的选中状态（选中动作本身紧跟在后面）。 */
export function onModuleDown(
  key: string,
  selectedBefore: boolean,
  e: DownInfo,
  now: number,
  watch?: (move: (x: number, y: number) => void) => () => void
): boolean {
  if (e.button !== 0 || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) {
    resetDblClick()
    return false
  }
  const p = pending
  if (p && p.armed && p.key === key && now - p.t <= DBLCLICK_MS && Math.hypot(e.clientX - p.x, e.clientY - p.y) <= DBLCLICK_SLOP) {
    resetDblClick()
    return true
  }
  resetDblClick()
  pending = { key, t: now, x: e.clientX, y: e.clientY, armed: !selectedBefore }
  if (pending.armed && watch) detach = watch(noteMove)
  return false
}

/** 浏览器里的接线：窗口级 mousemove（捕获）喂给 noteMove，超时自动摘除 */
export function watchWindowMove(move: (x: number, y: number) => void): () => void {
  const on = (ev: MouseEvent): void => move(ev.clientX, ev.clientY)
  window.addEventListener('mousemove', on, true)
  const timer = window.setTimeout(resetDblClick, DBLCLICK_MS + 50)
  return () => {
    window.removeEventListener('mousemove', on, true)
    window.clearTimeout(timer)
  }
}

/** 给四种模块组件共用的捕获阶段入口。返回 true = 已处理（进入最大化），调用方不要再选中 / 往下传。 */
export function handleModuleMouseDown(
  e: { target: EventTarget | null; clientX: number; clientY: number; button: number; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean; stopPropagation: () => void; preventDefault: () => void },
  key: string,
  selectedBefore: boolean,
  alreadyMax: boolean,
  enterMax: () => void
): boolean {
  const t = e.target as HTMLElement | null
  if (alreadyMax || !t || t.closest?.(DBLCLICK_EXCLUDE)) {
    resetDblClick()
    return false
  }
  if (!onModuleDown(key, selectedBefore, e, performance.now(), watchWindowMove)) return false
  e.stopPropagation() // 不让内容（终端选词等）再收到这第二下
  e.preventDefault()
  enterMax()
  return true
}
