// 分屏侧栏顶上两块状态磁贴的判断（组件在 StatusTiles.tsx）。
export type StatusTile = 'waiting' | 'running'
/** 用户点开的那块；none = 自己收起来了 */
export type TileChoice = StatusTile | 'none'

export const TILE_KEY = 'eas.sidebarStatusTile'
export const tileChoiceOf = (raw: string | null): TileChoice => raw === 'waiting' || raw === 'none' ? raw : 'running'

/** 现在展开哪块：选的那块空了就露另一块（别让下面空着），两块都空或用户收起时不展开。选择本身不改，等那块有了再回来 */
export function shownTile(choice: TileChoice, counts: Record<StatusTile, number>): StatusTile | null {
  if (choice === 'none') return null
  const other: StatusTile = choice === 'waiting' ? 'running' : 'waiting'
  return counts[choice] > 0 ? choice : counts[other] > 0 ? other : null
}
