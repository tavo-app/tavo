// 房主侧任务状态机（纯函数）：派活 / 开始 / 交付 / 验收 / 退回 / 取消 / 评论 / 撤回。房间任务权限的核心，所以：
// - 不依赖 electron / fs / 时钟 / 随机（now 与新任务 id 全由调用方传入）；
// - 每个函数不改入参，返回新 state；
// - 身份（TaskActor）由调用方按令牌决定，**绝不信任载荷里的作者字段**（TaskMsg 类型里本来就没有 from）。
// 权限判断统一走 shared/roomTasks.ts 的 taskPerms / denyReason，和界面同源，避免「界面能点、房主拒绝」。
import {
  HOST_TASK_ID, SYSTEM_TASK_ID, TASK_LIMITS, alive, canConfirmEntry, cleanQuote, canEditEntry, canUnconfirmEntry, cpSlice, fnv1a32, needOf, taskNameOf, taskRemoteName,
  canWithdrawEntry, denyReason, isTerminal, taskPerms,
  type CloseReason, type Task, type TaskAnchor, type TaskEntry, type TaskError, type TaskMsg, type TaskMsgType, type TaskRef, type WireAnchor
} from '../../shared/roomTasks.ts'
import { currentReviewIdentity } from '../../shared/roomTasksV3.ts'
import { cpLen } from '../../shared/roomCards.ts'
import type { RoomState } from './roomCore.ts'

export interface TasksState {
  rev: number
  tasks: Task[]
  /** 去重表（不落盘）：key = `${actor.id}:${msg.id}` */
  seen: Array<{ key: string; at: number; task: string; type?: string; target?: string }>
}
export interface TaskActor { id: string; name: string; role: 'host' | 'collab' | 'viewer' }
export interface RosterMember { id: string; name: string; role: 'host' | 'collab' | 'viewer' }
export interface TaskCtx {
  /** 当前房间成员（含房主）及其角色；派活时据此校验接活人，并快照显示名（D78） */
  roster: readonly RosterMember[]
  mintId: () => string
  closed: boolean
}
export type TaskResult = { ok: true; state: TasksState; task?: Task } | { ok: false; error: TaskError; index?: number }

export const emptyTasks = (): TasksState => ({ rev: 0, tasks: [], seen: [] })
const fail = (error: TaskError, index?: number): TaskResult => ({ ok: false, error, ...(index === undefined ? {} : { index }) })
/** 去重表体积上限（窗口内本就受每人限速约束，这里再兜底，防内存无限涨） */
const SEEN_MAX = 2000
const ACTIVE = (t: Task): boolean => !isTerminal(t.state)

export const activeCountFor = (s: TasksState, assignee: string): number => s.tasks.filter((t) => ACTIVE(t) && t.assignee === assignee).length

const entryOf = (t: Task, kind: TaskEntry['kind'], actor: { id: string; name: string }, now: number, extra: Partial<TaskEntry> = {}): TaskEntry =>
  ({ id: String(t.entries.length + 1), kind, by: actor.id, byName: taskNameOf(actor.name), at: now, ...extra })

/** 写回一条任务：房间 rev +1，任务 rev / updatedAt 跟上。不存在则追加 */
function commit(s: TasksState, t: Task, now: number, seen: TasksState['seen']): TaskResult {
  const rev = s.rev + 1
  const nt: Task = { ...t, rev, updatedAt: now }
  const exists = s.tasks.some((x) => x.id === t.id)
  return { ok: true, state: { rev, seen, tasks: exists ? s.tasks.map((x) => (x.id === t.id ? nt : x)) : [...s.tasks, nt] }, task: nt }
}

const withoutGit = <T extends { git?: unknown }>(v: T): Omit<T, 'git'> => { const { git: _git, ...rest } = v; return rest }
const withoutProject = (t: Task): Omit<Task, 'project'> => { const { project: _project, ...rest } = t; return rest }

function dropRedactedRefsAndGit(e: TaskEntry): TaskEntry {
  const { refs: _refs, git: _git, ...rest } = e
  return rest
}

