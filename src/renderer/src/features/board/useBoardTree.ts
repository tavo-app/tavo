// 看板与时间线共用：把 store、会话表、标题表合成一份「空间 › 项目 › 对话 › 派出去的对话」。推导全在 boardTree.ts。
import { useCallback, useMemo } from 'react'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { collectLeaves } from '../../layout'
import { spaceName } from '../../store/spacesSlice'
import { spaceOfProject } from '../../../../shared/spaces.ts'
import { useRaw } from '../status/useStatus.ts'
import { useChatTitles } from '../agentChat/chatTitles.ts'
import { useTeamBriefs } from '../team/useTeamBriefs'
import { buildBoardChats, type BoardChat } from './boardTree.ts'

const NONE: never[] = []

export interface BoardTree {
  chats: BoardChat[]
  byKey: ReadonlyMap<string, BoardChat>
  /** 「空间 › 项目 › 派它的那段」：窗标题与拖拽幽灵上写它的来路 */
  pathOf: (c: BoardChat) => string
}
export function useBoardTree(): BoardTree {
  const tr = useT()
  const tabs = useStore((s) => s.tabs), frames = useStore((s) => s.canvas.frames), projects = useStore((s) => s.projects)
  const status = useStore((s) => s.chatStatus), columns = useStore((s) => s.boardColumns)
  const signals = useRaw(), titles = useChatTitles(), briefs = useTeamBriefs() ?? NONE
  const spaces = useStore((s) => s.spaces)
  const tree = useMemo(() => {
    const chats = buildBoardChats({
      tabs, frames, projects, briefs, signals, status, columns, titles, leavesOf: collectLeaves as never,
      untitled: { chat: tr('board.chat'), terminal: (n) => tr('board.terminalN', { n }), member: tr('board.member') }
    })
    return { chats, byKey: new Map(chats.map((c) => [c.key, c])) }
  }, [tabs, frames, projects, status, columns, signals, titles, briefs, tr])
  const pathOf = useCallback((c: BoardChat): string => {
    const p = projects.find((x) => x.id === c.projectId), sp = p && spaces.find((s) => s.id === spaceOfProject(p, spaces))
    const up = c.parentKey ? tree.byKey.get(c.parentKey) : undefined
    return [sp && spaceName(sp), p?.name, up?.title].filter(Boolean).join(' › ')
  }, [projects, spaces, tree])
  return { ...tree, pathOf }
}
