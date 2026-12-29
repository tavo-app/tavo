
import type { SessionBrief } from '../../../../shared/agentChat'
import type { TeamFailCause } from '../../../../shared/teamProtocol'
import { belongsToProject } from '../../../../shared/teamWorktree.ts'
import { shownCost } from '../../../../shared/teamCost.ts'
import { ARRIVING_MS } from '../../../../shared/shelfCrew.ts'
import { healthOf, type AgentHealth } from './agentAge.ts'

/** 卡片上的状态（决定颜色与文案）。比 AgentHealth 多「排队」与「等你」两种 */
export type MemberTone = 'queue' | 'run' | 'wait' | 'stall' | 'done' | 'fail'

export interface TeamBatch {
  /** batchId；老成员没有批次时是 '' */
  id: string
  /** 发起这一批的对话（同窗口还在的话） */
  parent?: SessionBrief
  /** 第一层：发起对话直接派的成员（交活触发 / 依赖满足后起的那几批也并在这里，P2b） */
  members: SessionBrief[]
  /** 第二层（P2b 三层）：成员往下派的人，按上级成员 id 分组 */
  children: Record<string, SessionBrief[]>
  /** 花名册里还在等别人验收、没起进程的人（after，P2b）：面板画成虚卡「排队 · 等 X 验收」。batchId = 他在哪一批（并进来的批次各有各的号） */
  pending: { role: string; task: string; after: string[]; batchId: string }[]
  startedAt: number
}

export interface TeamTreeModel {
  /** 最新的一批在前 */
  batches: TeamBatch[]
  /** 这个项目里不属于任何一批的会话（用户自己开的对话等） */
  others: SessionBrief[]
}

/** 花名册里一批的那几项（只取建树要用的，免得这里依赖整个 Roster 类型的演进） */
export interface RosterView { batches: { id: string; parentId?: string; via?: string; at: number; agents: { role: string; task: string; after?: string[]; pending?: boolean; dropped?: boolean }[] }[] }

/**
 * 树按 parentId 建（P2b 起三层）：
 *   · 根 = 发起对话；第一层 = 它直接派的成员；第二层 = 成员往下派的人（挂在那个成员下面，不另起一棵树）
 *   · 宿主替上级派的批次（花名册 via: handoff / after）并回同一个上级最近那一批，面板上是一棵树
 *   · 花名册里 pending 的人（等别人验收）画成虚卡；到点开工、会话还没露面的那一下也还画着
 */
