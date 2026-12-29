import type { CanvasNode } from './types.ts'
import type { PaneState } from '../../layout.ts'
import { artifactNode } from './artifactNode.ts'
import { contentStat } from './nodeCap.ts'

// Hand placement is not AI delivery: reuse before checking capacity; never evict a bystander.
export function manualAssetDecision(
  nodes: CanvasNode[],
  pane: PaneState
): { kind: 'reuse'; nodeId: string } | { kind: 'create' } | { kind: 'full' } {
  const existing = artifactNode(nodes, pane)
  if (existing) return { kind: 'reuse', nodeId: existing.id }
  const { cap, used } = contentStat(nodes)
  return { kind: used >= cap ? 'full' : 'create' }
}
