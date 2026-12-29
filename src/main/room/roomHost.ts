// 房主侧多房间状态（按空间）+ 房主 IPC 的业务逻辑。不 import electron：依赖全部注入，node --test 直接测。
// index.ts 在模块作用域里**只建一次**（createRoomHost），RoomHooks 对象也只有一份——
// 路由的全局加入限流按 hooks 对象记账，每个请求新建 hooks 会让限流永远不生效（Task 3 评审抓到的 P0 老 bug）。
//
// 状态：rooms = spaceId → RoomState（内存全量，含已关闭的；关闭的房间文件已删，留在内存里直到重启，
// 好让参与者最后一次轮询拿到 401）；unreadable = 盘上有 <spaceId>.json 但读不出来的空间（绝不覆盖，create 报 store-unreadable）。
// 首次用到时扫一遍 room/ 目录惰性加载。
import crypto from 'node:crypto'

import { HOST_AUTHOR_ID, type Card, type CardIpcResult } from '../../shared/roomCards.ts'
import { inviteUrl } from '../../shared/roomProtocol.ts'
import type { RoomErrorCode } from '../../shared/roomStatus.ts'
import {
  PENDING_TTL_MS, addInvite, approveJoin, closeRoom, emptyRoom, rejectJoin, revokePeer, setRole, type RoomState
} from './roomCore.ts'
import { createCard, emptyCards, removeCard, updateCard, type Actor, type CardResult, type CardsState } from './cardsCore.ts'
import { loadCards, removeCardsFile, saveCards } from './cardsStore.ts'
import { HOST_TASK_ID, TASK_CAPS, type Task, type TaskIpcResult, type TaskNoticeEvent, type TasksPageResult, type TasksSnapshotResult } from '../../shared/roomTasks.ts'
import { diffTaskNotices } from './taskNotify.ts'
import { closeForMember, emptyTasks, lookupTaskAttempt, terminalPage, type TasksState } from './tasksCore.ts'
import { runTaskMsg } from './tasksOps.ts'
import { appendTasks, compactTasks, loadTasks, quarantineTasksFiles, readArchive, readArchiveWithBad, removeTasksFiles } from './tasksStore.ts'
import { handleRoom, type RoomHooks, type RoomReq, type RoomRes } from './roomRoutes.ts'
import { listRoomSpaceIds, loadRoom, quarantineRoomFile, removeRoomFile, saveRoom } from './roomStore.ts'
import {
  BAD_ARGS, parseApproveArgs, parseCreateArgs, parsePublishArgs, parseSetRoleArgs, parseSpaceId, parseSpaceIdArgs, parseTaskOpArgs, parseTaskReviewAdoptionArgs, parseTasksPageArgs, parseTaskAttemptArgs, type TaskAttemptResult,
  parseUpdateArgs, uniqueInvite
} from './roomIpc.ts'

export interface JoinRequestInfo { spaceId: string; spaceName: string; reqId: string; name: string; sas: string; at: number }

export interface RoomHostDeps {
  dir(): string
  /** 每次进程启动新生成 */
  epoch: string
  now(): number
  hostNick?(): string | null
  tunnelId(): string
  pin(): string
  /** 手机功能与隧道开关都开着（不自动开） */
  tunnelEnabled(): boolean
  tunnelOnline(): boolean
  broadcast(channel: string, payload?: unknown): void
  /** room:joinRequest 广播之后调（系统通知） */
  onJoinRequest(r: JoinRequestInfo): void
  /** 房主自己被通知（被派活 / 有人评论 / 交付了 / 被退回）：room:taskNotice 广播之后调（系统通知；窗口在前台时由 teamNotify 自己跳过） */
  onTaskNotice?(n: TaskNoticeEvent & { spaceName: string }): void
  log(m: string): void
  /** 只给测试：固定随机源 */
  randomSecret?: () => string
  randomId?: () => string
  randomToken?: () => string
}

export type IpcRes = { ok: true; url?: string } | { ok: false; error: RoomErrorCode }

