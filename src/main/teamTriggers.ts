// 一份交付被验收后，宿主替上级接着派（协作面板 P2b T29）：
//
//   · 依赖（after）：同一张确认卡上在等这个人的，等的人全部「验收通过」了就起它们（依赖的是验收通过，不是进程结束）。
//     用户在那张卡上已经点过头（卡上逐行写着「等 X 验收后开工」），起的时候不再问 —— 「点过头」只认主进程内存里的指纹（见下）。
//     **只在那一张卡里算**：别的卡上同名的人验收了，叫不起这张卡上的人；停掉、解散、上级另起一张卡之后，还在等的人一并作废（dropWaiters）
//   · 交活触发（角色卡 handoffTo）：比如开发工程师交付被验收 → 叫测试工程师 + 集成工程师。替**这个成员的上级**派
//     （上级是编排者时照常弹批次确认卡；上级是成员时按已批预算判自动放行）。
//     只触发一层：交活触发出来的那批（花名册 via:'handoff'）不再往下触发；宿主代发的交付（proxy）不触发 —— 没经模型自己确认交付，
//     不该因此再花钱（评审 · 成本）；目标里去掉自己（环）。上级是项目 Bot 时不触发：下一步由它安排，再派走它自己的确认卡
//
// 两种都把上游的交付一起带上（args.upstream：角色名 → 它接的是谁的活、改在哪棵树哪条分支），派活简报里写给接手的人。
//
// 真正派活走派活桥：主进程以上级会话的身份调渲染层的 team_spawn（mcpBridge.invokeRenderer，ctx.hostTrigger 只有这里填得进）——
// 闸门、批次确认卡、工作树、简报、花名册全部复用那一套，不另写一份。
//
// **「用户已经点过头」不能从花名册文件里读出来**（2026-10-21，0.4.139 发版前审查）：`.plans/team.json` 在项目里，
// 能写项目文件的 agent（含 Codex 沙箱里的）都能往里塞一批「等待中」成员，原来 after 一触发就带 hostTrigger:'after' 免确认起它们 ——
// 绕过审批花钱，或让宿主替它起一个不受沙箱限制的成员。现在用户（或宿主闸门自动放行）通过的那一刻，主进程经 team:rosterApply 的
// addBatch 在内存里记下这批等待中成员的指纹（notePendingApproved）；after 触发时只有指纹对得上的才免确认派，
// 对不上的退回成 hostTrigger:'user'（渲染层一律弹批次确认卡、从不自动放行），用户看过再说。

import { isRelayParentId } from './projectBot/relayParent.ts'
import { startLater } from './agentChat/botCrew.ts'
import { wasBotSession } from './agentChat/botSession.ts'
import fs from 'node:fs'
import path from 'node:path'
import { rosterRootOf } from './teamRosterStore.ts'
import { cardOf, parseRoster, waitersOn, type RosterAgent, type RosterBatch, type WaitingPick } from '../shared/teamRoster.ts'
import { taskOpen, type TeamEnvelope, type TeamTask, type UpstreamWork } from '../shared/teamProtocol.ts'
import { cleanPath, quoted } from '../shared/taskQuote.ts'
import { treeOf } from '../shared/teamPlacement.ts'
import type { AgentRole } from '../shared/types.ts'

export interface TriggerMember { id: string; role?: string; roleId?: string; parentId?: string; batchId?: string; cwd: string }

export interface TriggerHost {
  recordOf(id: string): TriggerMember | undefined
  /** 某个上级直接派出去的成员（任意一批） */
  childrenOf(parentId: string): TriggerMember[]
  /** project = 花名册所在的项目；账本不一定记在同一处（teamRosterStore.rosterRootOf），由宿主换算 */
  taskOf(project: string, sessionId: string): TeamTask | undefined
  roles(): AgentRole[]
  readRoster(project: string): string | null
  unpend(project: string, batchId: string, role: string): void
  /** 这几位不会再开工了：只管在花名册上标出来，用户点过的头由这边清 */
  drop(project: string, batchId: string, roles: string[]): void
  /** 这次启动的时刻。会话号每次启动都从 1 数、花名册却跨重启留着：更早的批次认的是上一次启动的上级，
   *  同号的新对话不能把它们叫起来。不给 = 不看（单测） */
  since?: number
  /** 上级是谁开的。项目 Bot 不按角色卡自动接力 */
  ownerOf?(id: string): string | undefined
  /** hostTrigger：after = 指纹对得上、用户已批过，免确认；handoff = 交活触发（照常过闸门）；user = 指纹对不上，一律弹卡。
   *  card = 他们原来在哪张卡上：没起成的话，卡上还在等他们的人也开不了工 */
  dispatch(args: Record<string, unknown>, ctx: { agentSessionId: string; project: string; hostTrigger: 'handoff' | 'after' | 'user'; card?: string }): void
}

