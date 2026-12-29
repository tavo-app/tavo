// 房间 IPC 的纯函数部分：参数校验 + 状态视图 + 邀请号去重。不 import electron，主进程壳在 index.ts。
// 视图一律按白名单逐字段拼，绝不展开对象——token / secret / tokenHash / claimHash 因此不可能漏出去。
// 凡是带 spaceId 的参数都先过 SPACE_FILE_RE（与房间文件名同一份白名单），不过就是 bad-args。
import { parseCardInput, parseCardPatch, type CardInput, type CardPatch } from '../../shared/roomCards.ts'
import { isTaskMsgType, TASK_LIMITS, type TaskMsg, type TaskMsgType } from '../../shared/roomTasks.ts'
import { parseTaskRequest, taskRequestPath } from '../../shared/roomTasksV3.ts'
import type { RoomStatus } from '../../shared/roomStatus.ts'
import { cleanName, inviteIdOf, parseInvite, TUNNEL_ID } from '../../shared/roomProtocol.ts'
import { ONLINE_MS, PENDING_TTL_MS, type Role, type RoomState } from './roomCore.ts'
import { SPACE_FILE_RE } from './roomStore.ts'

export const BAD_ARGS = { ok: false, error: 'bad-args' } as const

/** 非空字符串且 ≤64（reqId / peerId / roomKey） */
export const parseIdArg = (v: unknown): string | null => (typeof v === 'string' && v.length >= 1 && v.length <= 64 ? v : null)

/** 空间 id：只认 default / sp-<8 位小写十六进制> */
export const parseSpaceId = (v: unknown): string | null => (typeof v === 'string' && SPACE_FILE_RE.test(v) ? v : null)

const parseRole = (v: unknown): Role | null => (v === 'viewer' || v === 'collab' ? v : null)

export function parseCreateArgs(spaceId: unknown, name: unknown): { spaceId: string; name: string } | null {
  const s = parseSpaceId(spaceId)
  const n = cleanName(name) // 已含控制符清洗 + 截 24 + 非空
  return s === null || n === null ? null : { spaceId: s, name: n }
}

export function parseApproveArgs(spaceId: unknown, reqId: unknown, role: unknown): { spaceId: string; reqId: string; role: Role } | null {
  const s = parseSpaceId(spaceId)
  const id = parseIdArg(reqId)
  const r = parseRole(role)
  return s === null || id === null || r === null ? null : { spaceId: s, reqId: id, role: r }
}

/** reject(spaceId, reqId) / revoke(spaceId, peerId) */
export function parseSpaceIdArgs(spaceId: unknown, id: unknown): { spaceId: string; id: string } | null {
  const s = parseSpaceId(spaceId)
  const i = parseIdArg(id)
  return s === null || i === null ? null : { spaceId: s, id: i }
}

export function parseSetRoleArgs(spaceId: unknown, peerId: unknown, role: unknown): { spaceId: string; peerId: string; role: Role } | null {
  const a = parseSpaceIdArgs(spaceId, peerId)
  const r = parseRole(role)
  return a === null || r === null ? null : { spaceId: a.spaceId, peerId: a.id, role: r }
}

/** bindSpace(tunnelId, spaceId)：tunnelId 必须是 32 位十六进制（与邀请里的同一格式） */
export function parseBindArgs(tunnelId: unknown, spaceId: unknown): { tunnelId: string; spaceId: string } | null {
  const s = parseSpaceId(spaceId)
  if (s === null || typeof tunnelId !== 'string' || !TUNNEL_ID.test(tunnelId)) return null
  return { tunnelId, spaceId: s }
}

export function parseJoinArgs(url: unknown, myName: unknown): { url: string; name: string } | null {
  if (typeof url !== 'string' || !parseInvite(url)) return null
  const name = cleanName(myName)
  return name === null ? null : { url, name }
}

/** 生成一个在**所有**房主房间里都没出现过的邀请号；最多试 tries 次，全撞上返回 null（调用方报 store-error） */
export function uniqueInvite(rooms: readonly RoomState[], gen: () => string, tries = 5): { id: string; secret: string } | null {
  for (let i = 0; i < tries; i++) {
    const secret = gen()
    const id = inviteIdOf(secret)
    if (!rooms.some((r) => r.invites.some((x) => x.id === id))) return { id, secret }
  }
  return null
}

