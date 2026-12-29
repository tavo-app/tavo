// 房间状态机（纯函数）：邀请 / 握手 / 批准 / 撤销 / 事件游标。房间权限的核心，所以：
// - 不依赖 electron / fs / 时钟（now 与随机值全由调用方传入），测试可复现；
// - 每个函数都不改入参，返回新 state。
import crypto from 'node:crypto'

import { INVITE_TTL_MS, MAX_BAD_PROOFS, MAX_PEERS, joinProof, proofEqual } from '../../shared/roomProtocol.ts'
import { sasOf } from '../phone/remotePair.ts'

export type Role = 'viewer' | 'collab'
export interface InviteRec { id: string; secret: string; createdAt: number; bad: number; used: boolean; voided: boolean }
export interface PeerRec { id: string; name: string; role: Role; tokenHash: string; joinedAt: number; lastSeenAt: number; revoked?: boolean }
export interface PendingJoin { reqId: string; inviteId: string; name: string; sas: string; claimHash: string; at: number; state: 'waiting' | 'approved' | 'rejected'; deliver?: string }
export interface Handshake { inviteId: string; cn: string; hn: string; at: number }
export interface RoomEvent { seq: number; kind: 'peer-joined' | 'peer-left' | 'room-closed' | 'role-changed'; peerId?: string; name?: string; at: number }
export interface RoomState {
  spaceId: string                 // 房间所属空间（落盘文件名）
  roomId: string; name: string; createdAt: number; closed: boolean
  invites: InviteRec[]; peers: PeerRec[]
  pending: PendingJoin[]          // 不落盘
  handshakes: Handshake[]         // 不落盘
  events: RoomEvent[]; seq: number; epoch: string   // events/epoch 不落盘；epoch 每次进程启动新生成
}

/** 握手 5 秒内要带证明回来：给 60s；最多留 16 条 */
export const HANDSHAKE_TTL_MS = 60_000
export const MAX_HANDSHAKES = 16
/** 待批准的加入请求只等 120s（对齐 REMOTE_PAIR_TTL_MS） */
export const PENDING_TTL_MS = 120_000
export const MAX_EVENTS = 200
export const ONLINE_MS = 15_000
const MAX_PENDING = MAX_PEERS + 2

const sha256 = (x: string): string => crypto.createHash('sha256').update(x).digest('hex')

export const emptyRoom = (spaceId: string, roomId: string, name: string, now: number, epoch: string): RoomState => ({
  spaceId, roomId, name, createdAt: now, closed: false, invites: [], peers: [], pending: [], handshakes: [], events: [], seq: 0, epoch
})

/** 邀请可用：存在 && 未用 && 未作废 && 未过期（joinStart 与注册表共用） */
export const inviteLive = (i: InviteRec | undefined, now: number): i is InviteRec =>
  !!i && !i.used && !i.voided && now - i.createdAt <= INVITE_TTL_MS

/** 清掉过期握手与过期 waiting，并给两个表封顶，保证内存有界 */
function prune(s: RoomState, now: number): RoomState {
  let handshakes = s.handshakes.filter((h) => now - h.at <= HANDSHAKE_TTL_MS)
  if (handshakes.length > MAX_HANDSHAKES) handshakes = handshakes.slice(handshakes.length - MAX_HANDSHAKES)
  let pending = s.pending.filter((p) => p.state !== 'waiting' || now - p.at <= PENDING_TTL_MS)
  if (pending.length > MAX_PENDING) {
    // 先丢最旧的已处理项（不是 waiting），不够再丢最旧的
    const sorted = [...pending].sort((a, b) => a.at - b.at)
    const drop = new Set<string>()
    for (const p of sorted) { if (pending.length - drop.size <= MAX_PENDING) break; if (p.state !== 'waiting') drop.add(p.reqId) }
    for (const p of sorted) { if (pending.length - drop.size <= MAX_PENDING) break; drop.add(p.reqId) }
    pending = pending.filter((p) => !drop.has(p.reqId))
  }
  if (handshakes.length === s.handshakes.length && pending.length === s.pending.length) return s
  return { ...s, handshakes, pending }
}

