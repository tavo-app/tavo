// 助理 @ 弹层的「逐级传递」模型：空间 › 项目 › 对话。纯函数吃扁平目录（collectChatCatalog 的 chats），node --test 直接跑。
// 设计：docs/superpowers/specs/2026-10-23-assistant-mention-chats-design.md §2 与 2026-11-02 逐级下钻（方案 B）。
// 顺序在弹层打开那一刻就排好（chats 本身已冻结），这里只负责分层 / 聚合 / 导航，不读实时信号。
import { scanMentions, type MentionChat } from '../../../../shared/assistantMention.ts'

/** 聚合提醒点：等你处理压过在跑；刚完成不算（同「刚完成」只是信息，不催人） */
export type Attention = 'needsYou' | 'running' | null

export interface MentionTreeProject { key: string; id?: string; name: string; noProject: boolean; chats: MentionChat[]; count: number; attention: Attention; running: number }
export interface MentionTreeSpace { key: string; name: string; isCurrent: boolean; projects: MentionTreeProject[]; count: number; attention: Attention; running: number }
export interface MentionTree { spaces: MentionTreeSpace[]; total: number; /** 画布上选中的那个对话（置顶用） */ selected?: MentionChat }

export const SPACE_KEY_PREFIX = 'sp:'
export const PROJECT_KEY_PREFIX = 'pj:'
const NO_PROJECT_KEY = PROJECT_KEY_PREFIX + '-'

const attentionOf = (chats: readonly MentionChat[]): Attention => chats.some((c) => c.status === 'needsYou') ? 'needsYou' : chats.some((c) => c.status === 'running') ? 'running' : null
const runningOf = (chats: readonly MentionChat[]): number => chats.filter((c) => c.status === 'running').length
const lastAtOf = (chats: readonly MentionChat[]): number => chats.reduce((m, c) => Math.max(m, c.lastAt ?? 0), 0)

/** 扁平目录 → 树。空间：当前空间在前，其余按最近活动、再按名字；项目、对话同理（对话里选中的在前，其余保持传入顺序）。没有对话的空间 / 项目不出现 */
export function buildMentionTree(chats: readonly MentionChat[], labels: { noProject: string }): MentionTree {
  const spaceMap = new Map<string, { name: string; isCurrent: boolean; projects: Map<string, { id?: string; name: string; noProject: boolean; chats: MentionChat[] }> }>()
  for (const c of chats) {
    const sk = SPACE_KEY_PREFIX + (c.spaceId ?? c.space ?? '')
    let sp = spaceMap.get(sk)
    if (!sp) { sp = { name: c.space ?? '', isCurrent: c.spaceIsCurrent !== false, projects: new Map() }; spaceMap.set(sk, sp) }
    const pk = c.projectId ? PROJECT_KEY_PREFIX + c.projectId : NO_PROJECT_KEY
    let pj = sp.projects.get(pk)
    if (!pj) { pj = { ...(c.projectId ? { id: c.projectId } : {}), name: c.projectId ? (c.projectName ?? c.projectId) : labels.noProject, noProject: !c.projectId, chats: [] }; sp.projects.set(pk, pj) }
    pj.chats.push(c)
  }
  const byRecent = <T extends { name: string; last: number }>(a: T, b: T): number => b.last - a.last || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  const spaces: MentionTreeSpace[] = [...spaceMap.entries()].map(([key, sp]) => {
    const projects = [...sp.projects.entries()].map(([pkey, pj]) => {
      const sorted = [...pj.chats].sort((a, b) => Number(!!b.selected) - Number(!!a.selected)) // 稳定排序：其余保持传入顺序
      return { key: pkey, ...(pj.id ? { id: pj.id } : {}), name: pj.name, noProject: pj.noProject, chats: sorted, count: sorted.length, attention: attentionOf(sorted), running: runningOf(sorted), last: lastAtOf(sorted) }
    }).sort((a, b) => Number(a.noProject) - Number(b.noProject) || byRecent(a, b)).map(({ last: _l, ...p }) => p)
    const all = projects.flatMap((p) => p.chats)
    return { key, name: sp.name, isCurrent: sp.isCurrent, projects, count: all.length, attention: attentionOf(all), running: runningOf(all), last: lastAtOf(all) }
  }).sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent) || byRecent(a, b)).map(({ last: _l, ...s }) => s)
  return { spaces, total: chats.length, ...(chats.find((c) => c.selected) ? { selected: chats.find((c) => c.selected)! } : {}) }
}

export type Level = 'root' | 'space' | 'project'
export const levelOf = (path: readonly string[]): Level => (path.length === 0 ? 'root' : path.length === 1 ? 'space' : 'project')

