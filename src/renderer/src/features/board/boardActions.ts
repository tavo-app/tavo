// 看板 / 时间线共用的动作：打开一段对话、在项目里新开一段、把待办交出去、换状态（带撤销）。
import { useStore } from '../../store'
import { t } from '../../i18n.ts'
import { appendDraftTo } from '../../store/draftTargets.ts'
import { openChatsOf } from '../status/recentStore.ts'
import type { TodoItem } from '../../store/canvas/types.ts'
import type { ChatStatusPatch } from '../../../../shared/chatStatus.ts'
import { projectStatusMove, type BoardChat } from './boardTree.ts'
import type { WinSpot } from '../../store/boardWins.ts'

const S = useStore.getState

export function undoable(text: string, undo: () => void): void {
  S().showSpaceToast({ text, actions: [{ label: t('spaces.toast.undo'), run: undo }] })
}

/** 打开一段对话的窗。窗格没开着的成员先接上它还在跑的会话 */
export async function openChat(c: BoardChat, spot?: WinSpot): Promise<string | null> {
  let leafId = c.leafId
  if (!leafId && c.sessionId) {
    leafId = await S().openAgentPane({ projectId: c.projectId, sessionId: c.sessionId, owner: 'team', background: true, ...(c.role ? { role: c.role } : {}), ...(c.roleId ? { roleId: c.roleId } : {}), ...(c.cwd ? { cwd: c.cwd } : {}), ...(c.paneCli ? { cli: c.paneCli } : {}) }) ?? undefined
  }
  if (!leafId) return null
  S().setActiveProject(c.projectId)
  // 只清点开的这一段；整个项目一起清会把别的提醒弄丢（projectsSlice.setActiveProject）
  if (c.taskId) S().clearAttention(c.taskId)
  S().openBoardWin(leafId, spot)
  return leafId
}

/** 在项目里新开一段。画布上有它的 Frame 就落成节点，不然切回画布看不见它 */
export async function newChat(projectId: string, o: { draft?: string; col?: string | null } = {}): Promise<string | null> {
  const frame = S().canvas.frames.find((f) => f.projectId === projectId && !f.parentId)
  const opts = { manualRoleChoice: true as const, ...(o.draft ? { draft: o.draft } : {}) }
  const leafId = frame ? await S().addAgentNode(frame.id, opts) : await S().openAgentPane({ projectId, ...opts })
  if (!leafId) return null
  const key = openChatsOf(S()).find((c) => c.leafId === leafId)?.key
  if (key && o.col !== undefined && (S().projects.find((p) => p.id === projectId)?.status ?? null) !== o.col) S().setChatStatus({ set: { [key]: o.col } })
  S().setActiveProject(projectId)
  S().openBoardWin(leafId)
  return leafId
}
export async function newTerminal(projectId: string): Promise<void> {
  const frame = S().canvas.frames.find((f) => f.projectId === projectId && !f.parentId)
  const leafId = frame ? await S().addTerminalNode(frame.id) : await S().openTerminal({ projectId })
  if (leafId) { S().setActiveProject(projectId); S().openBoardWin(leafId) }
}

export interface DockTodo { boardId: string; item: TodoItem }
export const todoText = (it: TodoItem): string => [it.title.trim(), it.body?.trim()].filter(Boolean).join('\n\n')
/** 交出去的待办从待办条上收走，画布上那张清单里还在 */
export const placeTodo = (d: DockTodo, on: boolean): void => S().updateTodoItem(d.boardId, d.item.id, { placed: on || undefined })

/** 把待办写进这段对话的输入框，发不发由用户按。窗刚打开时输入框还没挂上，等它一会儿 */
export async function handTodo(d: DockTodo, c: BoardChat): Promise<void> {
  const leafId = await openChat(c)
  const until = performance.now() + 4000
  let ok = false
  while (leafId && !(ok = !!appendDraftTo(leafId, todoText(d.item))) && performance.now() < until) await new Promise((r) => setTimeout(r, 60))
  if (!ok) { S().showSpaceToast({ text: t('board.todo.failed'), actions: [] }); return }
  placeTodo(d, true)
  undoable(t('board.todo.handed', { name: c.title }), () => placeTodo(d, false))
}
export async function startTodo(d: DockTodo, projectId: string, col?: string | null): Promise<void> {
  if (!await newChat(projectId, { draft: todoText(d.item), ...(col !== undefined ? { col } : {}) })) return
  placeTodo(d, true)
  undoable(t('board.todo.started'), () => placeTodo(d, false))
}

export function moveChats(patch: ChatStatusPatch, text: string): void {
  const undo = S().setChatStatus(patch)
  undoable(text, () => S().setChatStatus(undo))
}
export function moveProject(projectId: string, chats: readonly BoardChat[], col: string | null, text: string): void {
  const before = S().projects.find((p) => p.id === projectId)?.status ?? null
  const undo = S().setChatStatus(projectStatusMove(chats, projectId, S().chatStatus))
  void S().setProjectStatus(projectId, col)
  undoable(text, () => { S().setChatStatus(undo); void S().setProjectStatus(projectId, before) })
}
