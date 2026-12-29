// 会话模式的行怎么来：把甘特记录归到「现在的那段对话」名下，再按父子排好。纯函数（trackRows.test.ts 钉住）。
//
// 记录按「运行 + 终端」分组（GanttStage 的 TermGroup）。重启后同一段对话会换终端、换 leaf，于是散成好几组；
// 画布节点 id 跨重启不变，所以按 leafId → 会话号 → nodeId 依次认，认到同一段对话的合成一行。
// 认不到的（对话已经关了）照旧自己一行，同一个节点的也合起来。
import type { GanttTask } from '../../../../shared/types.ts'
import type { BoardChat, CardNode } from '../board/boardTree.ts'

export interface TrackGroup { key: string; leafId: string; view: GanttTask[] }
export interface TrackRow<G extends TrackGroup> {
  key: string
  depth: number
  /** 没有 = 对话已经关了，只剩记录 */
  chat?: BoardChat
  /** 看得见的下级几个；展开着没有 */
  kids: number
  open: boolean
  groups: G[]
  tasks: GanttTask[]
}

export function chatOfTasks(tasks: readonly GanttTask[], chats: readonly BoardChat[]): BoardChat | undefined {
  const by = (f: (c: BoardChat, t: GanttTask) => boolean): BoardChat | undefined => chats.find((c) => tasks.some((t) => f(c, t)))
  return by((c, t) => !!t.leafId && c.leafId === t.leafId)
    ?? by((c, t) => !!t.ptyId && (c.sessionId === t.ptyId || c.taskId === t.ptyId))
    ?? by((c, t) => !!t.nodeId && c.nodeId === t.nodeId)
}

const start = (tasks: readonly GanttTask[]): number => tasks.reduce((m, t) => Math.min(m, t.startAt), Infinity)

/** 一个项目的行。只列有事可看的对话：窗口里有记录、或此刻在跑 / 等你 / 刚跑完；下级有事，父也留着 */
export function trackRows<G extends TrackGroup>(groups: readonly G[], roots: readonly CardNode[], openKeys: ReadonlySet<string>): TrackRow<G>[] {
  const flat = (n: CardNode): BoardChat[] => [n.chat, ...n.kids.flatMap(flat)]
  const chats = roots.flatMap(flat), of = new Map<string, G[]>(), closed = new Map<string, G[]>()
  const put = (m: Map<string, G[]>, k: string, g: G): void => { m.set(k, [...(m.get(k) ?? []), g]) }
  for (const g of groups) {
    const c = chatOfTasks(g.view, chats), node = g.view.find((t) => t.nodeId)?.nodeId
    if (c) put(of, c.key, g)
    else put(closed, node ? 'node:' + node : g.key, g)
  }
  const tasksOf = (gs: readonly G[]): GanttTask[] => gs.flatMap((g) => g.view)
  const busy = (n: CardNode): boolean => of.has(n.chat.key) || n.chat.state !== null || n.kids.some(busy)
  const count = (n: CardNode): number => n.kids.filter(busy).reduce((s, k) => s + 1 + count(k), 0)
  const row = (n: CardNode, depth: number): TrackRow<G>[] => {
    const gs = of.get(n.chat.key) ?? [], open = openKeys.has(n.chat.key)
    return [
      { key: n.chat.key, depth, chat: n.chat, kids: count(n), open, groups: gs, tasks: tasksOf(gs) },
      ...(open ? n.kids.filter(busy).flatMap((k) => row(k, depth + 1)) : [])
    ]
  }
  const tops = [
    ...roots.filter(busy).map((n) => ({ at: start(flat(n).flatMap((c) => tasksOf(of.get(c.key) ?? []))), rows: row(n, 0) })),
    ...[...closed].map(([key, gs]) => ({ at: start(tasksOf(gs)), rows: [{ key, depth: 0, kids: 0, open: false, groups: gs, tasks: tasksOf(gs) }] as TrackRow<G>[] }))
  ]
  // 先开始的在上；此刻有事、窗口里却没有记录的排最后
  return tops.sort((a, b) => (a.at === b.at ? 0 : a.at - b.at)).flatMap((t) => t.rows)
}