function pushEvent(s: RoomState, e: Omit<RoomEvent, 'seq'>): RoomState {
  const seq = s.seq + 1
  const events = [...s.events, { ...e, seq }]
  return { ...s, seq, events: events.length > MAX_EVENTS ? events.slice(events.length - MAX_EVENTS) : events }
}

export function addInvite(s: RoomState, id: string, secret: string, now: number): RoomState {
  return { ...s, invites: [...s.invites, { id, secret, createdAt: now, bad: 0, used: false, voided: false }] }
}

export function joinStart(
  s: RoomState, a: { inviteId: string; cn: string }, now: number, hn: string
): { ok: true; state: RoomState; hn: string } | { ok: false; state: RoomState } {
  const p = prune(s, now)
  if (p.closed || !inviteLive(p.invites.find((i) => i.id === a.inviteId), now)) return { ok: false, state: p }
  const hs = [...p.handshakes, { inviteId: a.inviteId, cn: a.cn, hn, at: now }]
  return { ok: true, state: { ...p, handshakes: hs.length > MAX_HANDSHAKES ? hs.slice(hs.length - MAX_HANDSHAKES) : hs }, hn }
}

export function joinClaim(
  s: RoomState,
  a: { inviteId: string; cn: string; name: string; proof: string; tunnelId: string; pin: string },
  now: number, ids: { reqId: string; claim: string }
): { ok: true; state: RoomState; reqId: string; claim: string; sas: string } | { ok: false; state: RoomState } {
  const p = prune(s, now)
  const inv = p.invites.find((i) => i.id === a.inviteId)
  const hs = p.handshakes.find((h) => h.inviteId === a.inviteId && h.cn === a.cn)
  // 没有对应握手 / 邀请不可用：直接失败且不计 bad，免得第三方替别人烧掉邀请次数
  if (p.closed || !hs || !inviteLive(inv, now)) return { ok: false, state: p }
  const handshakes = p.handshakes.filter((h) => h !== hs) // 用后即删，对错都删
  const expected = joinProof(inv.secret, a.tunnelId, a.pin, a.cn, hs.hn, a.name)
  if (!proofEqual(expected, a.proof)) {
    const bad = inv.bad + 1
    const invites = p.invites.map((i) => (i === inv ? { ...i, bad, voided: i.voided || bad >= MAX_BAD_PROOFS } : i))
    return { ok: false, state: { ...p, handshakes, invites } }
  }
  if (p.pending.some((x) => x.inviteId === a.inviteId && x.state === 'waiting')) return { ok: false, state: { ...p, handshakes } }
  const sas = sasOf(a.pin, a.cn, hs.hn)
  const rec: PendingJoin = { reqId: ids.reqId, inviteId: a.inviteId, name: a.name, sas, claimHash: sha256(ids.claim), at: now, state: 'waiting' }
  const state = prune({ ...p, handshakes, pending: [...p.pending, rec] }, now)
  return { ok: true, state, reqId: ids.reqId, claim: ids.claim, sas }
}

/** approved 带房间名（create 时已 cleanName ≤24）：参与者拿它当本机团队空间的名字，不用再等第一次轮询 */
type WaitResult = { status: 'waiting' } | { status: 'rejected' } | { status: 'approved'; token: string; peerId: string; name: string } | { status: 'gone' }

export function joinWait(s: RoomState, claim: string, now: number): { state: RoomState; result: WaitResult } {
  const h = sha256(claim)
  const rec = s.pending.find((p) => p.claimHash === h)
  if (!rec) return { state: s, result: { status: 'gone' } }
  if (rec.state === 'waiting') {
    return { state: s, result: now - rec.at > PENDING_TTL_MS ? { status: 'gone' } : { status: 'waiting' } }
  }
  if (rec.state === 'rejected') return { state: s, result: { status: 'rejected' } }
  if (rec.deliver === undefined) return { state: s, result: { status: 'gone' } }
  // token 只交付一次：取走就清掉 deliver
  const peer = s.peers.find((x) => x.tokenHash === sha256(rec.deliver as string))
  const { deliver, ...rest } = rec
  return {
    state: { ...s, pending: s.pending.map((p) => (p === rec ? rest : p)) },
    result: { status: 'approved', token: deliver, peerId: peer?.id ?? '', name: s.name }
  }
}

