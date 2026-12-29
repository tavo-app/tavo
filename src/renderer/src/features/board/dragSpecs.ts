// 四种东西能拖：一段对话、一个项目、一条待办、一列。这里写清每种能落在哪、落下去做什么。看板与时间线共用对话 / 待办那两种。
import { t } from '../../i18n.ts'
import { useStore } from '../../store'
import { spaceOfProject } from '../../../../shared/spaces.ts'
import { spaceName } from '../../store/spacesSlice'
import { dropAt, winAt, type DragSpec, type DropTarget } from './boardDrag.ts'
import { dropIntoFolder } from './folderFx.ts'
import { moveChatPatch, reorder, type BoardChat } from './boardTree.ts'
import { columnName } from './columnName.ts'
import { handTodo, moveChats, moveProject, openChat, startTodo, todoText, type DockTodo } from './boardActions.ts'

export interface DragCtx {
  chats: readonly BoardChat[]
  pathOf: (c: BoardChat) => string
  scrollers: DragSpec['scrollers']
  /** 时间线另加的落点（排到几点） */
  extra?: (x: number, y: number, what: { chat?: BoardChat; todo?: DockTodo }) => DropTarget | null
}
const S = useStore.getState
const colName = (id: string | null): string => { const c = S().boardColumns.find((x) => x.id === id); return c ? columnName(c) : t('board.uncategorized') }
const projectName = (id: string): string => S().projects.find((p) => p.id === id)?.name ?? ''
const colOf = (el: HTMLElement): string | null => el.dataset.col || null
const isFolder = (el: Element): boolean => el.classList.contains('board-folder')
const idle = (): string => t('board.drag.idle')

/** 拖到对话窗上：中间换掉，上下三成并排 */
function overWin(c: BoardChat, x: number, y: number): DropTarget | null | undefined {
  const w = winAt(x, y)
  if (!w) return undefined
  if (w.leafId === c.leafId) return null
  const f = (y - w.rect.top) / w.rect.height, half = w.rect.height / 2, pad = 8
  const box = { left: w.rect.left + pad, width: w.rect.width - pad * 2 }
  if (f > 0.3 && f < 0.7) return { zone: { ...box, top: w.rect.top + pad, height: w.rect.height - pad * 2 }, say: t('board.drag.replace'), run: () => void openChat(c, { replace: w.leafId }) }
  const below = f >= 0.7
  return { zone: { ...box, top: w.rect.top + (below ? half : pad), height: half - pad }, say: t('board.drag.beside'), run: () => void openChat(c, { at: w.i + (below ? 1 : 0) }) }
}

export function chatDrag(c: BoardChat, x: DragCtx, src: Element): DragSpec {
  return {
    title: c.title, path: x.pathOf(c), kind: 'chat', idle: idle(), scrollers: x.scrollers,
    resolve: (px, py) => {
      const win = overWin(c, px, py)
      if (win !== undefined) return win
      const el = dropAt(px, py, 'open cell col')
      if (!el) return x.extra?.(px, py, { chat: c }) ?? null
      if (el.dataset.drop === 'open') return { el, say: t('board.drag.open'), run: () => void openChat(c) }
      const col = colOf(el), move = moveChatPatch(x.chats, c.key, col, S().chatStatus)
      if (!move) return null
      // 拖到别的项目那一行也只换列：对话换不了项目，高亮落在它自己那一行，免得看着像要搬家
      const own = isFolder(el) ? el : document.querySelector(`.board-cell[data-project="${CSS.escape(c.projectId)}"][data-col="${CSS.escape(col ?? '')}"]`) ?? el
      const name = colName(col)
      return {
        el: own, say: t('board.drag.toCol', { col: name }),
        run: () => {
          if (isFolder(el)) dropIntoFolder(col ?? '', src, px, py)
          moveChats(move.patch, t(move.kids ? 'board.moved.withKids' : 'board.moved.chat', { name: c.title, col: name, n: move.kids }))
        }
      }
    }
  }
}

export function projectDrag(projectId: string, x: DragCtx): DragSpec {
  const mine = x.chats.filter((c) => c.projectId === projectId), name = projectName(projectId)
  return {
    title: name, kind: 'project', idle: idle(), scrollers: x.scrollers,
    resolve: (px, py) => {
      const el = dropAt(px, py, 'cell col space')
      if (!el) return null
      if (el.dataset.drop === 'space') {
        const to = S().spaces.find((s) => s.id === el.dataset.space), p = S().projects.find((q) => q.id === projectId)
        if (!to || !p || spaceOfProject(p, S().spaces) === to.id) return null
        return { el, say: t('board.drag.toSpace', { space: spaceName(to) }), run: () => void S().moveProjectsToSpace([projectId], to.id) }
      }
      const col = colOf(el), status = S().projects.find((p) => p.id === projectId)?.status ?? null
      if (status === col && mine.every((c) => c.col === col)) return null
      const own = isFolder(el) ? el : document.querySelector(`.board-cell[data-project="${CSS.escape(projectId)}"][data-col="${CSS.escape(col ?? '')}"]`) ?? el
      return { el: own, say: t('board.drag.allToCol', { n: mine.length, col: colName(col) }), run: () => moveProject(projectId, mine, col, t('board.moved.project', { name, col: colName(col) })) }
    }
  }
}

export function todoDrag(d: DockTodo, x: DragCtx): DragSpec {
  return {
    title: todoText(d.item), kind: 'todo', idle: idle(), scrollers: x.scrollers,
    resolve: (px, py) => {
      const give = (c: BoardChat | undefined, at: Partial<DropTarget>): DropTarget | null =>
        c && c.kind !== 'terminal' ? { ...at, say: t('board.drag.hand', { name: c.title }), run: () => void handTodo(d, c) } : null
      const w = winAt(px, py)
      if (w) return give(x.chats.find((c) => c.leafId === w.leafId), { zone: { left: w.rect.left + 8, top: w.rect.top + 8, width: w.rect.width - 16, height: w.rect.height - 16 } })
      const more = x.extra?.(px, py, { todo: d })
      if (more) return more
      const el = dropAt(px, py, 'chat cell project')
      if (!el) return null
      if (el.dataset.drop === 'chat') return give(x.chats.find((c) => c.key === el.dataset.key), { el })
      const projectId = el.dataset.project!, col = el.dataset.drop === 'cell' ? colOf(el) : undefined
      return { el, say: t('board.drag.start', { name: projectName(projectId) }), run: () => void startTodo(d, projectId, col) }
    }
  }
}

export function columnDrag(id: string, x: DragCtx): DragSpec {
  return {
    title: colName(id), kind: 'col', idle: idle(), scrollers: x.scrollers,
    resolve: (px, py) => {
      const el = dropAt(px, py, 'col'), to = el && !isFolder(el) ? colOf(el) : null
      if (!el || !to || to === id) return null
      const r = el.getBoundingClientRect(), after = px > r.left + r.width / 2
      return { el, say: t(after ? 'board.drag.colAfter' : 'board.drag.colBefore', { col: colName(to) }), run: () => void S().saveBoardColumns(reorder(S().boardColumns, id, to, after)) }
    }
  }
}
