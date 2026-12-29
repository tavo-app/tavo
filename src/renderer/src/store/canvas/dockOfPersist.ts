// 「移到画布」的插件面板节点跨重启认主（P2 Task 13 修复第 1 轮）。
// 运行时 props.dockOf = 发起的那条对话的 leafId（徽标 ↗、「↙ 收回到侧面板」、dockNodesOf 都认它）；但 leafId 不落盘
// （persist.ts 剥掉、重启后 materializeCanvas 经 openAgentPane 建新 leaf），而 pane.dock.moved 是落盘的——
// 不换算的话重启后移出节点认不回主人：收回按钮消失、点徽标收回页签时旧节点还在（两份面板）、再移到画布又开一个。
// 所以：落盘时换成那条对话的**画布节点 id**（props.dockOfNode，节点 id 落盘且不变）；恢复时在对话节点回填新 leafId 的同一处换回 dockOf。
// 对话不在画布上（纯分屏，不落盘）就直接丢掉，节点按普通面板处理。纯函数、只 import type（node --test 直接加载）。
import type { CanvasFrame, CanvasNode } from './types'

type Component = CanvasNode['component']
type Props = Record<string, unknown>
const PANEL = 'plugin-panel'

/** 插件面板节点、且 props 是普通对象才处理。坏存档里 props 可能是字符串 / 数字 / 布尔 / 数组：`'x' in "str"` 会抛 TypeError，
 *  而这些函数跑在 sanitizeCanvas 的 try/catch 里——抛了整份存档就兜底成空场景（修复第 2 轮，复审实测）。不是普通对象一律原样放过 */
function panelProps(component: Component): Props | null {
  const p: unknown = component?.type === PANEL ? component.props : undefined
  return p && typeof p === 'object' && !Array.isArray(p) ? (p as Props) : null
}

/** leafId → 画布上挂着它的节点 id（所有 Frame） */
export function leafNodeIndex(frames: readonly CanvasFrame[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const f of frames) for (const n of f.nodes) if (n.leafId) out.set(n.leafId, n.id)
  return out
}

/** 落盘：插件面板节点的 dockOf（leafId）→ dockOfNode（对话节点 id）；找不到对话节点就丢掉。没有 dockOf 的原样返回同一个对象 */
export function persistDockOf(component: Component, leafToNode: ReadonlyMap<string, string>): Component {
  const props = panelProps(component)
  if (!component || !props || typeof props.dockOf !== 'string') return component
  const { dockOf, ...rest } = props
  const nodeId = leafToNode.get(dockOf as string)
  return { ...component, props: { ...rest, ...(nodeId ? { dockOfNode: nodeId } : {}) } }
}

/** 读回：盘上的 dockOf 一定是旧 leafId（leafId 不落盘），丢掉；认主只靠 dockOfNode。没有就原样返回同一个对象 */
export function dropStaleDockOf(component: Component): Component {
  const props = panelProps(component)
  if (!component || !props || !('dockOf' in props)) return component
  const { dockOf: _stale, ...rest } = props
  return { ...component, props: rest }
}

/** 恢复：对话节点 nodeId 换上新 leaf 后，把 dockOfNode === nodeId 的插件面板节点改写成 dockOf = leafId（去掉 dockOfNode，运行时只留一种认主字段）。
 *  没有可改的返回原数组（zustand 按引用判变化） */
export function relinkDockOf(frames: CanvasFrame[], nodeId: string, leafId: string): CanvasFrame[] {
  let changed = false
  const next = frames.map((f) => {
    let hit = false
    const nodes = f.nodes.map((n) => {
      const props = panelProps(n.component)
      if (!n.component || !props || props.dockOfNode !== nodeId) return n
      hit = true
      const { dockOfNode: _node, ...rest } = props
      return { ...n, component: { ...n.component, props: { ...rest, dockOf: leafId } } }
    })
    if (!hit) return f
    changed = true
    return { ...f, nodes }
  })
  return changed ? next : frames
}
