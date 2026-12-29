import type { AssetRef, AssetScope, AssetResult } from '../../../../shared/assetTransfer.ts'
import { resolveSpaceId, spaceOfFrame } from '../../../../shared/spaces.ts'
import type { PaneState } from '../../layout'
import { useStore } from '../../store'
import { projectIdOfFrame } from '../../store/canvasSlice'
import { paneForFile } from './media'
import { manualAssetDecision } from '../../store/canvas/manualAssetPlacement'
import { artifactNode } from '../../store/canvas/artifactNode'
import { insertPointInFrame } from './dropPoint'
export type ShelfContext = AssetScope & { leafId: string; frameId: string }
export type CanvasLanding = { kind: 'canvas'; frameId: string; centerX?: number; top?: number }
/** 这个节点还在原处、此刻看得见：画布模式、Frame 没收起、没被别的模块最大化盖住、空间与项目都没换。
 *  项目 Bot 的节点没有 chatId，只问到这里；普通对话还要对上是同一段（stillHere） */
export function nodeStillHere(at: Omit<ShelfContext, 'historyKey'>) {
  const s = useStore.getState(),
    f = s.canvas.frames.find((x) => x.id === at.frameId),
    n = f?.nodes.find((x) => x.leafId === at.leafId)
  return s.viewMode === 'canvas' &&
    !!f &&
    !f.collapsed &&
    (!s.maximizedNode || s.maximizedNode.nodeId === at.moduleId) &&
    spaceOfFrame(f.id, s.canvas.frames, s.projects, s.spaces) ===
      resolveSpaceId(s.canvas.activeSpaceId, s.spaces) &&
    projectIdOfFrame(s.canvas.frames, at.frameId) === at.projectId &&
    n?.id === at.moduleId
    ? n
    : undefined
}
export function stillHere(ctx: ShelfContext): boolean {
  const n = nodeStillHere(ctx)
  return !!n && (n.chatId ?? n.id) === ctx.historyKey
}
export function canvasLanding(
  el: Element | null,
  x: number,
  y: number,
  ctx: ShelfContext
): CanvasLanding | null {
  if (
    !el ||
    el.closest(
      '.cframe-head,.cfile-node,.pane,[data-node-id],.cnode-waiting,.cframe-rz,button,[role=dialog]'
    )
  )
    return null
  const dom = el.closest<HTMLElement>('.cframe[data-fid]'),
    vp = document.querySelector('.canvas-viewport')
  if (!dom || !vp) return null
  const s = useStore.getState(),
    f = s.canvas.frames.find((f) => f.id === dom.dataset.fid)
  if (!f || f.collapsed || projectIdOfFrame(s.canvas.frames, f.id) !== ctx.projectId || s.maximizedNode)
    return null
  const p = insertPointInFrame({ x, y }, vp.getBoundingClientRect(), s.canvas.viewport, f, 0)
  return { kind: 'canvas', frameId: f.id, centerX: p.px, top: p.py }
}
// keepMaximized (the shelf's row button, Task 6A): a fallback placement while this chat is maximized lands in the Frame
// behind it and leaves the chat maximized (the caller says so in its status line). Without it — the bottom box popover's
// 「放置」— the chat is restored and the canvas focuses the node, as before.
export async function placeConversationAsset(
  ctx: ShelfContext,
  ref: AssetRef,
  to: CanvasLanding,
  alive: () => boolean,
  opts?: { keepMaximized?: boolean }
): Promise<AssetResult<{ nodeId: string; reused: boolean }>> {
  if (!alive() || !stillHere(ctx) || ref.projectId !== ctx.projectId) return { ok: false, reason: 'scope' }
  const auth = await window.api.assetShelf.resolve(ctx.projectId, ref)
  if (!auth.ok) return auth
  const s = useStore.getState(),
    f = s.canvas.frames.find((f) => f.id === to.frameId)
  const target = document.querySelector('.cframe[data-fid="' + CSS.escape(to.frameId) + '"]')
  if (
    !alive() ||
    !stillHere(ctx) ||
    !f ||
    f.collapsed ||
    (to.centerX !== undefined && s.maximizedNode) ||
    projectIdOfFrame(s.canvas.frames, f.id) !== ctx.projectId ||
    !target
  )
    return { ok: false, reason: 'scope' }
  // 落哪种节点只问 previewOf（经 paneForFile）：html → 网页、只读查看器（含 PDF / 3D）→ image、其余 → code
  const { path } = auth.value,
    pane: PaneState = paneForFile(path)
  const choice = manualAssetDecision(f.nodes, pane)
  if (choice.kind === 'full') return { ok: false, reason: 'full' }
  const fallback = to.centerX === undefined
  const source = f.nodes.find((n) => n.id === ctx.moduleId)
  const w = pane.kind === 'web' ? 320 : pane.kind === 'image' ? 260 : 300
  if (choice.kind === 'create')
    s.addFileNode(
      f.id,
      pane,
      fallback ? (source ? source.x + source.w + 16 : 16) : to.centerX! - w / 2,
      to.top ?? source?.y ?? 48,
      { manualHandoff: true, readOnly: true }
    )
  const current = useStore.getState(),
    n = artifactNode(current.canvas.frames.find((x) => x.id === f.id)?.nodes ?? [], pane)
  if (!n) return { ok: false, reason: 'full' }
  if (fallback || choice.kind === 'reuse') {
    if (!current.maximizedNode) current.focusCanvasNode(f.id, n.id)
    else if (!opts?.keepMaximized) {
      current.setMaximizedNode(null)
      current.focusCanvasNode(f.id, n.id)
    }
  }
  if (choice.kind === 'reuse') current.flashNode(n.id)
  return { ok: true, value: { nodeId: n.id, reused: choice.kind === 'reuse' } }
}
