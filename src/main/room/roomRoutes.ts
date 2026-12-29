// 房主侧 /room/* 路由（纯逻辑，不依赖 electron / http）。由 phone/server.ts 经 hooks.room 注入调用。
// 多房间：邀请号 / claim / 令牌经 roomRegistry 在 rooms() 里定位；任何未命中都走与「无房间」逐字节相同的失败分支，且不改任何房间状态。
// 设计要点：
// - 只许从隧道进来（via==='tunnel'）；
// - join/start、join/claim 的所有失败统一 403 {error:'join-failed'}，不给「邀请是否存在 / 是否作废」的探测口；
// - /room/events、/room/leave 只认房间 token（authPeer），与手机配对 token 是两个互不相通的命名空间；
// - 响应里绝不出现 secret / tokenHash。
import crypto from 'node:crypto'
import { withHostNick } from './teamProfile.ts'

import { CARD_LIMITS, parseCardInput, parseCardPatch } from '../../shared/roomCards.ts'
import { cleanName } from '../../shared/roomProtocol.ts'
import { TASK_CAPS, TASK_LIMITS, isTaskMsgType } from '../../shared/roomTasks.ts'
import { isCommentTaskMsgType, parseTaskRequest } from '../../shared/roomTasksV3.ts'
import { validNonce } from '../phone/remotePair.ts'
import { capBySize, cardsSince, createCard, removeCard, updateCard, type CardsState } from './cardsCore.ts'
import { capItemsBySize, capPrefixBySize } from './capBySize.ts'
import { runTaskMsg, type TaskOpHooks } from './tasksOps.ts'
import { lookupTaskAttempt, taskViewFor, tasksSince } from './tasksCore.ts'

/** 响应体封顶预算 = 上限 − 8 KB：capItemsBySize 只累计条目字节，没算外壳 {rev,reset,truncated,tasks:[…]} 与逗号，留余量让整包不超 bodyBytes */
const BODY_BUDGET = TASK_LIMITS.bodyBytes - 8 * 1024
import { findByClaim, findByInvite, findByToken } from './roomRegistry.ts'
import {
  authPeer, eventsSince, joinClaim, joinStart, joinWait, revokePeer, touchPeer, type PeerRec, type RoomState
} from './roomCore.ts'

export interface RoomHooks extends TaskOpHooks {
  /** 所有「房主房间」（含已关闭的；路由自己按 closed 过滤） */
  rooms(): RoomState[]
  /** persist 默认 true。只有落盘集合（邀请的 bad/voided/used、peers、closed）变了才该落盘；
   *  握手 / pending / 事件 / lastSeenAt / prune 都是易失状态，路由传 { persist: false }，
   *  免得每秒一次的 events 轮询把 <spaceId>.json 重写个不停。spaceId 一定是被命中房间的。 */
  setRoom(spaceId: string, s: RoomState, opts?: { persist?: boolean }): void
  /** 本机显示称呼；不改房间名、成员身份或账本作者名。 */
  hostNick(): string | null
  tunnelId(): string
  pin(): string
  notify(kind: 'join-request' | 'peer-joined' | 'peer-left' | 'cards-changed' | 'tasks-changed', spaceId: string): void
  /** 该空间的卡片状态（房主内存里的唯一份）；没有卡片时给 emptyCards() */
  cards(spaceId: string): CardsState
  setCards(spaceId: string, s: CardsState): void
  /** 卡片文件读不出来（绝不覆盖）：为真时所有卡片写入都报 store-error */
  cardsReadonly(spaceId: string): boolean
  now(): number
}

export interface RoomReq {
  method: string
  url: string
  authorization?: string
  body: string
  via: 'lan' | 'tunnel'
}
export interface RoomRes { code: number; body: unknown }

/** join/start + join/claim 合计的全局限流：60 秒内 ≤ 20 次（hub 隐藏了来源，无法按来源限） */
export const JOIN_WINDOW_MS = 60_000
export const JOIN_MAX_PER_WINDOW = 20
const HEX64 = /^[0-9a-f]{64}$/

