// Jev 就地判断的两个入口（终端右键 / AI 回复选中文字右键）共用的小工具。
// 可用性只在打开菜单时查一次（不轮询）；只对已装、已启用、支持 jev.decisions.v2 的 Jev 显示入口（旧 0.1.x 不显示）。
import { useStore } from '../../store'
import { collectLeaves } from '../../layout'
import type { JevSource } from '../../../../shared/jevInplace.ts'

export async function jevUsable(): Promise<boolean> {
  try {
    const a = await window.api.jev.available()
    return !!(a && a.installed && a.enabled && a.v2)
  } catch {
    return false
  }
}

/** 找这个终端 / 对话所属项目的名字；找不到返回 null（浮层显示「未归属项目」） */
export function projectNameOf(where: { tabId?: string; leafId?: string }): string | null {
  const st = useStore.getState()
  const tab = where.tabId
    ? st.tabs.find((t) => t.id === where.tabId)
    : where.leafId
      ? st.tabs.find((t) => collectLeaves(t.root).some((l) => l.id === where.leafId))
      : undefined
  const projectId = tab?.projectId ?? st.activeProjectId
  return st.projects.find((p) => p.id === projectId)?.name ?? null
}

let seq = 0
export function openJevJudge(x: number, y: number, source: JevSource, raw: string, where: { tabId?: string; leafId?: string }): void {
  if (!raw.trim()) return
  useStore.getState().setJevJudge({ x, y, source, raw, projectName: projectNameOf(where) ?? '', seq: ++seq })
}
