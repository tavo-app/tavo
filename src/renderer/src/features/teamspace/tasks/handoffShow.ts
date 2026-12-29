// 「切到这条对话」与「追加后把光标放进输入框」的调用顺序（纯编排，store 经 ShowApi 注入；node --test 测调用序列）。
// 只切视图 / 选中 / 聚焦，不写也不发任何东西（handoffNoSend.test.ts 把本文件列在纯流程闭包里）。
import type { HandoffBinding } from './handoffBindings.ts'

export interface ShowApi {
  viewMode(): string
  setViewMode(m: 'canvas' | 'split'): void
  activeSpaceId(): string
  setActiveSpace(id: string): void
  /** 这条 leaf 对应的画布节点（没有 → 分屏里开的） */
  nodeOfLeaf(leafId: string): { frameId: string; nodeId: string } | null
  /** Frame 所在的空间 */
  spaceOfFrame(frameId: string): string | null
  /** 平移过去；会先切到节点所在空间（setActiveSpace 会按空间默认视图改 viewMode、换当前项目、清选区） */
  focusCanvasNode(frameId: string, nodeId: string): void
  setCanvasSel(keys: string[]): void
  tabOfLeaf(leafId: string): { id: string; projectId: string | null } | null
  setActiveProject(id: string | null): void
  setActiveTab(id: string): void
}

/** 切到这条对话，返回它此刻是否在当前视图里看得见。
 *  有画布节点：**先** focusCanvasNode（它可能切空间，切空间会按空间 defaultView 把视图改回分屏、换项目、清选区），
 *  **再**切画布视图、对齐项目、最后选中——顺序反了，默认视图 = 分屏的空间会把刚切好的画布又切回分屏。
 *  切完再核一次：视图是画布且停在节点所在空间；不是就重来一次（切空间 → 画布 → 平移）。
 *  没有画布节点（分屏里开的 / 项目没 Frame）：切空间 + 分屏 + 切到它所在的项目与标签页。 */
export function showBinding(api: ShowApi, b: HandoffBinding): boolean {
  const at = api.nodeOfLeaf(b.leafId)
  const tab = api.tabOfLeaf(b.leafId)
  if (at) {
    api.focusCanvasNode(at.frameId, at.nodeId)
    if (api.viewMode() !== 'canvas') api.setViewMode('canvas')
    const sp = api.spaceOfFrame(at.frameId)
    const visible = (): boolean => api.viewMode() === 'canvas' && (!sp || api.activeSpaceId() === sp)
    if (!visible() && sp) {
      api.setActiveSpace(sp)
      if (api.viewMode() !== 'canvas') api.setViewMode('canvas')
      api.focusCanvasNode(at.frameId, at.nodeId)
    }
    if (tab?.projectId) api.setActiveProject(tab.projectId)
    api.setCanvasSel(['n:' + at.frameId + ':' + at.nodeId]) // 选中放最后：切空间会清选区
    return visible()
  }
  if (api.activeSpaceId() !== b.spaceId) api.setActiveSpace(b.spaceId)
  if (api.viewMode() === 'canvas') api.setViewMode('split')
  if (tab) {
    api.setActiveProject(tab.projectId)
    api.setActiveTab(tab.id)
  }
  return api.viewMode() === 'split' && !!tab
}

export interface FocusApi {
  /** 轮询直到 cond 成立或超时 */
  waitFor(cond: () => boolean): Promise<boolean>
  /** 输入框的聚焦入口登记了没有 */
  ready(): boolean
  raf(cb: () => void): void
  focus(): boolean
}
/** 追加后聚焦：等输入框登记 → 等两帧（追加的文字经 setState 写进输入框，要等它渲染、光标位置才是追加后的末尾；同插件 ui/message 的做法）→ 聚焦。
 *  返回是否真的聚焦了；没等到登记就算了（文字已经在里面） */
export async function focusAfterFill(api: FocusApi): Promise<boolean> {
  if (!(await api.waitFor(api.ready))) return false
  return new Promise((resolve) => api.raf(() => api.raf(() => { try { resolve(api.focus()) } catch { resolve(false) } })))
}
