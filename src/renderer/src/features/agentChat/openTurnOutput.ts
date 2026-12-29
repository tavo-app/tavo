// 产出物弹窗里「点一个文件直达」的执行体（2026-10-14）。放在 mcpHandler 之外：那里的 open_* 块有测试钉着「AI 放产物不抢镜头、不 setViewMode」，
// 而这里是**用户主动点**，聚焦 / 切视图是它的本意。重开仍经 runCanvasTool 走和 canvas_open_file 同一条路径校验。
import { useStore } from '../../store'
import { collectLeaves } from '../../layout'
import { runCanvasTool } from '../../mcpHandler'

/** 产出物弹窗里点一个文件：节点还在就聚焦它；不在了（用户关了 / 重启过）按路径重新放进所属 Frame。
 *  重开走和 canvas_open_file 同一条路径校验（safePath + 文件存在检查），所以弹窗不会成为绕过项目边界的入口。 */
export async function openTurnOutput(o: { path: string; frameId?: string; nodeId?: string }, leafId: string | undefined): Promise<{ ok: boolean; error?: string }> {
  try {
    const st = useStore.getState()
    if (o.nodeId) {
      const frame = st.canvas.frames.find((f) => f.id === o.frameId && f.nodes.some((n) => n.id === o.nodeId))
      if (frame) {
        if (st.viewMode !== 'canvas') st.setViewMode('canvas')
        st.ensureSpaceForFrame(frame.id)
        st.focusCanvasNode(frame.id, o.nodeId)
        return { ok: true }
      }
    }
    // 节点没了：按路径重开。身份从「这个对话节点」推出来（同 publishExistingReport）
    const frame = st.canvas.frames.find((f) => f.nodes.some((n) => n.leafId === leafId))
    const agentNode = frame?.nodes.find((n) => n.leafId === leafId)
    const leaf = st.tabs.flatMap((tab) => collectLeaves(tab.root)).find((l) => l.id === leafId && l.pane.kind === 'agent')
    const project = st.projects.find((p) => p.id === frame?.projectId)
    if (!frame || !agentNode || !leaf || leaf.pane.kind !== 'agent') return { ok: false, error: 'chat-gone' }
    await runCanvasTool('canvas_open_file', { path: o.path }, { agentLeafId: leafId, agentNodeId: agentNode.id, agentSessionId: leaf.pane.sessionId, ...(project?.path ? { project: project.path } : {}) })
    const fresh = useStore.getState()
    const hit = fresh.canvas.frames.flatMap((f) => f.nodes.map((n) => ({ f, n }))).find(({ n }) => (n.pane as { filePath?: string } | undefined)?.filePath === o.path)
    if (hit) { fresh.ensureSpaceForFrame(hit.f.id); fresh.focusCanvasNode(hit.f.id, hit.n.id) }
    return { ok: true }
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) } }
}

