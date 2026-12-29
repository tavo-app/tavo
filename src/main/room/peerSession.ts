// 参与者侧：加入流程（start → claim → wait）、已加入房间的落盘、1 秒事件轮询。
// 本模块不 import electron：目录由调用方传入，测试可用临时目录。
//
// **token 明文落盘**：参与者要拿它给房主每次请求带 Bearer，只存哈希没法用（同 CLI 登录凭据）；
// 所以 joined.json 0600、目录 0700，且 token 只在 startPolling 内部用，对界面一律走 publicView。
import fs from 'node:fs'
import path from 'node:path'

import { cleanName, inviteIdOf, joinProof, parseInvite, PIN, TUNNEL_ID } from '../../shared/roomProtocol.ts'
import { newNonce, sasOf } from '../phone/remotePair.ts'
import { createPeerClient, PeerError, type PeerClientOptions } from './peerClient.ts'
import { SPACE_FILE_RE } from './roomStore.ts'
import { parseCardsBody } from '../../shared/roomCards.ts'
import type { Card } from '../../shared/roomCards.ts'
import { parseTasksBody } from '../../shared/roomTasks.ts'
import type { Task } from '../../shared/roomTasks.ts'

export interface JoinedRoom {
  roomId?: string
  /** 房间名；加入时房主还没告诉我们，先用 tunnelId 前 8 位占位，轮询拿到真名后由调用方更新 */
  hostName: string
  /** 可选显示称呼；老房主没有。 */
  hostNick?: string
  tunnelId: string
  pin: string
  token: string
  peerId: string
  joinedAt: number
  /** 本机绑定的团队空间（room:bindSpace 写入）；刚加入 / 旧数据没有 */
  spaceId?: string
}

export interface HubTarget { host: string; port: number; insecureHub?: boolean; ca?: string }
type PeerClientLike = Pick<ReturnType<typeof createPeerClient>, 'request' | 'close'>
type ClientFactory = (o: PeerClientOptions) => PeerClientLike

export interface JoinDeps {
  hub: HubTarget
  now?: () => number
  /** join/wait 轮询间隔（默认 1000）与总时限（默认 120000） */
  waitIntervalMs?: number
  waitTimeoutMs?: number
  /** 只给测试：包一层客户端以注入故障 */
  clientFactory?: ClientFactory
}

export type JoinError = 'bad-invite' | 'bad-name' | 'host-offline' | 'pin-mismatch' | 'join-failed' | 'timeout' | 'sas-mismatch'
export type WaitResult = JoinedRoom | { rejected: true } | { timeout: true }
export type JoinResult =
  | { ok: true; sas: string; waitApproved: () => Promise<WaitResult> }
  | { ok: false; error: JoinError }

export const jsonOf = (body: string): Record<string, unknown> => {
  try {
    const j = JSON.parse(body) as unknown
    return j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, unknown>) : {}
  } catch { return {} }
}

function mapPeerError(e: unknown): JoinError {
  if (e instanceof PeerError) {
    if (e.code === 'pin-mismatch') return 'pin-mismatch'
    if (e.code === 'timeout') return 'timeout'
  }
  return 'host-offline' // hub-unreachable / host-offline / closed 对用户都是「房主连不上」
}