export function buildTeamTree(all: readonly SessionBrief[], cwd: string, roster?: RosterView | null, now = Date.now()): TeamTreeModel {
  const mine = all.filter((b) => belongsToProject(b.cwd, cwd))
  /** 到点了、会话还没露面：花名册先去掉「在等」，他自己那一批和会话快照晚一拍才到（或者那张卡还等着用户点头），这中间人不能凭空少一个 */
  const arriving = (card: RosterView['batches'][number], role: string): boolean => {
    const own = (roster?.batches ?? []).filter((x) => x.via && x.parentId === card.parentId && x.at >= card.at && x.agents.some((a) => a.role === role)).at(-1)
    return !own || (now - own.at < ARRIVING_MS && !mine.some((b) => b.batchId === own.id && b.role === role))
  }
  const isMember = (id?: string): boolean => !!id && mine.some((x) => x.id === id && x.owner === 'team')
  // via 批次 → 同一个上级在它之前最近的那个非 via 批次
  const mergeInto = new Map<string, string>()
  for (const rb of roster?.batches ?? []) {
    if (!rb.via) continue
    const origin = (roster?.batches ?? []).filter((x) => !x.via && x.parentId === rb.parentId && x.at <= rb.at).sort((x, y) => y.at - x.at)[0]
    if (origin) mergeInto.set(rb.id, origin.id)
  }
  const byBatch = new Map<string, SessionBrief[]>()
  const children: Record<string, SessionBrief[]> = {}
  for (const b of mine) {
    if (b.owner !== 'team') continue
    // 上级是成员 = 第二层：挂到上级下面
    if (isMember(b.parentId)) { (children[b.parentId!] ??= []).push(b); continue }
    const key = mergeInto.get(b.batchId ?? '') ?? b.batchId ?? ''
    const arr = byBatch.get(key) ?? []
    arr.push(b)
    byBatch.set(key, arr)
  }
  for (const k of Object.keys(children)) children[k].sort((a, b) => a.startedAt - b.startedAt)
  const parentIds = new Set<string>()
  const batches: TeamBatch[] = []
  for (const [id, members0] of byBatch) {
    const members = [...members0].sort((a, b) => a.startedAt - b.startedAt)
    const pid = members.find((m) => m.parentId)?.parentId
    const parent = pid ? mine.find((x) => x.id === pid) ?? all.find((x) => x.id === pid) : undefined
    if (parent) parentIds.add(parent.id)
    const kids: Record<string, SessionBrief[]> = {}
    for (const m of members) if (children[m.id]) kids[m.id] = children[m.id]
    // 待开工：这一批（及并进来的）花名册里 pending 的人（刚到点、人还没露面的也算），且还没有同名会话起来
    const ids = new Set([id, ...[...mergeInto].filter(([, o]) => o === id).map(([v]) => v)])
    const pending = (roster?.batches ?? []).filter((rb) => ids.has(rb.id)).flatMap((rb) => rb.agents
      .filter((a) => a.after?.length && !members.some((m) => m.role === a.role) && (a.pending || (!a.dropped && arriving(rb, a.role))))
      .map((a) => ({ role: a.role, task: a.task, after: a.after!, batchId: rb.id })))
    batches.push({ id, parent, members, children: kids, pending, startedAt: Math.min(...members.map((m) => m.startedAt)) })
  }
  batches.sort((a, b) => b.startedAt - a.startedAt)
  const others = mine.filter((b) => b.owner !== 'team' && !parentIds.has(b.id))
  return { batches, others }
}

/** 派出去多久没接单算「没起来」（方案：2 分钟没回接单就标出来、提醒上级，不自动重派）。从进程真正起来算，排队的不算 */
export const ACK_TIMEOUT_MS = 2 * 60_000

/** 卡片状态胶囊上的字（走了上下游协议的成员按任务状态，P2）。不给 = 卡片按进程状态写（老成员） */
export type TaskLabel =
  | { key: 'teamUi.state.waitParent' | 'teamUi.state.toReview' | 'teamUi.state.accepted' | 'teamUi.state.escalated' | 'teamUi.state.cancelled' }
  | { key: 'teamUi.state.failed'; cause?: TeamFailCause }

/**
 * 一个成员此刻的状态色调。attention = 它在等你（待审批 / 征询卡 / 以提问收尾 / 退回满次上浮，主进程给）。
 *
 * 显示状态合并成 5 种（P2 评审 · 体验）：进行中 / 排队 / 等你 / 完成 / 停了。十种细状态只在详情里。
 * 「等上级」是灰的、不算等你 —— 只有要用户动手的才变黄。
 */