export function approveJoin(
  s: RoomState, reqId: string, role: Role, now: number, mint: { peerId: string; token: string }
): { ok: true; state: RoomState; peer: PeerRec } | { ok: false; reason: 'stale' | 'full' | 'closed' } {
  if (s.closed) return { ok: false, reason: 'closed' }
  const rec = s.pending.find((p) => p.reqId === reqId)
  if (!rec || rec.state !== 'waiting' || now - rec.at > PENDING_TTL_MS) return { ok: false, reason: 'stale' }
  if (s.peers.filter((p) => !p.revoked).length >= MAX_PEERS) return { ok: false, reason: 'full' }
  const peer: PeerRec = { id: mint.peerId, name: rec.name, role, tokenHash: sha256(mint.token), joinedAt: now, lastSeenAt: now }
  const s2: RoomState = {
    ...s,
    invites: s.invites.map((i) => (i.id === rec.inviteId ? { ...i, used: true } : i)),
    peers: [...s.peers, peer],
    pending: s.pending.map((p) => (p === rec ? { ...p, state: 'approved' as const, deliver: mint.token } : p))
  }
  return { ok: true, state: pushEvent(s2, { kind: 'peer-joined', peerId: peer.id, name: peer.name, at: now }), peer }
}

export function rejectJoin(s: RoomState, reqId: string): RoomState {
  return { ...s, pending: s.pending.map((p) => (p.reqId === reqId && p.state === 'waiting' ? { ...p, state: 'rejected' as const } : p)) }
}

export function authPeer(s: RoomState, token: string): PeerRec | null {
  if (s.closed || typeof token !== 'string') return null
  const h = sha256(token)
  return s.peers.find((p) => !p.revoked && p.tokenHash === h) ?? null
}

export function touchPeer(s: RoomState, peerId: string, now: number): RoomState {
  return { ...s, peers: s.peers.map((p) => (p.id === peerId ? { ...p, lastSeenAt: now } : p)) }
}

export function revokePeer(s: RoomState, peerId: string, now: number): RoomState {
  const peer = s.peers.find((p) => p.id === peerId)
  if (!peer || peer.revoked) return pushEvent(s, { kind: 'peer-left', peerId, at: now })
  const s2 = { ...s, peers: s.peers.map((p) => (p === peer ? { ...p, revoked: true } : p)) }
  return pushEvent(s2, { kind: 'peer-left', peerId, name: peer.name, at: now })
}

/** 房主事后改参与者权限：未知 id / 已撤销 / 房主行一律 {ok:false}；成功追加 role-changed 事件 */
export function setRole(s: RoomState, peerId: string, role: Role, now: number): { ok: true; state: RoomState } | { ok: false } {
  const peer = s.peers.find((p) => p.id === peerId)
  if (!peer || peer.revoked) return { ok: false }
  const s2 = { ...s, peers: s.peers.map((p) => (p === peer ? { ...p, role } : p)) }
  return { ok: true, state: pushEvent(s2, { kind: 'role-changed', peerId: peer.id, name: peer.name, at: now }) }
}

export function closeRoom(s: RoomState, now: number): RoomState {
  return pushEvent({ ...s, closed: true }, { kind: 'room-closed', at: now })
}

/** now 由调用方传（纯函数不读时钟），用于算 online */
export function eventsSince(s: RoomState, epoch: string | undefined, since: number, now: number): {
  epoch: string; seq: number; reset: boolean; events: RoomEvent[]; room: { name: string }
  peers: Array<{ id: string; name: string; role: Role; online: boolean }>
} {
  const reset = epoch !== s.epoch || since > s.seq
  return {
    epoch: s.epoch, seq: s.seq, reset, room: { name: s.name },
    events: reset ? [] : s.events.filter((e) => e.seq > since),
    peers: s.peers.filter((p) => !p.revoked).map((p) => ({ id: p.id, name: p.name, role: p.role, online: now - p.lastSeenAt < ONLINE_MS }))
  }
}