/** 撤回 / redact 评论：锚点与确认随正文一起清（C7） */
function dropCommentExtras(e: TaskEntry): TaskEntry {
  const { anchor: _a, confirm: _c, ...rest } = e
  return rest
}
/** 被锚的字段被房主撤回：锚在其上的文字锚清 quote、标 gone（D13，D-U3 保留引文的唯一例外）。确认集合不动 */
function goneTextAnchors(entries: TaskEntry[], hit: (a: Extract<TaskAnchor, { kind: 'text' }>) => boolean): TaskEntry[] {
  return entries.map((x) => (x.kind === 'comment' && x.anchor?.kind === 'text' && !x.anchor.gone && hit(x.anchor)
    ? { ...x, anchor: { ...x.anchor, start: 0, end: 0, hash: HIDDEN_HASH, quote: '', gone: true as const } }
    : x))
}
/** 同上，对指向被清空的引用（brief-ref / delivery-ref）的条目锚：不留悬空引用，标 gone */
function goneRefAnchors(entries: TaskEntry[], hit: (a: Extract<TaskAnchor, { kind: 'item'; target: 'brief-ref' | 'delivery-ref' }>) => boolean): TaskEntry[] {
  return entries.map((x) => {
    const a = x.kind === 'comment' ? x.anchor : undefined
    return a && a.kind === 'item' && a.target !== 'entry' && !a.gone && hit(a) ? { ...x, anchor: { ...a, gone: true as const } } : x
  })
}
/** 某一轮交付的文本与引用：当前轮取 delivery，旧轮取时间线里的 deliver 条目。null = 没有这一轮；redacted = 已被房主撤回 */
function deliveryOfRound(t: Task, round: number): { text: string; refs: TaskRef[]; redacted: boolean } | null {
  if (t.delivery && t.delivery.round === round) return { text: t.delivery.summary, refs: t.delivery.refs, redacted: t.delivery.redacted === true }
  const e = [...t.entries].reverse().find((x) => x.kind === 'deliver' && x.round === round)
  return e ? { text: e.text ?? '', refs: e.refs ?? [], redacted: e.redacted === true } : null
}
const canSeeBrief = (t: Task, actor: TaskActor): boolean => actor.role === 'host' || actor.id === t.assigner || actor.id === t.assignee
/** 按任务实际内容校验线上锚点并补出存储形状（quote 由房主截取，不信客户端）。whole → undefined（不存 = 整体） */
function resolveAnchor(t: Task, actor: TaskActor, w: WireAnchor): { ok: true; anchor?: TaskAnchor } | { ok: false; error: TaskError } {
  const bad = { ok: false as const, error: 'bad-anchor' as const }
  if (w.kind === 'whole') return { ok: true }
  if (w.kind === 'item') {
    if (w.target === 'entry') {
      const e = t.entries.find((x) => x.id === w.entry)
      if (!e || e.kind === 'auto-close' || e.withdrawn || e.redacted) return bad
      return { ok: true, anchor: { kind: 'item', target: 'entry', entry: e.id } }
    }
    if (w.target === 'brief-ref') {
      if (!canSeeBrief(t, actor) || t.briefRedacted || w.index >= t.refs.length) return bad
      return { ok: true, anchor: { kind: 'item', target: 'brief-ref', index: w.index } }
    }
    const d = deliveryOfRound(t, w.round ?? -1)
    if (!d || d.redacted || w.index >= d.refs.length) return bad
    return { ok: true, anchor: { kind: 'item', target: 'delivery-ref', index: w.index, round: w.round } }
  }
  let text: string
  if (w.field === 'brief') {
    if (!canSeeBrief(t, actor) || t.briefRedacted || typeof t.brief !== 'string') return bad
    text = t.brief
  } else {
    const d = deliveryOfRound(t, w.round ?? -1)
    if (!d || d.redacted) return bad
    text = d.text
  }
  if (fnv1a32(text) !== w.hash) return { ok: false, error: 'anchor-stale' }
  if (w.end > cpLen(text)) return bad
  const quote = cleanQuote(cpSlice(text, w.start, w.end))
  return { ok: true, anchor: { ...w, quote } }
}

function closeTask(t: Task, reason: CloseReason, actor: TaskActor, kind: TaskEntry['kind'], now: number, text?: string): Task {
  return {
    ...t, state: 'closed', closeReason: reason, closedBy: actor.id, endedAt: now,
    entries: [...t.entries, entryOf(t, kind, actor, now, text ? { text } : {})]
  }
}

