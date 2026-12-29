import { useStore } from '../../store'
import type { PluginInfo } from '../../../../shared/types'

import { pickChatFrame } from './pluginChatFrame'

/** 新开一个绑定 plugin 的对话节点并把画布挪过去。frameId / root 不给就自动挑 */
export async function openPluginChat(plugin: PluginInfo, at?: { frameId: string; root: string }): Promise<{ ok: true } | { ok: false; reason: 'no-frame' }> {
  const st = useStore.getState()
  const target = at ?? pickChatFrame({
    frames: st.canvas.frames, projects: st.projects, canvasSel: st.canvasSel, viewport: st.canvas.viewport,
    view: { w: window.innerWidth, h: window.innerHeight }
  })
  if (!target) return { ok: false, reason: 'no-frame' }
  const leafId = await st.addAgentNode(target.frameId, {
    cwd: target.root,
    // 自家插件（eas）harness 无关：cli 不钉死；Claude / Codex 插件用它所属的 CLI 起会话
    ...(plugin.cli === 'eas' ? {} : { cli: plugin.cli }),
    pluginIds: [plugin.id],
    ...(plugin.defaultPrompt ? { draft: plugin.defaultPrompt } : {})
  })
  const node = useStore.getState().canvas.frames.find((f) => f.id === target.frameId)?.nodes.find((n) => n.leafId === leafId)
  if (node) useStore.getState().focusCanvasNode(target.frameId, node.id)
  return { ok: true }
}
