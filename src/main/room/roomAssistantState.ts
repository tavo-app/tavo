// 助理 team_read / <team-spaces> 用的团队状态拼装（纯函数，不 import electron）。
// 输入是房主侧的房间快照 + 参与者侧的内存条目，输出只有 TeamStateInput 的白名单字段——
// 不展开任何对象，所以 token / tokenHash / 邀请 secret / claimHash / 路径不可能漏出去。
import type { TeamStateCard, TeamStateInput, TeamStateSpace } from '../assistant/teamRead.ts'
import { HOST_AUTHOR_ID, type Card } from '../../shared/roomCards.ts'
import { ONLINE_MS, PENDING_TTL_MS, type RoomState } from './roomCore.ts'
import type { JoinedEntry } from './roomIpc.ts'

export interface AssistantStateInput {
  rooms: readonly RoomState[]
  joined: readonly JoinedEntry[]
  tunnelOnline: boolean
  now: number
  /** 房主行显示的名字（由调用方给，这里不写死语言） */
  selfName: string
  /** 某空间的卡片（房主 = 房间卡片；参与者 = 本机副本）；不给 = 无卡片 */
  cardsOf?: (spaceId: string) => { cards: readonly Card[]; stale: boolean }
}

// 白名单映射：不展开 Card（没有 authorId / rev / remote / commit）；房主的卡片作者名按视角解析
function viewCards(cards: readonly Card[], hostLabel: string): TeamStateCard[] {
  return cards.map((c) => ({
    id: c.id, kind: c.kind, author: c.authorId === HOST_AUTHOR_ID ? hostLabel : c.authorName, title: c.title, text: c.text, updatedAt: c.updatedAt,
    ...(c.project ? { project: { name: c.project.name, ...(c.project.branch ? { branch: c.project.branch } : {}) } } : {})
  }))
}

function cardsPart(i: AssistantStateInput, spaceId: string, hostLabel: string): { cards: TeamStateCard[]; stale: boolean } | Record<string, never> {
  const r = i.cardsOf?.(spaceId)
  return r ? { cards: viewCards(r.cards, hostLabel), stale: r.stale === true } : {}
}

export function assembleTeamState(i: AssistantStateInput): TeamStateInput {
  const spaces: TeamStateSpace[] = []
  for (const r of [...i.rooms].sort((a, b) => (a.spaceId < b.spaceId ? -1 : a.spaceId > b.spaceId ? 1 : 0))) {
    if (r.closed) continue
    spaces.push({
      id: r.spaceId,
      name: r.name,
      role: 'host',
      tunnelOnline: i.tunnelOnline,
      members: [
        { name: i.selfName, role: 'host', online: true, joinedAt: r.createdAt },
        ...r.peers.filter((p) => !p.revoked).map((p) => ({ name: p.name, role: p.role, online: i.now - p.lastSeenAt < ONLINE_MS, joinedAt: p.joinedAt }))
      ],
      pendingCount: r.pending.filter((p) => p.state === 'waiting' && i.now - p.at <= PENDING_TTL_MS).length,
      ...cardsPart(i, r.spaceId, i.selfName)
    })
  }
  for (const j of i.joined) {
    if (j.gone) continue // 已被撤销 / 房间已关：不算在场的团队空间
    spaces.push({
      id: j.spaceId ?? j.tunnelId,
      name: j.hostName,
      role: 'peer',
      tunnelOnline: j.state === 'online',
      members: [
        { name: j.hostName, role: 'host', online: j.state === 'online', joinedAt: 0 },
        // 参与者视角拿不到别人的加入时间：自己用本机记的，其余记 0（未知）
        ...j.peers.map((p) => ({ name: p.name, role: p.role, online: p.online, joinedAt: p.id === j.peerId ? j.joinedAt : 0 }))
      ],
      pendingCount: 0,
      ...cardsPart(i, j.spaceId ?? j.tunnelId, j.hostName)
    })
  }
  return { spaces }
}
