// 参与者侧：已加入房间列表（userData/room/joined.json）+ 每个房间一条轮询 + 加入 / 退出 / 绑定空间。
// 不 import electron：依赖全部注入，node --test 直接测。index.ts 只建一次。
//
// **Review Focus 2**：本机的 peer 空间只能由「用户自己发起的 room:join 被批准」创建。
// 所以 room:joined 只在 join() 的批准回调里、且 tunnelId 在 userJoins 里时发一次（发完即删）；
// 轮询回调（onUpdate / onGone / onState）只改内存与 room:changed，**永远不发 room:joined**。
// 被撤销 / 房间关闭（gone）时 joined 条目**保留**（界面显示「已失效」），直到用户 room:leave。
//
// **v1 限制：同一台房主电脑（同一个 tunnelId）上，参与者最多只能在一个房间里。**
// 参与者条目按 tunnelId 存，而一台房主电脑可以开好几个团队空间的房间。已有未失效的条目（或正在等批准）时
// 再 join 同一个 tunnelId → already-joined，**绝不悄悄替换**原条目 / 轮询 / 空间绑定；
// 原条目已失效（gone）时允许重新加入并替换，但**沿用它的 spaceId**（渲染层复用 team.key===tunnelId 的那个空间，不重复建）。
import {
  addJoined, jsonOf, joinRoom, loadJoinedChecked, removeJoined, saveJoined, startPolling,
  type HubTarget, type JoinedRoom
} from './peerSession.ts'
import crypto from 'node:crypto'
import { createPeerClient } from './peerClient.ts'
import { parseInvite } from '../../shared/roomProtocol.ts'
import type { RoomErrorCode, RoomJoinResult } from '../../shared/roomStatus.ts'
import {
  BAD_ARGS, parseBindArgs, parseIdArg, parseJoinArgs, parsePublishArgs, parseSpaceId, parseUpdateArgs, parseSpaceIdArgs, parseTaskOpArgs, parseTaskReviewAdoptionArgs, parseTasksPageArgs, parseTaskAttemptArgs, type TaskAttemptResult,
  type JoinedEntry
} from './roomIpc.ts'
import { sanitizeCard, type Card, type CardError, type CardIpcResult } from '../../shared/roomCards.ts'
import {
  TASK_ERRORS, isTerminal, parseTasksPageBody, sanitizeTask,
  type Task, type TaskError, type TaskIpcResult, type TaskNoticeEvent, type TasksPageResult, type TasksSnapshotResult
} from '../../shared/roomTasks.ts'
import { diffTaskNotices } from './taskNotify.ts'
import { inferClosedLocally } from './tasksCore.ts'

export type LastJoin = { at: number; result: 'approved' | 'rejected' | 'timeout' } | null

export interface RoomPeerDeps {
  dir(): string
  hub(): HubTarget
  now(): number
  broadcast(channel: string, payload?: unknown): void
  log(m: string): void
  /** 只给测试：替换加入 / 轮询 / 退出通知 */
  join?: typeof joinRoom
  poll?: typeof startPolling
  notifyLeave?: (rec: JoinedRoom, hub: HubTarget) => Promise<void>
  /** 只给测试：替换卡片写请求 */
  cardRequest?: (rec: JoinedRoom, hub: HubTarget, method: 'POST', path: string, body: string) => Promise<{ status: number; body: string }>
  /** 只给测试：替换任务请求（POST /room/tasks、GET /room/tasks/page） */
  taskRequest?: (rec: JoinedRoom, hub: HubTarget, method: 'GET' | 'POST', path: string, body: string) => Promise<{ status: number; body: string }>
  /** 参与者自己被通知（被派活 / 有人评论 / 交付了 / 被退回）：room:taskNotice 广播之后调（系统通知）；只带摘要，不带 brief */
  onTaskNotice?(n: TaskNoticeEvent & { spaceName: string }): void
}

/** 参与者镜像里任务条数上限（超出丢最旧的终态条目，在途不丢） */
const MIRROR_MAX = 600

const CARD_ERRORS: readonly CardError[] = ['forbidden', 'limit', 'too-long', 'bad-input', 'not-found', 'closed', 'rate-limited', 'offline', 'store-error']

