import {botToolMountFor,botToolPaneMatch,botToolPluginIds} from '../projectBot/botToolCaller'
import {belongsToProject} from '../../../../shared/teamWorktree'
// 插件面板自动打开 · 渲染层（2026-10-06，视频导演台）。主进程判定见 src/main/plugins/pluginAutoOpen.ts：
// 绑定了插件的 AI 对话调完插件工具、同一项目里没开着它的 autoOpen 面板 → 发 `plugin:autoOpenPanel` 过来，
// 这里把面板开在**调用它的那个对话所在的 Frame**、紧挨着对话右边（找不到时的退路见 autoOpenTarget.ts）。
// 不挪镜头（AI 每调一次就把画面拽走太粗暴），新节点闪一下；同一 Frame 已有这个面板就只闪它。
// P2 Task 13（spec 7.7）：**先查停靠**——调用方对话已接这个插件、要开的就是它的停靠面板 → 落到对话右侧的页签（关过的重开、开着的切过去闪一下），
// 移到画布的聚焦那个节点 / 节点已关就收回页签（判断是纯函数 agentChat/pluginPanelDecide.ts 的 decidePanelOpen）；只有不归停靠管的才进画布。
// 用户主动的入口统一走 agentChat/pluginPanelEntry.ts 的 openPluginForChat（调用本文件的 openPanelAt / applyAutoOpen）；
// 本文件不 import pluginPanelEntry（那边 import 这里，反过来会成环）。
import { useEffect } from 'react'
import type { PluginInfo } from '../../../../shared/types'
import { useStore } from '../../store'
import { panelCaller, pickAutoOpenTarget, botPanelFrame, type AutoOpenRequest } from './autoOpenTarget'
import { collectLeaves } from '../../layout'
import { userPanels } from '../../../../shared/pluginPanelSurface'
import { dockPanelOf } from '../agentChat/pluginDock'
import { decidePanelOpen, dockNodesOf, flashDockTab, type PanelOpenDecision } from '../agentChat/pluginPanelDecide'

/** 按 leafId 现查这条 AI 对话：所在标签页、pane 上的插件列表与停靠状态。不是 AI 对话 / 已关 → undefined */
function agentLeafOf(leafId: string | undefined) {
  if (!leafId) return undefined
  for (const t of useStore.getState().tabs) {
    const leaf = collectLeaves(t.root).find((l) => l.id === leafId)
    if (leaf) return leaf.pane.kind === 'agent' ? { tabId: t.id, pane: leaf.pane } : undefined
  }
  return undefined
}

/** Authoritative attachment at dispatch time, also valid before React receives new props. */
export function chatHasPlugin(leafId: string, id: string): boolean {
  return !!agentLeafOf(leafId)?.pane.pluginIds?.includes(id)
}

/** 开面板入口要的对话身份 { tabId, leafId, cwd }（cwd = pane.cwd，同 PaneView 给 AgentChatView / PluginDockHost 的那个） */
export function chatRefOf(leafId: string | undefined): { tabId: string; leafId: string; cwd: string } | undefined {
  const hit = agentLeafOf(leafId)
  return hit && leafId ? { tabId: hit.tabId, leafId, cwd: hit.pane.cwd } : undefined
}

/** 按当前 store 判断（不执行）；对话找不到 → undefined（当画布处理） */
function decideFor(plugin: PluginInfo | undefined, leafId: string | undefined, pluginId: string, panelId?: string) {
  const hit = agentLeafOf(leafId)
  if (!hit || !leafId) return undefined
  const node = dockNodesOf(useStore.getState().canvas.frames, leafId).get(pluginId)
  const d = decidePanelOpen({ pluginId, panelId, pluginIds: hit.pane.pluginIds ?? [], dockPanel: dockPanelOf(plugin), moved: hit.pane.dock?.moved ?? [], dockNodeId: node?.nodeId })
  return { tabId: hit.tabId, leafId, node, d }
}

/** 只看会怎么落地、不执行（mcpHandler 据此决定要不要 Frame） */
export function previewPanelOpen(plugin: PluginInfo | undefined, leafId: string | undefined, pluginId: string, panelId?: string): PanelOpenDecision['k'] {
  return decideFor(plugin, leafId, pluginId, panelId)?.d.k ?? 'canvas'
}

/** 开面板请求先看停靠（spec 7.7）：返回落地方式；'canvas' = 不归停靠管（没接 / 点名了别的面板 / 没有可停靠面板 / 对话找不到），调用方照旧进画布。
 *  reveal（Ruling 10）：用户主动打开时工作栏或单页跟过去、移出节点把镜头移过去；AI / 工具调用后自动开只闪，不切走、不挪镜头 */
export function routeToDock(plugin: PluginInfo | undefined, leafId: string | undefined, pluginId: string, panelId?: string, reveal = false): PanelOpenDecision['k'] {
  const r = decideFor(plugin, leafId, pluginId, panelId)
  if (!r) return 'canvas'
  const st = useStore.getState()
  const { d } = r
  switch (d.k) {
    case 'tab': st.applyAgentDock(r.tabId, r.leafId, { k: 'open', id: d.id }); flashDockTab(r.leafId, d.id, reveal); break
    case 'dock-back': st.applyAgentDock(r.tabId, r.leafId, { k: 'dockBack', id: d.id }); flashDockTab(r.leafId, d.id, reveal); break
    case 'canvas-focus':
      // 移出的节点还在画布上：闪它；用户主动点的、又正看着画布 → 镜头移过去（不切视图：在分屏里点徽标不该把人拽去画布）
      if (reveal && r.node && st.viewMode === 'canvas') st.focusCanvasNode(r.node.frameId, d.nodeId)
      st.flashNode(d.nodeId)
      break
  }
  return d.k
}