export interface RoomHost {
  /** /room/* 路由入口（phone/server.ts 经 hooks.room 调） */
  handle(req: RoomReq): Promise<RoomRes>
  /** 所有房主房间（只读快照，Task 9 也从这里读） */
  rooms(): RoomState[]
  /** 盘上有房间文件但暂时读不出来的空间（位置对账要当作仍存活，别误删） */
  unreadableSpaceIds(): string[]
  create(spaceId: unknown, name: unknown): IpcRes
  invite(spaceId: unknown): IpcRes
  approve(spaceId: unknown, reqId: unknown, role: unknown): IpcRes
  reject(spaceId: unknown, reqId: unknown): IpcRes
  revoke(spaceId: unknown, peerId: unknown): IpcRes
  setRole(spaceId: unknown, peerId: unknown, role: unknown): IpcRes
  close(spaceId: unknown): IpcRes
  /** 房主看自己房间的卡片全量 */
  cards(spaceId: unknown): { ok: true; rev: number; cards: Card[]; stale: boolean; synced: true; truncated: false } | { ok: false; error: 'bad-args' | 'no-room' }
  cardPublish(spaceId: unknown, input: unknown): CardIpcResult
  cardUpdate(spaceId: unknown, id: unknown, patch: unknown): CardIpcResult
  cardRemove(spaceId: unknown, id: unknown): CardIpcResult
  /** 房主看自己房间的任务（全文；账本读不出来时 stale=true，渲染层据此只读） */
  tasks(spaceId: unknown): TasksSnapshotResult
  /** Main only, no preload / general IPC entry. */
  taskReviewAdoption(spaceId: unknown, msg: unknown): TaskIpcResult
  taskOp(spaceId: unknown, msg: unknown): TaskIpcResult
  taskAttempt(spaceId: unknown, ref: unknown): TaskAttemptResult
  tasksPage(spaceId: unknown, before: unknown): TasksPageResult
  /** 导出工作记录用：内存里的 + archive 里的全部任务（房主看全文）。archive 读失败 → store-error，宁可不导出也不导出残缺的 */
  tasksAll(spaceId: unknown): { ok: true; roomName: string; tasks: Task[]; skipped: number } | { ok: false; error: 'bad-args' | 'no-room' | 'store-error' }
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : 'unknown')