/** 起点：只有一个空间就直接进它的项目列表，那个空间只有一个项目就直接进对话列表（只跳空间 / 项目两级，对话永不自动选） */
export function startPath(tree: MentionTree): string[] {
  if (tree.spaces.length !== 1) return []
  const sp = tree.spaces[0]
  return sp.projects.length === 1 ? [sp.key, sp.projects[0].key] : [sp.key]
}

/** 把可能过期的路径（刷新后某一级消失了）截到仍然存在的最长前缀 */
export function resolvePath(tree: MentionTree, path: readonly string[]): { path: string[]; space?: MentionTreeSpace; project?: MentionTreeProject } {
  const space = path[0] ? tree.spaces.find((s) => s.key === path[0]) : undefined
  if (!space) return { path: [] }
  const project = path[1] ? space.projects.find((p) => p.key === path[1]) : undefined
  if (!project) return { path: [space.key], space }
  return { path: [space.key, project.key], space, project }
}

export type MentionRow =
  | { kind: 'space'; key: string; name: string; count: number; childCount: number; attention: Attention; running: number }
  | { kind: 'project'; key: string; name: string; count: number; childCount: number; attention: Attention; running: number; noProject: boolean }
  | { kind: 'chat'; chat: MentionChat; pinned?: boolean }

/** 浏览态当前一级的行。起点那一级（且不是对话级）最上面置顶「画布上选中」那一个 */
export function browseRows(tree: MentionTree, path: readonly string[]): MentionRow[] {
  const r = resolvePath(tree, path)
  const start = resolvePath(tree, startPath(tree)).path
  const rows: MentionRow[] = []
  if (r.project) {
    rows.push(...r.project.chats.map((chat): MentionRow => ({ kind: 'chat', chat })))
    return rows
  }
  if (tree.selected && r.path.length === start.length) rows.push({ kind: 'chat', chat: tree.selected, pinned: true })
  if (r.space) rows.push(...r.space.projects.map((p): MentionRow => ({ kind: 'project', key: p.key, name: p.name, count: p.count, childCount: p.count, attention: p.attention, running: p.running, noProject: p.noProject })))
  else rows.push(...tree.spaces.map((s): MentionRow => ({ kind: 'space', key: s.key, name: s.name, count: s.count, childCount: s.projects.length, attention: s.attention, running: s.running })))
  return rows
}

/** 面包屑：从根开始每一级一个；起点之前被自动跳过的层级不可点（只有一个选项，回去没有意义） */
export interface Crumb { label: string; path: string[]; clickable: boolean; current: boolean }
export function crumbsOf(tree: MentionTree, path: readonly string[], rootLabel: string): Crumb[] {
  const r = resolvePath(tree, path)
  const startLen = startPath(tree).length
  const out: Crumb[] = [{ label: rootLabel, path: [], clickable: startLen === 0 && r.path.length > 0, current: r.path.length === 0 }]
  if (r.space) out.push({ label: r.space.name, path: [r.space.key], clickable: startLen <= 1 && r.path.length > 1, current: r.path.length === 1 })
  if (r.project) out.push({ label: r.project.name, path: r.path, clickable: false, current: true })
  return out
}

/** 向上一级；已经在起点 = 不动（返回 null） */
export function upPath(tree: MentionTree, path: readonly string[]): string[] | null {
  const cur = resolvePath(tree, path).path
  const floor = startPath(tree).length
  return cur.length > floor ? cur.slice(0, -1) : null
}

/** 一个对话的层级路径文字（空间 › 项目 › 对话），芯片提示 / 搜索结果前缀共用。缺哪级就少哪级 */
export function chatPathOf(c: Pick<MentionChat, 'space' | 'projectName' | 'name'>, withName = true): string {
  return [c.space, c.projectName, withName ? c.name : ''].filter(Boolean).join(' › ')
}

/** 取消点名：把正文里这个对话的 `@标签`（连同后面一个空格）删掉；caret 是调用时的光标，删在它前面的部分会让它前移 */
export function removeMentionOf(text: string, chats: readonly MentionChat[], nodeId: string, caret: number): { text: string; caret: number } {
  let out = text, shift = 0
  const hits = scanMentions(text, chats).filter((m) => m.chat.nodeId === nodeId).sort((a, b) => b.from - a.from)
  for (const m of hits) {
    const to = out[m.to] === ' ' ? m.to + 1 : m.to
    out = out.slice(0, m.from) + out.slice(to)
    if (m.from < caret) shift += Math.min(to, caret) - m.from
  }
  return { text: out, caret: caret - shift }
}
