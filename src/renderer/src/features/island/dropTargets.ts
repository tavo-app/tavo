// 灵动岛投递：画布上「用户自己开的对话」→ 岛上那份可选清单（2026-12-21）。纯函数，取数在 phone/provider.ts 的 dropTargets。
// 目录本身复用助理点名用的那份（assistant/chatCatalog.ts）：团队成员、定时任务、助理自己的对话本来就不在里面。
import type { MentionChat, MentionStatus } from '../../../../shared/assistantMention.ts'
import type { DropChat, DropChatState, DropProject, DropTargets } from '../../../../shared/islandDrop.ts'

const STATE: Record<MentionStatus, DropChatState> = { needsYou: 'approval', running: 'running', justDone: 'done', idle: 'idle', notStarted: 'old' }

export function buildDropTargets(
  chats: readonly MentionChat[],
  projects: readonly { id: string; name: string; space?: string }[],
  /** 项目菜单此刻的顺序（在跑的在前，其余按最近使用） */
  order: readonly string[],
  /** 画布上有顶层 Frame 的项目：只有它们能新开对话 */
  framed: ReadonlySet<string>,
  /** 会话 id → 这一轮在忙什么 */
  goals: Readonly<Record<string, string>>
): DropTargets {
  const out: DropChat[] = []
  for (const c of chats) {
    if (!c.projectId) continue
    // 分屏里没摆上画布的对话：没启动的起不了（没有节点可写回），正开着的照样收得到
    if (c.nodeId.startsWith('leaf:') && !c.sessionId) continue
    out.push({
      id: c.nodeId, project: c.projectId, name: c.name, goal: (c.sessionId && goals[c.sessionId]) || c.ask || '', st: STATE[c.status],
      ...(c.cli ? { cli: c.cli } : {}), ...(c.lastAt !== undefined ? { at: c.lastAt } : {})
    })
  }
  const has = new Set(out.map((c) => c.project))
  const at = new Map(order.map((id, i) => [id, i]))
  const list: DropProject[] = projects
    .filter((p) => framed.has(p.id) || has.has(p.id))
    .map((p) => ({ id: p.id, name: p.name, ...(p.space ? { space: p.space } : {}), canNew: framed.has(p.id) }))
    .sort((a, b) => (at.get(a.id) ?? 1e9) - (at.get(b.id) ?? 1e9))
  return { projects: list, chats: out }
}
