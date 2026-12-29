// 看板 / 时间线共用的层级模型：空间 › 项目 › 对话 › 派出去的对话。纯函数，不引 React / store（boardTree.test.ts 钉住）。
//
// 一张卡 = 一段对话（或一个终端）。它此刻在哪一列，按 effectiveOf 的先后定：
//   自己的记录 → 派它的那段对话 → 项目的状态 → 未分类
// 指向已删掉的列一律算未分类，不会从看板上消失。
import { botTaskId } from '../status/botActivity.ts'
import { attentionKindOf, statusOf, urgencyCmp, type RawSignals, type TermState } from '../status/machine.ts'
import { openChats, type RecentCtx } from '../status/recentDone.ts'
import { isWaiting } from '../status/statusTag.ts'
import { belongsToProject } from '../../../../shared/teamWorktree.ts'
import type { SessionBrief } from '../../../../shared/agentChat.ts'
import type { ChatStatusMap, ChatStatusPatch } from '../../../../shared/chatStatus.ts'

export type ChatKind = 'agent' | 'terminal' | 'bot' | 'member'
export interface BoardChat {
  key: string
  projectId: string
  kind: ChatKind
  title: string
  /** 没有就是「窗格没开着」（成员在后台跑），打开时再接一个 */
  leafId?: string
  tabId?: string
  nodeId?: string
  /** 会话号：AI 对话才有 */
  sessionId?: string
  /** 状态信号按它记 */
  taskId?: string
  paneCli?: string
  resumeCli?: string
  roleId?: string
  role?: string
  cwd?: string
  parentKey?: string
  /** Bot 对话：画它的头像用 */
  botId?: string
  /** 此刻在跑 / 等你 / 刚跑完；没有 = 空闲 */
  state: { top: TermState; attn: number } | null
  /** 状态变化的时刻，同档排序用 */
  at: number
  /** 在哪一列；null = 未分类 */
  col: string | null
}

export interface BoardTreeInput {
  tabs: RecentCtx['tabs']
  frames: RecentCtx['frames']
  projects: readonly { id: string; name: string; path: string; status?: string }[]
  briefs: readonly SessionBrief[]
  signals: RawSignals
  status: ChatStatusMap
  columns: readonly { id: string }[]
  /** 对话标题表（leafId → 第一句话） */
  titles: ReadonlyMap<string, string>
  leavesOf: (root: unknown) => { id: string; pane: Record<string, unknown> & { kind: string } }[]
  untitled: { chat: string; terminal: (n: number) => string; member: string }
}

/** 成员的键带 run:，只在内存里（shared/chatStatus.ts） */
export const memberKey = (sessionId: string): string => 'run:' + sessionId

export function effectiveOf(c: { key: string; projectId: string; parentKey?: string }, x: {
  byKey: ReadonlyMap<string, { key: string; projectId: string; parentKey?: string }>
  status: ChatStatusMap; columns: ReadonlySet<string>; projectStatus: ReadonlyMap<string, string | undefined>
}): string | null {
  const known = (v: string | null | undefined): string | null => (v && x.columns.has(v) ? v : null)
  let cur: { key: string; projectId: string; parentKey?: string } | undefined = c
  // 32 层封顶：父子成环的坏数据不能把界面卡死
  for (let i = 0; cur && i < 32; i++) {
    if (Object.hasOwn(x.status, cur.key)) return known(x.status[cur.key])
    cur = cur.parentKey ? x.byKey.get(cur.parentKey) : undefined
  }
  return known(x.projectStatus.get(c.projectId))
}

