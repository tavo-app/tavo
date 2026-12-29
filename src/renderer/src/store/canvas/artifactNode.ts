import type { CanvasNode } from './types'
import type { PaneState } from '../../layout'
import { previewOf, isHeavyPreview } from '../../../../shared/filePreview.ts'

/** 输入已由 MCP 做路径/权限校验。只复用同 Frame、同类型、同文件的内容节点。
 *  例外（2026-12-01，文件预览适配器）：同一个 PDF / 3D 文件（previewOf 判成重查看器格式），`code` 与 `image` 两种 pane 互认——
 *  以前放上画板的这些文件存的是 code pane（渲染时已升级成预览），AI 再开同一份时复用它，不重复占名额。 */
export function artifactNode(nodes: CanvasNode[], pane: PaneState): CanvasNode | undefined {
  return nodes.find(n => {
    if (n.leafId || !n.pane) return false
    if (pane.kind === 'web' && n.pane.kind === 'web') return n.pane.url === pane.url
    if ((pane.kind === 'code' || pane.kind === 'image') && (n.pane.kind === 'code' || n.pane.kind === 'image')) {
      if (n.pane.filePath !== pane.filePath) return false
      return n.pane.kind === pane.kind || (!!pane.filePath && isHeavyPreview(previewOf(pane.filePath)))
    }
    return false
  })
}
