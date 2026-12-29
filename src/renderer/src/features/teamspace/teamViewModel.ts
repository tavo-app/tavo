// 团队空间视图模型：把主进程的 RoomStatus 翻成面板 / 标题栏 / 头像叠要用的形状。
// 纯函数，无 react / electron；不含任何用户可见文案（只给 i18n 键，名字由调用方传入）。
import type { RoomStatus, RoomHostView, RoomJoinedView } from '../../../../shared/roomStatus.ts'
import { isTeamSpace, type Space } from '../../../../shared/spaces.ts'
import { TASK_CAPS } from '../../../../shared/roomTasks.ts'

/** 房间人数上限（不含房主）。与 shared/roomProtocol.MAX_PEERS 同值——后者 import 了 node:crypto，
 *  渲染层不能引，所以在此复制一份；teamViewModel.test.ts 会读源码核对两者一致。 */
export const TEAM_MAX_PEERS = 3
/** 待批请求在面板里的可见时长，过后消失 */
export const APPROVAL_VISIBLE_MS = 120_000
const JUST_JOINED_MS = 60_000
/** 合成的房主行 id：带冒号，真实参与者 id（randomUUID）永远不会等于它 */
export const HOST_SELF_ID = 'host:self'
export const HOST_REMOTE_ID = 'host:remote'
/** 待批是否仍有效：teamViewOf 与 teamApprovalRows 共用同一判据（now < at 视为新鲜） */
export const isPendingFresh = (at: number, now: number): boolean => now - at <= APPROVAL_VISIBLE_MS

export type MemberColor = 'amber' | 'blue' | 'teal' | 'purple'
export type MemberRole = 'host' | 'collab' | 'viewer'
export type MemberNameKey = 'teamspace.hostMember' | 'teamspace.hostMemberNamed'
export interface MemberView {
  id: string; name: string; role: MemberRole; online: boolean; you: boolean; color: MemberColor
  /** 参与者视角合成的房主行：昵称只显示，不把房间名当人名。 */
  nameKey?: MemberNameKey
  /** i18n 键 */
  seen: 'teamspace.seen.here' | 'teamspace.seen.justJoined' | 'teamspace.seen.offline'
}
export interface TeamView {
  spaceId: string; spaceName: string; side: 'host' | 'peer'; myRole: MemberRole
  members: MemberView[]; freeSlots: number
  pending: { reqId: string; name: string; sas: string; at: number } | null
  statusKey: 'online' | 'tunnel-off' | 'host-offline' | 'revoked' | 'closed'
  onlineCount: number
  /** 房主任务协议能力位（2a ≥2、v3 ≥3）：房主侧恒为本版本；参与者侧来自 /room/events 的 taskCaps，旧房主 / 未收到 → 缺省（按 1） */
  taskCaps?: number
}

/** 房主恒为 amber，其余按加入顺序取 blue、teal、purple */
export const MEMBER_COLORS: readonly MemberColor[] = ['amber', 'blue', 'teal', 'purple']

/** joinIndex：非房主成员里的序号（0 起）；超出 3 个沿用最后一个颜色 */
export function colorOf(role: MemberRole, joinIndex: number): MemberColor {
  if (role === 'host') return 'amber'
  const i = Math.min(Math.max(0, Math.floor(joinIndex)), MEMBER_COLORS.length - 2)
  return MEMBER_COLORS[i + 1]
}

function seenOf(online: boolean, joinedAt: number | undefined, now: number): MemberView['seen'] {
  if (!online) return 'teamspace.seen.offline'
  if (joinedAt !== undefined && now - joinedAt < JUST_JOINED_MS) return 'teamspace.seen.justJoined'
  return 'teamspace.seen.here'
}

function hostSide(space: Space, h: RoomHostView, now: number, selfName: string): TeamView {
  const closed = h.room.closed
  // 颜色按加入时间升序（同时间按 id 稳定）
  const peers = h.peers.map((p, i) => ({ p, i })).sort((a, b) => a.p.joinedAt - b.p.joinedAt || (a.p.id < b.p.id ? -1 : a.p.id > b.p.id ? 1 : 0))
  const members: MemberView[] = [{ id: HOST_SELF_ID, name: selfName, role: 'host', online: !closed, you: true, color: 'amber', seen: closed ? 'teamspace.seen.offline' : 'teamspace.seen.here' }]
  peers.forEach(({ p }, idx) => {
    members.push({ id: p.id, name: p.name, role: p.role, online: !closed && p.online, you: false, color: colorOf(p.role, idx), seen: seenOf(!closed && p.online, p.joinedAt, now) })
  })
  // 面板卡取最早一条有效待批（先到先处理）；roomHost 的系统通知则通知最新到的一条——用途不同，有意如此
  const fresh = closed ? [] : h.pending.filter((x) => isPendingFresh(x.at, now))
  const pending = fresh.length ? fresh.reduce((a, b) => (b.at < a.at ? b : a)) : null
  return {
    spaceId: space.id, spaceName: space.name, side: 'host', myRole: 'host', members,
    freeSlots: closed ? 0 : Math.max(0, TEAM_MAX_PEERS - h.peers.length - (pending ? 1 : 0)),
    pending: pending ? { ...pending } : null,
    statusKey: closed ? 'closed' : !h.tunnelOnline ? 'tunnel-off' : 'online',
    onlineCount: closed ? 0 : members.filter((m) => m.online).length,
    taskCaps: TASK_CAPS
  }
}

