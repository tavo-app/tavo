// 发布 / 编辑内容的弹层状态：任何位置（团队面板、卡片菜单）都能唤起，由挂在 TeamSpaceHost 里的 TeamComposerHost 渲染。
import { useSyncExternalStore } from 'react'
import type { Card, CardKind } from '../../../../../shared/roomCards.ts'
import { useStore } from '../../../store'

/** 右键「发布到团队…」带来的预选：项目行 → projectId，对话节点 → chatLeafId */
export interface ComposerPreset { projectId?: string; chatLeafId?: string }
/** at：双击画布空白插入时的世界坐标（卡片左上角落在这里，与右键便签草稿、自动摆放的锚点一致）。
 *  只在发布成功后写进**本机** teamspace-layout（commitPos），不进房间；取消 / 失败不落位置 */
export interface ComposerArgs { spaceId: string; kind: CardKind; edit?: Card; preset?: ComposerPreset; at?: { wx: number; wy: number } }
let current: ComposerArgs | null = null
const listeners = new Set<() => void>()
const notify = (): void => { for (const l of [...listeners]) l() }

export function openComposer(args: ComposerArgs): void { current = args; notify() }
export function closeComposer(): void { if (current) { current = null; notify() } }
export const getComposer = (): ComposerArgs | null => current
export function useComposer(): ComposerArgs | null {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb) } }, getComposer)
}

/** 卡片右键 / 「⋯」菜单的「编辑」：当前空间里打开编辑弹层（TeamCardLayer 的 onEdit） */
export const editTeamCard = (card: Card): void => openComposer({ spaceId: useStore.getState().canvas.activeSpaceId, kind: card.kind, edit: card })