export interface RoomPeers {
  start(): void
  /** joined.json 是否已无错读完（start 之前 / 读坏 = false；位置对账靠它避免误删） */
  loaded(): boolean
  stop(): void
  entries(): JoinedEntry[]
  /** Main-only join incarnation. Never included in entries(), IPC or disk; ordinary socket retry keeps it. */
  scopeIdentity(spaceId: string): number | null
  joining(): Array<{ tunnelId: string; sas: string }>
  lastJoin(): LastJoin
  /** ok 时带 tunnelId（= 邀请里房主的 tunnelId）：渲染层「不等了」直接拿它 room.leave，不必等状态刷新 */
  join(url: unknown, myName: unknown): Promise<RoomJoinResult>
  bindSpace(tunnelId: unknown, spaceId: unknown): { ok: true } | { ok: false; error: RoomErrorCode }
  /** 本机副本（房主那边的卡片只在内存里，不落盘）；stale = 与房主断线，内容可能过期；truncated = 房主快照被体积上限截断 */
  cards(spaceId: unknown): { ok: true; rev: number; cards: Card[]; stale: boolean; synced: boolean; truncated: boolean } | { ok: false; error: 'bad-args' | 'no-room' }
  cardPublish(spaceId: unknown, input: unknown): Promise<CardIpcResult>
  cardUpdate(spaceId: unknown, id: unknown, patch: unknown): Promise<CardIpcResult>
  cardRemove(spaceId: unknown, id: unknown): Promise<CardIpcResult>
  /** 本机任务镜像（房主那边的任务只在内存里，不落盘）；gone = 已被移出 / 房间关闭（在途任务按「房间关闭」展示，D11） */
  tasks(spaceId: unknown): TasksSnapshotResult
  /** Main only, no preload / general IPC entry. */
  taskReviewAdoption(spaceId: unknown, msg: unknown): Promise<TaskIpcResult>
  taskOp(spaceId: unknown, msg: unknown): Promise<TaskIpcResult>
  taskAttempt(spaceId: unknown, ref: unknown): Promise<TaskAttemptResult>
  tasksPage(spaceId: unknown, before: unknown): Promise<TasksPageResult>
  leave(tunnelId: unknown): Promise<{ ok: true } | { ok: false; error: RoomErrorCode }>
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : 'unknown')

/** 尽力通知房主「我走了」，失败不影响本地退出 */
async function defaultNotifyLeave(rec: JoinedRoom, hub: HubTarget): Promise<void> {
  const cl = createPeerClient({ hubHost: hub.host, hubPort: hub.port, tunnelId: rec.tunnelId, pin: rec.pin, insecureHub: hub.insecureHub, ca: hub.ca })
  try { await cl.request('POST', '/room/leave', { token: rec.token, body: '{}', timeoutMs: 5000 }) } catch { /* 房主离线也照常退出 */ }
  cl.close()
}

async function defaultTaskRequest(rec: JoinedRoom, hub: HubTarget, method: 'GET' | 'POST', path: string, body: string): Promise<{ status: number; body: string }> {
  const cl = createPeerClient({ hubHost: hub.host, hubPort: hub.port, tunnelId: rec.tunnelId, pin: rec.pin, insecureHub: hub.insecureHub, ca: hub.ca })
  try { return await cl.request(method, path, { token: rec.token, ...(method === 'POST' ? { body } : {}), timeoutMs: 10_000 }) } finally { cl.close() }
}

/** 两份任务列表内容是否一致（与顺序无关）；reset 快照与镜像一致时不重复渲染 / 通知 */
function sameTasks(a: readonly Task[], b: readonly Task[]): boolean {
  if (a.length !== b.length) return false
  const m = new Map(a.map((t) => [t.id, JSON.stringify(t)]))
  return b.every((t) => m.get(t.id) === JSON.stringify(t))
}

async function defaultCardRequest(rec: JoinedRoom, hub: HubTarget, method: 'POST', path: string, body: string): Promise<{ status: number; body: string }> {
  const cl = createPeerClient({ hubHost: hub.host, hubPort: hub.port, tunnelId: rec.tunnelId, pin: rec.pin, insecureHub: hub.insecureHub, ca: hub.ca })
  try { return await cl.request(method, path, { token: rec.token, body, timeoutMs: 10_000 }) } finally { cl.close() }
}