function peerSide(space: Space, j: RoomJoinedView, now: number): TeamView {
  // 房主关房与撤销对参与者都是 401，统一显示 revoked（gone 由主进程置位）
  const revoked = j.gone === 'revoked'
  const hostOnline = j.state === 'online' && !revoked
  // 颜色用房主给的 peers 顺序；同一个人在不同电脑上可能颜色不同（v1 可接受，颜色只是本机呈现）
  const members: MemberView[] = [{ id: HOST_REMOTE_ID, name: j.hostNick ?? '', nameKey: j.hostNick ? 'teamspace.hostMemberNamed' : 'teamspace.hostMember', role: 'host', online: hostOnline, you: false, color: 'amber', seen: seenOf(hostOnline, undefined, now) }]
  j.peers.forEach((p, idx) => {
    const you = p.id === j.peerId
    const online = p.online && !revoked
    members.push({ id: p.id, name: p.name, role: p.role, online, you, color: colorOf(p.role, idx), seen: seenOf(online, you ? j.joinedAt : undefined, now) })
  })
  const me = members.find((m) => m.you)
  return {
    spaceId: space.id, spaceName: space.name, side: 'peer', myRole: me && me.role !== 'host' ? me.role : 'viewer', members,
    freeSlots: Math.max(0, TEAM_MAX_PEERS - j.peers.length), pending: null,
    statusKey: revoked ? 'revoked' : j.state === 'offline' ? 'host-offline' : 'online',
    onlineCount: revoked ? 0 : members.filter((m) => m.online).length,
    ...(j.taskCaps !== undefined ? { taskCaps: j.taskCaps } : {})
  }
}

/** 不是团队空间 / 找不到房间 → null。selfName 由调用方按语言传入（房主侧第一行是本人） */
export function teamViewOf(space: Space, st: RoomStatus, now: number, opts: { selfName: string }): TeamView | null {
  if (!isTeamSpace(space)) return null
  if (space.team.role === 'host') {
    const h = st.hosts.find((x) => x.spaceId === space.id)
    return h ? hostSide(space, h, now, opts.selfName) : null
  }
  const j = st.joined.find((x) => x.spaceId === space.id) ?? (space.team.key ? st.joined.find((x) => x.tunnelId === space.team.key) : undefined)
  return j ? peerSide(space, j, now) : null
}

export interface TeamApprovalRow { kind: 'team-approval'; spaceId: string; reqId: string; name: string; at: number }

/** 仅房主侧、未关闭、120 秒内的待批请求；按 at 升序 */
export function teamApprovalRows(st: RoomStatus | null, now: number): TeamApprovalRow[] {
  if (!st) return []
  const out: TeamApprovalRow[] = []
  for (const h of st.hosts) {
    if (h.room.closed) continue
    for (const p of h.pending) {
      if (isPendingFresh(p.at, now)) out.push({ kind: 'team-approval', spaceId: h.spaceId, reqId: p.reqId, name: p.name, at: p.at })
    }
  }
  return out.sort((a, b) => a.at - b.at)
}

/** 首个可见字符（按码点）；空名 → '?'。名字入口已清洗，这里不再改 */
export const initialOf = (name: string): string => Array.from(String(name ?? '').trim())[0] ?? '?'
/** 成员的显示名：有 nameKey 走词典（调用方传 t），否则用 name */
export const memberNameOf = (m: Pick<MemberView, 'name' | 'nameKey'>, t: (k: MemberNameKey, p?: { name: string }) => string): string => (m.nameKey ? t(m.nameKey, m.nameKey === 'teamspace.hostMemberNamed' ? { name: m.name } : undefined) : m.name)

/** 卡片作者：新房主用称呼 + 房主标记；旧房主沿用原房间名。 */
export const hostLabelOf = (j: Pick<RoomJoinedView, 'hostName' | 'hostNick'> | undefined, t: (k: 'teamspace.hostMemberNamed', p: { name: string }) => string): string =>
  j?.hostNick ? t('teamspace.hostMemberNamed', { name: j.hostNick }) : j?.hostName ?? ''