export async function joinRoom(inviteUrlStr: string, myName: string, deps: JoinDeps): Promise<JoinResult> {
  const inv = parseInvite(inviteUrlStr)
  if (!inv) return { ok: false, error: 'bad-invite' }
  // 房主在验证明之前先清洗名字；证明必须按清洗后的算
  const name = cleanName(myName)
  if (name === null) return { ok: false, error: 'bad-name' }
  const inviteId = inviteIdOf(inv.secret)
  const mk = deps.clientFactory ?? createPeerClient
  const opts: PeerClientOptions = {
    hubHost: deps.hub.host, hubPort: deps.hub.port, tunnelId: inv.tunnelId, pin: inv.pin,
    insecureHub: deps.hub.insecureHub, ca: deps.hub.ca
  }
  const post = (c: PeerClientLike, p: string, body: unknown) => c.request('POST', p, { body: JSON.stringify(body) })

  // POST 不会被 peerClient 自动重发：start / claim 撞上 closed（复用的旧连接被对端关了）就整套从 start 重来一次
  for (let attempt = 0; attempt < 2; attempt++) {
    const client = mk(opts)
    try {
      const cn = newNonce()
      const s = await post(client, '/room/join/start', { inviteId, cn })
      if (s.status !== 200) { client.close(); return { ok: false, error: s.status === 429 || s.status >= 500 ? 'host-offline' : 'join-failed' } }
      const hn = jsonOf(s.body).hn
      if (typeof hn !== 'string') { client.close(); return { ok: false, error: 'join-failed' } }
      const proof = joinProof(inv.secret, inv.tunnelId, inv.pin, cn, hn, name)
      const c = await post(client, '/room/join/claim', { inviteId, cn, name, proof })
      if (c.status !== 200) { client.close(); return { ok: false, error: c.status === 429 || c.status >= 500 ? 'host-offline' : 'join-failed' } }
      const cj = jsonOf(c.body)
      const mine = sasOf(inv.pin, cn, hn)
      // sas 对不上：不再走 wait。参与者没有 token，没法通知房主，房主那条待批申请靠 TTL 自然过期
      // sas 对不上：不再走 wait。参与者没有 token，没法通知房主，房主那条待批申请靠 TTL 自然过期
      if (typeof cj.claim !== 'string' || cj.sas !== mine) { client.close(); return { ok: false, error: 'sas-mismatch' } }
      const claim = cj.claim
      const now = deps.now ?? Date.now
      const waitApproved = async (): Promise<WaitResult> => {
        const interval = deps.waitIntervalMs ?? 1000
        const deadline = now() + (deps.waitTimeoutMs ?? 120_000)
        try {
          while (now() < deadline) {
            try {
              const w = await client.request('GET', `/room/join/wait?claim=${encodeURIComponent(claim)}`, { timeoutMs: 10_000 })
              const j = jsonOf(w.body)
              if (w.status === 200 && j.status === 'approved' && typeof j.token === 'string') {
                // 房主是对端：房间名再清洗一遍（控制 / 双向 / 零宽字符、截 24）；旧房主不给名字或清洗后为空 → 占位
                const hn = typeof j.name === 'string' && j.name.length <= 256 ? cleanName(j.name) : null
                return {
                  hostName: hn ?? inv.tunnelId.slice(0, 8), tunnelId: inv.tunnelId, pin: inv.pin, token: j.token,
                  peerId: typeof j.peerId === 'string' ? j.peerId : '', joinedAt: now()
                }
              }
              if (j.status === 'rejected') return { rejected: true }
              if (j.status === 'gone') return { timeout: true } // 申请过期或已被取走
            } catch (e) {
              if (e instanceof PeerError && e.code === 'pin-mismatch') throw e
              // 其余（断线、超时）当作暂时的，下一轮再问
            }
            await new Promise((r) => setTimeout(r, interval))
          }
          return { timeout: true }
        } finally {
          client.close()
        }
      }
      return { ok: true, sas: mine, waitApproved }
    } catch (e) {
      client.close()
      if (e instanceof PeerError && e.code === 'closed' && attempt === 0) continue
      return { ok: false, error: mapPeerError(e) }
    }
  }
  return { ok: false, error: 'host-offline' }
}

// ───────── 已加入房间的落盘 ─────────

const FILE = 'joined.json'
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function validJoined(v: unknown): v is JoinedRoom {
  if (!isObj(v)) return false
  return typeof v.tunnelId === 'string' && TUNNEL_ID.test(v.tunnelId) &&
    typeof v.pin === 'string' && PIN.test(v.pin) && typeof v.token === 'string' && v.token.length > 0 &&
    typeof v.peerId === 'string' && typeof v.hostName === 'string' && typeof v.joinedAt === 'number' &&
    (v.roomId === undefined || typeof v.roomId === 'string') &&
    (v.hostNick === undefined || typeof v.hostNick === 'string')
}

