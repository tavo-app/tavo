import type { SessionBrief } from './agentChat'
import type { Roster } from './teamRoster'
import { taskOpen, type TeamMsgType, type TeamTaskBrief } from './teamProtocol.ts'
import { belongsToProject } from './teamWorktree.ts'
import type { CrewSpan } from './crewTimeline'

export type DispatchOrigin = { moduleId: string; historyKey: string }
export type DispatchRole = {
  role: string
  task: string
  roleId?: string
  pending?: boolean
  /** 等着开工、但不会再开工了（等的人停掉了、队伍解散了……）。压过 pending */
  dropped?: boolean
  /** 等这些人的交付被验收后再开工 */
  after?: string[]
  /** 起他时用的哪家、哪个模型：会话已经不在了（重启过）也说得出来。没写 = 没指定 */
  cli?: string
  model?: string
  /** 他改在哪棵工作树（相对项目根）、哪条分支 */
  worktree?: string
  branch?: string
}
export interface DispatchRecord {
  id: string
  at: number
  goal: string
  agents: DispatchRole[]
  userSeq?: number
  /** 宿主替上级接着派的（到点开工 / 交活触发 / 用户在面板上加的）。协作页签把它并回接着的那一批 */
  via?: 'handoff' | 'after' | 'user'
  /** 成员自己往下派的：派这一批的那位在哪一批、叫什么。协作页签把这些人列在他下面 */
  under?: DispatchLead
}
export type DispatchLead = { batchId: string; role: string }
export interface ArchivedBatch extends DispatchRecord {
  round: number
}
/** 上级、成员、用户之间的一次交接（协作关系图的「来往」）。`n` = 账本里的先后，跨成员也能排 */
export interface CrewTalk { type: TeamMsgType; at: number; n: number; by: 'lead' | 'member' | 'user'; text?: string }
export interface CrewReceipt extends TeamTaskBrief {
  batchId: string
  role: string
  /** 任务状态变化的时刻（协作时间线的起止与等待），账本重放出来的 */
  spans?: CrewSpan[]
  talk?: CrewTalk[]
}
export interface CrewArchive {
  batches: ArchivedBatch[]
  receipts: CrewReceipt[]
}
export type CrewFileRef = { batchId: string; role: string; index: number }
export interface ShelfRole extends DispatchRole {
  live?: SessionBrief
  receipt?: TeamTaskBrief
  spans?: CrewSpan[]
  talk?: CrewTalk[]
  /** 并进来的人真正在哪一批；没有 = 就是这一批。打开交付文件、恢复选中都按它认：两批里会有重名的人 */
  batchId?: string
  /** 列在哪位成员下面（它往下派的）；没有 = 这段对话直接派的 */
  under?: string
}
export interface ShelfBatch {
  id: string
  at: number
  goal: string
  round: number
  roles: ShelfRole[]
}
const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && !!v && !Array.isArray(v)
const short = (v: unknown, n: number): v is string => typeof v === 'string' && !!v.trim() && v.length <= n
export function validOrigin(v: unknown): v is DispatchOrigin {
  return (
    obj(v) &&
    [v.moduleId, v.historyKey].every((k) => typeof k === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(k))
  )
}
export function leadOf(v: unknown): DispatchLead | undefined {
  return obj(v) && short(v.batchId, 100) && short(v.role, 128) ? { batchId: v.batchId, role: v.role } : undefined
}
export function dispatchOf(v: unknown): DispatchRecord | null {
  if (
    !obj(v) ||
    !short(v.id, 100) ||
    !Number.isSafeInteger(v.at) ||
    !short(v.goal, 4000) ||
    !Array.isArray(v.agents)
  )
    return null
  const agents = v.agents.slice(0, 64).flatMap((a) =>
    obj(a) && short(a.role, 128) && short(a.task, 8000)
      ? [
          {
            role: a.role,
            task: a.task,
            ...(short(a.roleId, 80) ? { roleId: a.roleId } : {}),
            ...(typeof a.worktree === 'string' && /^\.worktrees\/[a-zA-Z0-9_-]+$/.test(a.worktree)
              ? { worktree: a.worktree }
              : {}),
            ...(typeof a.branch === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,199}$/.test(a.branch)
              ? { branch: a.branch }
              : {}),
            ...(short(a.cli, 40) ? { cli: a.cli } : {}),
            ...(short(a.model, 120) ? { model: a.model } : {}),
            ...(a.dropped === true ? { dropped: true } : a.pending === true ? { pending: true } : {}),
            ...(Array.isArray(a.after) && a.after.length && a.after.every((r) => short(r, 128))
              ? { after: a.after.slice(0, 16) as string[] }
              : {})
          }
        ]
      : []
  )
  const under = leadOf(v.under)
  return agents.length
    ? {
        id: v.id,
        at: v.at as number,
        goal: v.goal,
        agents,
        ...(Number.isSafeInteger(v.userSeq) ? { userSeq: v.userSeq as number } : {}),
        ...(v.via === 'handoff' || v.via === 'after' || v.via === 'user' ? { via: v.via } : {}),
        ...(under ? { under } : {})
      }
    : null
}
export function archivedCrew(turns: readonly unknown[]): ArchivedBatch[] {
  let round = 0
  const userRounds = new Map<number, number>()
  const rows = new Map<string, ArchivedBatch>()
  for (const t of turns)
    if (obj(t)) {
      if (t.role === 'user') {
        round++
        if (typeof t.seq === 'number') userRounds.set(t.seq, round)
      } else if (t.role === 'assistant' && Array.isArray(t.dispatches))
        for (const raw of t.dispatches) {
          const b = dispatchOf(raw)
          if (b && !rows.has(b.id))
            rows.set(b.id, {
              ...b,
              round: b.userSeq !== undefined ? (userRounds.get(b.userSeq) ?? 0) : round
            })
        }
    }
  return [...rows.values()].sort((a, b) => b.at - a.at)
}
/** 归档（或花名册）还没问到的新一批先压着不画：它多半是接着前一批派的，先画会自成一批，读完又并回去，页面跟着跳一下。
 *  手上一批都没有时照画：没什么可并的，也免得页面以为没派过人 */