export function buildBoardChats(s: BoardTreeInput): BoardChat[] {
  type Draft = Omit<BoardChat, 'col'>
  const out: Draft[] = []
  const sig = (id: string | undefined): BoardChat['state'] => {
    const top = id ? statusOf(id, s.signals) : null
    return top ? { top, attn: attentionKindOf(id!, s.signals) ? 1 : 0 } : null
  }
  const when = (id: string | undefined): number => (id ? s.signals.ptyTiming[id]?.lastDoneAt ?? s.signals.ptyTiming[id]?.roundStart ?? 0 : 0)
  const nodeOf = new Map(s.frames.flatMap((f) => f.nodes.flatMap((n) => (n.leafId ? [[n.leafId, n] as const] : []))))
  const leaves = s.tabs.flatMap((t) => s.leavesOf(t.root).map((l) => ({ t, l })))
  const paneOf = new Map(leaves.map(({ l }) => [l.id, l.pane]))
  const bySession = new Map<string, string>()

  for (const c of openChats({ tabs: s.tabs, frames: s.frames }, s.leavesOf as never)) {
    const bot = c.bot && s.briefs.find((b) => b.owner === 'bot' && b.botKey && botTaskId(b.botKey) === c.key)
    const sessionId = bot ? bot.id : c.bot ? undefined : c.taskId
    if (sessionId) bySession.set(sessionId, c.key)
    out.push({
      key: c.key, projectId: c.projectId, kind: c.bot ? 'bot' : 'agent', leafId: c.leafId, tabId: c.tabId,
      title: c.name || s.titles.get(c.leafId) || s.untitled.chat, state: sig(c.taskId), at: when(c.taskId),
      ...(c.nodeId ? { nodeId: c.nodeId } : {}), ...(sessionId ? { sessionId } : {}), ...(c.taskId ? { taskId: c.taskId } : {}),
      ...(c.paneCli ? { paneCli: c.paneCli } : {}), ...(c.resumeCli ? { resumeCli: c.resumeCli } : {}), ...(c.roleId ? { roleId: c.roleId } : {}), ...(c.bot ? { botId: c.bot.botId } : {}),
      ...(typeof paneOf.get(c.leafId)?.cwd === 'string' ? { cwd: paneOf.get(c.leafId)!.cwd as string } : {})
    })
  }

  const termN = new Map<string, number>(), nameOf = new Map(s.projects.map((p) => [p.id, p.name]))
  for (const { t, l } of leaves) {
    if (!t.projectId || l.pane.kind !== 'terminal') continue
    const n = (termN.get(t.projectId) ?? 0) + 1, node = nodeOf.get(l.id), ptyId = l.pane.ptyId as string | undefined
    termN.set(t.projectId, n)
    // 没人改过名的标签标题就是项目名（tabsSlice.openTerminal），每张都写一遍等于没写
    const named = node?.name?.trim() || (t.title?.trim() === nameOf.get(t.projectId) && !t.customTitle ? '' : t.title?.trim())
    out.push({
      key: node ? node.chatId ?? node.id : l.id, projectId: t.projectId, kind: 'terminal', leafId: l.id, tabId: t.id,
      title: named || s.untitled.terminal(n), state: sig(ptyId), at: when(ptyId),
      ...(node ? { nodeId: node.id } : {}), ...(ptyId ? { taskId: ptyId } : {})
    })
  }

  // 派出去的成员以主进程那份会话表为准：窗格关了进程可能还在跑。
  // 跑完、窗格也关了的不再列：越积越多，看板会被做完的活淹掉
  const leafOfSession = new Map(leaves.flatMap(({ t, l }) => (l.pane.kind === 'agent' && l.pane.sessionId ? [[l.pane.sessionId as string, { t, l }] as const] : [])))
  const members = s.briefs.filter((b) => b.owner === 'team' && (b.alive || b.busy || b.attention || leafOfSession.has(b.id)))
  for (const b of members) bySession.set(b.id, memberKey(b.id))
  const byKey = new Map(out.map((c) => [c.key, c]))
  const projectOf = (b: SessionBrief, hop = 0): string | undefined => {
    const up = b.parentId ? byKey.get(bySession.get(b.parentId) ?? '') : undefined
    if (up) return up.projectId
    const boss = b.parentId && hop < 8 ? s.briefs.find((x) => x.id === b.parentId) : undefined
    return (boss && projectOf(boss, hop + 1)) ?? s.projects.find((p) => belongsToProject(b.cwd, p.path))?.id
  }
  for (const b of members) {
    const projectId = projectOf(b)
    if (!projectId) continue
    const at = leafOfSession.get(b.id), parentKey = b.parentId ? bySession.get(b.parentId) : undefined
    out.push({
      key: memberKey(b.id), projectId, kind: 'member', title: b.role || s.untitled.member, sessionId: b.id, taskId: b.id, paneCli: b.cli, cwd: b.cwd,
      state: b.attention ? { top: 'approval', attn: 1 } : b.busy ? { top: 'running', attn: 0 } : null, at: b.lastActiveAt,
      ...(at ? { leafId: at.l.id, tabId: at.t.id } : {}), ...(b.role ? { role: b.role } : {}), ...(b.roleId ? { roleId: b.roleId } : {}), ...(parentKey ? { parentKey } : {})
    })
  }

  // 同一段对话可能同时开着两个窗格（分屏一个、画布一个）：键相同只留第一个，不然 React 会串行
  const seen = new Set<string>()
  const uniq = out.filter((c) => !seen.has(c.key) && !!seen.add(c.key))
  const all = new Map(uniq.map((c) => [c.key, c]))
  const x = { byKey: all, status: s.status, columns: new Set(s.columns.map((c) => c.id)), projectStatus: new Map(s.projects.map((p) => [p.id, p.status])) }
  return uniq.map((c) => ({ ...c, ...(c.parentKey && !all.has(c.parentKey) ? { parentKey: undefined } : {}), col: effectiveOf(c, x) }))
}

