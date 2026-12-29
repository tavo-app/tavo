// 时间线左边那一格：一段对话（或已经关掉、只剩记录的那段）。同看板的卡用一份行（ui/ConversationRow + useChatLook）。
// 宽度由 .gantt 的 --gantt-name 定，所有行必须一样：刻度和条共用这个左偏移。
import type { PointerEvent as ReactPointerEvent } from 'react'
import { useT } from '../../i18n.ts'
import { ConversationRow } from '../../ui/ConversationRow'
import { ChevronRightIcon, MessageIcon, TerminalIcon } from '../../ui/Icons'
import { isCommitEnter } from '../../ui/imeEnter.ts'
import type { BoardChat } from '../board/boardTree.ts'
import type { useChatLook } from '../board/useChatLook.tsx'
import type { TrackGroup, TrackRow } from './trackRows.ts'

export function TrackName({ row, title, look, opened, onOpen, onGrab, onKids }: {
  row: TrackRow<TrackGroup>; title: string
  look: ReturnType<typeof useChatLook>
  /** 右侧开着它的窗 */
  opened: boolean
  onOpen: () => void
  onGrab: (e: ReactPointerEvent, c: BoardChat) => void
  onKids: () => void
}): JSX.Element {
  const tr = useT(), c = row.chat
  return (
    <ConversationRow
      fit density="drawer" className="gantt-rowname sub" title={title} {...(c ? look(c) : { status: null, lead: row.tasks[0]?.kind === 'agent' ? <MessageIcon size={14} /> : <TerminalIcon size={14} /> })}
      rootProps={{
        role: 'button', tabIndex: 0, 'data-key': row.key, 'data-depth': row.depth || undefined, 'data-closed': c ? undefined : '', 'aria-pressed': opened, title,
        ...(c ? { 'data-drop': 'chat', onPointerDown: (e) => { if (!(e.target as Element).closest('button')) onGrab(e as ReactPointerEvent, c) } } : {}),
        onClick: onOpen,
        onKeyDown: (e) => { if (e.target === e.currentTarget && (isCommitEnter(e) || e.key === ' ')) { e.preventDefault(); onOpen() } }
      }}
      trailing={row.kids > 0 && <button type="button" className="board-kids" data-keep-open="" data-open={row.open || undefined} aria-expanded={row.open} aria-label={tr('board.kidsN', { n: row.kids })} data-tip={tr('board.kidsN', { n: row.kids })}
        onClick={(e) => { e.stopPropagation(); onKids() }}><ChevronRightIcon size={12} />{row.kids}</button>}
    />
  )
}