// ── 用户点过头的等待中成员指纹（只在主进程内存里，重启即清空 —— 旧批次由 host.since 挡住；会话号每次启动从 1 数会撞，别指望它对不上） ──

/** 最多记多少条：够覆盖一次运行里派过的等待中成员；超了丢最早的（丢了的只会退回成弹卡，不会误放） */
const APPROVED_MAX = 256
const approvedPending = new Map<string, string>()
const approvedKey = (project: string, batchId: string, role: string): string => [path.resolve(project), batchId, role].join('\u0000')
/** 派活时会用到的字段全进指纹：改了任意一项（换上级、换任务、换角色卡 / CLI / 模型 / 验收标准、换等谁、改隔离）都算对不上 */
const fingerprint = (b: RosterBatch, a: RosterAgent): string =>
  JSON.stringify([b.parentId ?? '', b.goal, a.role, a.task, a.roleId ?? '', a.cli ?? '', a.model ?? '', a.accept ?? '', a.after ?? [], a.isolation ?? ''])

/** 用户在批次确认卡上点了头（或宿主闸门自动放行）、这一批真起来之后：记下其中「等别人验收后开工」的成员。
 *  **唯一调用方是 `team:rosterApply` 的 addBatch**（agentHistory.ts，guardedHandle 只认工作台主 frame）——
 *  别从花名册文件、MCP 参数或任何 CLI 子进程够得着的地方调它，那样指纹就又能伪造了。 */
export function notePendingApproved(project: string, batch: RosterBatch): void {
  for (const a of batch.agents) {
    if (!a.pending || !a.after?.length) continue
    const k = approvedKey(project, batch.id, a.role)
    approvedPending.delete(k)
    approvedPending.set(k, fingerprint(batch, a))
  }
  while (approvedPending.size > APPROVED_MAX) approvedPending.delete(approvedPending.keys().next().value as string)
}

/** after 触发时：这个成员是不是用户点过头的那一个（指纹逐字对上）。对上即作废 —— 一次点头只放行一次 */
export function takePendingApproved(project: string, batch: RosterBatch, agent: RosterAgent): boolean {
  const k = approvedKey(project, batch.id, agent.role)
  const want = approvedPending.get(k)
  if (want === undefined || want !== fingerprint(batch, agent)) return false
  approvedPending.delete(k)
  return true
}

/** 上级换了会话号（Bot 的对话关掉、下一次会话接手）：只换「上级」那一项，别的一个字不动 ——
 *  用户点头时看过的还是那一行，花名册里别处被改过照样对不上。唯一调用方是 agentChat/botCrewHandover.ts 的 adopt */
export function reparentPendingApproved(from: string, to: string): void {
  for (const [k, print] of approvedPending) {
    const [parent, ...rest] = JSON.parse(print) as unknown[]
    if (parent === from) approvedPending.set(k, JSON.stringify([to, ...rest]))
  }
}

/** 这几位不会再开工了：点过的头作废。花名册里以后又被改回「在等」，也只会退回成弹卡 */
export function dropPendingApproved(project: string, batchId: string, roles: readonly string[]): void {
  for (const role of roles) approvedPending.delete(approvedKey(project, batchId, role))
}

// ── 每张卡上谁的活验收过（只在主进程内存里） ──

/** 验收的是哪个会话、第几个验收的、交的什么。会话停掉了也留着：验收过的人再被停掉，等他的人照样开工，交付也照样带给接手的人 */
interface Passed { id: string; n: number; work: UpstreamWork }
const PASSED_MAX = 512
/** 键同 approvedKey：项目、卡、角色名 */
const passed = new Map<string, Passed>()
let passes = 0

export interface PendingMember { batchId: string; goal: string; role: string; task: string; accept?: string; after: string[] }

/** 这个上级名下点过头、还没开工的人，同名的只留最近派的那一位。
 *  **从指纹里取，不看花名册文件**：它要写进宿主给接手会话的说明里，而那份文件项目里谁都能改 */