/** 急的在前：等你 → 在跑 → 刚跑完 → 空闲；同档最近变化的在前；再相同保持原来的先后 */
export function byUrgency(a: BoardChat, b: BoardChat): number {
  const eff = (c: BoardChat): TermState | null => (c.state ? (isWaiting(c.state.top, c.state.attn) ? 'approval' : c.state.top) : null)
  const x = eff(a), y = eff(b)
  if (!x || !y) return Number(!x) - Number(!y)
  return urgencyCmp(x, a.at, y, b.at)
}

/** 父对话的直接下级 */
export const kidsOf = (chats: readonly BoardChat[], key: string): BoardChat[] => chats.filter((c) => c.parentKey === key)

/** 一格里从上到下的摆法：父在同一格里的挂在父下面，父在别的列的自己当头（卡上写「← 父」） */
export interface CardNode { chat: BoardChat; kids: CardNode[]; from?: BoardChat }
export function nestCards(cell: readonly BoardChat[], all: ReadonlyMap<string, BoardChat>): CardNode[] {
  const here = new Set(cell.map((c) => c.key)), placed = new Set<string>()
  const node = (c: BoardChat): CardNode => {
    placed.add(c.key)
    const kids = cell.filter((k) => k.parentKey === c.key && !placed.has(k.key)).sort(byUrgency).map(node)
    const up = c.parentKey && !here.has(c.parentKey) ? all.get(c.parentKey) : undefined
    return { chat: c, kids, ...(up ? { from: up } : {}) }
  }
  const roots = cell.filter((c) => !c.parentKey || !here.has(c.parentKey)).sort(byUrgency).map(node)
  // 互为父子的坏数据：没轮到的补成头，宁可摆错层也不能丢
  return [...roots, ...cell.filter((c) => !placed.has(c.key)).map((chat) => ({ chat, kids: [] }))]
}

/** 拖一段对话到某列：自己记下新列；原来和它同列的下级跟着走（清掉自己的记录，改成跟着它） */
export function moveChatPatch(chats: readonly BoardChat[], key: string, col: string | null, status: ChatStatusMap): { patch: ChatStatusPatch; kids: number } | null {
  const me = chats.find((c) => c.key === key)
  if (!me || me.col === col) return null
  const clear: string[] = [], queue = [key], seen = new Set(queue)
  let kids = 0
  for (let k = queue.shift(); k !== undefined; k = queue.shift()) {
    for (const c of kidsOf(chats, k)) {
      if (seen.has(c.key) || c.col !== me.col) continue
      seen.add(c.key); queue.push(c.key); kids++
      if (Object.hasOwn(status, c.key)) clear.push(c.key)
    }
  }
  return { patch: { set: { [key]: col }, clear }, kids }
}

/** 拖整个项目：项目换状态，里面每段对话都清掉自己的记录 */
export function projectStatusMove(chats: readonly BoardChat[], projectId: string, status: ChatStatusMap): ChatStatusPatch {
  return { clear: chats.filter((c) => c.projectId === projectId && Object.hasOwn(status, c.key)).map((c) => c.key) }
}

/** 拖列头换位置 */
export function reorder<T extends { id: string }>(list: readonly T[], id: string, target: string, after: boolean): T[] {
  const me = list.find((c) => c.id === id)
  if (!me || id === target) return [...list]
  const rest = list.filter((c) => c.id !== id), i = rest.findIndex((c) => c.id === target)
  if (i < 0) return [...list]
  rest.splice(i + (after ? 1 : 0), 0, me)
  return rest
}