export function heardBriefs(briefs: readonly SessionBrief[], recorded: readonly { id: string }[], asked: ReadonlySet<string>): readonly SessionBrief[] {
  const known = new Set(recorded.map((b) => b.id))
  return known.size ? briefs.filter((b) => !b.batchId || known.has(b.batchId) || asked.has(b.batchId)) : briefs
}
/** 记进花名册以后，会话多久之内露面都算「刚在起」：中间隔着起会话和一次合并推送。任务树用同一个数（teamTreeModel.ts） */
export const ARRIVING_MS = 10_000
/** `since` = 这个窗口打开的时刻：更早的卡上还写着在等的人不会再起了，用户点过的头不跨重启（main/teamTriggers.ts）。
 *  `now` = 此刻：刚记下、会话还没露面的人照旧算在排队，不闪成「只剩记录」 */
export function scopedCrew(
  origin: DispatchOrigin,
  archived: readonly ArchivedBatch[],
  roster: Roster | null,
  briefs: readonly SessionBrief[],
  cwd: string,
  sid: string | null,
  receipts: readonly CrewReceipt[],
  since = 0,
  now = Infinity
): ShelfBatch[] {
  const local = briefs.filter((b) => belongsToProject(b.cwd, cwd))
  // 上级是项目 Bot 时要连哪段对话一起对上：会话号每次启动从 1 数，只看号会认到别的 Bot 名下
  const parent =
    sid &&
    local.find(
      (b) =>
        b.id === sid &&
        (!b.owner ||
          (b.owner === 'bot' &&
            b.botKey?.botId === origin.moduleId &&
            b.botKey.conversationId === origin.historyKey))
    )
  const live = local.filter((b) => b.owner === 'team' && !!b.batchId)
  const byId = new Map(archived.map((b) => [b.id, b]))
  const blocked = new Set<string>()
  const rosterById = new Map((roster?.batches ?? []).map((b) => [b.id, b]))
  for (const rb of roster?.batches ?? []) {
    if (
      rb.origin &&
      (!validOrigin(rb.origin) ||
        rb.origin.historyKey !== origin.historyKey ||
        rb.origin.moduleId !== origin.moduleId)
    ) {
      blocked.add(rb.id)
      byId.delete(rb.id)
      continue
    }
    const b = dispatchOf(rb)
    if (b && rb.origin && !byId.has(b.id)) byId.set(b.id, { ...b, round: 0 })
  }
  // Legacy fallback is LIVE only. Old ac-N IDs are recycled across app launches.
  // Include the next level only through a proven, same-project parent.
  for (let depth = 0; depth < 2; depth++)
    for (const m of live) {
      const id = m.batchId!
      if (byId.has(id) || blocked.has(id)) continue
      const direct = parent && m.parentId === parent.id && m.startedAt >= parent.startedAt
      const lead =
        depth === 1 &&
        live.find((p) => p.id === m.parentId && !!p.role && byId.has(p.batchId!) && p.startedAt <= m.startedAt)
      if (!direct && !lead) continue
      const rb = dispatchOf(rosterById.get(id)) ?? { id, at: m.startedAt, goal: '', agents: [] }
      byId.set(id, { ...rb, round: 0, ...(lead ? { under: { batchId: lead.batchId!, role: lead.role! } } : {}) })
    }
  const ledger = new Map(receipts.map((r) => [JSON.stringify([r.batchId, r.role]), r]))
  const rows: ShelfBatch[] = [...byId.values()]
    .sort((a, b) => b.at - a.at)
    .map((b) => {
      const names = new Map(b.agents.map((a) => [a.role, a]))
      const members = new Map<string, SessionBrief>()
      for (const m of live)
        if (
          m.batchId === b.id &&
          m.role &&
          (!members.has(m.role) || members.get(m.role)!.startedAt <= m.startedAt)
        ) {
          members.set(m.role, m)
          if (!names.has(m.role)) names.set(m.role, { role: m.role, task: '' })
        }
      return {
        id: b.id,
        at: b.at,
        goal: b.goal,
        round: b.round,
        roles: [...names.values()].map((a) => {
          const m = members.get(a.role),
            booked = ledger.get(JSON.stringify([b.id, a.role])),
            receipt = m?.teamTask ?? booked
          // 到点开工的：花名册先去掉「在等」，他自己那一批过一会儿才记下（可能还等着用户点头）。别的人只在刚记下那几秒算。
          // 账本常比会话快照先到一步：上面已经写了派给他、还没有结果的，也还是刚在起
          const arriving = !a.pending && !a.dropped && !m && taskOpen(receipt?.state, true) && b.at >= since && (!!a.after?.length || now - b.at < ARRIVING_MS)
          return {
            ...a,
            ...(a.pending && b.at < since ? { pending: undefined, dropped: true } : arriving ? { pending: true } : {}),
            live: m,
            receipt,
            ...(booked?.spans?.length ? { spans: booked.spans } : {}),
            ...(booked?.talk?.length ? { talk: booked.talk } : {})
          }
        })
      }
    })
  const via = new Map([...byId.values()].flatMap((b) => (b.via ? [[b.id, b.via] as const] : [])))
  return foldUnder(foldVia(rows.filter((b) => !byId.get(b.id)!.under), via), rows.filter((b) => byId.get(b.id)!.under), byId, via)
}
/** 成员自己往下派的人列在它下面（任务树第二层也是这么挂的）：另起一批的话，那一批没有进度、没有叫停，也看不出是谁派的。
 *  它名下也有到点才开工的，同一套并法。派他们的那位不在名单里：自己成一批，不丢 */