/** Read-only success reconciliation; never refreshes or mutates the dedupe window. */
export function lookupTaskAttempt(s: TasksState, actorId: string, ref: { id: string; task: string; type: TaskMsgType }, now: number): boolean {
  return s.seen.some((x) => x.key === `${actorId}:${ref.id}` && now - x.at <= TASK_LIMITS.dedupeMs && x.type === ref.type && x.task === ref.task && (x.target ?? '') === (ref.type === 'assign' ? '' : ref.task))
}

export function applyTaskMsg(s: TasksState, actor: TaskActor, msg: TaskMsg, now: number, ctx: TaskCtx): TaskResult {
  if (ctx.closed) return fail('closed')
  const live = s.seen.filter((x) => now - x.at <= TASK_LIMITS.dedupeMs)
  const key = `${actor.id}:${msg.id}`
  const dup = live.find((x) => x.key === key)
  const msgTarget = msg.type === 'assign' ? '' : msg.task
  // 同人复用同一 msg.id 但类型 / 目标任务不一致：不是重放，是错误输入
  if (dup && dup.type !== undefined && (dup.type !== msg.type || (dup.target ?? '') !== msgTarget)) return fail('bad-input')
  const dupTask = dup && s.tasks.find((x) => x.id === dup.task)
  // 断线重试：同人同 id 在窗口内重放 = 返回原结果，不再做任何事（对 start / accept 这类也幂等）
  if (dupTask) return { ok: true, state: live.length === s.seen.length ? s : { ...s, seen: live }, task: dupTask }
  const remember = (taskId: string): TasksState['seen'] => [...live, { key, at: now, task: taskId, type: msg.type, target: msgTarget }].slice(-SEEN_MAX)

  if (msg.type === 'assign') {
    if (actor.role === 'viewer') return fail('forbidden')
    if (actor.id === msg.payload.assignee) return fail('bad-assignee')
    const to = ctx.roster.find((m) => m.id === msg.payload.assignee)
    if (!to || to.role === 'viewer') return fail('bad-assignee')
    if (s.tasks.filter(ACTIVE).length >= TASK_LIMITS.roomActive) return fail('limit')
    if (activeCountFor(s, to.id) >= TASK_LIMITS.perAssignee) return fail('assignee-limit')
    const id = ctx.mintId()
    if (s.tasks.some((x) => x.id === id)) return fail('store-error') // 不覆盖旧任务
    const t: Task = {
      id, title: msg.payload.title, brief: msg.payload.brief, ...(msg.payload.project ? { project: { ...msg.payload.project, name: msg.payload.project.name || taskRemoteName(msg.payload.project.remote) } } : {}), ...(msg.payload.due ? { due: msg.payload.due } : {}), refs: msg.payload.refs.map((r) => ({ ...r })),
      assigner: actor.id, assignerName: taskNameOf(actor.name), assignee: to.id, assigneeName: taskNameOf(to.name),
      state: 'todo', round: 0, createdAt: now, updatedAt: now, rev: 0, entries: []
    }
    return commit(s, { ...t, entries: [entryOf(t, 'assign', actor, now)] }, now, remember(id))
  }

  const t = s.tasks.find((x) => x.id === msg.task)
  if (!t) return fail('not-found')
  const me = { id: actor.id, role: actor.role }
  const perms = taskPerms(t, me)
  const deny = (which: keyof typeof perms): TaskResult => fail(denyReason(t, me, which))
  // 条目有总量封顶，但只拦「还会继续增长」的动作（start/deliver/reject）；终结动作放行，否则满条目任务既关不掉也验收不了
  const atCap = t.entries.length >= TASK_LIMITS.entriesPerTask
  // 终结动作可用到 entriesPerTask + entriesTerminalReserve（读取侧 sanitizeTask 同一上限，否则会被读丢）
  const atHardCap = t.entries.length >= TASK_LIMITS.entriesPerTask + TASK_LIMITS.entriesTerminalReserve

  // Replay above intentionally precedes state / identity checks (lost successful response).
  if ('expectedReviewIdentity' in msg && msg.expectedReviewIdentity) {
    const current = currentReviewIdentity(t), expected = msg.expectedReviewIdentity
    if (!current || current.round !== expected.round || current.deliveryEntryId !== expected.deliveryEntryId || current.deliveryAt !== expected.deliveryAt) return fail('bad-state')
  }
  if ((msg.type === 'accept' || msg.type === 'reject') && msg.payload.via === 'agent' && !msg.expectedReviewIdentity) return fail('bad-state')

  switch (msg.type) {
    case 'start':
      if (!perms.start) return deny('start')
      if (atCap) return fail('limit')
      return commit(s, { ...t, state: 'doing', round: 1, entries: [...t.entries, entryOf(t, 'start', actor, now)] }, now, remember(t.id))
    case 'decline':
      if (!perms.decline) return deny('decline')
      if (atHardCap) return fail('limit')
      return commit(s, closeTask(t, 'declined', actor, 'decline', now, msg.payload.reason), now, remember(t.id))
    case 'abandon':
      if (!perms.abandon) return deny('abandon')
      if (atHardCap) return fail('limit')
      return commit(s, closeTask(t, 'abandoned', actor, 'abandon', now, msg.payload.reason), now, remember(t.id))
    case 'cancel':
      if (!perms.cancel) return deny('cancel')
      if (atHardCap) return fail('limit')
      return commit(s, closeTask(t, 'cancelled', actor, 'cancel', now, msg.payload.reason), now, remember(t.id))
    case 'deliver':
      if (!perms.deliver) return deny('deliver')
      if (atCap) return fail('limit')
      return commit(s, {
        ...t, state: 'review',
        delivery: { summary: msg.payload.summary, refs: msg.payload.refs.map((r) => ({ ...r })), at: now, by: actor.id, round: t.round, ...(msg.payload.git ? { git: { ...msg.payload.git } } : {}) },
        entries: [...t.entries, entryOf(t, 'deliver', actor, now, { text: msg.payload.summary, round: t.round, ...(msg.payload.git ? { git: { ...msg.payload.git } } : {}), ...(msg.payload.refs.length ? { refs: msg.payload.refs.map((r) => ({ ...r })) } : {}) })]
      }, now, remember(t.id))
    case 'accept':
      if (!perms.accept) return deny('accept')
      if (atHardCap) return fail('limit')
      return commit(s, { ...t, state: 'done', endedAt: now, entries: [...t.entries, entryOf(t, 'accept', actor, now, { round: t.round, ...(msg.payload.via ? { via: msg.payload.via } : {}) })] }, now, remember(t.id))
    case 'reject':
      if (!perms.reject) return deny('reject')
      if (atCap) return fail('limit')
      return commit(s, {
        ...t, state: 'doing', round: t.round + 1,
        entries: [...t.entries, entryOf(t, 'reject', actor, now, { text: msg.payload.reason, round: t.round, ...(msg.payload.via ? { via: msg.payload.via } : {}) })]
      }, now, remember(t.id))
    case 'comment':
    case 'comment-batch': {
      if (!perms.comment) return deny('comment')
      const items = msg.type === 'comment-batch' ? msg.payload.items : [msg.payload]
      const n = items.length
      if (t.entries.filter((e) => e.kind === 'comment').length + n > TASK_LIMITS.commentsPerTask) return fail('comment-limit')
      if (t.entries.length + n > TASK_LIMITS.entriesPerTask) return fail('limit')
      const bystander = actor.role !== 'host' && actor.id !== t.assignee && actor.id !== t.assigner
      if (bystander && t.entries.filter((e) => e.kind === 'comment' && e.by === actor.id).length + n > TASK_LIMITS.bystanderComments) return fail('comment-limit')
      // Validate the entire batch against the original task before constructing any entry.
      const anchors: Array<TaskAnchor | undefined> = []
      for (const [i, item] of items.entries()) {
        const ra = item.anchor ? resolveAnchor(t, actor, item.anchor) : { ok: true as const }
        if (!ra.ok) return fail(ra.error, msg.type === 'comment-batch' ? i : undefined)
        anchors.push(ra.anchor)
      }
      const need = [...new Set([t.assignee, t.assigner, actor.id])]
      const entries = items.map((item, i) => entryOf(t, 'comment', actor, now, {
        id: String(t.entries.length + i + 1), text: item.text,
        ...(msg.type === 'comment' && msg.payload.ask === true && actor.id === t.assignee ? { ask: true } : {}),
        ...(anchors[i] ? { anchor: anchors[i] } : {}), confirm: { need: [...need], by: [] },
        ...(msg.payload.via ? { via: msg.payload.via } : {}),
        ...(msg.type === 'comment-batch' ? { batch: { id: msg.id, n, i } } : {})
      }))
      return commit(s, { ...t, entries: [...t.entries, ...entries] }, now, remember(t.id))
    }
    case 'confirm-comment':
    case 'unconfirm-comment': {
      const e = t.entries.find((x) => x.id === msg.payload.entry && x.kind === 'comment')
      if (!e) return fail('not-found')
      if (!alive(e) || isTerminal(t.state)) return fail('bad-state') // 已撤回 / 已 redact / 终态冻结（D21）
      const mine = e.confirm?.by.some((c) => c.id === actor.id) === true
      const on = msg.type === 'confirm-comment'
      if (!needOf(t, e).includes(actor.id)) return fail('forbidden')
      // 幂等：已确认再确认 / 没确认再撤回 → 原样返回，rev 不动（同 redact 的写法）
      if (on ? mine : !mine) return { ok: true, state: s, task: t }
      if (!(on ? canConfirmEntry(t, e, me) : canUnconfirmEntry(t, e, me))) return fail('forbidden') // 被豁免的人
      const cur = e.confirm ?? { need: needOf(t, e), by: [] }
      const by = on ? [...cur.by, { id: actor.id, name: taskNameOf(actor.name), at: now }] : cur.by.filter((c) => c.id !== actor.id)
      const entries = t.entries.map((x) => (x === e ? { ...x, confirm: { ...cur, by } } : x))
      return commit(s, { ...t, entries }, now, remember(t.id))
    }
    case 'edit-comment': {
      const e = t.entries.find((x) => x.id === msg.payload.entry && x.kind === 'comment')
      if (!e) return fail('not-found')
      if (e.withdrawn || e.redacted) return fail('bad-state') // 已撤回 / 已被房主撤掉的评论不可再动
      if (!canEditEntry(t, e, me)) return fail(isTerminal(t.state) ? 'bad-state' : 'forbidden')
      // D18：确认的是那段文字——编辑正文清空已有确认（含作者自己），need / waived 不变
      const entries = t.entries.map((x) => (x === e ? { ...x, text: msg.payload.text, editedAt: now, ...(x.confirm ? { confirm: { ...x.confirm, by: [] } } : {}) } : x))
      return commit(s, { ...t, entries }, now, remember(t.id))
    }
    case 'withdraw-comment': {
      const e = t.entries.find((x) => x.id === msg.payload.entry && x.kind === 'comment')
      if (!e) return fail('not-found')
      if (e.withdrawn || e.redacted) return fail('bad-state') // 已撤回 / 已被房主撤掉的评论不可再动
      if (!canWithdrawEntry(t, e, me)) return fail(isTerminal(t.state) ? 'bad-state' : 'forbidden')
      const entries = t.entries.map((x) => (x === e ? { ...dropCommentExtras(x), text: '', withdrawn: true } : x))
      return commit(s, { ...t, entries }, now, remember(t.id))
    }
    case 'redact': {
      // D85：房主可以撤回恶意内容，终态也可；留一个可见占位，不改状态 / 轮次 / 时间线顺序
      if (!perms.redact) return deny('redact')
      const p = msg.payload
      const done = { ok: true as const, state: s, task: t } // 重复撤回同一目标：幂等，不再 rev+1
      const clearDelivery = (): TaskResult => {
        const d = t.delivery!
        // 按轮次匹配时间线里的交付条目（同一毫秒的两个 deliver 不会误伤）
        const cleared = t.entries.map((x) => (x.kind === 'deliver' && x.round === d.round ? dropRedactedRefsAndGit({ ...x, text: '', redacted: true, refs: undefined }) : x))
        const entries = goneRefAnchors(goneTextAnchors(cleared, (a) => a.field === 'delivery' && a.round === d.round), (a) => a.target === 'delivery-ref' && a.round === d.round)
        return commit(s, { ...t, delivery: { ...withoutGit(d), summary: '', refs: [], redacted: true }, entries }, now, remember(t.id))
      }
      if (p.target === 'brief') {
        if (t.briefRedacted === true) return done
        return commit(s, { ...withoutProject(t), brief: '', briefRedacted: true, refs: [], entries: goneRefAnchors(goneTextAnchors(t.entries, (a) => a.field === 'brief'), (a) => a.target === 'brief-ref') }, now, remember(t.id))
      }
      if (p.target === 'delivery') {
        if (!t.delivery) return fail('not-found')
        if (t.delivery.redacted === true) return done
        return clearDelivery()
      }
      const e = t.entries.find((x) => x.id === p.entry && x.text !== undefined)
      if (!e) return fail('not-found')
      if (e.redacted === true) return done
      // 命中的是当前交付对应的时间线条目：delivery 本体一并清掉，否则恶意摘要 / 链接仍可见
      if (e.kind === 'deliver' && t.delivery && e.round === t.delivery.round && t.delivery.redacted !== true) return clearDelivery()
      const cleared = t.entries.map((x) => (x === e ? dropRedactedRefsAndGit({ ...dropCommentExtras(x), text: '', redacted: true, refs: undefined }) : x))
      // 撤的是某一轮旧交付：锚在那一轮交付文字上的引文同样清掉
      const entries = e.kind === 'deliver' ? goneRefAnchors(goneTextAnchors(cleared, (a) => a.field === 'delivery' && a.round === e.round), (a) => a.target === 'delivery-ref' && a.round === e.round) : cleared
      return commit(s, { ...t, entries }, now, remember(t.id))
    }
  }
}

