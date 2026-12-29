// 团队卡片的视角与权限（纯函数）：把 RoomStatus 翻成「我在这个空间里能对卡片做什么」。
import type { Card } from '../../../../../shared/roomCards.ts'
import { HOST_AUTHOR_ID } from '../../../../../shared/roomCards.ts'
import type { RoomStatus } from '../../../../../shared/roomStatus.ts'

export interface Perspective { role: 'host' | 'collab' | 'viewer'; authorId: string; online: boolean; closed: boolean }

/** null = 不是团队空间或已失效（被移出 / 房间不存在） */
export function perspectiveOf(spaceId: string, st: RoomStatus | null): Perspective | null {
  if (!st) return null
  const h = st.hosts.find((x) => x.spaceId === spaceId)
  if (h) return { role: 'host', authorId: HOST_AUTHOR_ID, online: true, closed: h.room.closed }
  const j = st.joined.find((x) => x.spaceId === spaceId && !x.gone)
  if (!j) return null
  const role = j.peers.find((p) => p.id === j.peerId)?.role ?? 'viewer'
  return { role, authorId: j.peerId, online: j.state === 'online', closed: false }
}

export const canPublish = (p: Perspective | null): boolean => !!p && p.role !== 'viewer' && !p.closed
export const canPublishNow = (p: Perspective | null): boolean => canPublish(p) && !!p && p.online
/** 画布空白处右键「放一张便签」：非团队空间 / viewer / 已关闭 → 不出现；离线 → 置灰；否则可用 */
export const noteMenuItemState = (p: Perspective | null): 'hidden' | 'disabled' | 'enabled' =>
  !canPublish(p) ? 'hidden' : canPublishNow(p) ? 'enabled' : 'disabled'
export const canEditCard = (p: Perspective | null, c: Card): boolean => canPublish(p) && !!p && c.authorId === p.authorId
export const canWithdrawCard = (p: Perspective | null, c: Card): boolean => !!p && (p.role === 'host' ? !p.closed : canEditCard(p, c))

/** 房主离线 / 快照过期时界面要置灰：主进程只在首次同步之后才报 stale，所以还要看 RoomStatus */
export const effectiveStale = (snap: { stale: boolean }, p: Perspective | null): boolean => snap.stale || (p !== null && !p.online)

export function authorLabel(c: Card, p: Perspective, hostName: string, youLabel: string): string {
  if (c.authorId === HOST_AUTHOR_ID) return p.role === 'host' ? youLabel : hostName
  return c.authorId === p.authorId ? youLabel : c.authorName
}

/** 稳定哈希 → 0..7 色槽 */
export const authorColor = (c: Card): number => [...c.authorId].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % 8

export function relTime(at: number, now: number): { unit: 'now' | 'min' | 'hour' | 'day'; n: number } {
  const s = Math.max(0, Math.floor((now - at) / 1000))
  if (s < 60) return { unit: 'now', n: 0 }
  if (s < 3600) return { unit: 'min', n: Math.floor(s / 60) }
  if (s < 86400) return { unit: 'hour', n: Math.floor(s / 3600) }
  return { unit: 'day', n: Math.floor(s / 86400) }
}

/** 「复制克隆命令」的内容：`--` 之后才是地址（防被当选项），地址整个单引号包起来、里面的单引号转义——粘进终端也不会执行额外的东西 */
export const cloneCommand = (remote: string): string => `git clone -- '${remote.replace(/'/g, `'\\''`)}'`

/** 卡片列表是否可信到能据它清掉「已不存在卡片」的保存位置：没就绪 / 没同步到房主内容 / 过期 / 被截断 / 读取出错时，空列表或缺的卡片都不代表真被撤回 */
export const canPruneSnap = (s: { ready: boolean; synced: boolean; stale: boolean; truncated: boolean; error: boolean }, stale: boolean): boolean =>
  s.ready && s.synced && !s.stale && !stale && !s.truncated && !s.error

/** 卡片层顶部的提示条：房主离线 / 过期优先（它解释了内容为何旧）；否则快照被截断就提示「只显示部分」；没就绪不提示 */
export const layerNotice = (snap: { ready: boolean; stale: boolean; truncated: boolean }, p: Perspective | null): 'offline' | 'truncated' | null =>
  !snap.ready ? null : effectiveStale(snap, p) ? 'offline' : snap.truncated ? 'truncated' : null
