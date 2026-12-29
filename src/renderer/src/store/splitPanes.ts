// 分屏模式（没有画布 Frame）里的「一次打开多个发布页」：把各平台页面开成对话右侧并排的网页格子。
// 纯函数（只算布局树，不碰 store / DOM），tabsSlice.openWebPanes 负责写回。增 / 复用 / 替换的规则与画布里的分屏共用 planSplit。
import { collectLeaves, replaceLeaf, type LayoutNode, type LeafNode, type SplitNode } from '../layout.ts'
import { planSplit, type SplitWant } from './canvas/splitLayout.ts'

export interface WorkspaceSplitRequest { pluginId: string; cells: SplitWant[]; published: string[]; max: number }
export interface WorkspaceSplitResult { opened: string[]; reused: string[]; replaced: Array<{ out: string; in: string }> }

/** 对话占的宽度比例：右边的网页格子才是这次的主角，格子越多对话让得越多（发布页太窄没法用） */
const chatRatio = (n: number) => (n <= 1 ? 0.5 : n === 2 ? 0.4 : 0.3)

const companionOf = (l: LeafNode) => (l.pane.kind === 'web' ? l.pane.companion : undefined)

/** n 个叶子按 splitLayout 的栅格（≤3 一行，4 个 2×2，5–6 个 3×2）等分成一棵树 */
function gridOf(leaves: LeafNode[], newId: (p: string) => string): LayoutNode {
  const k = leaves.length
  const cols = k <= 3 ? Math.max(1, k) : k === 4 ? 2 : 3
  const chain = (items: LayoutNode[], dir: 'row' | 'column'): LayoutNode =>
    items.length === 1 ? items[0] : ({ type: 'split', id: newId('split'), dir, ratio: 1 / items.length, children: [items[0], chain(items.slice(1), dir)] } satisfies SplitNode)
  const rows: LayoutNode[] = []
  for (let i = 0; i < k; i += cols) rows.push(chain(leaves.slice(i, i + cols), 'row'))
  return chain(rows, 'column')
}

export function applyWorkspacePanes(
  root: LayoutNode,
  anchorLeafId: string,
  req: WorkspaceSplitRequest,
  now: number,
  newId: (p: string) => string
): { root: LayoutNode; activeLeafId: string; result: WorkspaceSplitResult } | null {
  const leaves = collectLeaves(root)
  if (!leaves.some((l) => l.id === anchorLeafId)) return null
  const mine = leaves.flatMap((l) => { const c = companionOf(l); return c && c.pluginId === req.pluginId ? [{ key: c.key, nodeId: l.id, openedAt: c.openedAt }] : [] })
  const plan = planSplit(mine, req.cells, req.published, req.max)
  const leafOf = (w: SplitWant, at: number): LeafNode => ({ type: 'leaf', id: newId('leaf'), pane: { kind: 'web', url: w.url, companion: { pluginId: req.pluginId, panelId: w.companion.panelId, props: w.companion.props, key: w.key, openedAt: at } } })
  let t = now
  let next = root
  let focus = ''
  // 换：新 leaf id（WebView 只在挂载时读 url，同 id 不会重载页面）
  for (const r of plan.replace) { const leaf = leafOf(r.in, t++); next = replaceLeaf(next, r.out.nodeId, leaf); focus ||= leaf.id }
  const added = plan.add.map((w) => leafOf(w, t++))
  if (added.length) {
    focus ||= added[0].id
    const existing = collectLeaves(next).filter((l) => { const c = companionOf(l); return c && c.pluginId === req.pluginId && !added.includes(l) })
    if (!existing.length) {
      const area = gridOf(added, newId)
      next = replaceLeaf(next, anchorLeafId, { type: 'split', id: newId('split'), dir: 'row', ratio: chatRatio(added.length), children: [collectLeaves(next).find((l) => l.id === anchorLeafId)!, area] })
    } else {
      // 已有格子：每个新格子从最后一个格子劈开，行 / 列交替，保持近似栅格
      let tail = existing[existing.length - 1]
      added.forEach((leaf, i) => {
        const dir: 'row' | 'column' = (existing.length + i) % 2 === 0 ? 'column' : 'row'
        next = replaceLeaf(next, tail.id, { type: 'split', id: newId('split'), dir, ratio: 0.5, children: [tail, leaf] })
        tail = leaf
      })
    }
  }
  if (!focus && plan.reuse.length) focus = mine.find((m) => m.key === plan.reuse[0])?.nodeId ?? ''
  return {
    root: next,
    activeLeafId: focus || anchorLeafId,
    result: { opened: added.map((l) => (l.pane.kind === 'web' ? l.pane.companion!.key : '')), reused: plan.reuse, replaced: plan.replace.map((r) => ({ out: r.out.key, in: r.in.key })) }
  }
}
