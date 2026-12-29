// 位置对账「谁还活着」的纯决策（index.ts 调）。宁可多留不可误删：读不出来的房间文件 / 没加载成功的 joined.json 都按「还活着」处理。
export interface AliveInput {
  /** 房主房间（已加载的） */
  rooms: ReadonlyArray<{ spaceId: string; closed?: boolean }>
  /** 盘上有文件但暂时读不出来的房主空间 */
  unreadable: readonly string[]
  /** 参与者条目 */
  joined: ReadonlyArray<{ spaceId?: string; gone?: unknown }>
  /** joined.json 是否已无错加载完 */
  peersLoaded: boolean
}

/** 返回存活空间 id；返回 null = 现在不适合对账（别动位置文件） */
export function aliveSpaceIds(i: AliveInput): string[] | null {
  if (!i.peersLoaded) return null
  return [
    ...i.rooms.filter((r) => !r.closed).map((r) => r.spaceId),
    ...i.unreadable,
    ...i.joined.filter((e) => e.spaceId && !e.gone).map((e) => e.spaceId as string)
  ]
}
