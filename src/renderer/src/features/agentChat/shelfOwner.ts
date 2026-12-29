// Shared with the MCP panel route: never send an unbound/managed pane to a personal history drawer.
import type { AppState } from '../../store'
import { projectIdOfFrame } from '../../store/canvasSlice'
import type { ShelfContext } from '../canvas/placeConversationAsset'
export function shelfOwner(s: AppState, leafId: string, personal: boolean): ShelfContext | null {
  if (!personal) return null
  for (const f of s.canvas.frames) {
    const n = f.nodes.find((n) => n.leafId === leafId)
    if (!n) continue
    const projectId = projectIdOfFrame(s.canvas.frames, f.id)
    if (!projectId || !s.projects.some((p) => p.id === projectId)) return null
    return { projectId, leafId, frameId: f.id, moduleId: n.id, historyKey: n.chatId ?? n.id }
  }
  return null
}