export interface JoinedPeer { id: string; name: string; role: 'viewer' | 'collab'; online: boolean }
/** 参与者侧一个房间的内存视图（不含 token / pin） */
export interface JoinedEntry {
  tunnelId: string
  /** 本机绑定的团队空间；没绑（刚加入 / 旧数据）为 undefined，渲染层据此对账 */
  spaceId?: string
  roomId?: string
  hostName: string
  hostNick?: string
  peerId: string
  joinedAt: number
  state: 'online' | 'offline'
  peers: JoinedPeer[]
  gone?: 'revoked'
  /** 房主任务协议能力位（/room/events 的 taskCaps）；旧房主 / 还没轮询到 → 缺省 */
  taskCaps?: number
}

export interface StatusInput { rooms: readonly RoomState[]; tunnelOnline: boolean; joined: readonly JoinedEntry[]; now: number }

/** 房主房间按 spaceId 排序输出（含已关闭的：渲染层按 room.closed 自己过滤） */
export function buildStatus(i: StatusInput): Pick<RoomStatus, 'hosts' | 'joined'> {
  const hosts = [...i.rooms].sort((a, b) => (a.spaceId < b.spaceId ? -1 : a.spaceId > b.spaceId ? 1 : 0)).map((r) => ({
    spaceId: r.spaceId,
    room: { name: r.name, createdAt: r.createdAt, closed: r.closed },
    peers: r.peers.filter((p) => !p.revoked).map((p) => ({
      id: p.id, name: p.name, role: p.role, online: i.now - p.lastSeenAt < ONLINE_MS, joinedAt: p.joinedAt
    })),
    pending: r.closed ? [] : r.pending.filter((p) => p.state === 'waiting' && i.now - p.at <= PENDING_TTL_MS)
      .map((p) => ({ reqId: p.reqId, name: p.name, sas: p.sas, at: p.at })),
    tunnelOnline: i.tunnelOnline
  }))
  const joined = i.joined.map((j) => ({
    tunnelId: j.tunnelId, ...(j.spaceId ? { spaceId: j.spaceId } : {}), roomId: j.roomId, hostName: j.hostName, ...(j.hostNick ? { hostNick: j.hostNick } : {}), peerId: j.peerId,
    joinedAt: j.joinedAt, state: j.state,
    peers: j.peers.map((p) => ({ id: p.id, name: p.name, role: p.role, online: p.online })),
    ...(j.gone ? { gone: j.gone } : {}),
    ...(j.taskCaps !== undefined ? { taskCaps: j.taskCaps } : {})
  }))
  return { hosts, joined }
}

/** 房主 IPC：cardPublish(spaceId, input)。非法 spaceId → null（bad-args）；输入不合法 → { error } */
export function parsePublishArgs(spaceId: unknown, input: unknown): { spaceId: string; input: CardInput } | { error: 'bad-input' | 'too-long' } | null {
  const s = parseSpaceId(spaceId)
  if (s === null) return null
  const r = parseCardInput(input)
  return r.ok ? { spaceId: s, input: r.input } : { error: r.error }
}

export function parseUpdateArgs(spaceId: unknown, id: unknown, patch: unknown): { spaceId: string; id: string; patch: CardPatch } | { error: 'bad-input' | 'too-long' } | null {
  const a = parseSpaceIdArgs(spaceId, id)
  if (a === null) return null
  const r = parseCardPatch(patch)
  return r.ok ? { spaceId: a.spaceId, id: a.id, patch: r.patch } : { error: r.error }
}

// ── 任务 IPC 参数（第 2 份）──

/** Local IPC cannot assert trusted provenance; future draft adoption enriches only inside main. */
export function parseTaskOpArgs(spaceId: unknown, msg: unknown):
  { spaceId: string; msg: TaskMsg; requestedPath: '/room/tasks' | '/room/tasks/v3'; requiresV3: boolean } |
  { error: 'bad-input' | 'too-long' | 'bad-link' | 'local-path'; index?: number } | null {
  const s = parseSpaceId(spaceId)
  if (s === null || !msg || typeof msg !== 'object' || Array.isArray(msg)) return null
  // Keep valid legacy 2a semantics. Its reserved-field graph check prevents invalid enhancements from falling back.
  const legacy = parseTaskRequest(msg, 'legacy')
  const r = legacy.ok ? legacy : parseTaskRequest(msg, 'v3')
  if (!r.ok) return { error: r.error, ...(r.index !== undefined ? { index: r.index } : {}) }
  if ('via' in r.msg.payload) return { error: 'bad-input' }
  // Only inspect raw input after successful structural validation: git={} normalizes away but still requires v3.
  // A valid legacy envelope may omit payload entirely; its graph scan already proves no enhanced field exists.
  const requestedPath = legacy.ok ? '/room/tasks' : taskRequestPath(msg as TaskMsg)
  return { spaceId: s, msg: r.msg, requestedPath, requiresV3: requestedPath === '/room/tasks/v3' }
}

