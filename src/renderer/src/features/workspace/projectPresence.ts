import type { CanvasFrame } from '../../store/canvas/types'
import type { Project } from '../../../../shared/types'

/** 有顶层 Frame 的项目 id，排序去重后拼成一个字符串。
 *  给侧栏当 zustand 选择器用：返回字符串，Frame 拖动 / 改名 / 加节点时结果不变（=== 相等），侧栏不跟着重渲染；
 *  只有「哪些项目摆在画布上」变了才变。只有子 Frame 引用的不算（顶层规则同 phone/collect.ts 的 isTop） */
export function onCanvasProjectKey(frames: readonly Pick<CanvasFrame, 'parentId' | 'projectId'>[]): string {
  const on = new Set<string>()
  for (const f of frames) if (!f.parentId && f.projectId) on.add(f.projectId)
  return [...on].sort().join('\n')
}

/** 没有任何顶层 Frame 的项目 id（= 登记着但没摆在画布上的项目）。key 是 onCanvasProjectKey 的结果 */
export function offCanvasProjectIds(onCanvasKey: string, projects: Project[]): Set<string> {
  const on = new Set(onCanvasKey ? onCanvasKey.split('\n') : [])
  const off = new Set<string>()
  for (const p of projects) if (!on.has(p.id)) off.add(p.id)
  return off
}