type OpenResult = PanelOpenDecision['k'] | 'none'

/** All conversation origins use the same decision, one plugin inventory and one actual destination.
 * A host flash hint is not evidence of a live canvas node in THIS caller's frame. */
export async function applyAutoOpen(req: AutoOpenRequest, known?: PluginInfo, reveal = false): Promise<OpenResult> {
  const plugin = known ?? (await window.api.plugins.list()).find((p) => p.id === req.pluginId)
  const panel = userPanels(plugin?.panels).find((p) => p.id === req.panelId)
  if (!plugin || !panel || plugin.enabled === false) return 'none'
  if(req.botConversation){
    const key=req.botConversation,leafId=req.agentLeafId
    if(!leafId)return 'none'
    const mount=botToolMountFor(key,{leafId,nodeId:req.agentNodeId})
    if(!mount)return 'none'
    const snap=await window.api.projectBots.readToolConversation(key,mount)
    if(!snap.ok||botToolPluginIds(key,snap.value,req.agentSessionId)===null||botToolMountFor(key,{leafId,nodeId:req.agentNodeId})!==mount)return 'none'
  }
  const caller = panelCaller(useStore.getState().canvas.frames, req)
  if (!caller || (!req.botConversation && caller.leafId && !agentLeafOf(caller.leafId))) return 'none'
  req = { ...req, agentLeafId: caller.leafId }
  if (!req.dockOf && !req.botConversation) {
    const route = routeToDock(plugin, req.agentLeafId, req.pluginId, req.panelId, reveal)
    if (route !== 'canvas') return route
  }
  const st = useStore.getState()
  const leaves = st.tabs.flatMap((t) => collectLeaves(t.root))
  const botFrame=req.botConversation?botPanelFrame(st.canvas.frames,req):undefined
  if(req.botConversation){
    const project=st.projects.find(p=>p.id===req.botConversation!.projectId)
    if(!botFrame||!project||!belongsToProject(req.project,project.path)||!leaves.some(l=>l.id===req.agentLeafId&&botToolPaneMatch(l.pane,req.botConversation)))return 'none'
  }
  const target = pickAutoOpenTarget({
    frames: botFrame?[botFrame]:st.canvas.frames, projects: st.projects, req, viewport: st.canvas.viewport, view: { w: window.innerWidth, h: window.innerHeight },
    pluginsOfLeaf: (leafId) => { const p = leaves.find((l) => l.id === leafId)?.pane; return p?.kind === 'agent' ? p.pluginIds ?? [] : [] }
  })
  if (!target) return 'none'
  if (target.kind === 'existing') { st.flashNode(target.nodeId); return 'canvas' }
  let frameId: string, x: number, y: number
  if (target.kind === 'new-frame') {
    if(req.botConversation)return 'none'
    // 对话在分屏里、画布上还没有这个项目的 Frame：建在视口中间（与双击空白处新建同一入口）
    const had = new Set(st.canvas.frames.map((f) => f.id))
    await st.addProjectFrame(target.projectId, target.x - 60, target.y - 17)
    const made = useStore.getState().canvas.frames.find((f) => !had.has(f.id) && f.projectId === target.projectId)
    if (!made) return 'none'
    frameId = made.id; x = 24; y = 24
  } else ({ frameId, x, y } = target)
  const before = new Set(useStore.getState().canvas.frames.find((f) => f.id === frameId)?.nodes.map((n) => n.id) ?? [])
  useStore.getState().addComponentNode(frameId, 'plugin-panel', x, y, panel.defaultSize.w, panel.defaultSize.h, { pluginId: plugin.id, panelId: panel.id, ...(req.dockOf ? { dockOf: req.dockOf } : {}) })
  const fresh = useStore.getState().canvas.frames.find((f) => f.id === frameId)?.nodes.find((n) => !before.has(n.id) && n.component?.type === 'plugin-panel')
  if (!fresh) return 'none'
  // 节点标题与手动打开一致（CanvasStage onOpenPanel）：插件名，多面板的插件带面板名
  useStore.getState().renameNode(frameId, fresh.id, userPanels(plugin.panels).length > 1 ? `${plugin.displayName} · ${panel.title}` : plugin.displayName)
  useStore.getState().flashNode(fresh.id)
  return 'canvas'
}

/** An explicit panel id is exact: never substitute the default if it is missing/hidden. */
export async function openPanelAt(pluginId: string, at: { leafId?: string; project: string }, panelId?: string, reveal = false): Promise<OpenResult> {
  const plugin = (await window.api.plugins.list()).find((p) => p.id === pluginId)
  const panels = userPanels(plugin?.panels)
  const panel = panelId ? panels.find((p) => p.id === panelId) : panels.find((p) => p.autoOpen) ?? panels[0]
  if (!plugin || !panel) return 'none'
  return applyAutoOpen({ pluginId, panelId: panel.id, project: at.project, agentLeafId: at.leafId }, plugin, reveal)
}

/** App 里挂一次 */
export function useAutoOpenPanels(): void {
  useEffect(() => window.api.plugins.onAutoOpenPanel((req) => { void applyAutoOpen(req).catch(() => {}) }), [])
}