interface CardsCopy { rev: number; cards: Card[]; stale: boolean; truncated: boolean }
interface TasksCopy { rev: number; tasks: Task[]; stale: boolean; truncated: boolean; gone: boolean }

export function createRoomPeers(d: RoomPeerDeps): RoomPeers {
  const join = d.join ?? joinRoom
  const poll = d.poll ?? startPolling
  const notifyLeave = d.notifyLeave ?? defaultNotifyLeave
  const cardRequest = d.cardRequest ?? defaultCardRequest
  const taskRequest = d.taskRequest ?? defaultTaskRequest
  let disk: JoinedRoom[] = []
  let diskLoaded = false
  const live = new Map<string, JoinedEntry>()
  const scopeIncarnations = new WeakMap<JoinedEntry, number>()
  let scopeSequence = 0
  const pollers = new Map<string, { stop(): void }>()
  const joining = new Map<string, string>() // tunnelId → sas；并发加入互不覆盖
  /** 用户自己点了「加入」、还没出结果的 tunnelId → 这次加入的票据；批准时票据还对得上才落盘并发 room:joined。
   *  用票据而不是布尔：leave 后再 join，旧那次的批准结果不能冒充新的 */
  const userJoins = new Map<string, symbol>()
  /** join() 还在握手（拿到 sas 之前）的 tunnelId：挡住并发的第二次 join */
  const inflight = new Set<string>()
  let lastJoin: LastJoin = null
  /** 参与者本机的卡片副本，仅内存；别人的内容绝不落盘 */
  const cardsByTunnel = new Map<string, CardsCopy>()
  /** 参与者本机的任务镜像，仅内存；别人的任务内容绝不落盘（joined.json 里没有任何任务字段） */
  const tasksByTunnel = new Map<string, TasksCopy>()

  const persist = (): void => {
    try { saveJoined(d.dir(), disk) } catch (e) { d.log('[room] joined 落盘失败：' + errMsg(e)) }
  }

  const cardsChanged = (spaceId: string | undefined): void => { d.broadcast('room:cardsChanged', { spaceId: spaceId ?? '' }) }
  const mergeCard = (tunnelId: string, c: Card): void => {
    const cur = cardsByTunnel.get(tunnelId)
    if (!cur) return
    const i = cur.cards.findIndex((x) => x.id === c.id)
    cardsByTunnel.set(tunnelId, { ...cur, cards: i < 0 ? [...cur.cards, c] : cur.cards.map((x, j) => (j === i ? c : x)) })
  }

  const tasksChanged = (spaceId: string | undefined): void => { d.broadcast('room:tasksChanged', { spaceId: spaceId ?? '' }) }
  /** 镜像条目总数封顶：超出丢最旧的终态条目，在途任务不丢（防恶意房主让内存无界增长） */
  const capMirror = (tasks: Task[]): Task[] => {
    if (tasks.length <= MIRROR_MAX) return tasks
    const terms = tasks.filter((t) => isTerminal(t.state)).sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0) || (a.id < b.id ? -1 : 1))
    const drop = new Set(terms.slice(0, tasks.length - MIRROR_MAX).map((t) => t.id))
    return tasks.filter((t) => !drop.has(t.id))
  }
  const emitNotices = (entry: JoinedEntry, prev: readonly Task[] | null, next: readonly Task[]): void => {
    // 第一份快照（无基线）不通知；之后只通知「被派活 / 有人评论 / 交付了 / 被退回」，自己的动作不通知
    for (const n of diffTaskNotices(prev, next, entry.peerId)) {
      d.broadcast('room:taskNotice', { spaceId: entry.spaceId ?? '', ...n })
      if (entry.spaceId) { try { d.onTaskNotice?.({ spaceId: entry.spaceId, spaceName: entry.hostName, ...n }) } catch (e) { d.log('[room] 任务通知失败：' + errMsg(e)) } }
    }
  }
  /** 写入回包的乐观合并：镜像已失效 / 回包比镜像旧 → 不动；合并时对旧条目做一次通知 diff（回包里他人的新动作不能被吞），自己的动作不通知 */
  const mergeTask = (entry: JoinedEntry, t: Task): void => {
    const cur = tasksByTunnel.get(entry.tunnelId)
    if (!cur || cur.gone || live.get(entry.tunnelId) !== entry) return
    const i = cur.tasks.findIndex((x) => x.id === t.id)
    if (i >= 0 && t.rev < cur.tasks[i].rev) return
    const merged = capMirror(i < 0 ? [...cur.tasks, t] : cur.tasks.map((x, j) => (j === i ? t : x)))
    tasksByTunnel.set(entry.tunnelId, { ...cur, tasks: merged })
    emitNotices(entry, cur.tasks, merged)
  }

  function startPeer(r: JoinedRoom): void {
    pollers.get(r.tunnelId)?.stop()
    // 重新加入（含 gone 之后）不沿用旧镜像当基线：首份快照不通知，也不留 room-closed 残影
    tasksByTunnel.delete(r.tunnelId)
    const entry: JoinedEntry = {
      tunnelId: r.tunnelId, ...(r.spaceId ? { spaceId: r.spaceId } : {}), roomId: r.roomId, hostName: r.hostName, ...(r.hostNick ? { hostNick: r.hostNick } : {}),
      peerId: r.peerId, joinedAt: r.joinedAt, state: 'online', peers: []
    }
    scopeIncarnations.set(entry, ++scopeSequence)
    live.set(r.tunnelId, entry)
    // 只改内存 + room:changed；这里绝不发 room:joined
    const upd = (f: (e: JoinedEntry) => void): void => { const e = live.get(r.tunnelId); if (e && e === entry) { f(e); d.broadcast('room:changed') } }
    const h = poll(
      r,
      (u) => upd((e) => {
        e.peers = u.peers
        if (u.taskCaps !== undefined) e.taskCaps = u.taskCaps
        else delete e.taskCaps
        if (u.room) {
          e.hostName = u.room.name
          if (u.room.hostNick) e.hostNick = u.room.hostNick
          else delete e.hostNick
          const x = disk.find((y) => y.tunnelId === r.tunnelId)
          if (x && (x.hostName !== u.room.name || x.hostNick !== u.room.hostNick)) {
            x.hostName = u.room.name
            if (u.room.hostNick) x.hostNick = u.room.hostNick
            else delete x.hostNick
            persist()
          }
        }
      }),
      () => {
        // 被撤销 / 房间关闭：保留条目（落盘的也留着），等用户退出
        upd((e) => { e.gone = 'revoked' })
        pollers.delete(r.tunnelId)
        cardsByTunnel.delete(r.tunnelId)
        cardsChanged(entry.spaceId)
        // D11：任务镜像保留（留痕），在途任务本机推断为「房间关闭」；这只是展示推断，不是写入
        const tm = tasksByTunnel.get(r.tunnelId)
        if (tm) { tasksByTunnel.set(r.tunnelId, { ...tm, tasks: inferClosedLocally(tm.tasks, d.now()), gone: true, stale: true }); tasksChanged(entry.spaceId) }
      },
      {
        hub: d.hub(),
        onState: (s) => {
          upd((e) => { e.state = s })
          const c = cardsByTunnel.get(r.tunnelId)
          if (c && live.get(r.tunnelId) === entry) { cardsByTunnel.set(r.tunnelId, { ...c, stale: s === 'offline' }); cardsChanged(entry.spaceId) }
          const tc = tasksByTunnel.get(r.tunnelId)
          if (tc && !tc.gone && live.get(r.tunnelId) === entry) { tasksByTunnel.set(r.tunnelId, { ...tc, stale: s === 'offline' }); tasksChanged(entry.spaceId) }
        },
        onTasks: (u) => {
          if (live.get(r.tunnelId) !== entry || entry.gone) return
          const prev = tasksByTunnel.get(r.tunnelId)
          let tasks: Task[]
          if (!prev) tasks = u.tasks
          else if (u.reset && u.rev < prev.rev) {
            // 房主 rev 回退（账本丢失 / 回滚）：整个快照取胜，不做逐 id 比较，也清掉旧终态页，
            // 否则镜像里 rev 更高的陈旧版本（含已撤回内容）会永久盖过房主当前版本
            tasks = u.tasks
          } else if (u.reset) {
            // 全量快照：已加载的更早终态页（分页读来的）不在快照里，保留，免得「加载更早的」点完又被冲掉
            // 同 id 取 rev 更大者（新者胜，同 rev 取快照）：被房主撤回内容的版本 rev 更大，不会被镜像里的旧版本盖回去
            const old = new Map(prev.tasks.map((t) => [t.id, t]))
            const ids = new Set(u.tasks.map((t) => t.id))
            tasks = [...u.tasks.map((t) => { const o = old.get(t.id); return o && o.rev > t.rev ? o : t }),
              ...prev.tasks.filter((t) => isTerminal(t.state) && !ids.has(t.id))]
          } else {
            const byId = new Map(u.tasks.map((t) => [t.id, t]))
            tasks = prev.tasks.map((t) => byId.get(t.id) ?? t)
            for (const t of u.tasks) if (!tasks.some((x) => x.id === t.id)) tasks.push(t)
          }
          // 同卡片：截断标记是粘性的，直到下一次「未截断的 reset」才清掉
          const truncated = u.reset || !prev ? u.truncated : prev.truncated || u.truncated
          tasks = capMirror(tasks)
          tasksByTunnel.set(r.tunnelId, { rev: u.rev, tasks, stale: prev?.stale ?? false, gone: false, truncated })
          // R1：内容与镜像一致的 reset（skipped>0 时约每 15 秒重放一次）不重复渲染、不产生通知；
          // 上面已先写入新 rev，所以这里 return 不会让 rev 落后
          if (prev && sameTasks(prev.tasks, tasks) && prev.truncated === truncated) return
          emitNotices(entry, prev ? prev.tasks : null, tasks)
          tasksChanged(entry.spaceId)
        },
        onCards: (u) => {
          if (live.get(r.tunnelId) !== entry) return
          const prev = cardsByTunnel.get(r.tunnelId)
          let cards: Card[]
          if (u.reset || !prev) cards = u.cards
          else {
            const rm = new Set(u.removed)
            const byId = new Map(u.cards.map((c) => [c.id, c]))
            cards = prev.cards.filter((c) => !rm.has(c.id)).map((c) => byId.get(c.id) ?? c)
            for (const c of u.cards) if (!cards.some((x) => x.id === c.id)) cards.push(c)
          }
          cardsByTunnel.set(r.tunnelId, { rev: u.rev, cards, stale: prev?.stale ?? false,
            // 截断标记是粘性的：被截断的全量快照之后到来的增量并不会补回被丢掉的卡片，直到下一次「未截断的 reset」才清掉
            truncated: u.reset || !prev ? u.truncated : prev.truncated || u.truncated })
          cardsChanged(entry.spaceId)
        }
      }
    )
    pollers.set(r.tunnelId, h)
  }

  /** 该空间的参与者条目（含已失效 gone 的；调用方自己看 gone） */
  const entryOf = (spaceId: string): JoinedEntry | undefined => [...live.values()].find((x) => x.spaceId === spaceId)

  async function cardCall(spaceId: string, payload: Record<string, unknown>): Promise<CardIpcResult> {
    const e = entryOf(spaceId)
    const rec = e && disk.find((x) => x.tunnelId === e.tunnelId)
    if (!e || !rec) return { ok: false, error: 'no-room' }
    if (e.gone) return { ok: false, error: 'closed' }
    if (e.state === 'offline') return { ok: false, error: 'offline' }
    try {
      const res = await cardRequest(rec, d.hub(), 'POST', '/room/cards', JSON.stringify(payload))
      if (res.status === 401) return { ok: false, error: 'closed' }
      if (res.status !== 200) return { ok: false, error: 'offline' } // 含 429 / 5xx：不自动重试
      const j = jsonOf(res.body)
      if (j.ok === true) {
        const c = sanitizeCard(j.card)
        // 乐观合并：作者放完立刻看见；cardsRev 之后由轮询校正
        if (c) { mergeCard(e.tunnelId, c); cardsChanged(spaceId); return { ok: true, card: c } }
        if (payload.op === 'remove' && typeof payload.id === 'string') {
          const cur = cardsByTunnel.get(e.tunnelId)
          if (cur) { cardsByTunnel.set(e.tunnelId, { ...cur, cards: cur.cards.filter((x) => x.id !== payload.id) }); cardsChanged(spaceId) }
        }
        return { ok: true }
      }
      const err = typeof j.error === 'string' && CARD_ERRORS.includes(j.error as CardError) ? (j.error as CardError) : 'offline'
      return { ok: false, error: err }
    } catch { return { ok: false, error: 'offline' } }
  }

  async function taskCall(spaceId: string, msg: Record<string, unknown>, requestedPath: '/room/tasks' | '/room/tasks/v3'): Promise<TaskIpcResult> {
    const e = entryOf(spaceId)
    const rec = e && disk.find((x) => x.tunnelId === e.tunnelId)
    if (!e || !rec) return { ok: false, error: 'no-room' }
    if (e.gone) return { ok: false, error: 'closed' }
    if (e.state === 'offline') return { ok: false, error: 'offline' }
    try {
      // Cached capability is advisory, but never change the hard requested path after a race / 404.
      if (requestedPath === '/room/tasks/v3' && (e.taskCaps ?? 1) < 3) return { ok: false, error: 'v3-unsupported' }
      const res = await taskRequest(rec, d.hub(), 'POST', requestedPath, JSON.stringify(msg))
      if (res.status === 401) return { ok: false, error: 'closed' }
      if (res.status !== 200) return { ok: false, error: 'offline' } // 含 429 / 5xx：不自动重试
      const j = jsonOf(res.body)
      if (j.ok === true) {
        const t = sanitizeTask(j.task)
        // 乐观合并：作者操作完立刻看见；tasksRev 之后由轮询校正
        if (t) { mergeTask(e, t); tasksChanged(spaceId); return { ok: true, task: t } }
        return { ok: true }
      }
      const err = typeof j.error === 'string' && TASK_ERRORS.includes(j.error as TaskError) ? (j.error as TaskError) : 'offline'
      const index = typeof j.index === 'number' && Number.isInteger(j.index) && j.index >= 0 && j.index <= 9 ? j.index : undefined
      return { ok: false, error: err, ...(index !== undefined ? { index } : {}) }
    } catch (err) { d.log('[room] 任务写入失败：' + errMsg(err)); return { ok: false, error: 'offline' } }
  }

  /** Shared execution only: ordinary and trusted entrypoints keep separate strict parsers. */
  async function executeParsedTaskOp(spaceId: unknown, a: ReturnType<typeof parseTaskOpArgs>): Promise<TaskIpcResult> {
    if (!a) return BAD_ARGS
    if ('error' in a) return entryOf(parseSpaceId(spaceId) as string) ? { ok: false, error: a.error, ...(a.index !== undefined ? { index: a.index } : {}) } : { ok: false, error: 'no-room' }
    // 原样发 parse 后的信封（msg.id 不变，断线重试靠它去重）
    return taskCall(a.spaceId, a.msg as unknown as Record<string, unknown>, a.requestedPath)
  }

  return {
    tasks(spaceId) {
      const s = parseSpaceId(spaceId)
      if (s === null) return BAD_ARGS
      const e = entryOf(s)
      if (!e) return { ok: false, error: 'no-room' }
      const c = tasksByTunnel.get(e.tunnelId)
      return {
        ok: true, rev: c?.rev ?? 0, tasks: c?.tasks ?? [], stale: e.state === 'offline' || (c?.stale ?? false),
        synced: c !== undefined, truncated: c?.truncated ?? false, gone: e.gone !== undefined
      }
    },
    async taskOp(spaceId, msg) {
      return executeParsedTaskOp(spaceId, parseTaskOpArgs(spaceId, msg))
    },

    async taskReviewAdoption(spaceId, msg) {
      return executeParsedTaskOp(spaceId, parseTaskReviewAdoptionArgs(spaceId, msg))
    },

    async taskAttempt(spaceId, ref) {
      const a = parseTaskAttemptArgs(spaceId, ref)
      if (!a) return BAD_ARGS
      const e = entryOf(a.spaceId), rec = e && disk.find((x) => x.tunnelId === e.tunnelId)
      if (!e || !rec) return { ok: false, error: 'no-room' }
      if (e.gone) return { ok: false, error: 'closed' }
      if (e.state === 'offline') return { ok: false, error: 'offline' }
      if ((e.taskCaps ?? 1) < 3) return { ok: false, error: 'v3-unsupported' }
      try {
        const qs = new URLSearchParams(a.ref).toString()
        const res = await taskRequest(rec, d.hub(), 'GET', `/room/tasks/v3/attempt?${qs}`, '')
        if (res.status === 401) return { ok: false, error: 'closed' }
        if (res.status !== 200) return { ok: false, error: 'offline' }
        const j = jsonOf(res.body)
        return j.ok === true && typeof j.known === 'boolean' ? { ok: true, known: j.known } : { ok: false, error: 'offline' }
      } catch { return { ok: false, error: 'offline' } }
    },
    async tasksPage(spaceId, before) {
      const a = parseTasksPageArgs(spaceId, before, undefined)
      if (!a) return BAD_ARGS
      const e = entryOf(a.spaceId)
      const rec = e && disk.find((x) => x.tunnelId === e.tunnelId)
      if (!e || !rec) return { ok: false, error: 'no-room' }
      if (e.gone) return { ok: false, error: 'closed' }
      if (e.state === 'offline') return { ok: false, error: 'offline' }
      try {
        const qs = `limit=${a.limit}` + (a.before ? `&before=${encodeURIComponent(`${a.before.at}:${a.before.id}`)}` : '')
        const res = await taskRequest(rec, d.hub(), 'GET', `/room/tasks/page?${qs}`, '')
        if (res.status === 401) return { ok: false, error: 'closed' }
        const pg = res.status === 200 ? parseTasksPageBody(res.body) : null
        if (!pg) return { ok: false, error: 'offline' }
        // 并入镜像（只加没有的，不动已有的最新版本）；翻页不产生通知
        if (e.gone || live.get(e.tunnelId) !== e) return { ok: false, error: 'closed' } // 在途期间失效：不改失效镜像
        const cur = tasksByTunnel.get(e.tunnelId)
        if (cur && !cur.gone) {
          // 同 id 取 rev 更大者；没有的才加
          const idx = new Map(cur.tasks.map((t, i) => [t.id, i]))
          const next = [...cur.tasks]
          for (const t of pg.tasks) {
            const i = idx.get(t.id)
            if (i === undefined) { idx.set(t.id, next.length); next.push(t) } else if (t.rev > next[i].rev) next[i] = t
          }
          tasksByTunnel.set(e.tunnelId, { ...cur, tasks: capMirror(next) })
          tasksChanged(a.spaceId)
        }
        return { ok: true, tasks: pg.tasks, more: pg.more, next: pg.next }
      } catch (err) { d.log('[room] 任务翻页失败：' + errMsg(err)); return { ok: false, error: 'offline' } }
    },

    cards(spaceId) {
      const s = parseSpaceId(spaceId)
      if (s === null) return BAD_ARGS
      const e = entryOf(s)
      if (!e || e.gone) return { ok: false, error: 'no-room' }
      const c = cardsByTunnel.get(e.tunnelId)
      return { ok: true, rev: c?.rev ?? 0, cards: c?.cards ?? [], stale: e.state === 'offline' || (c?.stale ?? false), synced: c !== undefined, truncated: c?.truncated ?? false }
    },
    async cardPublish(spaceId, input) {
      const a = parsePublishArgs(spaceId, input)
      if (!a) return BAD_ARGS
      if ('error' in a) return entryOf(parseSpaceId(spaceId) as string) ? { ok: false, error: a.error } : { ok: false, error: 'no-room' }
      return cardCall(a.spaceId, { op: 'create', card: a.input, nonce: crypto.randomUUID() })
    },
    async cardUpdate(spaceId, id, patch) {
      const a = parseUpdateArgs(spaceId, id, patch)
      if (!a) return BAD_ARGS
      if ('error' in a) return entryOf(parseSpaceId(spaceId) as string) ? { ok: false, error: a.error } : { ok: false, error: 'no-room' }
      return cardCall(a.spaceId, { op: 'update', id: a.id, patch: a.patch })
    },
    async cardRemove(spaceId, id) {
      const a = parseSpaceIdArgs(spaceId, id)
      if (!a) return BAD_ARGS
      return cardCall(a.spaceId, { op: 'remove', id: a.id })
    },

    start() {
      const l = loadJoinedChecked(d.dir())
      disk = l.rooms
      diskLoaded = l.ok
      if (!l.ok) d.log('[room] joined.json 读不出来，本次不做卡片位置对账')
      for (const r of disk) startPeer(r)
    },
    stop() {
      for (const h of pollers.values()) h.stop()
      pollers.clear()
    },
    loaded: () => diskLoaded,
    entries: () => [...live.values()],
    scopeIdentity: (spaceId) => {
      const entries = [...live.values()].filter((entry) => entry.spaceId === spaceId && !entry.gone)
      return entries.length === 1 ? scopeIncarnations.get(entries[0]) ?? null : null
    },
    joining: () => [...joining].map(([tunnelId, sas]) => ({ tunnelId, sas })),
    lastJoin: () => lastJoin,

    async join(url, myName) {
      const a = parseJoinArgs(url, myName)
      if (!a) return BAD_ARGS
      const key = parseInvite(a.url)!.tunnelId
      // v1：同一台房主电脑只能在一个房间里；已有未失效条目 / 正在加入 → 原样不动
      const cur = disk.find((x) => x.tunnelId === key)
      if (inflight.has(key) || joining.has(key) || (cur && live.get(key)?.gone === undefined)) return { ok: false, error: 'already-joined' }
      inflight.add(key)
      let r: Awaited<ReturnType<typeof join>>
      try { r = await join(a.url, a.name, { hub: d.hub() }) } finally { inflight.delete(key) }
      if (!r.ok) return { ok: false, error: r.error }
      const ticket = Symbol(key)
      joining.set(key, r.sas)
      userJoins.set(key, ticket)
      lastJoin = null
      d.broadcast('room:changed')
      const mine = (): boolean => userJoins.get(key) === ticket
      // 后台等房主批准；结果经 room:changed（+ 批准时一次 room:joined）通知
      void r.waitApproved().then(async (w) => {
        if (!mine()) {
          // 用户已退出（或又开了一次新的加入）：这次的结果作废；被批准了就尽力告诉房主我走了，不落盘、不发事件
          if ('token' in w) await notifyLeave(w, d.hub()).catch(() => {})
          return
        }
        joining.delete(key)
        userJoins.delete(key)
        if ('token' in w) {
          // 新加入不带空间；替换的是已失效的旧条目时沿用它的空间绑定
          const { spaceId: _drop, ...fresh } = w
          const prev = disk.find((x) => x.tunnelId === key)
          const rec: JoinedRoom = prev?.spaceId ? { ...fresh, spaceId: prev.spaceId } : fresh
          disk = addJoined(disk, rec)
          persist()
          startPeer(rec)
          lastJoin = { at: d.now(), result: 'approved' }
          d.broadcast('room:joined', { tunnelId: key, hostName: rec.hostName })
        } else {
          lastJoin = { at: d.now(), result: 'rejected' in w ? 'rejected' : 'timeout' }
        }
        d.broadcast('room:changed')
      }).catch(() => {
        if (!mine()) return
        joining.delete(key)
        userJoins.delete(key)
        lastJoin = { at: d.now(), result: 'timeout' }
        d.broadcast('room:changed')
      })
      return { ok: true, sas: r.sas, tunnelId: key }
    },

    bindSpace(tunnelId, spaceId) {
      const a = parseBindArgs(tunnelId, spaceId)
      if (!a) return BAD_ARGS
      const rec = disk.find((x) => x.tunnelId === a.tunnelId)
      if (!rec) return { ok: false, error: 'no-room' }
      disk = disk.map((x) => (x === rec ? { ...x, spaceId: a.spaceId } : x))
      persist()
      const e = live.get(a.tunnelId)
      if (e) e.spaceId = a.spaceId
      d.broadcast('room:changed')
      return { ok: true }
    },

    async leave(tunnelId) {
      const key = parseIdArg(tunnelId)
      if (key === null) return BAD_ARGS
      const rec = disk.find((x) => x.tunnelId === key)
      // 还在等批准的那次加入一并作废：之后批准了也不落盘、不发 room:joined
      joining.delete(key)
      userJoins.delete(key)
      pollers.get(key)?.stop()
      pollers.delete(key)
      const sid = live.get(key)?.spaceId
      live.delete(key)
      if (cardsByTunnel.delete(key)) cardsChanged(sid)
      if (tasksByTunnel.delete(key)) tasksChanged(sid)
      // Revoke observers before awaiting the remote best-effort leave notification.
      d.broadcast('room:changed')
      if (rec) {
        await notifyLeave(rec, d.hub())
        disk = removeJoined(disk, key)
        persist()
      }
      return { ok: true }
    }
  }
}