// 限流状态按 hooks 对象存：每个房主实例（和每个测试）各一份，互不串
const hitsOf = new WeakMap<object, number[]>()
// 卡片写请求限流：hooks → (peerId → 最近一分钟的时间戳)
const cardHitsOf = new WeakMap<object, Map<string, number[]>>()
// 任务写请求限流：hooks → (peerId → { all: 最近一分钟所有写；comments: 其中评论类 })
const taskHitsOf = new WeakMap<object, Map<string, { all: number[]; comments: number[] }>>()
/** 分页读的限流计数（每位参与者一桶）。和写那侧分开计，免得正常翻页把写额度吃掉 */
const taskPageHitsOf = new WeakMap<object, Map<string, number[]>>()

const JOIN_FAILED: RoomRes = { code: 403, body: { error: 'join-failed' } }
const BAD: RoomRes = { code: 400, body: { error: 'bad-request' } }
const UNAUTH: RoomRes = { code: 401, body: { error: 'unauthorized' } }

function parseBody(body: string): Record<string, unknown> | null {
  try {
    const j = JSON.parse(body || '{}') as unknown
    return j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, unknown>) : null
  } catch { return null }
}

const idOk = (v: unknown, max = 64): v is string => typeof v === 'string' && v.length >= 1 && v.length <= max

/** 对外入口：任何异常（如落盘失败）都变成 500，绝不 reject —— server 那边的 answer() 没有 catch，reject 会让 socket 干挂着 */
export async function handleRoom(h: RoomHooks, r: RoomReq): Promise<RoomRes> {
  try { return await route(h, r) } catch { return { code: 500, body: { error: 'room-error' } } }
}

const VOLATILE = { persist: false } as const