export function pendingApprovedOf(parentId: string): PendingMember[] {
  const byRole = new Map<string, PendingMember>()
  for (const [k, print] of approvedPending) {
    const [parent, goal, role, task, , , , accept, after] = JSON.parse(print) as [string, string, string, string, string, string, string, string, string[]]
    if (parent === parentId) byRole.set(role, { batchId: k.split('\u0000')[1], goal, role, task, ...(accept ? { accept } : {}), after })
  }
  return [...byRole.values()]
}

/** 只给单测：清掉记下的指纹与验收记录 */
export function resetPendingApprovedForTest(): void { approvedPending.clear(); passed.clear() }

/** 角色名：kebab-case、≤24 字（同 batchSpec 的 ROLE_RE / ROLE_MAX） */
export function handoffRoleName(target: string, source: string): string {
  const raw = `${target}-${source}`.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-')
  const cut = raw.slice(0, 24).replace(/-+$/, '')
  return /^[a-z]/.test(cut) ? cut : `r-${cut}`.slice(0, 24).replace(/-+$/, '')
}

/** 重派排队成员时带回去的参数。**隔离要原样带上**（2026-11-25）：原来漏了它，派活时写了 `isolation:'worktree'` 的
 *  排队成员被叫起后直接落进主工作区 —— 并发写同一个仓库的静默覆盖（E-07）。套了独立分支角色卡的不靠这个字段，卡自己说了算 */
const agentArgs = (a: RosterAgent): Record<string, unknown> => ({
  role: a.role, task: a.task,
  ...(a.roleId ? { role_id: a.roleId } : {}),
  ...(a.cli ? { cli: a.cli } : {}),
  ...(a.model ? { model: a.model } : {}),
  ...(a.accept ? { accept: a.accept } : {}),
  ...(a.isolation === 'worktree' ? { isolation: 'worktree' } : {})
})

/** 某个上级名下、这次启动以来派的那些 */
const batchesOf = (raw: string | null, parentId: string | undefined, since?: number): RosterBatch[] =>
  parseRoster(raw).batches.filter((b) => b.parentId === parentId && !(since !== undefined && b.at < since))

/** 卡上某一位的活此刻怎样：passed = 验收过、没退回去返工（会话停掉了也算数）；open = 有人正在做，或者交付了等验收。两样都没有 = 等不到他了 */
const standingOn = (card: RosterBatch, mine: RosterBatch[], project: string, host: TriggerHost) => {
  const siblings = host.childrenOf(card.parentId!)
  return (role: string): { passed?: Passed; open: boolean } => {
    const p = passed.get(approvedKey(project, card.id, role))
    return {
      ...(p && host.taskOf(project, p.id)?.state === 'accepted' ? { passed: p } : {}),
      open: siblings.some((s) => s.role === role && taskOpen(host.taskOf(project, s.id)?.state, false) && cardOf(mine, s.batchId, role) === card)
    }
  }
}

