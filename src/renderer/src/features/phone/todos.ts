import type { TodoBoard, TodoItem } from '../../store/canvas/types.ts'
import { clampName } from '../../../../shared/names.ts'

export const MAX_BOARDS = 30
export const MAX_ITEMS = 200
export const MAX_BODY = 500
/** 手机新增一条待办的标题上限（字素）。clampName 的 100 上限是电脑端同一条规则，这里直接复用，不另立 */
export const TITLE_MAX = 100

export interface PhoneTodoItem { id: string; title: string; body?: string; done: boolean; doneAt?: number }
export interface PhoneTodoBoard { id: string; title?: string; spaceId?: string; open: number; items: PhoneTodoItem[] }

const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s)

/** 待办板 → 手机上的样子。未完成的按画布上的顺序（新的在最前）、已完成的按完成时刻倒序排在后面（同电脑「已完成」区）。
 *  条数 / 文字超限直接截断（不报错）；没有 id 的条目丢掉 */
export function collectTodos(boards: readonly TodoBoard[] | undefined): PhoneTodoBoard[] {
  const out: PhoneTodoBoard[] = []
  for (const b of (boards ?? []).slice(0, MAX_BOARDS)) {
    if (!b || typeof b.id !== 'string') continue
    const items: PhoneTodoItem[] = (b.items ?? []).filter((it) => it && typeof it.id === 'string').slice(0, MAX_ITEMS).map((it) => ({
      id: it.id, title: cut(String(it.title ?? ''), 200), ...(it.body ? { body: cut(it.body, MAX_BODY) } : {}), done: !!it.done, ...(it.done && it.doneAt ? { doneAt: it.doneAt } : {})
    }))
    const open = items.filter((i) => !i.done)
    const done = items.filter((i) => i.done).sort((a, c) => (c.doneAt ?? 0) - (a.doneAt ?? 0))
    out.push({ id: b.id, ...(b.title ? { title: cut(b.title, 100) } : {}), ...(b.spaceId ? { spaceId: b.spaceId } : {}), open: open.length, items: [...open, ...done] })
  }
  return out
}

export type TodoCheck<T> = ({ ok: true } & T) | { ok: false; error: 'invalid' | 'not-found' | 'empty' | 'full' }

const find = (boards: readonly TodoBoard[], boardId: unknown): TodoBoard | undefined =>
  typeof boardId === 'string' && boardId ? boards.find((b) => b.id === boardId) : undefined

/** 勾选 / 取消勾选：板与条目都要在电脑上真有 */
export function checkToggle(boards: readonly TodoBoard[], args: Record<string, unknown>): TodoCheck<{ boardId: string; itemId: string }> {
  if (typeof args.boardId !== 'string' || typeof args.itemId !== 'string' || !args.boardId || !args.itemId) return { ok: false, error: 'invalid' }
  const b = find(boards, args.boardId)
  if (!b || !b.items.some((i: TodoItem) => i.id === args.itemId)) return { ok: false, error: 'not-found' }
  return { ok: true, boardId: b.id, itemId: args.itemId }
}

/** 新增：标题按电脑同一规则归一化 + 截断，空标题不收；板里已满（MAX_ITEMS）不收 */
export function checkAdd(boards: readonly TodoBoard[], args: Record<string, unknown>): TodoCheck<{ boardId: string; title: string }> {
  if (typeof args.boardId !== 'string' || typeof args.title !== 'string' || !args.boardId) return { ok: false, error: 'invalid' }
  const b = find(boards, args.boardId)
  if (!b) return { ok: false, error: 'not-found' }
  const title = clampName(args.title, TITLE_MAX)
  if (!title) return { ok: false, error: 'empty' }
  if (b.items.length >= MAX_ITEMS) return { ok: false, error: 'full' }
  return { ok: true, boardId: b.id, title }
}
