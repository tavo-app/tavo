// 重查看器进网页节点那套内存预算（features/web/webBudgetRuntime.ts）时用的键与两条判据（文件预览适配器 Task 1 出键，Task 8 接预算）。
// 与网页节点的键同在一张表里，前缀 'view|' 让两类永不撞；自由节点没有 Frame，用 'free' 占位。纯函数，单测在 useViewerBudget.test.ts。
import { focusedRecently } from '../web/webLifecycle.ts'

export function viewerBudgetKey(frameId: string | undefined, nodeId: string): string {
  return 'view|' + (frameId ?? 'free') + '|' + nodeId
}

/** 受保护（预算不让它休眠、离屏计时到点也不拆）：活跃（选中 / 最大化 / 灯箱与预览框）、最大化、10 分钟内聚焦过（与网页节点同一条规则）。 */
export function isViewerProtected(s: { active: boolean; maximized: boolean; lastFocusedAt: number; now: number }): boolean {
  return s.active || s.maximized || focusedRecently(s.lastFocusedAt, s.now)
}

/**
 * 透明遮罩 `.fp-shield`（同网页节点的 `.web-shield`）：画板上没选中的查看器盖住 webview，滚轮冒泡给画布平移、点一下经节点选中；
 * 刚变成活跃的那个双击窗口里也盖着——双击最大化的第二下要落在宿主上（同 WebView 的 holdShield）。
 * 底下没有 webview（问闸 / 下载闸 / 出错 / 预览不了）时不盖：那是宿主自己的块，按钮一下就要点得到，滚轮本来就落在宿主上。
 */
export function viewerShield(s: { webview: boolean; active: boolean; holding: boolean }): boolean {
  return s.webview && (!s.active || s.holding)
}