function foldUnder(homes: ShelfBatch[], subs: ShelfBatch[], byId: ReadonlyMap<string, DispatchRecord>, via: ReadonlyMap<string, string>): ShelfBatch[] {
  if (!subs.length) return homes
  const placed = new Set<string>()
  const rows = homes.map((b) => ({
    ...b,
    roles: b.roles.flatMap((r) => {
      const own = subs.filter((s) => {
        const lead = byId.get(s.id)!.under!
        return lead.batchId === (r.batchId ?? b.id) && lead.role === r.role
      })
      for (const s of own) placed.add(s.id)
      const team = foldVia(own, via).reverse() // 新的在前 → 按派出的先后列
      return [r, ...team.flatMap((s) => s.roles.map((x) => ({ ...x, batchId: x.batchId ?? s.id, under: r.role })))]
    })
  }))
  const lost = subs.filter((s) => !placed.has(s.id))
  return lost.length ? [...rows, ...lost].sort((a, b) => b.at - a.at) : rows
}
/** 宿主接着派的批次并回它接的那一批，协作页签上是同一支队伍（任务树也是这么并的，teamTreeModel.ts）。
 *  到点开工的人原来那一行还在原批次里：会话、交付换成新批次的；其余的人接在后面，重名也各占一行。 */
function foldVia(rows: ShelfBatch[], via: ReadonlyMap<string, string>): ShelfBatch[] {
  if (!via.size) return rows
  const homes = rows.filter((b) => !via.has(b.id)).map((b) => ({ ...b, roles: [...b.roles] })) // 新的在前
  const alone: ShelfBatch[] = []
  for (const v of rows.filter((b) => via.has(b.id)).reverse()) {
    const earlier = homes.filter((b) => b.at <= v.at)
    /** 还空着、等他来坐的那一行。作废了的不是：后来又加的同名的人另起一行 */
    const seat = (b: ShelfBatch, role: string): number =>
      b.roles.findIndex((x) => x.role === role && !!x.after?.length && !x.dropped && !x.live && !x.receipt)
    const home = (via.get(v.id) === 'handoff' ? undefined : earlier.find((b) => v.roles.some((r) => seat(b, r.role) >= 0))) ?? earlier[0]
    if (!home) {
      alone.push(v)
      continue
    }
    for (const r of v.roles) {
      const at = seat(home, r.role)
      if (at >= 0)
        home.roles[at] = {
          ...home.roles[at],
          ...(r.worktree ? { worktree: r.worktree } : {}),
          ...(r.branch ? { branch: r.branch } : {}),
          ...(r.cli ? { cli: r.cli, model: r.model } : {}),
          pending: r.pending,
          live: r.live,
          receipt: r.receipt,
          ...(r.spans ? { spans: r.spans } : {}),
          ...(r.talk ? { talk: r.talk } : {}),
          batchId: v.id
        }
      else home.roles.push({ ...r, batchId: v.id })
    }
  }
  return alone.length ? [...homes, ...alone].sort((a, b) => b.at - a.at) : homes
}