export function onTeamAccepted(env: TeamEnvelope, task: TeamTask, host: TriggerHost): { after: string[]; handoff: string[]; unverified: string[] } {
  const out = { after: [] as string[], handoff: [] as string[], unverified: [] as string[] }
  if (env.type !== 'accept' || task.state !== 'accepted') return out
  const member = host.recordOf(env.task)
  if (!member?.parentId) return out
  // A native Bot batch has its own version-bound coordinator. Never consume any sibling's
  // pending bit, trigger a card's handoffTo, or prompt via the legacy path. Only examine
  // the member's host record, not an envelope field or writable workspace roster.
  if (isRelayParentId(member.parentId)) return out
  const project = rosterRootOf(member)
  const roster = parseRoster(host.readRoster(project))
  const batch = member.batchId ? roster.batches.find((b) => b.id === member.batchId) : undefined
  const work: UpstreamWork = { role: member.role ?? member.id, summary: task.delivered?.summary ?? '', paths: task.delivered?.paths ?? [], ...treeOf(member, project) }

  // ── 依赖：他那张确认卡上，在等人的待开工成员 ──
  // 用户点头看的是这一张卡，「等 builder 验收」说的就是卡上这个 builder。同一段对话里会反复派同名的人（第二件事又派一个、
  // 停掉以后另派一个），别的卡上的同名验收了，跟这张卡上等着的人没有关系
  const mine = roster.batches.filter((b) => b.parentId === member.parentId && !(host.since !== undefined && b.at < host.since))
  const card = member.role ? cardOf(mine, member.batchId, member.role) : undefined
  if (card) {
    const keyOf = (role: string): string => approvedKey(project, card.id, role)
    passed.delete(keyOf(member.role!))
    passed.set(keyOf(member.role!), { id: member.id, n: ++passes, work })
    if (passed.size > PASSED_MAX) passed.delete(passed.keys().next().value as string)
    const standing = standingOn(card, mine, project, host)
    /** 他那份过关了没有：验收过、没退回去返工、没换人重做；他自己也是等别人才开工的，那几位得在他之前就过关 ——
     *  开发返工后再验收时，复核看的还是旧版，排在复核后面的人先不开工（先后严格递减，卡上写成环也转不进去） */
    const settled = (role: string, before: number): boolean => {
      const { passed: p, open } = standing(role)
      return !!p && !open && p.n < before && (card.agents.find((a) => a.role === role)?.after ?? []).every((r) => settled(r, p.n))
    }
    const ready = card.agents.filter((a) => a.pending && a.after?.length && a.after.every((r) => settled(r, Infinity)))
    for (const a of ready) host.unpend(project, card.id, a.role)
    // 指纹对得上的 = 用户在原确认卡上看过的那一行，免确认起；对不上的（花名册被改过 / 塞进来的）退回成弹卡，不自动派
    const approved = ready.filter((a) => takePendingApproved(project, card, a))
    const unverified = ready.filter((a) => !approved.includes(a))
    const start = (list: RosterAgent[], hostTrigger: 'after' | 'user'): void => {
      if (!list.length) return
      const upstream = Object.fromEntries(list.map((a) => [a.role, a.after!.map((r) => passed.get(keyOf(r))!.work)]))
      const args = { goal: card.goal, agents: list.map(agentArgs), upstream }, ctx = { agentSessionId: card.parentId!, project, hostTrigger, card: card.id }
      // Bot 的会话刚关、还没人接手（用户在面板上直接验收了上游）：记着，接手以后再起
      if (!startLater(ctx.agentSessionId, args, ctx)) host.dispatch(args, ctx)
    }
    start(approved, 'after')
    start(unverified, 'user')
    out.after.push(...approved.map((a) => a.role))
    out.unverified.push(...unverified.map((a) => a.role))
  }

  // ── 交活触发 ──
  // 项目 Bot 当上级时不触发：下一步叫谁由它自己安排（再派照样弹确认卡），宿主再按角色卡叫一遍就重了。
  // 验收过又退回、改好再验收的也不触发：第一次验收时已经叫过
  // Bot 的会话已经关了也算（wasBotSession）：不然它一关，用户在面板上点一下验收就会按角色卡多叫出两个人
  if (host.ownerOf?.(member.parentId) === 'bot' || wasBotSession(member.parentId) || task.accepts > 1) return out
  if (batch?.via === 'handoff' || task.delivered?.proxy) return out
  const roleCard = member.roleId ? host.roles().find((r) => r.id === member.roleId) : undefined
  const targets = (roleCard?.handoffTo ?? []).filter((id) => id !== member.roleId && host.roles().some((r) => r.id === id))
  if (!targets.length) return out
  const source = member.role ?? member.id
  // 成员写的摘要和路径只能出现在引号里；限长留足收尾的引号，下面截到 500 字时截的是路径
  const summary = quoted(task.delivered?.summary, 200) || '没写' // i18n-allow: 发给 AI 的原文
  const paths = task.delivered?.paths?.length ? task.delivered.paths.map((p) => `\`${cleanPath(p)}\``).join('、') : '（没列产物，读 .plans/' + source + '/）' // i18n-allow: 发给 AI 的原文
  const agents = targets.map((id) => ({
    role: handoffRoleName(id, source),
    role_id: id,
    task: `接 \`${source}\` 的交付做你这个岗位的事。交付摘要：${summary}。产物：${paths}`.slice(0, 500) // i18n-allow: 发给 AI 的原文
  }))
  const upstream = Object.fromEntries(agents.map((a) => [a.role, [work]]))
  host.dispatch({ goal: (batch?.goal ? `${batch.goal} —— ` : '') + `接 ${source} 的交付`, agents, upstream }, { agentSessionId: member.parentId, project, hostTrigger: 'handoff' }) // i18n-allow: 发给 AI 的原文
  out.handoff.push(...agents.map((a) => a.role))
  return out
}

/**
 * 一位成员停掉了（用户停的、上级解散的）：等他验收的人 —— 连同再往后等「他们」的 —— 不会再开工；他自己派出去、还在等别人的也一样。
 * 点过的头清掉、花名册标出来，不然以后别处又有谁验收，旧的人会带着旧任务冒出来。返回他那张卡上作废的名字，给上级的话里要点名。
 * `done` = 他那份已经验收过：那份结果还算数，等他的人照样开工，只作废他自己派的那些
 */