// ── 自动关闭（D10：成员离开 / 房间关闭两条路径都要接，接线在第 2 份） ──
function autoClose(s: TasksState, now: number, reason: CloseReason, pick: (t: Task) => boolean): { state: TasksState; changed: Task[] } {
  const hit = s.tasks.filter((t) => ACTIVE(t) && pick(t))
  if (hit.length === 0) return { state: s, changed: [] }
  const rev = s.rev + 1
  const changed = hit.map((t): Task => ({
    ...t, state: 'closed', closeReason: reason, closedBy: SYSTEM_TASK_ID, endedAt: now, updatedAt: now, rev,
    entries: [...t.entries, { id: String(t.entries.length + 1), kind: 'auto-close', by: SYSTEM_TASK_ID, byName: '', at: now }]
  }))
  const byId = new Map(changed.map((t) => [t.id, t]))
  return { state: { ...s, rev, tasks: s.tasks.map((t) => byId.get(t.id) ?? t) }, changed }
}
/** 旁观作者被移出：他在所有未终态任务的活评论上被豁免（waived += 他），其余人确认齐的评论随即自动已解决（§四.3.4）。
 *  他已给出的确认保留。终态任务跳过（D21 冻结）。不新增条目；有变化的任务 rev 统一取 rev */
function waiveIn(s: TasksState, memberId: string, now: number, rev: number): { state: TasksState; changed: Task[] } {
  const changed: Task[] = []
  const tasks = s.tasks.map((t) => {
    if (!ACTIVE(t)) return t
    let hit = false
    const entries = t.entries.map((e) => {
      if (!alive(e) || !needOf(t, e).includes(memberId) || e.confirm?.waived?.includes(memberId)) return e
      hit = true
      const cur = e.confirm ?? { need: needOf(t, e), by: [] }
      return { ...e, confirm: { ...cur, waived: [...(cur.waived ?? []), memberId] } }
    })
    if (!hit) return t
    const nt = { ...t, entries, rev, updatedAt: now }
    changed.push(nt)
    return nt
  })
  return changed.length ? { state: { ...s, rev, tasks }, changed } : { state: s, changed }
}
export const waiveForMember = (s: TasksState, memberId: string, now: number): { state: TasksState; changed: Task[] } =>
  waiveIn(s, memberId, now, s.rev + 1)
