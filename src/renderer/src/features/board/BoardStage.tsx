// 看板：泳道。竖着是状态列，横着一行一个项目，按空间分段；一张卡 = 一段对话（或终端），派出去的对话折在父对话底下。
//
// 卡上只有摘要，点开才在右侧出对话窗（ChatDrawer，最多两扇），点别处就收起。真对话仍走 PaneLayer 的槽位机制，三种视图共用一个 PaneView。
// 先少后多：没有对话的项目、收起来的列默认不占地方，要看再展开。
//
// 对话在哪一列见 boardTree.effectiveOf；项目自己的状态没变，画布 Frame 的配色照旧跟着它。
import { useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { spaceName } from '../../store/spacesSlice'
import { resolveSpaceId, spaceOfProject } from '../../../../shared/spaces'
import { CanvasContextMenu, type CanvasMenuItem } from '../../ui/CanvasContextMenu'
import { useOnElement } from '../../ui/effects.ts'
import { ChevronRightIcon, PlusIcon } from '../../ui/Icons'
import { Segmented } from '../../ui/Segmented'
import { projectSpaceMenu } from '../spaces/moveMenu'
import { useBoardScope } from '../spaces/scope'
import { beginBoardDrag, cancelBoardDrag } from './boardDrag.ts'
import { moveChats, moveProject, newChat, newTerminal, openChat } from './boardActions.ts'
import { ChatDrawer, closeBoardWins, useBoardWins, useClickAway } from './ChatDrawer'
import { ColumnHead } from './ColumnHead'
import { columnName } from './columnName'
import { chatDrag, columnDrag, projectDrag, todoDrag, type DragCtx } from './dragSpecs.ts'
import { FolderTray } from './FolderTray'
import { foldColumn, unfoldColumn } from './folderFx.ts'
import { useKeptSet } from './keptSet.ts'
import { boardMoveMenu } from './moveMenu'
import { ProjectBand, type BandHandlers } from './ProjectBand'
import { moveChatPatch, reorder, type BoardChat } from './boardTree.ts'
import { TodoDock } from './TodoDock'
import { useBoardTree } from './useBoardTree.ts'
import { useChatLook } from './useChatLook.tsx'
import './board.css'

export function BoardStage(): JSX.Element {
  const tr = useT(), { chats, byKey, pathOf } = useBoardTree(), look = useChatLook(), wins = useBoardWins(), clickAway = useClickAway()
  const projects = useStore((s) => s.projects), spaces = useStore((s) => s.spaces), columns = useStore((s) => s.boardColumns)
  const here = resolveSpaceId(useStore((s) => s.canvas.activeSpaceId), spaces)
  const [scope, setScope] = useBoardScope()
  const [folded, setFolded] = useKeptSet('eas.board.foldedCols'), [shut, setShut] = useKeptSet('eas.board.shut')
  const [openKeys, setOpenKeys] = useKeptSet('eas.board.kids'), [quietOpen, setQuietOpen] = useKeptSet('eas.board.quiet')
  const [editing, setEditing] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: CanvasMenuItem[] } | null>(null)
  const root = useRef<HTMLDivElement>(null), swim = useRef<HTMLDivElement>(null)
  useOnElement(root, () => cancelBoardDrag)

  const shownSpaces = scope === 'all' ? [...spaces].sort((a, b) => Number(b.id === here) - Number(a.id === here)) : spaces.filter((s) => s.id === here)
  const spaceIds = new Set(shownSpaces.map((s) => s.id))
  const inScope = new Set(projects.filter((p) => spaceIds.has(spaceOfProject(p, spaces))).map((p) => p.id))
  const mine = chats.filter((c) => inScope.has(c.projectId)), nIn = (id: string | null): number => mine.filter((c) => c.col === id).length
  const open = columns.filter((c) => !folded.has(c.id))
  /** 未分类不是一种状态，是「还没标」：有东西才出这一列 */
  const cols: { id: string | null; name: string; color?: string }[] = [
    ...(nIn(null) ? [{ id: null, name: tr('board.uncategorized') }] : []), ...open.map((c) => ({ id: c.id, name: columnName(c), color: c.color }))
  ]
  const grid = { gridTemplateColumns: `196px repeat(${cols.length}, minmax(196px, 1fr)) 32px` }

  const ctx: DragCtx = { chats, pathOf, scrollers: () => [swim.current] }

  const toCol = (c: BoardChat, col: string | null): void => {
    const move = moveChatPatch(chats, c.key, col, useStore.getState().chatStatus), to = columns.find((x) => x.id === col)
    if (move) moveChats(move.patch, tr(move.kids ? 'board.moved.withKids' : 'board.moved.chat', { name: c.title, col: to ? columnName(to) : tr('board.uncategorized'), n: move.kids }))
  }
  const on: BandHandlers = {
    open: (c) => { if (c.leafId && wins.includes(c.leafId)) closeBoardWins(c.leafId); else void openChat(c) },
    beside: (c) => void openChat(c, { at: wins.length }),
    grab: (e, c) => { const src = e.currentTarget; beginBoardDrag(e, () => chatDrag(c, ctx, src)) },
    menu: (e, c) => setMenu({ x: e.clientX, y: e.clientY, items: [
      boardMoveMenu(columns, c.col ?? undefined, (s) => toCol(c, s)),
      { label: tr('board.beside'), onClick: () => on.beside(c) },
      ...(c.tabId && c.leafId ? [{ sep: true, label: '', onClick: () => {} }, { label: tr(c.kind === 'terminal' ? 'board.closeTerminal' : 'board.closeChat'), onClick: () => void useStore.getState().closeLeafSafely(c.tabId!, c.leafId!) }] : [])
    ] })
  }
  const projectMenu = (e: ReactMouseEvent, id: string): void => {
    const p = projects.find((x) => x.id === id)
    if (p) setMenu({ x: e.clientX, y: e.clientY, items: [
      { label: tr('board.newChat'), onClick: () => void newChat(id) }, { label: tr('board.newTerminal'), onClick: () => void newTerminal(id) },
      { sep: true, label: '', onClick: () => {} },
      boardMoveMenu(columns, p.status, (s) => { const c = columns.find((x) => x.id === s); moveProject(id, chats, s, tr('board.moved.project', { name: p.name, col: c ? columnName(c) : tr('board.uncategorized') })) }),
      projectSpaceMenu(id)
    ] })
  }
  const addColumn = async (): Promise<void> => setEditing(await useStore.getState().addBoardColumn())
  const columnMenu = (id: string, at: { x: number; y: number }): void => {
    const s = useStore.getState(), i = open.findIndex((c) => c.id === id), n = projects.filter((p) => p.status === id).length, m = chats.filter((c) => c.col === id).length
    const step = (d: number): void => void s.saveBoardColumns(reorder(s.boardColumns, id, open[i + d].id, d > 0)), name = columnName(open[i])
    setMenu({ ...at, items: [
      { label: tr('board.col.rename'), onClick: () => setEditing(id) },
      { label: tr('board.col.fold'), onClick: () => foldColumn(id, () => setFolded(id, true)) },
      { label: tr('board.col.left'), disabled: i <= 0, onClick: () => step(-1) }, { label: tr('board.col.right'), disabled: i >= open.length - 1, onClick: () => step(1) },
      { sep: true, label: '', onClick: () => {} },
      { label: tr('board.deleteConfirmBtn'), danger: true, onClick: () => s.requestConfirm({
        message: n + m ? tr('board.deleteConfirmFull', { name, n: m }) : tr('board.deleteConfirmEmpty', { name }),
        confirmLabel: tr('board.deleteConfirmBtn'), onConfirm: () => void s.removeBoardColumn(id)
      }) }
    ] })
  }

  return (
    <div
      ref={root} className="board" data-board-stage="" data-wins={wins.length || undefined}
      {...clickAway}
    >
      <div className="board-main">
        {spaces.length > 1 && <Segmented label={tr('board.scope')} value={scope} onPick={setScope} selectionMotion className="board-scopes"
          options={[{ value: 'current', label: tr('spaces.thisSpace') }, { value: 'all', label: tr('spaces.allSpaces') }]} />}
        <div className="board-swim" ref={swim}>
          <div className="board-row board-head" style={grid}>
            <span />
            {cols.map((c) => <ColumnHead key={c.id ?? ''} col={{ ...c, count: nIn(c.id) }} editing={editing === c.id && c.id !== null}
              onEdit={() => setEditing(c.id)} onRename={(v) => { setEditing(null); if (v?.trim()) void useStore.getState().renameBoardColumn(c.id!, v) }}
              onFold={() => foldColumn(c.id!, () => setFolded(c.id!, true))} onMenu={(at) => columnMenu(c.id!, at)}
              onGrab={(e) => beginBoardDrag(e, () => columnDrag(c.id!, ctx))} />)}
            <button type="button" className="ui-btn ui-btn--icon" data-keep-open="" aria-label={tr('board.col.add')} data-tip={tr('board.col.add')} onClick={() => void addColumn()}><PlusIcon size={14} /></button>
          </div>
          {shownSpaces.map((sp) => {
            const all = projects.filter((p) => spaceOfProject(p, spaces) === sp.id), closed = shut.has('s:' + sp.id)
            const rows = all.map((p) => ({ p, chats: chats.filter((c) => c.projectId === p.id) }))
            const busy = rows.filter((r) => r.chats.some((c) => c.col === null || !folded.has(c.col))), quiet = rows.length - busy.length
            const showQuiet = quietOpen.has(sp.id)
            return (
              <section key={sp.id} className="board-space">
                <div className="board-space-hd" data-drop="space" data-space={sp.id}>
                  <button type="button" className="board-space-name" aria-expanded={!closed} onClick={() => setShut('s:' + sp.id)}>
                    <ChevronRightIcon size={12} className="board-chev" /><i className="board-dot" style={{ background: sp.color }} /><b>{spaceName(sp)}</b>
                    <span className="board-n">{tr('spaces.projectsN', { n: all.length })}</span>
                  </button>
                  {!closed && quiet > 0 && <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" data-keep-open="" aria-expanded={showQuiet} onClick={() => setQuietOpen(sp.id)}>
                    {showQuiet ? tr('board.quiet.hide') : tr('board.quiet.show', { n: quiet })}
                  </button>}
                </div>
                {!closed && (showQuiet ? rows : busy).map(({ p, chats: list }) => (
                  <ProjectBand key={p.id} style={grid} project={p} cols={cols} chats={list} byKey={byKey} folded={shut.has('p:' + p.id)} look={look} openKeys={openKeys} openWins={wins} onKids={setOpenKeys} on={on}
                    onFold={() => setShut('p:' + p.id)} onNew={() => void newChat(p.id)} onMenu={(e) => projectMenu(e, p.id)} onGrab={(e) => beginBoardDrag(e, () => projectDrag(p.id, ctx))} />
                ))}
              </section>
            )
          })}
          {!projects.length && <p className="board-none">{tr('board.none')}</p>}
        </div>
        <div className="board-foot">
          <FolderTray folders={columns.filter((c) => folded.has(c.id)).map((c) => ({ id: c.id, name: columnName(c), color: c.color, count: nIn(c.id) }))}
            onOpen={(id) => unfoldColumn(id, () => setFolded(id, false))} />
          <TodoDock spaceIds={spaceIds} onGrab={(e, d) => beginBoardDrag(e, () => todoDrag(d, ctx))} />
        </div>
      </div>
      {!wins.length && <div className="board-open" data-drop="open">{tr('board.drag.openHere')}</div>}
      <ChatDrawer chats={chats} pathOf={pathOf} onGrab={on.grab} />
      {menu && <CanvasContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  )
}