export function memberTone(b: SessionBrief, now: number): { tone: MemberTone; health: AgentHealth; label?: TaskLabel; rejects?: number; notStarted?: boolean } {
  // 这一轮开始了、进程还在起（teamProtocol.ts 的 memberUp）：在跑，不是做完了。这时 lastActiveAt 可能还是上一轮的，别拿它判「卡住」
  // 说完了在等自己放在后台的命令（waking）同理：测试跑十分钟没出声，不是卡住
  const health = (!b.alive && b.busy) || b.waking ? 'running' : healthOf(b.alive, b.lastActiveAt, now, b.busy, b.ended, b.recovering)
  const t = b.teamTask
  const extra = { ...(t?.rejects ? { rejects: t.rejects } : {}), ...(t?.state === 'assigned' && !b.queued && b.alive && now - b.startedAt > ACK_TIMEOUT_MS ? { notStarted: true } : {}) }
  if (b.queued) return { tone: 'queue', health }
  if (b.attention) return { tone: 'wait', health, ...(t?.state === 'escalated' ? { label: { key: 'teamUi.state.escalated' } } : {}), ...extra }
  if (t) {
    if (t.state === 'failed') return { tone: 'fail', health, label: { key: 'teamUi.state.failed', cause: t.failCause }, ...extra }
    if (t.state === 'cancelled') return { tone: 'queue', health, label: { key: 'teamUi.state.cancelled' }, ...extra }
    if (t.state === 'accepted') return { tone: 'done', health, label: { key: 'teamUi.state.accepted' }, ...extra }
    if (t.state === 'delivered') return { tone: 'done', health, label: { key: 'teamUi.state.toReview' }, ...extra }
    if (t.state === 'waiting' && t.waitingOn === 'parent') return { tone: 'queue', health, label: { key: 'teamUi.state.waitParent' }, ...extra }
  }
  if (Object.keys(extra).length) {
    const base = memberTone({ ...b, teamTask: undefined }, now)
    return { ...base, ...extra }
  }
  const tone: MemberTone =
    health === 'running' || health === 'recovering' ? 'run'
      : health === 'stalled' ? 'stall'
        : health === 'interrupted' ? 'fail'
          : 'done' // idle（这一轮跑完）/ dead（跑完退出或被回收）
  return { tone, health }
}

export interface BatchStats {
  total: number
  done: number
  running: number
  waiting: number
  queued: number
  failed: number
  /** 报价优先、掺了估算就标 estimated（shared/teamCost.shownCost） */
  costUsd?: number
  estimated: boolean
  tokens: number
}

/** 这一批整棵树上的人：第一层，再接着每个成员名下的第二层（P2b 三层）。
 *  统计、「全部叫停」、最新动态都用它—— 只看 `members` 会漏掉第二层（2026-10-21 发版前审查） */
export function batchEveryone(batch: TeamBatch): SessionBrief[] {
  return [...batch.members, ...batch.members.flatMap((m) => batch.children?.[m.id] ?? [])]
}

export function batchStats(batch: TeamBatch, now: number): BatchStats {
  const s: BatchStats = { total: batch.members.length, done: 0, running: 0, waiting: 0, queued: 0, failed: 0, estimated: false, tokens: 0 }
  // 第二层也算进这一批（花费、完成数都是整棵树的）
  const everyone = batchEveryone(batch)
  // 还在等别人验收、没开工的也是这一批的人：不算的话，头一位交付就写「1/1 完成」、进度条走满
  s.total = everyone.length + batch.pending.length
  s.queued = batch.pending.length
  for (const m of everyone) {
    const { tone, label } = memberTone(m, now)
    // 灰色的两种不是「排队」：取消了算停了，等上级回话算还在进行
    if (label?.key === 'teamUi.state.cancelled') s.failed++
    else if (label?.key === 'teamUi.state.waitParent') s.running++
    // 走交付协议的，话说完了还没交不算完成（宿主会提醒他）；老方式派的没有别的可看，照旧按这一轮跑完算
    else if (tone === 'done') s.done += m.teamTask && !label ? 0 : 1
    else if (tone === 'run' || tone === 'stall') s.running++
    else if (tone === 'wait') s.waiting++
    else if (tone === 'queue') s.queued++
    else if (tone === 'fail') s.failed++
    const c = shownCost(m.tally)
    if (c.usd !== undefined) { s.costUsd = (s.costUsd ?? 0) + c.usd; s.estimated ||= c.estimated }
    s.tokens += (m.tally?.tokensIn ?? 0) + (m.tally?.tokensOut ?? 0)
  }
  return s
}

/** 「协作」页进度条提示里的「最新动态」：最近有动静的成员（第二层也算） */
export function latestActive(batch: TeamBatch): SessionBrief | undefined {
  return batchEveryone(batch).reduce<SessionBrief | undefined>((a, m) => (!a || m.lastActiveAt > a.lastActiveAt ? m : a), undefined)
}
