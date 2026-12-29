// 开面板的落地判断（P2，spec 7.7）：已接且有停靠面板 → 页签（关过的重开、开着的切过去闪一下）；移到画布的 → 聚焦那个节点（节点已被用户关掉 → 收回页签）；
// 没接的插件 / 点名了别的面板 / 没有可停靠面板 → 画布旁开（与今天一致）。
// 这个文件不 import store（node --test 直接加载）：纯判断 + 「页签闪一下」的 window 事件（派发只在调用时碰 window）。
// 绑定 store 的入口在 pluginPanelEntry.ts（它 `export *` 本文件，组件只 import 那边）；画布侧的落地在 plugins/autoOpenPanel.ts。
// 「建 Frame 加锁」不做（范围裁决 6：addProjectFrame 同步、有同项目守卫）；重复开的真因是去重看不见停靠页签，这里一并解决。
import type { CanvasFrame } from '../../store/canvas/types'

export type PanelOpenDecision = { k: 'tab'; id: string } | { k: 'canvas-focus'; nodeId: string } | { k: 'dock-back'; id: string } | { k: 'canvas'; panelId?: string }

/** 开面板请求怎么落地：pluginIds = 这条对话接着的插件；dockPanel = 这个插件的停靠面板（dockPanelOf，没有 = null）；
 *  moved = pane.dock.moved；dockNodeId = 画布上属于这条对话的移出节点（dockNodesOf，没有 = 已被用户关掉） */
export function decidePanelOpen(o: { pluginId: string; panelId?: string; pluginIds: readonly string[]; dockPanel: string | null; moved: readonly string[]; dockNodeId?: string }): PanelOpenDecision {
  if (!o.pluginIds.includes(o.pluginId) || !o.dockPanel || (o.panelId && o.panelId !== o.dockPanel)) return { k: 'canvas', panelId: o.panelId }
  if (o.moved.includes(o.pluginId)) return o.dockNodeId ? { k: 'canvas-focus', nodeId: o.dockNodeId } : { k: 'dock-back', id: o.pluginId }
  return { k: 'tab', id: o.pluginId }
}

/** 画布上「属于这条对话的移出节点」：component.type==='plugin-panel' 且 props.dockOf===leafId，返回 pluginId → 节点位置。
 *  dock.moved 不是唯一事实来源（removeNode 关节点时没有钩子，13.6）——读的时候以画布上真有没有这个节点为准 */
export function dockNodesOf(frames: readonly CanvasFrame[], leafId: string): Map<string, { frameId: string; nodeId: string }> {
  const out = new Map<string, { frameId: string; nodeId: string }>()
  for (const f of frames) for (const n of f.nodes) {
    const p = n.component?.type === 'plugin-panel' ? n.component.props : undefined
    if (p && p.dockOf === leafId && typeof p.pluginId === 'string') out.set(p.pluginId, { frameId: f.id, nodeId: n.id })
  }
  return out
}

/** dockNodesOf 的插件 id 串成稳定字符串（排序去重、\u0000 分隔，没有 = ''）：给 zustand selector 用——selector 不能返回新的 Map / Set（会无限重渲染，#185）。
 *
 *  每次 store 变化（含平移画布）**每个对话**都会跑一次：51 个对话 × 161 个节点，启动时这一项就占 92ms（2026-10-19 能效核采样）。
 *  所以按 frames 数组本身缓存「全部对话的 key」：store 里 frames 是不可变的（改任何节点都换新数组），同一个数组只扫一遍，
 *  51 个对话共用；数组换了缓存自然失效（WeakMap，不留旧数组）。 */
const dockKeyIndex = new WeakMap<readonly CanvasFrame[], Map<string, string>>()
export function dockNodeKey(frames: readonly CanvasFrame[], leafId: string): string {
  let index = dockKeyIndex.get(frames)
  if (!index) {
    const ids = new Map<string, Set<string>>()
    for (const f of frames) for (const n of f.nodes) {
      const p = n.component?.type === 'plugin-panel' ? n.component.props : undefined
      if (p && typeof p.dockOf === 'string' && typeof p.pluginId === 'string') {
        let set = ids.get(p.dockOf)
        if (!set) ids.set(p.dockOf, (set = new Set()))
        set.add(p.pluginId)
      }
    }
    index = new Map([...ids].map(([leaf, set]) => [leaf, [...set].sort().join('\u0000')]))
    dockKeyIndex.set(frames, index)
  }
  return index.get(leafId) ?? ''
}

/** 「页签闪一下」的 window 事件：PluginDockHost 监听，detail.leafId 是自己的才处理 */
export const DOCK_FLASH_EVENT = 'eas:dock-flash'
/** reveal：用户主动打开（徽标、@ 已接行、征询卡接上后、资源链接、收回到侧面板）→ 右挂或单页都显示目标插件；
 *  AI 的 plugin_open_panel 与工具调用后自动开 → false，只闪不切（Ruling 10：别把用户正在打字的对话藏起来） */
export interface DockFlashDetail { leafId: string; id: string; reveal: boolean }

export function flashDockTab(leafId: string, id: string, reveal = false): void {
  window.dispatchEvent(new CustomEvent<DockFlashDetail>(DOCK_FLASH_EVENT, { detail: { leafId, id, reveal } }))
}
