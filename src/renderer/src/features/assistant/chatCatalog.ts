// 画布 / 分屏里「用户自己开的 AI 对话」的目录：@ 候选和助理的画布概览共用这一份（纯函数吃快照，node --test 直接跑）。
// 画布上正常开的 AI 对话节点只有 leafId、没有 pane：种类 / 会话 id 得去分屏的 leaf 里查（同 phone/collect.ts 的 slotOf）。
import { statusOf, type RawSignals } from '../status/machine.ts'
import { spaceOfFrame, spaceOfProject, spaceLabel } from '../../../../shared/spaces.ts'
import { t } from '../../i18n.ts'
import { todosOfFrame } from '../../../../shared/todoOwner.ts'
import type { CatalogResult, MentionChat, MentionStatus } from '../../../../shared/assistantMention.ts'
import type { useStore } from '../../store'
import { collectLeaves as collectLeavesOf } from '../../layout.ts'
import { buildMentionTree, type MentionTree } from './mentionTree.ts'

export interface CatalogPane { kind: string; owner?: string; sessionId?: string; cli?: string; resumeCli?: string; cwd?: string; resumeId?: string; roleId?: string; worktree?: unknown; pluginIds?: string[] }
export interface CatalogNode { id: string; leafId?: string; pane?: CatalogPane; name?: string; chatId?: string }
export interface CatalogFrame { id: string; name: string; projectId: string | null; parentId?: string; nodes: CatalogNode[] }
export interface CatalogLeaf { id: string; pane: CatalogPane; tabTitle?: string }
export interface CatalogSnapshot {
  frames: CatalogFrame[]
  leaves: CatalogLeaf[]
  projects: { id: string; name: string; path: string; spaceId?: string }[]
  spaces: { id: string; name: string }[]
  activeSpaceId?: string
  signals: RawSignals
  asks: Record<string, string>
  lastAt: Record<string, number>
  selectedNodeIds: readonly string[]
  openTodos: Record<string, number>
  untitled(n: number): string
}

const STATUS: Record<string, MentionStatus> = { approval: 'needsYou', running: 'running', done: 'justDone' }
const ASK_MAX = 20

/** 提问原文 → 前 20 个字：去掉 @ 展开段（`\n\n---\n正文中 @ 开头…`），换行抹平 */
export function askOf(prompt: string): string {
  const head = prompt.split('\n\n---\n')[0] ?? ''
  return Array.from(head.replace(/\s+/g, ' ').trim()).slice(0, ASK_MAX).join('')
}

const isUserChat = (p: CatalogPane | undefined): p is CatalogPane => !!p && p.kind === 'agent' && !p.owner

function statusFor(sessionId: string | undefined, signals: RawSignals): MentionStatus {
  if (!sessionId) return 'notStarted'
  const st = statusOf(sessionId, signals)
  return st ? STATUS[st] : 'idle'
}