export function createRoomHost(d: RoomHostDeps): RoomHost {
  const rooms = new Map<string, RoomState>()
  const unreadable = new Set<string>()
  const cards = new Map<string, CardsState>()
  const cardsUnreadable = new Set<string>()
  const tasksMap = new Map<string, TasksState>()
  const tasksUnreadable = new Set<string>()
  /** 启动读主账本时跳过的坏行数（轮转会把坏行从盘面抹掉，所以单独记；导出据此提示） */
  const tasksBad = new Map<string, number>()
  let scanned = false
  const randomSecret = d.randomSecret ?? (() => crypto.randomBytes(24).toString('base64url'))
  const randomId = d.randomId ?? (() => crypto.randomUUID())
  const randomToken = d.randomToken ?? (() => crypto.randomBytes(32).toString('base64url'))

  function ensure(): void {
    if (scanned) return
    scanned = true
    for (const id of listRoomSpaceIds(d.dir())) {
      const r = loadRoom(d.dir(), id, d.epoch)
      if (r) rooms.set(id, r)
      else { unreadable.add(id); d.log(`[room] ${id}.json 存在但读不出来，该空间暂不可建新房`) }
      const c = loadCards(d.dir(), id)
      if (c === 'unreadable') { cardsUnreadable.add(id); d.log(`[room] ${id}.cards.json 存在但读不出来，该空间卡片暂不可写`) }
      else if (c) cards.set(id, c)
      const tl = loadTasks(d.dir(), id)
      if (tl === 'unreadable') { tasksUnreadable.add(id); d.log(`[room] ${id}.tasks.jsonl 存在但读不出来，该空间任务暂不可写`) }
      else if (tl) {
        tasksMap.set(id, { ...emptyTasks(), rev: tl.rev, tasks: tl.tasks })
        if (tl.bad > 0) tasksBad.set(id, tl.bad)
        if (tl.bad > 0) d.log(`[room] ${id}.tasks.jsonl 有 ${tl.bad} 行坏行，已跳过`)
        compactNow(id)
      }
    }
  }

  /** 超过 5 MB 才真轮转（先 stat，便宜）：已归档的任务从内存丢掉，仍可经分页读到。
   *  读不出来 / 抛错 = 按只读处理（绝不在不确定的盘面上继续写，也不覆盖），只记日志 */
  function compactNow(spaceId: string): void {
    try {
      const r = compactTasks(d.dir(), spaceId, d.now())
      if (r === 'unreadable') { tasksUnreadable.add(spaceId); d.log(`[room] ${spaceId}.tasks.jsonl 轮转时读不出来，该空间任务转为只读`); return }
      if (r && r.rotated) {
        const cur = tasksMap.get(spaceId)
        if (cur) tasksMap.set(spaceId, { ...cur, tasks: r.tasks })
      }
    } catch (e) { tasksUnreadable.add(spaceId); d.log('[room] 任务账本轮转失败，该空间任务转为只读：' + errMsg(e)) }
  }

  /** 清掉该空间的任务账本（含 archive / .bad-* / .tmp）。以盘面为准而不是内存里的只读标记：
   *  账本其实读得出来 => 直接删（不留含说明原文的 .bad-*）；真读不出来 => 挪到一边留着人工救。失败抛出，由调用方 fail-closed */
  function clearTaskFiles(spaceId: string): void {
    let r: ReturnType<typeof loadTasks> = 'unreadable'
    try { r = loadTasks(d.dir(), spaceId) } catch { /* 读都读不了 = 当读不出来 */ }
    if (r === 'unreadable') quarantineTasksFiles(d.dir(), spaceId, d.now())
    else removeTasksFiles(d.dir(), spaceId)
    tasksMap.delete(spaceId); tasksUnreadable.delete(spaceId); tasksBad.delete(spaceId)
  }

  /** 先落盘再前进内存（任务是留痕，内存不能比盘面新）。changed 为空 = 只刷新内存里的去重表。返回 false = 落盘失败 */
  function commitTasksState(spaceId: string, next: TasksState, changed: readonly Task[]): boolean {
    const prev = tasksMap.get(spaceId) ?? emptyTasks()
    if (changed.length > 0) {
      try { appendTasks(d.dir(), spaceId, next.rev, changed) } catch (e) { d.log('[room] 任务落盘失败：' + errMsg(e)); return false }
    }
    tasksMap.set(spaceId, next)
    if (changed.length > 0) {
      emitTaskNotices(spaceId, prev, next)
      compactNow(spaceId)
    }
    return true
  }

  /** 房主自己的通知：对「我看到的任务」做 diff（无基线不通知）。负载只有标题 / 动作 / 对方名字，绝无说明原文 */
  function emitTaskNotices(spaceId: string, prev: TasksState, next: TasksState): void {
    const spaceName = rooms.get(spaceId)?.name ?? ''
    for (const n of diffTaskNotices(prev.tasks, next.tasks, HOST_TASK_ID)) {
      d.broadcast('room:taskNotice', { spaceId, ...n })
      try { d.onTaskNotice?.({ spaceId, ...n, spaceName }) } catch (e) { d.log('[room] 任务通知失败：' + errMsg(e)) }
    }
  }

  /** 成员离开（D10）：其作为派活人 / 接活人的在途任务关闭。账本只读或落盘失败 → 日志，任务保持原状（派活人 / 房主仍可取消）。
   *  房主自己(HOST_TASK_ID)不会"离开"，防御性拒绝 */
  function memberLeft(spaceId: string, memberId: string): void {
    if (memberId === HOST_TASK_ID) return
    if (tasksUnreadable.has(spaceId)) { d.log(`[room] ${spaceId} 任务账本只读，成员离开未能关闭其在途任务`); return }
    const cur = tasksMap.get(spaceId)
    if (!cur) return
    const r = closeForMember(cur, memberId, d.now())
    if (r.changed.length === 0) return
    if (commitTasksState(spaceId, r.state, r.changed)) d.broadcast('room:tasksChanged', { spaceId })
    else d.log(`[room] ${spaceId} 成员离开：任务关闭落盘失败，任务保持原状`)
  }

  function tasksPageOf(spaceId: string, before: { at: number; id: string } | null, limit: number): ReturnType<typeof terminalPage> {
    const mem = (tasksMap.get(spaceId) ?? emptyTasks()).tasks
    let archived: Task[] = []
    try { archived = readArchive(d.dir(), spaceId) } catch (e) { d.log('[room] 读任务 archive 失败：' + errMsg(e)) }
    const ids = new Set(mem.map((t) => t.id))
    return terminalPage([...mem, ...archived.filter((t) => !ids.has(t.id))], before, limit)
  }

  /** 内存永远存全量；落盘失败只记日志，不能让请求失败 */
  function setRoomState(spaceId: string, s: RoomState, opts?: { persist?: boolean }): void {
    rooms.set(spaceId, s)
    if (opts?.persist === false) return
    try { saveRoom(d.dir(), s) } catch (e) { d.log('[room] 落盘失败：' + errMsg(e)) }
  }

  /** 内存永远存全量；落盘失败只记日志 */
  function setCardsState(spaceId: string, s: CardsState): void {
    cards.set(spaceId, s)
    try { saveCards(d.dir(), spaceId, s) } catch (e) { d.log('[room] 卡片落盘失败：' + errMsg(e)) }
  }

  function notify(kind: 'join-request' | 'peer-joined' | 'peer-left' | 'cards-changed' | 'tasks-changed', spaceId: string): void {
    if (kind === 'cards-changed') { d.broadcast('room:cardsChanged', { spaceId }); return }
    if (kind === 'tasks-changed') { d.broadcast('room:tasksChanged', { spaceId }); return }
    d.broadcast('room:changed')
    if (kind !== 'join-request') return
    const room = rooms.get(spaceId)
    if (!room) return
    const now = d.now()
    const p = room.pending.filter((x) => x.state === 'waiting' && now - x.at <= PENDING_TTL_MS).sort((a, b) => b.at - a.at)[0]
    if (!p) return
    // 只给刷新圆点 / 胶囊 / 面板行用的字段；绝无 claim / 邀请 / 令牌
    d.broadcast('room:joinRequest', { spaceId, reqId: p.reqId, name: p.name, sas: p.sas, at: p.at })
    try { d.onJoinRequest({ spaceId, spaceName: room.name, reqId: p.reqId, name: p.name, sas: p.sas, at: p.at }) } catch (e) { d.log('[room] 通知失败：' + errMsg(e)) }
  }

  // **只建一次**：路由的全局限流按这个对象记账
  const hooks: RoomHooks = {
    hostNick: () => d.hostNick?.() ?? null,
    rooms: () => { ensure(); return [...rooms.values()] },
    setRoom: setRoomState,
    tunnelId: () => d.tunnelId(),
    pin: () => d.pin(),
    notify,
    now: () => d.now(),
    cards: (id) => cards.get(id) ?? emptyCards(),
    setCards: setCardsState,
    cardsReadonly: (id) => cardsUnreadable.has(id),
    tasks: (id) => tasksMap.get(id) ?? emptyTasks(),
    tasksReadonly: (id) => tasksUnreadable.has(id),
    commitTasks: commitTasksState,
    tasksPage: tasksPageOf,
    memberLeft
  }

  /** 已加载的、该空间的房间；没有返回 null（不产生任何副作用） */
  const roomOf = (spaceId: string): RoomState | null => { ensure(); return rooms.get(spaceId) ?? null }

  /** 房主自己的卡片写入：校验空间 / 房间 / 可写，再交给同一套 cardsCore；actor 恒为房主 */
  function hostCardOp(spaceId: string, run: (cur: CardsState, actor: Actor, closed: boolean) => CardResult): CardIpcResult {
    const room = roomOf(spaceId)
    if (!room) return { ok: false, error: 'no-room' }
    if (room.closed) return { ok: false, error: 'closed' }
    if (cardsUnreadable.has(spaceId)) return { ok: false, error: 'store-error' }
    const cur = cards.get(spaceId) ?? emptyCards()
    const res = run(cur, { id: HOST_AUTHOR_ID, name: room.name, role: 'host' }, room.closed)
    if (!res.ok) return { ok: false, error: res.error }
    if (res.state !== cur) setCardsState(spaceId, res.state)
    if (res.state.rev !== cur.rev) d.broadcast('room:cardsChanged', { spaceId }) // rev 没前进 = 没真改
    return res.card ? { ok: true, card: res.card } : { ok: true }
  }

  /** Shared execution only: ordinary and trusted entrypoints keep separate strict parsers. */
  function executeParsedTaskOp(spaceId: unknown, a: ReturnType<typeof parseTaskOpArgs>): TaskIpcResult {
    if (!a) return BAD_ARGS
    const sid = parseSpaceId(spaceId) as string
    const room = roomOf(sid)
    if (!room) return { ok: false, error: 'no-room' }
    if ('error' in a) return { ok: false, error: a.error, ...(a.index !== undefined ? { index: a.index } : {}) }
    if (a.requiresV3 && TASK_CAPS < 3) return { ok: false, error: 'v3-unsupported' }
    if (room.closed) return { ok: false, error: 'closed' }
    const res = runTaskMsg(hooks, room, { id: HOST_TASK_ID, name: room.name, role: 'host' }, a.msg, d.now(), randomId)
    if (!res.ok) return res
    if (res.changed) d.broadcast('room:tasksChanged', { spaceId: sid })
    return res.task ? { ok: true, task: res.task } : { ok: true }
  }

  return {
    handle: (req) => handleRoom(hooks, req),
    unreadableSpaceIds: () => { ensure(); return [...unreadable] },
    rooms: () => { ensure(); return [...rooms.values()] },

    create(spaceId, name) {
      const a = parseCreateArgs(spaceId, name)
      if (!a) return BAD_ARGS
      // 隧道只决定「别人连不连得上」，不决定房间存不存在：隧道关着也照样建房落盘（状态里 tunnelOnline=false，面板提示「去设置」）；
      // tunnel-off 只在 invite 时返回，免得生成连不上的邀请链接
      ensure()
      if (unreadable.has(a.spaceId)) return { ok: false, error: 'store-unreadable' }
      const cur = rooms.get(a.spaceId)
      if (cur && !cur.closed) return { ok: false, error: 'exists' }
      // 旧房间的任务账本（关房中途失败 / 崩在删房间文件之后留下的孤儿）绝不能被新房间沿用：先清；清不掉 => store-error（fail-closed）
      try { clearTaskFiles(a.spaceId) } catch (e) {
        // 目录本身不存在 / 不是目录 = 没有旧账本可清（落盘照旧只记日志，不让建房失败）
        const code = (e as NodeJS.ErrnoException).code
        if (code !== 'ENOENT' && code !== 'ENOTDIR') {
          tasksUnreadable.add(a.spaceId)
          d.log('[room] 建房前清理旧任务账本失败：' + errMsg(e))
          return { ok: false, error: 'store-error' }
        }
      }
      setRoomState(a.spaceId, emptyRoom(a.spaceId, randomId(), a.name, d.now(), d.epoch))
      d.broadcast('room:changed')
      return { ok: true }
    },

    invite(spaceId) {
      const s = parseSpaceId(spaceId)
      if (s === null) return BAD_ARGS
      if (!d.tunnelEnabled()) return { ok: false, error: 'tunnel-off' }
      const room = roomOf(s)
      if (!room || room.closed) return { ok: false, error: 'no-room' }
      const inv = uniqueInvite([...rooms.values()], randomSecret)
      if (!inv) return { ok: false, error: 'store-error' }
      setRoomState(s, addInvite(room, inv.id, inv.secret, d.now()))
      return { ok: true, url: inviteUrl({ tunnelId: d.tunnelId(), pin: d.pin(), secret: inv.secret }) }
    },

    approve(spaceId, reqId, role) {
      const a = parseApproveArgs(spaceId, reqId, role)
      if (!a) return BAD_ARGS
      const room = roomOf(a.spaceId)
      if (!room) return { ok: false, error: 'no-room' }
      const r = approveJoin(room, a.reqId, a.role, d.now(), { peerId: randomId(), token: randomToken() })
      if (!r.ok) return { ok: false, error: r.reason }
      setRoomState(a.spaceId, r.state)
      d.broadcast('room:changed')
      return { ok: true }
    },

    reject(spaceId, reqId) {
      const a = parseSpaceIdArgs(spaceId, reqId)
      if (!a) return BAD_ARGS
      const room = roomOf(a.spaceId)
      if (!room) return { ok: false, error: 'no-room' }
      setRoomState(a.spaceId, rejectJoin(room, a.id), { persist: false })
      d.broadcast('room:changed')
      return { ok: true }
    },

    revoke(spaceId, peerId) {
      const a = parseSpaceIdArgs(spaceId, peerId)
      if (!a) return BAD_ARGS
      const room = roomOf(a.spaceId)
      if (!room) return { ok: false, error: 'no-room' }
      // 已关闭房间的文件已删：再落盘会让它复活
      if (room.closed) return { ok: false, error: 'closed' }
      setRoomState(a.spaceId, revokePeer(room, a.id, d.now()))
      memberLeft(a.spaceId, a.id) // D10：房主移出的路径；主动退出的路径在 roomRoutes /room/leave
      d.broadcast('room:changed')
      return { ok: true }
    },

    setRole(spaceId, peerId, role) {
      const a = parseSetRoleArgs(spaceId, peerId, role)
      if (!a) return BAD_ARGS
      const room = roomOf(a.spaceId)
      if (!room) return { ok: false, error: 'no-room' }
      if (room.closed) return { ok: false, error: 'closed' }
      const peer = room.peers.find((p) => p.id === a.peerId && !p.revoked)
      if (!peer) return { ok: false, error: 'stale' }
      // 角色没变：不追加事件、不落盘、不广播（roomCore.setRole 本身不去重）
      if (peer.role === a.role) return { ok: true }
      const r = setRole(room, a.peerId, a.role, d.now())
      if (!r.ok) return { ok: false, error: 'stale' }
      setRoomState(a.spaceId, r.state)
      d.broadcast('room:changed')
      return { ok: true }
    },

    close(spaceId) {
      const s = parseSpaceId(spaceId)
      if (s === null) return BAD_ARGS
      ensure()
      if (unreadable.has(s)) {
        try { clearTaskFiles(s) } catch (e) {
          tasksUnreadable.add(s); d.log('[room] 处理任务账本失败：' + errMsg(e)); return { ok: false, error: 'store-error' }
        }
        // 读不出的房间没法正常关：文件挪到一边（不删，留着人工救），之后这个空间可以删 / 重新建房
        try { quarantineRoomFile(d.dir(), s, d.now()) } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') { d.log('[room] 挪走坏房间文件失败：' + errMsg(e)); return { ok: false, error: 'store-error' } }
        }
        unreadable.delete(s)
        d.broadcast('room:changed')
        return { ok: true }
      }
      const room = roomOf(s)
      if (!room) return { ok: false, error: 'no-room' }
      // 先把「已关闭」落盘并广播一次，再删文件；内存里留着关闭态直到重启（参与者轮询拿 401 → 已失效）
      if (!room.closed) {
        setRoomState(s, closeRoom(room, d.now()))
        d.broadcast('room:changed')
      }
      // 任务账本随房间删除，且必须先于删房间文件：中途失败时房间 json 仍是 closed，下次 close 会重试，账本不会成孤儿。
      // 失败 => 保持只读（fail-closed）并报 store-error。「导出工作记录」必须在这之前完成（第 4 份）
      try { clearTaskFiles(s) } catch (e) {
        tasksUnreadable.add(s)
        d.log('[room] 处理任务账本失败：' + errMsg(e))
        return { ok: false, error: 'store-error' }
      }
      try { removeRoomFile(d.dir(), s) } catch (e) { d.log('[room] 删房间文件失败：' + errMsg(e)) }
      try { removeCardsFile(d.dir(), s) } catch (e) { d.log('[room] 删卡片文件失败：' + errMsg(e)) }
      cards.delete(s)
      return { ok: true }
    },

    cards(spaceId) {
      const s = parseSpaceId(spaceId)
      if (s === null) return BAD_ARGS
      if (!roomOf(s)) return { ok: false, error: 'no-room' }
      const st = cards.get(s) ?? emptyCards()
      // 卡片文件读不出来时空列表不是真相：报 stale，渲染层据此不清位置（也不让人在上面写）
      return { ok: true, rev: st.rev, cards: st.cards, stale: cardsUnreadable.has(s), synced: true, truncated: false }
    },

    cardPublish(spaceId, input) {
      const a = parsePublishArgs(spaceId, input)
      if (!a) return BAD_ARGS
      if ('error' in a) {
        // 输入不合法也要先区分「房间不存在」：bad-args > no-room > 输入错误
        return roomOf(parseSpaceId(spaceId) as string) ? { ok: false, error: a.error } : { ok: false, error: 'no-room' }
      }
      return hostCardOp(a.spaceId, (cur, actor, closed) => createCard(cur, actor, a.input, d.now(), { id: randomId() }, closed))
    },

    cardUpdate(spaceId, id, patch) {
      const a = parseUpdateArgs(spaceId, id, patch)
      if (!a) return BAD_ARGS
      if ('error' in a) {
        return roomOf(parseSpaceId(spaceId) as string) ? { ok: false, error: a.error } : { ok: false, error: 'no-room' }
      }
      return hostCardOp(a.spaceId, (cur, actor, closed) => updateCard(cur, actor, a.id, a.patch, d.now(), closed))
    },

    cardRemove(spaceId, id) {
      const a = parseSpaceIdArgs(spaceId, id)
      if (!a) return BAD_ARGS
      return hostCardOp(a.spaceId, (cur, actor, closed) => removeCard(cur, actor, a.id, d.now(), closed))
    },

    tasks(spaceId) {
      const s = parseSpaceId(spaceId)
      if (s === null) return BAD_ARGS
      if (!roomOf(s)) return { ok: false, error: 'no-room' }
      const st = tasksMap.get(s) ?? emptyTasks()
      // 账本读不出来时空列表不是真相：stale=true，渲染层据此只读
      return { ok: true, rev: st.rev, tasks: st.tasks, stale: tasksUnreadable.has(s), synced: true, truncated: false, gone: false }
    },

    taskOp(spaceId, msg) {
      return executeParsedTaskOp(spaceId, parseTaskOpArgs(spaceId, msg))
    },

    taskReviewAdoption(spaceId, msg) {
      return executeParsedTaskOp(spaceId, parseTaskReviewAdoptionArgs(spaceId, msg))
    },

    taskAttempt(spaceId, ref) {
      const a = parseTaskAttemptArgs(spaceId, ref)
      if (!a) return BAD_ARGS
      const room = roomOf(a.spaceId)
      if (!room) return { ok: false, error: 'no-room' }
      if (room.closed) return { ok: false, error: 'closed' }
      if (TASK_CAPS < 3) return { ok: false, error: 'v3-unsupported' }
      return { ok: true, known: lookupTaskAttempt(tasksMap.get(a.spaceId) ?? emptyTasks(), HOST_TASK_ID, a.ref, d.now()) }
    },

    tasksPage(spaceId, before) {
      const a = parseTasksPageArgs(spaceId, before, undefined)
      if (!a) return BAD_ARGS
      if (!roomOf(a.spaceId)) return { ok: false, error: 'no-room' }
      if (tasksUnreadable.has(a.spaceId)) return { ok: false, error: 'store-error' }
      const pg = tasksPageOf(a.spaceId, a.before, a.limit)
      return { ok: true, tasks: pg.tasks, more: pg.more, next: pg.next }
    },

    tasksAll(spaceId) {
      const s = parseSpaceId(spaceId)
      if (s === null) return BAD_ARGS
      const room = roomOf(s)
      if (!room) return { ok: false, error: 'no-room' }
      if (tasksUnreadable.has(s)) return { ok: false, error: 'store-error' }
      const mem = (tasksMap.get(s) ?? emptyTasks()).tasks
      let archived: { tasks: Task[]; bad: number }
      try { archived = readArchiveWithBad(d.dir(), s) } catch (e) { d.log('[room] 读任务 archive 失败：' + errMsg(e)); return { ok: false, error: 'store-error' } }
      const ids = new Set(mem.map((t) => t.id))
      return { ok: true, roomName: room.name, tasks: [...mem, ...archived.tasks.filter((t) => !ids.has(t.id))], skipped: (tasksBad.get(s) ?? 0) + archived.bad }
    }
  }
}
