// 多房间注册表（纯函数）：按邀请号 / claim / 令牌在所有房间里找主人。
// 约束：无副作用；任何未命中都返回同一个 null，不透露是哪个条件失败（防存在性探测）。
import crypto from 'node:crypto'

import { authPeer, inviteLive, type RoomState } from './roomCore.ts'

export interface Found { room: RoomState }

const sha256 = (x: string): string => crypto.createHash('sha256').update(x).digest('hex')

/** 邀请存在 && 未用 && 未作废 && 未过期 && 房间未关 */
export function findByInvite(rooms: readonly RoomState[], inviteId: string, now: number): RoomState | null {
  if (typeof inviteId !== 'string') return null
  return rooms.find((r) => !r.closed && inviteLive(r.invites.find((i) => i.id === inviteId), now)) ?? null
}

/** 按 sha256(claim) 找待批请求所在（未关闭）房间 */
export function findByClaim(rooms: readonly RoomState[], claim: string): RoomState | null {
  if (typeof claim !== 'string') return null
  const h = sha256(claim)
  return rooms.find((r) => !r.closed && r.pending.some((p) => p.claimHash === h)) ?? null
}

/** 令牌命中（未撤销、房间未关）的房间 */
export function findByToken(rooms: readonly RoomState[], token: string): RoomState | null {
  return rooms.find((r) => authPeer(r, token) !== null) ?? null
}