/** 协作页签上这位成员此刻怎样。asking = 停下来等用户（摆了卡、要审批、退回满次要裁决），压过别的；
 *  waiting = 等派他的那段对话回话，用户不用管；unstarted = 一直在等别人、现在不会再开工了；recorded = 会话不在了、账本里也没有结果 */
export type CrewStatus =
  | 'asking' | 'accepted' | 'delivered' | 'failed' | 'cancelled' | 'waiting' | 'queued' | 'unstarted' | 'running' | 'stopped' | 'recorded'
export function crewStatus(r: ShelfRole): CrewStatus {
  const s = r.receipt?.state
  // 退回满次等用户裁决，要会话还在才算：关过一次应用它就没了，没有能点的按钮，不能一直挂着「在等你」
  if (r.live && (r.live.attention || s === 'escalated')) return 'asking'
  if (s === 'accepted' || s === 'delivered' || s === 'failed' || s === 'cancelled' || s === 'waiting') return s
  if (r.dropped && !r.live && !s) return 'unstarted'
  if ((r.pending && !r.live) || r.live?.queued) return 'queued'
  if (!r.live) return 'recorded'
  // 不看进程在不在：刚起的那几秒 alive 还是 false（teamProtocol.ts 的 memberUp）。说完了在等自己放在后台的命令，也是在跑
  return r.live.busy || r.live.waking ? 'running' : 'stopped'
}

/** 协作页凸起里的四类。失败、停掉、没开工的只在「全部」里：它们既没在做、也没交活 */
export type CrewFilter = 'all' | 'doing' | 'asking' | 'done'
export function crewFits(filter: CrewFilter, s: CrewStatus): boolean {
  if (filter === 'all') return true
  if (filter === 'asking') return s === 'asking'
  if (filter === 'done') return s === 'accepted' || s === 'delivered'
  return s === 'running' || s === 'waiting' || s === 'queued'
}

/** 有几位停下来等用户：窄轨上的提醒色圆点、协作页上的「N 个等你」都数它 */
export function crewAsking(batches: readonly ShelfBatch[]): number {
  return batches.reduce((n, b) => n + b.roles.filter((r) => crewStatus(r) === 'asking').length, 0)
}

export interface CrewRoundGroup {
  key: string
  round: number
  batches: ShelfBatch[]
  handedOff: number
  total: number
}
/** Input is scoped and newest first. An unknown question is NOT a shared round.
 * Never identify a role by its display name across two dispatches. */
export function crewRoundGroups(batches: readonly ShelfBatch[]): CrewRoundGroup[] {
  const groups = new Map<string, CrewRoundGroup>()
  for (const batch of batches) {
    const key = batch.round > 0 ? 'round:' + batch.round : 'batch:' + batch.id
    let group = groups.get(key)
    if (!group) {
      group = { key, round: batch.round, batches: [], handedOff: 0, total: 0 }
      groups.set(key, group)
    }
    group.batches.push(batch)
    for (const r of batch.roles) {
      if (crewStatus(r) !== 'unstarted') group.total++
      if (r.receipt?.state === 'delivered' || r.receipt?.state === 'accepted') group.handedOff++
    }
  }
  return [...groups.values()]
}