export function collectChatCatalog(s: CatalogSnapshot): CatalogResult {
  const leafById = new Map(s.leaves.map((l) => [l.id, l]))
  const nameOfSpace = (id: string): string | undefined => { const space = s.spaces.find((x) => x.id === id); return space ? spaceLabel(space, t('spaces.default')) : undefined }
  const rootProject = (f: CatalogFrame): string | null => {
    let cur: CatalogFrame | undefined = f
    for (let i = 0; cur && i < 32; i++) { if (cur.projectId) return cur.projectId; cur = cur.parentId ? s.frames.find((x) => x.id === cur!.parentId) : undefined }
    return null
  }
  const chats: MentionChat[] = []
  const terminals: Record<string, number> = {}
  const onCanvas = new Set<string>()
  let untitledN = 0
  for (const f of s.frames) {
    const projectId = rootProject(f)
    const project = projectId ? s.projects.find((p) => p.id === projectId) : undefined
    const spaceId = spaceOfFrame(f.id, s.frames as never, s.projects as never, s.spaces as never)
    for (const n of f.nodes) {
      const leaf = n.leafId ? leafById.get(n.leafId) : undefined
      const pane = n.pane ?? leaf?.pane
      if (n.leafId) onCanvas.add(n.leafId)
      if (pane?.kind === 'terminal' && projectId) { terminals[projectId] = (terminals[projectId] ?? 0) + 1; continue }
      if (!isUserChat(pane)) continue
      const name = n.name?.trim() || leaf?.tabTitle?.trim() || s.untitled(++untitledN)
      chats.push({
        nodeId: n.id, ...(n.leafId ? { leafId: n.leafId } : {}), frameId: f.id, name,
        ...(project ? { projectId: project.id, projectName: project.name, projectPath: project.path } : {}),
        space: nameOfSpace(spaceId), spaceId, spaceIsCurrent: spaceId === s.activeSpaceId,
        ...((pane.cli ?? pane.resumeCli) ? { cli: pane.cli ?? pane.resumeCli } : {}),
        status: statusFor(pane.sessionId, s.signals),
        ...(pane.sessionId ? { sessionId: pane.sessionId } : {}), historyKey: n.chatId ?? n.id,
        ...(s.asks[n.id] ? { ask: s.asks[n.id] } : {}), ...(s.lastAt[n.id] !== undefined ? { lastAt: s.lastAt[n.id] } : {}),
        ...(s.selectedNodeIds.includes(n.id) ? { selected: true } : {})
      })
    }
  }
  // 分屏里没摆上画布的对话：没有节点，nodeId 用 leaf:<leafId>，历史键就是 leafId
  for (const l of s.leaves) {
    if (onCanvas.has(l.id) || !isUserChat(l.pane)) continue
    const project = s.projects.find((p) => l.pane.cwd && (l.pane.cwd === p.path || l.pane.cwd.startsWith(p.path + '/')))
    const spaceId = spaceOfProject(project ?? {}, s.spaces)
    chats.push({
      nodeId: 'leaf:' + l.id, leafId: l.id, name: l.tabTitle?.trim() || s.untitled(++untitledN),
      ...(project ? { projectId: project.id, projectName: project.name, projectPath: project.path } : {}),
      space: nameOfSpace(spaceId), spaceId, spaceIsCurrent: spaceId === s.activeSpaceId,
      ...((l.pane.cli ?? l.pane.resumeCli) ? { cli: l.pane.cli ?? l.pane.resumeCli } : {}),
      status: statusFor(l.pane.sessionId, s.signals),
      ...(l.pane.sessionId ? { sessionId: l.pane.sessionId } : {}), historyKey: l.id,
      ...(s.asks['leaf:' + l.id] ? { ask: s.asks['leaf:' + l.id] } : {}), ...(s.lastAt['leaf:' + l.id] !== undefined ? { lastAt: s.lastAt['leaf:' + l.id] } : {})
    })
  }
  // 当前空间在前，选中的在前，最近活动在前
  chats.sort((a, b) => Number(b.spaceIsCurrent !== false) - Number(a.spaceIsCurrent !== false) || Number(!!b.selected) - Number(!!a.selected) || (b.lastAt ?? 0) - (a.lastAt ?? 0) || (a.name < b.name ? -1 : 1))
  const projects = s.projects.filter((p) => chats.some((c) => c.projectId === p.id) || terminals[p.id]).map((p) => ({ id: p.id, name: p.name, path: p.path, terminals: terminals[p.id] ?? 0, openTodos: s.openTodos[p.id] ?? 0 }))
  return { chats, projects }
}

/** 逐级传递用的树（空间 › 项目 › 对话）：同一份目录，换个形状。noProject 是「没有项目」那一组的显示名 */
export function collectChatTree(s: CatalogSnapshot, labels: { noProject: string }): MentionTree { return buildMentionTree(collectChatCatalog(s).chats, labels) }

/** 从 store 取快照。asks / lastAt 来自甘特记录（loadRecentAsks，异步） */
export function snapshotFromStore(s: ReturnType<typeof useStore.getState>, extra: { asks: Record<string, string>; lastAt: Record<string, number> }, untitled: (n: number) => string): CatalogSnapshot {
  const leaves: CatalogLeaf[] = []
  for (const tab of s.tabs) for (const leaf of collectLeavesOf(tab.root)) leaves.push({ id: leaf.id, pane: leaf.pane as CatalogPane, tabTitle: tab.title })
  const openTodos: Record<string, number> = {}
  for (const f of s.canvas.frames) {
    if (f.parentId || !f.projectId) continue
    openTodos[f.projectId] = todosOfFrame(f.id, s.canvas.todos ?? [], s.canvas.frames).reduce((n, b) => n + b.items.filter((i) => !i.done).length, 0)
  }
  return {
    frames: s.canvas.frames as unknown as CatalogFrame[], leaves,
    projects: s.projects.map((p) => ({ id: p.id, name: p.name, path: p.path, spaceId: p.spaceId })),
    spaces: s.spaces.map((x) => ({ id: x.id, name: x.name })), activeSpaceId: s.canvas.activeSpaceId,
    signals: { runningPtys: s.runningPtys, attentionPtys: s.attentionPtys, ptyApproval: s.ptyApproval, ptyTiming: s.ptyTiming, ptyAsking: s.ptyAsking },
    asks: extra.asks, lastAt: extra.lastAt, selectedNodeIds: s.canvasSel, openTodos, untitled
  }
}

/** 最近一次提问 / 最近活动：甘特记录（保留 7 天）里按 nodeId 取最新一条 */
export async function loadRecentAsks(): Promise<{ asks: Record<string, string>; lastAt: Record<string, number> }> {
  const asks: Record<string, string> = {}, lastAt: Record<string, number> = {}
  const newest: Record<string, number> = {}
  const tasks = await window.api.gantt.list().catch(() => [])
  for (const t of tasks) {
    const id = t.nodeId
    if (!id) continue
    const at = t.endAt ?? t.startAt
    lastAt[id] = Math.max(lastAt[id] ?? 0, at)
    if ((newest[id] ?? -1) < t.startAt && t.prompt) { newest[id] = t.startAt; asks[id] = askOf(t.prompt) }
  }
  return { asks, lastAt }
}