/** MAIN-ONLY adapter for the frozen canonical accept/reject package; never a renderer flag. */
export function parseTaskReviewAdoptionArgs(spaceId: unknown, msg: unknown): ReturnType<typeof parseTaskOpArgs> {
  const s = parseSpaceId(spaceId)
  if (s === null) return null
  const r = parseTaskRequest(msg, 'v3')
  if (!r.ok) return { error: r.error, ...(r.index !== undefined ? { index: r.index } : {}) }
  if ((r.msg.type !== 'accept' && r.msg.type !== 'reject') || r.msg.payload.via !== 'agent' || !r.msg.expectedReviewIdentity) return { error: 'bad-input' }
  return { spaceId: s, msg: r.msg, requestedPath: '/room/tasks/v3', requiresV3: true }
}

/** Main-only reconciliation API. No renderer IPC / preload entry. */
export type TaskAttemptRef = { id: string; task: string; type: TaskMsgType }
export type TaskAttemptResult = { ok: true; known: boolean } | { ok: false; error: 'bad-args' | 'no-room' | 'closed' | 'offline' | 'v3-unsupported' }
export function parseTaskAttemptArgs(spaceId: unknown, ref: unknown): { spaceId: string; ref: TaskAttemptRef } | null {
  const s = parseSpaceId(spaceId)
  if (s === null || !ref || typeof ref !== 'object' || Array.isArray(ref)) return null
  const x = ref as Record<string, unknown>
  const id = parseIdArg(x.id), task = parseIdArg(x.task)
  return id !== null && task !== null && isTaskMsgType(x.type) ? { spaceId: s, ref: { id, task, type: x.type } } : null
}

/** room:tasksPage(spaceId, before)：before = null | { at: number, id: string }；limit 可省（默认一页 50）。形状不对 → null */
export function parseTasksPageArgs(spaceId: unknown, before: unknown, limit: unknown):
  { spaceId: string; before: { at: number; id: string } | null; limit: number } | null {
  const s = parseSpaceId(spaceId)
  if (s === null) return null
  let b: { at: number; id: string } | null = null
  if (before !== null && before !== undefined) {
    const o = before as { at?: unknown; id?: unknown }
    if (typeof before !== 'object' || typeof o.at !== 'number' || !Number.isInteger(o.at) || o.at < 0 || o.at > 999_999_999_999_999 || typeof o.id !== 'string' || !/^[\w-]{1,64}$/.test(o.id)) return null
    b = { at: o.at, id: o.id }
  }
  const lim = limit === undefined ? TASK_LIMITS.pageSize : limit
  if (typeof lim !== 'number' || !Number.isInteger(lim) || lim < 1 || lim > TASK_LIMITS.pageMax) return null
  return { spaceId: s, before: b, limit: lim }
}

/** room:taskOpenLink(spaceId, taskId, where)：渲染层只说「哪条任务的第几个链接」，URL 由主进程自己从任务数据里取（不信渲染层给的地址） */
export function parseTaskLinkArgs(spaceId: unknown, taskId: unknown, where: unknown):
  { spaceId: string; taskId: string; where: { from: 'delivery' | 'brief'; index: number } } | null {
  const s = parseSpaceId(spaceId)
  const id = parseIdArg(taskId)
  const w = where as { from?: unknown; index?: unknown } | null
  if (s === null || id === null || !w || typeof w !== 'object') return null
  if ((w.from !== 'delivery' && w.from !== 'brief') || typeof w.index !== 'number' || !Number.isInteger(w.index) || w.index < 0 || w.index >= TASK_LIMITS.refs) return null
  return { spaceId: s, taskId: id, where: { from: w.from, index: w.index } }
}