export function dropWaiters(m: TriggerMember, done: boolean, host: TriggerHost): string[] {
  if (m.parentId && isRelayParentId(m.parentId)) return []
  const project = rosterRootOf(m)
  const card = done || !m.role ? undefined : cardOf(batchesOf(host.readRoster(project), m.parentId, host.since), m.batchId, m.role)
  const out = card ? dropOn(project, card, waitersOn(card, [m.role!]), host) : []
  dropWaiting(project, m.id, {}, host)
  return out
}

const dropOn = (project: string, card: RosterBatch, roles: string[], host: TriggerHost): string[] => {
  if (roles.length) { dropPendingApproved(project, card.id, roles); host.drop(project, card.id, roles) }
  return roles
}

/**
 * 一个上级名下还在等着开工的，挑出来作废，返回名字（要说给人听）。整队解散、只不要还没开工的某一位、用户「全部叫停」这一批都走这里；
 * 上级另起一张卡时清旧卡也走这里（stale）—— 不清的话他们一直写着「在等」，哪天旧的那位被用户点了重试、又验收了，旧的人会带着旧任务冒出来
 */
export function dropWaiting(project: string, parentId: string, pick: WaitingPick, host: TriggerHost): string[] {
  if (isRelayParentId(parentId)) return []
  const mine = batchesOf(host.readRoster(project), parentId, host.since)
  const names = mine.filter((b) => !pick.batches || pick.batches.includes(b.id)).flatMap((card) => {
    const waiting = card.agents.filter((a) => a.pending).map((a) => a.role)
    const standing = standingOn(card, mine, project, host)
    const lost = (a: RosterAgent): boolean => { const s = a.pending ? undefined : standing(a.role); return a.dropped === true || (!!s && !s.passed && !s.open) }
    let roles = waiting
    if (pick.role !== undefined) roles = waiting.includes(pick.role) ? [pick.role, ...waitersOn(card, [pick.role])] : []
    if (pick.stale) { const gone = waitersOn(card, card.agents.filter(lost).map((a) => a.role)); roles = roles.filter((r) => gone.includes(r)) }
    return dropOn(project, card, roles, host)
  })
  return [...new Set(names)]
}

/** 轮到他开工却没起成（起不来、用户没点头）：他没有会话，没有人能点「重试一次」，等他的、再往后的都不会开工了，一并作废，返回名字。
 *  他自己点过的头也清掉：对不上指纹、弹了卡又没点头的，那一条还留着。
 *  按卡号认，不看上级是谁：卡开着的那几分钟里 Bot 可能换过会话，花名册上的上级已经是新的号 */
export function dropUnstarted(project: string, batchId: string, role: string, host: TriggerHost): string[] {
  dropPendingApproved(project, batchId, [role])
  const card = parseRoster(host.readRoster(project)).batches.find((b) => b.id === batchId)
  return card ? dropOn(project, card, waitersOn(card, [role]), host) : []
}

/** 谁在等谁：after = 它等的人（复核的人 → 它看的是谁）；by = 等过它、已经开工的人；next = 还在等它的人；
 *  stuck = 它没做成的话谁都开不了工（等它的，和等「等它的人」的）；
 *  held = 在等 by 那几位的：它返工以后，得先让看过旧版的人再看一遍，才轮得到他们（等别人的不算）。
 *  只用来给上级提个醒（没过退给谁、改好后找谁再看一遍、改派时把谁一起写上），**不是放行依据** —— 花名册在项目里，谁都能改 */
export function waitLinks(raw: string | null, m: TriggerMember, since?: number): { after: string[]; by: string[]; next: string[]; stuck: string[]; held: string[] } {
  const mine = batchesOf(raw, m.parentId, since)
  const card = m.role && m.parentId ? cardOf(mine, m.batchId, m.role) : undefined
  if (!card) return { after: [], by: [], next: [], stuck: [], held: [] }
  const waiting = card.agents.filter((a) => !a.dropped && a.after?.includes(m.role!))
  const by = waiting.filter((a) => !a.pending).map((a) => a.role)
  return {
    after: card.agents.find((a) => a.role === m.role)?.after ?? [],
    by,
    next: waiting.filter((a) => a.pending).map((a) => a.role),
    stuck: waitersOn(card, [m.role!]),
    held: waitersOn(card, by)
  }
}

/** 读花名册原文（交给 parseRoster 容错） */
export function readRosterFile(file: string): string | null {
  try { return fs.readFileSync(file, 'utf8') } catch { return null }
}