async function route(h: RoomHooks, r: RoomReq): Promise<RoomRes> {
  if (r.via !== 'tunnel') return { code: 403, body: { error: 'tunnel-only' } }
  const u = new URL(r.url, 'http://x')
  const path = u.pathname
  const now = h.now()

  if (r.method === 'POST' && (path === '/room/join/start' || path === '/room/join/claim')) {
    // 先限流（不论成败都计数），再解析
    const recent = (hitsOf.get(h) ?? []).filter((t) => now - t < JOIN_WINDOW_MS)
    if (recent.length >= JOIN_MAX_PER_WINDOW) { hitsOf.set(h, recent); return { code: 429, body: { error: 'rate-limited' } } }
    hitsOf.set(h, [...recent, now])

    const j = parseBody(r.body)
    if (!j) return BAD  // 只有 JSON 本身坏掉才 400：这不泄露邀请状态
    // 未命中（含邀请不存在 / 已用 / 作废 / 过期 / 房间已关）与 P0「无房间」同一分支：不碰任何房间状态
    const room = idOk(j.inviteId) ? findByInvite(h.rooms(), j.inviteId, now) : null
    if (path === '/room/join/start') {
      if (!room || !idOk(j.inviteId) || !validNonce(j.cn)) return JOIN_FAILED
      const hn = crypto.randomBytes(16).toString('base64url')
      const res = joinStart(room, { inviteId: j.inviteId, cn: j.cn }, now, hn)
      h.setRoom(room.spaceId, res.state, VOLATILE)  // 只动握手表 / prune
      return res.ok ? { code: 200, body: { hn: res.hn } } : JOIN_FAILED
    }
    const name = cleanName(j.name)
    if (!room || !idOk(j.inviteId) || !validNonce(j.cn) || typeof j.proof !== 'string' || !HEX64.test(j.proof)) return JOIN_FAILED
    if (name === null) return BAD
    const res = joinClaim(
      room,
      { inviteId: j.inviteId, cn: j.cn, name, proof: j.proof, tunnelId: h.tunnelId(), pin: h.pin() },
      now, { reqId: crypto.randomUUID(), claim: crypto.randomBytes(32).toString('base64url') }
    )
    // 错 proof 会改邀请的 bad / voided（落盘集合）；其余只动 pending / handshakes
    h.setRoom(room.spaceId, res.state, res.state.invites !== room.invites ? undefined : VOLATILE)
    if (!res.ok) return JOIN_FAILED
    h.notify('join-request', room.spaceId)
    return { code: 200, body: { claim: res.claim, sas: res.sas } }
  }

  if (r.method === 'GET' && path === '/room/join/wait') {
    const claim = u.searchParams.get('claim') ?? ''
    // 已关闭房间的 claim 当作未命中
    const room = idOk(claim, 128) ? findByClaim(h.rooms().filter((x) => !x.closed), claim) : null
    if (!room) return { code: 200, body: { status: 'gone' } }
    const w = joinWait(room, claim, now)
    if (w.state !== room) h.setRoom(room.spaceId, w.state, VOLATILE)
    return { code: 200, body: w.result }
  }

  // 房间令牌鉴权（events / leave / cards 共用）：未命中统一 UNAUTH
  const authed = (): { room: RoomState; peer: PeerRec } | null => {
    const auth = r.authorization
    const token = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : ''
    const room = token ? findByToken(h.rooms(), token) : null
    const peer = room ? authPeer(room, token) : null
    return room && peer ? { room, peer } : null
  }

  if ((r.method === 'GET' && path === '/room/events') || (r.method === 'POST' && path === '/room/leave')) {
    const a = authed()
    if (!a) return UNAUTH
    const { room, peer } = a

    if (path === '/room/leave') {
      h.setRoom(room.spaceId, revokePeer(room, peer.id, now))
      h.memberLeft(room.spaceId, peer.id) // D10：主动退出的路径；房主移出的路径在 roomHost.revoke
      h.notify('peer-left', room.spaceId)
      return { code: 200, body: { ok: true } }
    }

    const sinceRaw = u.searchParams.get('since')
    let since = 0
    if (sinceRaw !== null) {
      if (!/^\d{1,15}$/.test(sinceRaw)) return BAD
      since = Number(sinceRaw)
    }
    const epoch = u.searchParams.get('epoch')
    if (epoch !== null && epoch.length > 64) return BAD
    const touched = touchPeer(room, peer.id, now)
    h.setRoom(room.spaceId, touched, VOLATILE)
    const ev = eventsSince(touched, epoch ?? undefined, since, now)
    return { code: 200, body: { ...ev, room: withHostNick(ev.room, h.hostNick()), cardsRev: h.cards(room.spaceId).rev, tasksRev: h.tasks(room.spaceId).rev, taskCaps: TASK_CAPS } }
  }

  if (path === '/room/cards' && (r.method === 'GET' || r.method === 'POST')) {
    const a = authed()
    if (!a) return UNAUTH
    const { room, peer } = a
    if (r.method === 'GET') {
      const sinceRaw = u.searchParams.get('since')
      let since: number | null = null
      if (sinceRaw !== null) { if (!/^\d{1,15}$/.test(sinceRaw)) return BAD; since = Number(sinceRaw) }
      // 房主这边的卡片文件读不出来：别把空列表当有效快照发出去（参与者会 reset 清空并清掉位置）；回 POST 同款 store-error，参与者当作拉取失败
      if (h.cardsReadonly(room.spaceId)) return { code: 200, body: { ok: false, error: 'store-error' } }
      const state = h.cards(room.spaceId)
      let inc = cardsSince(state, since)
      let cap = capBySize(inc.cards, CARD_LIMITS.bodyBytes)
      if (cap.truncated && !inc.reset) {
        // 增量被截断：丢掉的卡片客户端永远补不回来（rev 已前进），改发全量快照并强制 reset
        inc = cardsSince(state, null)
        cap = capBySize(inc.cards, CARD_LIMITS.bodyBytes)
      }
      return { code: 200, body: { rev: inc.rev, reset: inc.reset, truncated: cap.truncated, cards: cap.cards, removed: inc.removed } }
    }
    const j = parseBody(r.body)
    if (!j) return BAD
    // 限流：每位参与者每分钟 30 次写请求（不论成败都计数）
    const hits = cardHitsOf.get(h) ?? new Map<string, number[]>()
    const recent = (hits.get(peer.id) ?? []).filter((t) => now - t < 60_000)
    hits.set(peer.id, [...recent, now]); cardHitsOf.set(h, hits)
    if (recent.length >= CARD_LIMITS.perMinute) return { code: 200, body: { ok: false, error: 'rate-limited' } }
    if (j.op !== 'create' && j.op !== 'update' && j.op !== 'remove') return BAD
    if (h.cardsReadonly(room.spaceId)) return { code: 200, body: { ok: false, error: 'store-error' } }
    const actor = { id: peer.id, name: peer.name, role: peer.role }
    const cur = h.cards(room.spaceId)
    let res: ReturnType<typeof createCard>
    if (j.op === 'create') {
      const pi = parseCardInput(j.card)
      if (!pi.ok) return { code: 200, body: { ok: false, error: pi.error } }
      res = createCard(cur, actor, pi.input, now, { id: crypto.randomUUID(), nonce: typeof j.nonce === 'string' && j.nonce.length <= 64 ? j.nonce : undefined }, room.closed)
    } else if (j.op === 'update') {
      if (!idOk(j.id)) return BAD
      const pp = parseCardPatch(j.patch)
      if (!pp.ok) return { code: 200, body: { ok: false, error: pp.error } }
      res = updateCard(cur, actor, j.id, pp.patch, now, room.closed)
    } else {
      if (!idOk(j.id)) return BAD
      res = removeCard(cur, actor, j.id, now, room.closed)
    }
    if (!res.ok) return { code: 200, body: { ok: false, error: res.error } }
    if (res.state !== cur) h.setCards(room.spaceId, res.state)
    // rev 没前进 = 没有真改（如 nonce 重放去重，只是记了个 seen）：不广播，免得界面白刷一次
    if (res.state.rev !== cur.rev) h.notify('cards-changed', room.spaceId)
    return { code: 200, body: res.card ? { ok: true, card: res.card } : { ok: true } }
  }

  if ((path === '/room/tasks' && (r.method === 'GET' || r.method === 'POST')) || (path === '/room/tasks/v3' && r.method === 'POST')) {
    const a = authed()
    if (!a) return UNAUTH
    const { room, peer } = a
    const viewer = { id: peer.id, isHost: false }
    if (r.method === 'GET') {
      const sinceRaw = u.searchParams.get('since')
      let since: number | null = null
      if (sinceRaw !== null) { if (!/^\d{1,15}$/.test(sinceRaw)) return BAD; since = Number(sinceRaw) }
      // 账本读不出来：别把空列表当有效快照发出去（参与者会 reset 清空）；回 store-error，参与者当作拉取失败
      if (h.tasksReadonly(room.spaceId)) return { code: 200, body: { ok: false, error: 'store-error' } }
      const state = h.tasks(room.spaceId)
      const view = (ts: Parameters<typeof taskViewFor>[0][]) => ts.map((t) => taskViewFor(t, viewer))
      let inc = tasksSince(state, since)
      let cap = capItemsBySize(view(inc.tasks), BODY_BUDGET)
      if ((cap.truncated || inc.tasks.length > TASK_LIMITS.tasksMax) && !inc.reset) {
        // 增量被截断（体积或条数）：丢掉的任务客户端永远补不回来（rev 已前进），改发全量快照并强制 reset
        inc = tasksSince(state, null)
        cap = capItemsBySize(view(inc.tasks), BODY_BUDGET)
      }
      return { code: 200, body: { rev: inc.rev, reset: inc.reset, truncated: cap.truncated, tasks: cap.items } }
    }
    const j = parseBody(r.body)
    // 限流：每位参与者每分钟所有写 ≤30、评论类 ≤20（不论成败都计数）
    const hits = taskHitsOf.get(h) ?? new Map<string, { all: number[]; comments: number[] }>()
    const mine = hits.get(peer.id) ?? { all: [], comments: [] }
    const all = mine.all.filter((t) => now - t < 60_000)
    const comments = mine.comments.filter((t) => now - t < 60_000)
    const isComment = j !== null && isTaskMsgType(j.type) && isCommentTaskMsgType(j.type)
    const limited = all.length >= TASK_LIMITS.perMinute || (isComment && comments.length >= TASK_LIMITS.commentPerMinute)
    hits.set(peer.id, { all: [...all, now], comments: isComment ? [...comments, now] : comments })
    taskHitsOf.set(h, hits)
    if (limited) return { code: 200, body: { ok: false, error: 'rate-limited' } }
    if (!j) return BAD
    const pm = parseTaskRequest(j, path === '/room/tasks/v3' ? 'v3' : 'legacy')
    if (!pm.ok) return { code: 200, body: pm }
    const res = runTaskMsg(h, room, { id: peer.id, name: peer.name, role: peer.role }, pm.msg, now, () => crypto.randomUUID())
    if (!res.ok) return { code: 200, body: res }
    // rev 没前进 = 重放去重：不广播，免得界面白刷一次
    if (res.changed) h.notify('tasks-changed', room.spaceId)
    return { code: 200, body: res.task ? { ok: true, task: taskViewFor(res.task, viewer) } : { ok: true } }
  }

  // Success reconciliation is deliberately outside the write handler: no apply, commit, touch or rate accounting.
  if (path === '/room/tasks/v3/attempt' && r.method === 'GET') {
    const a = authed()
    if (!a) return UNAUTH
    const id = u.searchParams.get('id'), task = u.searchParams.get('task'), type = u.searchParams.get('type')
    if (!idOk(id) || !idOk(task) || !isTaskMsgType(type)) return BAD
    return { code: 200, body: { ok: true, known: lookupTaskAttempt(h.tasks(a.room.spaceId), a.peer.id, { id, task, type }, now) } }
  }

  if (path === '/room/tasks/page' && r.method === 'GET') {
    const a = authed()
    if (!a) return UNAUTH
    const { room, peer } = a
    const limRaw = u.searchParams.get('limit')
    let limit: number = TASK_LIMITS.pageSize
    if (limRaw !== null) { if (!/^\d{1,3}$/.test(limRaw) || Number(limRaw) < 1 || Number(limRaw) > TASK_LIMITS.pageMax) return BAD; limit = Number(limRaw) }
    const bRaw = u.searchParams.get('before')
    let before: { at: number; id: string } | null = null
    if (bRaw !== null) {
      const m = /^(\d{1,15}):([\w-]{1,64})$/.exec(bRaw)
      if (!m) return BAD
      before = { at: Number(m[1]), id: m[2] }
    }
    // **读也要限流**：这一条每次请求都要同步读 + 回放整份 archive（`tasksStore.readArchiveWithBad`），
    // 而 archive 只追加不回收。没有闸的话任何已批准的同伴 ——**包括「仅查看」档**——
    // 循环打 `?limit=1` 就能把房主的主线程按住、整个界面冻住（不丢数据，但是最低权限角色就能做到的拒绝服务）。
    // 用的是和写那侧同一套计数（每位参与者每分钟 ≤ TASK_LIMITS.perMinute）。
    // 2026-11-13 发 0.4.149 的分发前审查抓到。
    const pageHits = taskPageHitsOf.get(h) ?? new Map<string, number[]>()
    const mineRead = (pageHits.get(peer.id) ?? []).filter((t) => now - t < 60_000)
    pageHits.set(peer.id, [...mineRead, now])
    taskPageHitsOf.set(h, pageHits)
    if (mineRead.length >= TASK_LIMITS.perMinute) return { code: 200, body: { ok: false, error: 'rate-limited' } }
    if (h.tasksReadonly(room.spaceId)) return { code: 200, body: { ok: false, error: 'store-error' } }
    const pg = h.tasksPage(room.spaceId, before, limit)
    const viewer = { id: peer.id, isHost: false }
    // 分页用连续前缀封顶（至少 1 条）：游标取实际返回的最后一条，被截掉的尾部由下一页补上，不丢不重
    const cap = capPrefixBySize(pg.tasks.map((t) => taskViewFor(t, viewer)), BODY_BUDGET)
    const last = cap.items[cap.items.length - 1]
    const more = pg.more || cap.truncated
    return { code: 200, body: { tasks: cap.items, more, next: more && last ? { at: last.endedAt ?? 0, id: last.id } : null } }
  }

  return { code: 404, body: { error: 'no-route' } }
}
