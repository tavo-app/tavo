// 渲染层接插件 / 移除插件的入口——组件只 import 这个文件（2026-10-18 P2，取代 attachPluginToChat.ts）。
// 编排逻辑在 pluginChatCore.ts（纯函数，不碰 store / window，node --test 测得了）；这里只负责把 store 与 window.api 绑进去。
// 工具栏 @ 选插件、征询卡「选中即接上」、兜底入口共用这一份（2026-10-16 起的规矩：别在组件里再复制一份接入动作）。
import { useStore } from '../../store'
import { collectLeaves } from '../../layout'
import { openPluginForChat } from './pluginPanelEntry'
import { acceptPluginRev, chatStarting, type PluginChatDeps } from './pluginChatCore'
export * from './pluginChatCore'

/** 接上之后让面板真的出来（P2 Task 13）：接上了的（含本来就接着的 already）逐个走统一的开面板入口，算用户主动（工作栏 / 单页切到对应插件）。
 *  倒着开：最后开的停在当前页签 / 分段，所以排第一的那个留在眼前。只接工具的插件入口里什么都不做（没有面板）。
 *  不再拉宽节点：接入、打开、收回都不改变对话和邻居的位置 */
async function revealAttached(ref: { tabId: string; leafId: string; cwd: string }, ids: readonly string[]): Promise<void> {
  for (const id of [...ids].reverse()) await openPluginForChat(ref, id, undefined, { reveal: true }).catch(() => 'none')
}

/** 绑定 store 与 window.api 的真实现 */
export function pluginChatDeps(ref: { tabId: string; leafId: string; cwd: string }): PluginChatDeps {
  const paneIds = (): readonly string[] => {
    const leaf = useStore.getState().tabs.flatMap((t) => collectLeaves(t.root)).find((l) => l.id === ref.leafId)
    return leaf?.pane.kind === 'agent' ? leaf.pane.pluginIds ?? [] : []
  }
  return {
    attach: (s, ids) => window.api.agentChat.attachPlugin(s, ids),
    detach: (s, id) => window.api.agentChat.detachPlugin(s, id),
    getIds: paneIds,
    setIds: (ids) => useStore.getState().setAgentPluginIds(ref.tabId, ref.leafId, ids),
    acceptRev: acceptPluginRev,
    list: () => window.api.plugins.list(),
    afterAttach: (ids) => { void revealAttached(ref, ids) },
    // 启动中的空态不直写 pane（终审 I1）：AgentChatView 把 starting 报进 markChatStarting
    starting: () => chatStarting(ref.leafId)
  }
}