/** 成员离开（D10 + 2a C9）：其当事的在途任务关闭，同一个 rev 里在其余未终态任务上豁免他的确认——一次提交 / 落盘 / 广播 */
export function closeForMember(s: TasksState, memberId: string, now: number): { state: TasksState; changed: Task[] } {
  const c = autoClose(s, now, 'member-left', (t) => t.assignee === memberId || t.assigner === memberId)
  const w = waiveIn(c.state, memberId, now, c.changed.length ? c.state.rev : s.rev + 1)
  return { state: w.state, changed: [...c.changed, ...w.changed] }
}
export const closeAllForRoom = (s: TasksState, now: number): { state: TasksState; changed: Task[] } => autoClose(s, now, 'room-closed', () => true)

/** 参与者侧 D11：房间失效（被移出 / 房间关闭）时本机副本里的在途任务按「房间关闭」展示。只是展示推断，不产生 rev */
export const inferClosedLocally = (tasks: Task[], now: number): Task[] =>
  tasks.map((t) => (ACTIVE(t)
    ? { ...t, state: 'closed' as const, closeReason: 'room-closed' as const, closedBy: SYSTEM_TASK_ID, endedAt: now }
    : t))

// ── 查询 ──
const byEndedDesc = (a: Task, b: Task): number => (b.endedAt ?? 0) - (a.endedAt ?? 0) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)

