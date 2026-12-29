// 开插件面板的唯一入口（P2 Task 13，spec 7.7）——五个入口都只调这里：征询卡 / @ 接上后（pluginChatActions 的 afterAttach）、
// @ 已接行与徽标 / 工作栏 / 对话标签（AgentChatView、ChatToolbar、PluginDockHost）、AI 的 plugin_open_panel（mcpHandler）、资源链接（ToolResourceLink）；
// 工具调用后自动开（主进程推）走 autoOpenPanel.applyAutoOpen，它开头是同一道「先查停靠」（routeToDock）。
// 判断是纯函数 pluginPanelDecide.ts（本文件 `export *` 它，组件只 import 这边）；落地（store / 画布）在 plugins/autoOpenPanel.ts。
// 「主动 / 自动」（Ruling 10）：用户点的传 { reveal: true }——右挂或单页切到该插件、移出节点把镜头移过去；AI 与工具调用后自动开不传，只闪不切。
import { useMemo } from 'react'
import { useStore } from '../../store'
import { projectRootOf } from '../../../../shared/roleWorktree'
import { dockPanelOf } from './pluginDock'
import { applyAutoOpen, chatRefOf, openPanelAt, previewPanelOpen } from '../plugins/autoOpenPanel'
import { dockNodeKey, dockNodesOf, flashDockTab, type PanelOpenDecision } from './pluginPanelDecide'
import { panelBusyKey } from '../plugins/panelBusy'
import { confirmPanelInterrupt } from '../plugins/panelBusyConfirm'
import type { T } from '../../../../shared/i18n/index.ts'
export * from './pluginPanelDecide'
export { chatRefOf }

export type ChatRef = { tabId: string; leafId: string; cwd: string }
const NONE: ReadonlySet<string> = new Set()

async function pluginInfo(pluginId: string) {
  return (await window.api.plugins.list().catch(() => [])).find((p) => p.id === pluginId)
}

/** 打开 / 切到这条对话里某个插件的面板。返回实际落地方式；'none' = 画布那一支也没开出来（插件没有面板 / 找不到落点） */
export async function openPluginForChat(ref: ChatRef, pluginId: string, panelId?: string, opts?: { reveal?: boolean }): Promise<PanelOpenDecision['k'] | 'none'> {
  return openPanelAt(pluginId, { leafId: ref.leafId, project: projectRootOf(ref.cwd) }, panelId, opts?.reveal === true).catch(() => 'none')
}

/** 这条请求会怎么落地（不执行）：mcpHandler 据此决定要不要 Frame——落到页签 / 聚焦 / 收回的，分屏里的对话也能用 plugin_open_panel */
export async function panelOpenDecision(leafId: string, pluginId: string, panelId?: string): Promise<PanelOpenDecision['k']> {
  return previewPanelOpen(await pluginInfo(pluginId), leafId, pluginId, panelId)
}

/** 页签「移到画布」（徽标菜单 / 页签栏 ⋯）：在对话旁边另开一个带 dockOf 的画布节点，开出来了才把页签移走（dock.moved）——
 *  开不出来（项目不在画布上等）就什么都不改，免得面板凭空消失；返回 false 由调用方说一句人话 */
export async function movePluginToCanvas(ref: ChatRef, pluginId: string): Promise<boolean> {
  const panelId = dockPanelOf(await pluginInfo(pluginId))
  if (!panelId) return false
  // 画布上已经有这条对话的移出节点（比如上次移出后又被收回失败）：直接认它，不开第二个
  if (!dockNodesOf(useStore.getState().canvas.frames, ref.leafId).has(pluginId)) {
    // project 用项目根：worktree 里的分屏对话（画布上没有节点）要靠它找同项目 Frame / 新建 Frame，原文 cwd 对不上任何项目就开不出来
    await applyAutoOpen({ pluginId, panelId, project: projectRootOf(ref.cwd), agentLeafId: ref.leafId, dockOf: ref.leafId }).catch(() => {})
  }
  if (!dockNodesOf(useStore.getState().canvas.frames, ref.leafId).has(pluginId)) return false
  useStore.getState().applyAgentDock(ref.tabId, ref.leafId, { k: 'move', id: pluginId })
  return true
}

/** 收回到侧面板（画布节点标题栏 ↙ / 徽标菜单）：关掉画布上那个移出节点，回到页签并切过去闪一下（用户主动） */
export function dockPluginBack(ref: { tabId: string; leafId: string }, pluginId: string): void {
  const st = useStore.getState()
  const node = dockNodesOf(st.canvas.frames, ref.leafId).get(pluginId)
  if (node) st.removeNode(node.frameId, node.nodeId)
  st.applyAgentDock(ref.tabId, ref.leafId, { k: 'dockBack', id: pluginId })
  flashDockTab(ref.leafId, pluginId, true)
}

/** 「收回到侧面板」的界面入口（画布节点 ↙ / 徽标菜单，2026-10-19 审查补）：收回会关掉画布节点、在页签里开一个新面板，
 *  画布上那个面板说自己还在忙（panelBusy.ts，键是画布节点键）就先确认——和反方向的「移到画布」对称 */
export function dockPluginBackConfirmed(ref: { tabId: string; leafId: string }, pluginId: string, name: string, tr: T): void {
  const node = dockNodesOf(useStore.getState().canvas.frames, ref.leafId).get(pluginId)
  if (!node) { dockPluginBack(ref, pluginId); return }
  confirmPanelInterrupt(panelBusyKey({ nodeId: node.nodeId, pluginId }), name, 'dockBack', tr, () => dockPluginBack(ref, pluginId))
}

/** 画布上确实存在、属于这条对话的移出节点所属插件（给 pluginBadges 的 movedOnCanvas）。selector 只取字符串键，内容不变就是同一个 Set */
export function useMovedOnCanvas(leafId: string): ReadonlySet<string> {
  const key = useStore((s) => dockNodeKey(s.canvas.frames, leafId))
  return useMemo(() => (key ? new Set(key.split('\u0000')) : NONE), [key])
}
