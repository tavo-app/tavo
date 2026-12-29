// 泳道里的一行 = 一个项目：左边项目名，右边按列摆它的对话。派出去的对话折在父对话底下，点「N」展开。
import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { useT } from '../../i18n.ts'
import { ChevronRightIcon, PlusIcon, SplitHIcon } from '../../ui/Icons'
import { ConversationRow, ConvStatusChip } from '../../ui/ConversationRow'
import { isCommitEnter } from '../../ui/imeEnter.ts'
import { nestCards, byUrgency, type BoardChat, type CardNode } from './boardTree.ts'
import { useChatLook } from './useChatLook.tsx'

export interface BandHandlers {
  open: (c: BoardChat) => void
  beside: (c: BoardChat) => void
  grab: (e: ReactPointerEvent, c: BoardChat) => void
  menu: (e: ReactMouseEvent, c: BoardChat) => void
}
type Look = ReturnType<typeof useChatLook>

/** 看得见的下级一共几个（含下级的下级） */
const countKids = (n: CardNode): number => n.kids.reduce((s, k) => s + 1 + countKids(k), 0)

export function ChatCard({ node, depth = 0, look, openKeys, openWins, onKids, on }: {
  node: CardNode; depth?: number; look: Look
  /** 下级展开着的父对话 */
  openKeys: ReadonlySet<string>; openWins: readonly string[]
  onKids: (key: string) => void; on: BandHandlers
}): JSX.Element {
  const tr = useT(), c = node.chat, kids = countKids(node), shown = openKeys.has(c.key)
  return (
    <>
      <ConversationRow
        fit density="drawer" className="board-chat" title={c.title} {...look(c)}
        rootProps={{
          role: 'button', tabIndex: 0, 'data-key': c.key, 'data-drop': 'chat', 'data-depth': depth || undefined,
          'aria-pressed': !!c.leafId && openWins.includes(c.leafId),
          onPointerDown: (e) => { if (!(e.target as Element).closest('button')) on.grab(e as ReactPointerEvent, c) },
          onClick: () => on.open(c),
          onContextMenu: (e) => { e.preventDefault(); on.menu(e, c) },
          onKeyDown: (e) => { if (e.target === e.currentTarget && (isCommitEnter(e) || e.key === ' ')) { e.preventDefault(); on.open(c) } }
        }}
        titleExtra={node.from && <span className="board-from">{tr('board.from', { name: node.from.title })}</span>}
        trailing={<>
          <button type="button" className="ui-btn ui-btn--icon ui-btn--sm board-beside" data-keep-open="" aria-label={tr('board.beside')} data-tip={tr('board.beside')}
            onClick={(e) => { e.stopPropagation(); on.beside(c) }}><SplitHIcon size={14} /></button>
          {kids > 0 && <button type="button" className="board-kids" data-keep-open="" data-open={shown || undefined} aria-expanded={shown} aria-label={tr('board.kidsN', { n: kids })} data-tip={tr('board.kidsN', { n: kids })}
            onClick={(e) => { e.stopPropagation(); onKids(c.key) }}><ChevronRightIcon size={12} />{kids}</button>}
        </>}
      />
      {shown && node.kids.length > 0 && (
        <div className="board-kidlist">
          {node.kids.map((k) => <ChatCard key={k.chat.key} {...{ look, openKeys, openWins, onKids, on }} node={k} depth={depth + 1} />)}
        </div>
      )}
    </>
  )
}

export function ProjectBand({ style, project, cols, chats, byKey, folded, look, openKeys, openWins, onFold, onNew, onGrab, onMenu, onKids, on }: {
  style: CSSProperties
  project: { id: string; name: string }
  /** 摊开着的列；null = 未分类 */
  cols: readonly { id: string | null }[]
  chats: readonly BoardChat[]; byKey: ReadonlyMap<string, BoardChat>; folded: boolean; look: Look
  openKeys: ReadonlySet<string>; openWins: readonly string[]
  onFold: () => void; onNew: () => void; onGrab: (e: ReactPointerEvent) => void; onMenu: (e: ReactMouseEvent) => void
  onKids: (key: string) => void; on: BandHandlers
}): JSX.Element {
  const tr = useT()
  return (
    <div className="board-row board-band" style={style} data-project={project.id}>
      <div className="board-pname" role="button" tabIndex={0} aria-expanded={!folded} data-drop="project" data-project={project.id}
        onPointerDown={(e) => { if (!(e.target as Element).closest('button')) onGrab(e) }} onClick={onFold}
        onContextMenu={(e) => { e.preventDefault(); onMenu(e) }}
        onKeyDown={(e) => { if (e.target === e.currentTarget && (isCommitEnter(e) || e.key === ' ')) { e.preventDefault(); onFold() } }}>
        <ChevronRightIcon size={12} className="board-chev" />
        <span className="board-pname-t">{project.name}</span>
        <span className="board-n">{chats.length || ''}</span>
        <button type="button" className="ui-btn ui-btn--icon ui-btn--sm board-pname-act" data-keep-open="" aria-label={tr('board.newChatIn', { name: project.name })} data-tip={tr('board.newChatIn', { name: project.name })}
          onClick={(e) => { e.stopPropagation(); onNew() }}><PlusIcon size={14} /></button>
      </div>
      {cols.map(({ id }) => {
        const cell = chats.filter((c) => c.col === id), top = folded ? [...cell].sort(byUrgency)[0] : undefined, st = top && look(top).status
        return (
          <div key={id ?? ''} className="board-cell" data-col={id ?? ''} data-project={project.id} data-colbox={`${project.id}|${id ?? ''}`} data-drop="cell">
            {folded
              ? cell.length > 0 && <button type="button" className="board-mini" aria-label={tr('board.chatsN', { n: cell.length })} onClick={onFold}>{st && <ConvStatusChip status={st} />}<span className="board-n">{cell.length}</span></button>
              : nestCards(cell, byKey).map((n) => <ChatCard key={n.chat.key} node={n} {...{ look, openKeys, openWins, onKids, on }} />)}
          </div>
        )
      })}
    </div>
  )
}