/** since 为 null / ≤0 / 超前 → reset 全量快照（在途全部 + 最近 resetTerminal 条终态）；否则只给 rev>since */
export function tasksSince(s: TasksState, since: number | null): { rev: number; reset: boolean; tasks: Task[] } {
  if (since === null || !Number.isFinite(since) || since <= 0 || since > s.rev) {
    const live = s.tasks.filter(ACTIVE)
    const recent = s.tasks.filter((t) => !ACTIVE(t)).sort(byEndedDesc).slice(0, TASK_LIMITS.resetTerminal)
    const keep = new Set([...live, ...recent])
    // 终态之后又被改过（房主 redact 等）的较老任务也要进快照，否则离线的参与者 reset 后镜像里永远是撤回前的版本
    const room = Math.max(0, TASK_LIMITS.tasksMax - keep.size)
    const touched = s.tasks.filter((t) => !ACTIVE(t) && !keep.has(t) && t.updatedAt > (t.endedAt ?? 0))
      .sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : -1)).slice(0, room)
    for (const t of touched) keep.add(t)
    return { rev: s.rev, reset: true, tasks: s.tasks.filter((t) => keep.has(t)) }
  }
  return { rev: s.rev, reset: false, tasks: s.tasks.filter((t) => t.rev > since) }
}

