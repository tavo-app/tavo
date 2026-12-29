// 任务半屏面板的「怎么关」与「多宽」——纯函数，node --test 直接测。
// 规矩（规格 §三.6 / D64 / D65 / D75）：
//  · 点画布空白处关闭，但**只在按下到抬起位移 < 4px 时**（平移画布、拖卡片不算「点空白」）；
//  · Esc 关最上面的一层：弹层（菜单 / 确认框，它们自己处理，面板不抢）→ 表单（表单自己在 onKeyDown 里 preventDefault 关掉，面板看到 defaultPrevented 就不动）→ 详情返回列表 → 面板；
//  · 使用约定：调用方在 pointerdown 记录 down 点，pointerup / pointercancel 后**必须清空**（置 null），否则下一次没有按下的抬起会拿旧点判成「点空白」；
//  · 宽度约 45%，夹在 420–640；容器窄到放不下（< 525）就退化为全宽。
import { draftKey } from './taskFormModel.ts'
export const CLICK_MAX_MOVE = 4
export interface Pt { x: number; y: number }

export function movedLessThan(down: Pt | null, up: Pt, max = CLICK_MAX_MOVE): boolean {
  if (!down) return false
  return Math.hypot(up.x - down.x, up.y - down.y) < max
}

/** 按下和抬起都落在面板外（且不是「保留」区：成员窗口卡等点了是换内容）、位移小于阈值，才算一次「点空白关闭」 */
export function shouldCloseOnPointerUp(i: { down: Pt | null; up: Pt; downOutside: boolean; upOutside: boolean; max?: number }): boolean {
  return i.downOutside && i.upOutside && movedLessThan(i.down, i.up, i.max)
}

export type PanelViewKind = 'list' | 'detail' | 'assign'
export type EscAction = 'none' | 'back' | 'close'
/** composing：IME 组字中（调用方传 e.isComposing || e.keyCode === 229）——这次 Esc 属于输入法，面板不关也不返回 */
export function escAction(i: { key: string; defaultPrevented: boolean; overlayWasOpen: boolean; open: boolean; view: PanelViewKind; composing: boolean }): EscAction {
  if (i.composing || i.key !== 'Escape' || !i.open || i.defaultPrevented || i.overlayWasOpen) return 'none'
  if (i.view !== 'list') return 'back'
  return 'close'
}

export const SHEET_MIN = 420
export const SHEET_MAX = 640
export const SHEET_RATIO = 0.45
/** 拖宽的上限：容器的 80%（再宽就把画布挤没了），且不超过 640 */
export function clampSheetWidth(w: number, container: number): number {
  const max = Math.min(SHEET_MAX, Math.floor(container * 0.8))
  return Math.max(Math.min(SHEET_MIN, max), Math.min(max, Math.round(w)))
}
/** 面板宽度：默认容器的 45%；用户拖过就用拖的值；容器 < 525（放不下 420 + 20% 画布）→ 全宽（D75 拖宽退化） */
export function sheetWidth(container: number, userW: number | null): number {
  if (!Number.isFinite(container)) return SHEET_MIN
  if (container < SHEET_MIN / 0.8) return Math.max(0, Math.floor(container))
  return clampSheetWidth(userW ?? Math.round(container * SHEET_RATIO), container)
}

/** 关面板前要不要确认：当前开着某条任务的详情、且那条任务的评论草稿里有没发出去的字，就返回草稿键；否则 null。
 *  read 注入草稿读取（真实实现是 taskFormModel.getDraft）；键与 CommentBox 同一口径（draftKey）。草稿里只有空白不算。 */
export function unsentCommentKey(i: { view: PanelViewKind; spaceId: string | null; taskId: string | null }, read: (key: string) => { text?: string } | undefined): string | null {
  if (i.view !== 'detail' || !i.spaceId || !i.taskId) return null
  const key = draftKey(i.spaceId, `comment:${i.taskId}`)
  return (read(key)?.text ?? '').trim() ? key : null
}

/** 「点画布空白」判据：必须落在画布舞台里（.canvas-viewport），且不在节点 / 终端 / 浮层控件 / 团队卡片里（nonBlank，选择器复用 canvas/blankClickDeselect.ts 的 STAGE_CONTROL_SELECTOR + 本面板自己的几处），
 *  不在任一右侧面板内（inRegion），也不是「保留」区（keep：成员窗口卡，点它是换内容）。侧栏 / 标题栏 / 状态胶囊在舞台之外，天然 inViewport=false。调用方传各个 closest 的布尔结果 */
export function isStageBlank(h: { inViewport: boolean; nonBlank: boolean; inRegion: boolean; keep: boolean }): boolean {
  return h.inViewport && !h.nonBlank && !h.inRegion && !h.keep
}

/** Esc 的生效范围（与助理面板一致）：焦点在面板内，或焦点在 body / 画布舞台上且不在可编辑元素里（别人节点里的输入框要自己用 Esc） */
export function escInScope(i: { insidePanel: boolean; onBodyOrStage: boolean; editable: boolean }): boolean {
  return i.insidePanel || (i.onBodyOrStage && !i.editable)
}

/** 拖宽状态机（纯）：move 夹到 [420,640] 与容器 80%，只有真的动过 end 才给出要保存的宽度（点一下手柄不写盘）；end 幂等（up / cancel / lostpointercapture 会连发） */
export interface ResizeDrag { startX: number; startW: number; container: number; width: number; moved: boolean; ended: boolean }
export const startResize = (startX: number, startW: number, container: number): ResizeDrag => ({ startX, startW, container, width: startW, moved: false, ended: false })
export function stepResize(d: ResizeDrag, ev: { type: 'move'; x: number } | { type: 'end' }): { drag: ResizeDrag; save: number | null } {
  if (d.ended) return { drag: d, save: null }
  if (ev.type === 'move') return { drag: { ...d, moved: true, width: clampSheetWidth(d.startW + (d.startX - ev.x), d.container) }, save: null }
  return { drag: { ...d, ended: true }, save: d.moved ? d.width : null }
}
