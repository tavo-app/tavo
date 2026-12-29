import type { T } from '../../../../shared/i18n/index.ts'
import { collectLeaves, type LayoutNode } from '../../layout.ts'
import { attentionKindOf } from '../status/machine.ts'
import { historyRowsOf, type HistoryItem, type HistoryRow } from '../workspace/sessionRows.ts'
import { listProjectChats, splitProjectChats, type ChatEntry, type ChatTab, type ProjectChatDeps } from './projectChats.ts'

/** 用户点过箭头的项目：projectId → 展开 / 收起。没点过的不在里面（按默认） */
export type DrawerExpandToggles = Readonly<Record<string, boolean>>

/** 这个项目的对话层展开没有：用户点过的以用户为准，否则只有当前项目展开 */
export function isProjectExpanded(projectId: string, activeProjectId: string | null, toggles: DrawerExpandToggles): boolean {
  return toggles[projectId] ?? projectId === activeProjectId
}

/** 点一下箭头：在「此刻看到的」基础上翻过来，记成用户的选择（返回新对象，给 React state 用） */
export function toggleProjectExpanded(toggles: DrawerExpandToggles, projectId: string, activeProjectId: string | null): Record<string, boolean> {
  return { ...toggles, [projectId]: !isProjectExpanded(projectId, activeProjectId, toggles) }
}

/** 这个项目在画布上的第一个顶层 Frame（子 Frame 不算）：有它才有对话层，从历史开对话也落在这里；没有 = undefined */
export function drawerFrameOf<F extends { projectId?: string | null; parentId?: string | null }>(projectId: string, frames: readonly F[]): F | undefined {
  return frames.find((f) => !f.parentId && f.projectId === projectId)
}

/** 开着的对话，先后 已完成 → 运行中（等批准的在前，再按最近变化倒序）→ 没状态的（保持画布先后） */
export function drawerOpenChats(projectId: string, deps: ProjectChatDeps): ChatEntry[] {
  const { done, active, rest } = splitProjectChats(listProjectChats(projectId, deps))
  return [...done, ...active, ...rest]
}

/** 抽屉里的一条开着的对话：ChatEntry 加上它在不在等你（1 / 0），项目 Bot 的对话再带 botId（头像位画 BotIdentityMark，同分屏侧栏）。
 *  没有值的字段不留 undefined 键（列表层按 JSON 指纹订阅，往返一次要不变） */
export type DrawerChatEntry = ChatEntry & { attn: 0 | 1; botId?: string }

/** 一个项目的对话层要的那份：开着的对话 + 它们的存档名（从历史里去掉用） */
export interface DrawerProjectChats {
  chats: DrawerChatEntry[]
  openKeys: string[]
}

interface KeyFrame { nodes: readonly { id: string; leafId?: string; chatId?: string }[] }

/** 这个项目已经开着的对话的存档名（口径同分屏侧栏）：画布节点 = chatId ?? 节点 id；没有节点的分屏对话看它是不是从历史开出来的（pane.historyKey） */
export function drawerOpenKeys(projectId: string, tabs: readonly ChatTab[], frames: readonly KeyFrame[]): string[] {
  const keys = new Set<string>()
  for (const tab of tabs) {
    if (tab.projectId !== projectId) continue
    for (const leaf of collectLeaves(tab.root as LayoutNode)) {
      if (leaf.pane.kind !== 'agent') continue
      let key: string | undefined
      for (const f of frames) {
        const n = f.nodes.find((x) => x.leafId === leaf.id)
        if (n) { key = n.chatId ?? n.id; break }
      }
      key ??= leaf.pane.historyKey || undefined
      if (key) keys.add(key)
    }
  }
  return [...keys]
}

/** 列表层一次算好所有展开项目的那份（CanvasDrawer 把它 JSON 化当订阅指纹：拖节点、改布局这类与对话无关的变化指纹不变，行不重渲染） */
export function drawerProjectChats(
  projectIds: readonly string[],
  deps: ProjectChatDeps & { frames: readonly (ProjectChatDeps['frames'][number] & KeyFrame)[] }
): Record<string, DrawerProjectChats> {
  const out: Record<string, DrawerProjectChats> = {}
  for (const pid of projectIds) {
    // 项目 Bot 的对话：listProjectChats 只收 pane.projectId 对得上的，这里照 pane 带上 botId
    const botOf = new Map<string, string>()
    for (const tab of deps.tabs) {
      if (tab.projectId !== pid) continue
      for (const l of collectLeaves(tab.root as LayoutNode)) if (l.pane.kind === 'botConversation' && l.pane.botId) botOf.set(l.id, l.pane.botId)
    }
    out[pid] = {
      chats: drawerOpenChats(pid, deps).map((c) => {
        const clean = Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined)) as ChatEntry
        const botId = botOf.get(c.leafId)
        return { ...clean, attn: c.sessionId && attentionKindOf(c.sessionId, deps.raw) ? 1 : 0, ...(botId ? { botId } : {}) }
      }),
      openKeys: drawerOpenKeys(pid, deps.tabs, deps.frames)
    }
  }
  return out
}

export const DRAWER_HISTORY_FIRST = 1

/** 历史行：去掉已经开着的、置顶优先再按保存时间倒序（historyRowsOf）；没展开露 DRAWER_HISTORY_FIRST 条，展开全出 */
export function drawerHistory(
  items: readonly HistoryItem[],
  openKeys: ReadonlySet<string>,
  expanded: boolean,
  titleOf: (preview: string) => string | null,
  fallback: string
): { rows: HistoryRow[]; hasMore: boolean; remaining: number } {
  return historyRowsOf(items, openKeys, expanded ? items.length : DRAWER_HISTORY_FIRST, titleOf, fallback)
}

/** 从抽屉打开一条历史失败的原因之一：这段记录已经开着、而且不在画布节点上（只在分屏里）——drawerChatOpen.ts 抛出的 Error 的 message。
 *  那个 Error 带 `leafId`（分屏里开着它的那个对话）时，提示条上有「切到分屏」；查不到是哪一个就只说原因 */
export const DRAWER_HISTORY_OPEN_IN_SPLIT = 'drawer-history-already-open'

/** 打开历史失败时的提示条（交给 showSpaceToast）：一句原因 + 至多一颗按钮（用户规矩「失败要说人话」）。
 *  已经在分屏里开着 → 「这段对话已经在分屏里开着」+「切到分屏」（goSplit(leafId)：切过去并定位到那条对话）；
 *  别的原因（带个人角色快照的记录在打开时核不上）→ 侧栏同一句、没有按钮。tr 由调用方给（本模块不碰 i18n） */
export function drawerHistoryFailToast(e: unknown, tr: T, goSplit: (leafId: string) => void): { text: string; actions: { label: string; run: () => void }[] } {
  if (!(e instanceof Error) || e.message !== DRAWER_HISTORY_OPEN_IN_SPLIT) return { text: tr('chat.view.personalRoleRestoreBlocked'), actions: [] }
  const leafId = (e as Error & { leafId?: unknown }).leafId
  return {
    text: tr('chat.row.drawerHistoryOpen'),
    actions: typeof leafId === 'string' && leafId ? [{ label: tr('chat.row.drawerHistoryOpenGo'), run: () => goSplit(leafId) }] : []
  }
}