/** 「加载更早的」分页（D84，单独接口，不走 1 秒轮询）。游标 = 上一页最后一条的 (endedAt, id) */
export function terminalPage(
  tasks: readonly Task[], before: { at: number; id: string } | null, limit: number
): { tasks: Task[]; more: boolean; next: { at: number; id: string } | null } {
  const sorted = tasks.filter((t) => !ACTIVE(t)).sort(byEndedDesc)
  const rest = before ? sorted.filter((t) => (t.endedAt ?? 0) < before.at || ((t.endedAt ?? 0) === before.at && t.id < before.id)) : sorted
  const page = rest.slice(0, Math.max(1, Math.min(Number.isFinite(limit) ? Math.floor(limit) : TASK_LIMITS.pageSize, TASK_LIMITS.pageMax)))
  const last = page[page.length - 1]
  const more = rest.length > page.length
  return { tasks: page, more, next: more && last ? { at: last.endedAt ?? 0, id: last.id } : null }
}

/** 非当事人视图里说明锚的哈希占位（D12：不给旁人 fnv32(说明全文)） */
const HIDDEN_HASH = '00000000'
/** 可见范围（D22）：说明原文与派活引用只给两位当事人与房主；摘要（标题 / 状态 / 负责人 / 时间线 / 评论 / 交付）全员可见 */
export function taskViewFor(t: Task, viewer: { id: string; isHost: boolean }): Task {
  if (viewer.isHost || viewer.id === t.assigner || viewer.id === t.assignee) return t
  // 2a（D12）：锚在说明上的文字锚，引文、偏移与哈希对非当事人一并清空（含已 gone 的），否则说明原文借 quote 漏给全房间、
  // 或借 fnv32(说明全文) 被离线猜出短说明。哈希用固定占位（仍符合 HASH_RE，sanitize 不用改）；当事人与房主保留真实哈希判失效
  const entries = t.entries.map((e) => (e.anchor?.kind === 'text' && e.anchor.field === 'brief'
    ? { ...e, anchor: { ...e.anchor, start: 0, end: 0, hash: HIDDEN_HASH, quote: '', hidden: true as const } }
    : e))
  return { ...withoutProject(t), brief: null, refs: [], entries }
}

export function rosterOf(room: RoomState): RosterMember[] {
  return [
    { id: HOST_TASK_ID, name: room.name, role: 'host' },
    ...room.peers.filter((p) => !p.revoked).map((p): RosterMember => ({ id: p.id, name: p.name, role: p.role }))
  ]
}