/** 读。文件不存在 / 损坏 → []，逐条校验，坏条目丢掉；不创建任何文件 */
export function loadJoined(dir: string): JoinedRoom[] { return loadJoinedChecked(dir).rooms }

/** 同上，另报「有没有读坏」：文件不存在算正常（ok），存在但解析失败 / 不是数组算 !ok */
export function loadJoinedChecked(dir: string): { rooms: JoinedRoom[]; ok: boolean } {
  let raw: unknown
  try { raw = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8')) } catch (e) { return { rooms: [], ok: (e as NodeJS.ErrnoException)?.code === 'ENOENT' } }
  if (!Array.isArray(raw)) return { rooms: [], ok: false }
  return { rooms: parseJoinedList(raw), ok: true }
}

function parseJoinedList(raw: unknown[]): JoinedRoom[] {
  // spaceId 不合白名单只丢这个字段、条目保留（丢整条会连令牌一起丢，用户莫名被踢出）；渲染层看到没绑空间会对账
  return raw.filter(validJoined).map((r) => {
    const { hostNick: rawNick, spaceId, ...rest } = r
    const hostNick = cleanName(rawNick)
    return { ...rest, ...(hostNick ? { hostNick } : {}), ...(typeof spaceId === 'string' && SPACE_FILE_RE.test(spaceId) ? { spaceId } : {}) }
  })
}

/** 写。原子：同目录 tmp（0600）写完 rename；目录缺失时以 0700 创建 */
export function saveJoined(dir: string, rooms: JoinedRoom[]): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = path.join(dir, FILE)
  const tmp = `${file}.${process.pid}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(rooms, null, 2), { mode: 0o600 })
    fs.renameSync(tmp, file)
  } catch (e) {
    try { fs.unlinkSync(tmp) } catch { /* tmp 可能没建出来 */ }
    throw e
  }
}

/** 同一个房主隧道只留一条（重新加入就是替换） */
export const addJoined = (rooms: JoinedRoom[], r: JoinedRoom): JoinedRoom[] => [...rooms.filter((x) => x.tunnelId !== r.tunnelId), r]
export const removeJoined = (rooms: JoinedRoom[], tunnelId: string): JoinedRoom[] => rooms.filter((x) => x.tunnelId !== tunnelId)
/** 给界面 / IPC 的视图：不含 token */
export function publicView(r: JoinedRoom): Omit<JoinedRoom, 'token'> {
  const { token: _t, ...rest } = r
  return rest
}

// ───────── 轮询 ─────────

export interface PollEvent { seq: number; kind: 'peer-joined' | 'peer-left' | 'room-closed' | 'role-changed'; peerId?: string; name?: string; at: number }
export interface PollPeer { id: string; name: string; role: 'viewer' | 'collab'; online: boolean }
export interface PollUpdate {
  peers: PollPeer[]
  events: PollEvent[]
  reset: boolean
  room?: { name: string; hostNick?: string }
  /** 房主任务协议能力位（2a 起 = 2）；旧房主不带 → undefined，上层按 1 处理 */
  taskCaps?: number
}
export interface EventsBody extends PollUpdate { epoch: string; seq: number; cardsRev?: number; tasksRev?: number }

const strMax = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max
const SEQ_MAX = 2 ** 31
const EVENT_KINDS = ['peer-joined', 'peer-left', 'room-closed', 'role-changed']

/** 严格解析 /room/events 响应体。房主是对端，不可信：任何一处类型 / 范围不对整体返回 null（算一次失败的轮询） */
export function parseEventsBody(text: string): EventsBody | null {
  let x: unknown
  try { x = JSON.parse(text) } catch { return null }
  if (!isObj(x)) return null
  const { epoch, seq, reset, events, peers, room, cardsRev, tasksRev, taskCaps } = x
  if (!strMax(epoch, 64)) return null
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0 || seq > SEQ_MAX) return null
  if (typeof reset !== 'boolean') return null
  // 旧房主不带 cardsRev：缺省合法；带了就必须是合理整数
  if (cardsRev !== undefined && (typeof cardsRev !== 'number' || !Number.isInteger(cardsRev) || cardsRev < 0 || cardsRev > SEQ_MAX)) return null
  // 同上：旧房主不带 tasksRev 缺省合法
  if (tasksRev !== undefined && (typeof tasksRev !== 'number' || !Number.isInteger(tasksRev) || tasksRev < 0 || tasksRev > SEQ_MAX)) return null
  // 2a 能力位：旧房主不带缺省合法；带了必须是 1..1000 的整数
  if (taskCaps !== undefined && (typeof taskCaps !== 'number' || !Number.isInteger(taskCaps) || taskCaps < 1 || taskCaps > 1000)) return null
  if (!Array.isArray(events) || events.length > 200 || !Array.isArray(peers) || peers.length > 16) return null
  const evs: PollEvent[] = []
  for (const e of events) {
    if (!isObj(e) || typeof e.seq !== 'number' || !Number.isInteger(e.seq) || e.seq < 0 || e.seq > SEQ_MAX) return null
    if (typeof e.kind !== 'string' || !EVENT_KINDS.includes(e.kind)) return null
    if (e.peerId !== undefined && !strMax(e.peerId, 64)) return null
    if (e.name !== undefined && !strMax(e.name, 64)) return null
    if (typeof e.at !== 'number' || !Number.isFinite(e.at)) return null
    evs.push({ seq: e.seq, kind: e.kind as PollEvent['kind'], peerId: e.peerId, name: e.name === undefined ? undefined : (cleanName(e.name) ?? '?'), at: e.at })
  }
  const ps: PollPeer[] = []
  for (const p of peers) {
    if (!isObj(p) || !strMax(p.id, 64) || !strMax(p.name, 64)) return null
    if (p.role !== 'viewer' && p.role !== 'collab') return null
    if (typeof p.online !== 'boolean') return null
    ps.push({ id: p.id, name: cleanName(p.name) ?? '?', role: p.role, online: p.online })
  }
  let rm: { name: string; hostNick?: string } | undefined
  if (room !== undefined) {
    if (!isObj(room) || !strMax(room.name, 64)) return null
    if (room.hostNick !== undefined && !strMax(room.hostNick, 64)) return null
    // 房主是对端：名字同样清洗（控制 / 双向 / 零宽字符），清洗后为空就当没给，沿用旧名
    const rn = cleanName(room.name)
    const hostNick = cleanName(room.hostNick)
    if (rn !== null) rm = { name: rn, ...(hostNick ? { hostNick } : {}) }
  }
  return { epoch, seq, reset, events: evs, peers: ps, room: rm, ...(cardsRev !== undefined ? { cardsRev } : {}), ...(tasksRev !== undefined ? { tasksRev } : {}), ...(taskCaps !== undefined ? { taskCaps } : {}) }
}
export interface PollOptions {
  hub: HubTarget
  intervalMs?: number
  /** 连续失败 ≥3 次之后的重试间隔序列（最后一档封顶） */
  backoffMs?: number[]
  onState?: (s: 'online' | 'offline') => void
  /** 卡片增量（events 里 cardsRev 与本地不同才拉）；reset 时 cards 是全量快照 */
  onCards?: (u: { rev: number; reset: boolean; truncated: boolean; cards: Card[]; removed: string[] }) => void
  /** 卡片拉取连续失败后的最长退避（默认 15 秒；只给测试缩短） */
  cardsBackoffMaxMs?: number
  /** 任务增量（events 里 tasksRev 与本地不同才拉）；reset 时 tasks 是全量快照；任务已按观看者过滤（brief 可能为 null）。truncated 只原样透出，粘性逻辑在上层 */
  onTasks?: (u: { rev: number; reset: boolean; truncated: boolean; tasks: Task[] }) => void
  /** 任务拉取连续失败后的最长退避（默认 15 秒；只给测试缩短） */
  tasksBackoffMaxMs?: number
  clientFactory?: ClientFactory
}

const OFFLINE_AFTER = 3

export function startPolling(
  room: JoinedRoom,
  onUpdate: (u: PollUpdate) => void,
  onGone: (why: 'revoked') => void,
  o: PollOptions
): { stop(): void } {
  const interval = o.intervalMs ?? 1000
  const backoff = o.backoffMs ?? [1000, 2000, 4000, 8000, 15000]
  const client = (o.clientFactory ?? createPeerClient)({
    hubHost: o.hub.host, hubPort: o.hub.port, tunnelId: room.tunnelId, pin: room.pin,
    insecureHub: o.hub.insecureHub, ca: o.hub.ca
  })
  let stopped = false
  let timer: NodeJS.Timeout | null = null
  let since = 0
  let epoch: string | undefined
  let failures = 0
  let state: 'online' | 'offline' = 'online'
  let lastSig = ''
  let cardsRev = -1
  // 卡片拉取失败（非 200 / 响应体不合法）：记下失败时房主报的 cardsRev，同一个 rev 指数退避再试，别每个 tick 都拉；rev 一变立刻重试
  let cardsFailRev: number | null = null
  let cardsFails = 0
  let cardsRetryAt = 0
  const cardsBackoffMax = o.cardsBackoffMaxMs ?? 15_000
  let tasksRev = -1
  // 拉取失败（非 200 / 响应体不合法 / store-error）：记下失败的 tasksRev，同一个 rev 指数退避，rev 一变立刻重试；失败不应用任何快照
  let tasksFailRev: number | null = null
  let tasksFails = 0
  let tasksRetryAt = 0
  // R1：上次响应里有被跳过的任务 / 房主重启(epoch 变) → 下一次必须 since=0 全量，不能把没解析出来的任务当已同步
  let tasksNeedFull = false
  const tasksBackoffMax = o.tasksBackoffMaxMs ?? 15_000

  // 回调抛错只吞掉、轮询继续；回调里调了 stop() 之后 stopped 为真，调用点各自再检查
  const safeAny = (f: () => void): void => { try { f() } catch { /* 回调出错不能让轮询死掉 */ } }
  const safe = (f: () => void): void => { if (!stopped) safeAny(f) }
  const schedule = (ms: number): void => {
    if (stopped) return
    timer = setTimeout(() => { void tick().catch(() => { if (!stopped) fail() }) }, ms)
    timer.unref()
  }
  const fail = (): void => {
    failures++
    // 单次失败（含 closed：房主 keep-alive 空闲关连接）只重试，连续 3 次才算离线
    if (failures >= OFFLINE_AFTER && state === 'online') { state = 'offline'; safe(() => o.onState?.('offline')) }
    schedule(failures >= OFFLINE_AFTER ? backoff[Math.min(failures - OFFLINE_AFTER, backoff.length - 1)] : interval)
  }

  async function tick(): Promise<void> {
    timer = null
    if (stopped) return
    const qs = `since=${since}` + (epoch !== undefined ? `&epoch=${encodeURIComponent(epoch)}` : '')
    let res
    try {
      res = await client.request('GET', `/room/events?${qs}`, { token: room.token, timeoutMs: 10_000 })
    } catch {
      if (!stopped) fail()
      return
    }
    if (stopped) return
    if (res.status === 401) { stop(); safeAny(() => onGone('revoked')); return }
    if (res.status !== 200) { fail(); return }
    const body = parseEventsBody(res.body)
    if (!body) { fail(); return } // 畸形响应当作失败的一次轮询（走退避 / 离线判定），不进 onUpdate
    failures = 0
    if (state === 'offline') { state = 'online'; safe(() => o.onState?.('online')) }
    if (stopped) return
    if (epoch !== undefined && epoch !== body.epoch) tasksNeedFull = true
    epoch = body.epoch
    since = body.seq
    // 只在有变化时通知：重置、有新事件、名单 / 房间名变了
    const sig = JSON.stringify([body.peers, body.room, body.taskCaps])
    if (body.reset || body.events.length > 0 || sig !== lastSig) {
      lastSig = sig
      safe(() => onUpdate({ peers: body.peers, events: body.events, reset: body.reset, room: body.room, ...(body.taskCaps !== undefined ? { taskCaps: body.taskCaps } : {}) }))
    }
    if (stopped) return
    if (body.cardsRev !== undefined && body.cardsRev !== cardsRev && o.onCards && !(body.cardsRev === cardsFailRev && Date.now() < cardsRetryAt)) {
      // 与 events 同一 tick 串行拉取；失败只是这次没拉到，退避后再试，不算轮询失败
      const sinceC = cardsRev < 0 ? 0 : cardsRev
      let cb: ReturnType<typeof parseCardsBody> = null
      try {
        const cr = await client.request('GET', `/room/cards?since=${sinceC}`, { token: room.token, timeoutMs: 10_000 })
        cb = cr.status === 200 ? parseCardsBody(cr.body) : null
      } catch { /* 当作失败 */ }
      if (cb) { cardsFailRev = null; cardsFails = 0; if (!stopped) { cardsRev = cb.rev; safe(() => o.onCards?.(cb)) } }
      else {
        cardsFails = cardsFailRev === body.cardsRev ? cardsFails + 1 : 1
        cardsFailRev = body.cardsRev
        cardsRetryAt = Date.now() + Math.min(interval * 2 ** cardsFails, cardsBackoffMax)
      }
      if (stopped) return
    }
    // 失败 / 强制全量未清干净共用一套退避：同一个 tasksRev 在退避期内不重拉，rev 一变立刻重试
    const wantTasks = body.tasksRev !== undefined && o.onTasks && (body.tasksRev !== tasksRev || tasksNeedFull) &&
      !(body.tasksRev === tasksFailRev && Date.now() < tasksRetryAt)
    if (wantTasks && body.tasksRev !== undefined) {
      // 与 events 同一 tick 串行拉取；失败只是这次没拉到，退避后再试，不算轮询失败
      const full = tasksRev < 0 || tasksNeedFull || body.tasksRev < tasksRev // rev 倒退 = 房主重启，按 reset
      const sinceT = full ? 0 : tasksRev
      let tb: ReturnType<typeof parseTasksBody> = null
      try {
        const tr = await client.request('GET', `/room/tasks?since=${sinceT}`, { token: room.token, timeoutMs: 10_000 })
        tb = tr.status === 200 ? parseTasksBody(tr.body) : null
      } catch { /* 当作失败 */ }
      if (tb) {
        if (tb.skipped > 0) {
          tasksNeedFull = true
          tasksFails = tasksFailRev === tb.rev ? tasksFails + 1 : 1
          tasksFailRev = tb.rev
          tasksRetryAt = Date.now() + Math.min(interval * 2 ** tasksFails, tasksBackoffMax)
        } else { tasksNeedFull = false; tasksFailRev = null; tasksFails = 0 }
        if (!stopped) {
          tasksRev = tb.rev
          safe(() => o.onTasks?.({ rev: tb.rev, reset: tb.reset || full, truncated: tb.truncated, tasks: tb.tasks }))
        }
      } else {
        tasksNeedFull = true // 失败后的重拉走 reset：体积有界，也不依赖可能已作废的增量基线
        tasksFails = tasksFailRev === body.tasksRev ? tasksFails + 1 : 1
        tasksFailRev = body.tasksRev
        tasksRetryAt = Date.now() + Math.min(interval * 2 ** tasksFails, tasksBackoffMax)
      }
      if (stopped) return
    }
    schedule(interval)
  }

  function stop(): void {
    if (stopped) return
    stopped = true
    if (timer) clearTimeout(timer)
    timer = null
    client.close()
  }

  void tick().catch(() => { if (!stopped) fail() })
  return { stop }
}
