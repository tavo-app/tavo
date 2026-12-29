// 项目 Bot 派真成员时，渲染层这一侧多守的几条，以及回给它的话。纯函数，node --test 直接跑。
//
// 派工本身和普通对话走同一条路（mcpHandler 的 team_spawn：确认卡 → 工作树 → 成员会话 → 花名册），这里只放 Bot 不一样的地方：
//   · 能写文件的岗位一律独立工作树；这个仓库开不出来就不派，说清原因
//   · 一次只带一批：自己派的人还没收尾就不再派新的；别的对话派的人不挡它
//   · 只看、只停自己派出去的人
// 回给它的话另写一套：普通对话那套（「看这段对话右侧的协作」「按单会话继续做」「带 wait 再调一次」）对它不成立 ——
// 交付会自己送到它手里，而「按单会话继续做」等于叫它自己动手改项目。
// 「每次都弹确认卡」在 mcpHandler：Bot 自己调本来就弹，它派出去的人再往下派时不走自动放行（memberAsk.why = 'bot'）。

import type { SessionBrief } from '../../../../shared/agentChat'
import type { AgentRole, GitStatus } from '../../../../shared/types'
import { waitersOn, type Roster } from '../../../../shared/teamRoster.ts'
import { DELIVER_SUMMARY_MAX, memberUp, taskOpen, type TeamTaskState, type UpstreamWork } from '../../../../shared/teamProtocol.ts'
import { belongsToProject } from '../../../../shared/teamWorktree.ts'
import { stripMarkersDeep } from '../../../../shared/roomTasks.ts'
import { subtreeOf } from './delegation.ts'

const names = (list: readonly string[]): string => list.map((r) => `\`${r}\``).join('、')

// ── 派之前 ──────────────────────────────────────────────────────────────

/** 自己直接派的人里还没收尾的。他们再往下派的不算：那一层由他们验收，Bot 插不上手 */
export function openCrew(id: string, briefs: readonly SessionBrief[]): SessionBrief[] {
  return briefs.filter((b) => b.owner === 'team' && b.parentId === id && taskOpen(b.teamTask?.state, memberUp(b)))
}

/** 这个项目里别的队伍正占着的名字：没收尾的、还在等着开工的。成员的结论按名字存在 .plans/<名字>/，两队同名会互相盖掉，
 *  照交付里的路径打开看到的是另一队的。普通对话派人也过这一条。自己名下的不算：没收尾的另有一条挡着，收尾了的接着用同一个名字很正常 */
export function namesElsewhere(callerId: string | undefined, projectPath: string, all: readonly SessionBrief[], roster: Roster, since: number): string[] {
  const open = all.filter((b) => b.owner === 'team' && b.parentId !== callerId && belongsToProject(b.cwd, projectPath) && taskOpen(b.teamTask?.state, memberUp(b)))
  return [...new Set([...open.map((b) => b.role ?? ''), ...waitingIn(roster, since, (parentId) => parentId !== callerId).map((w) => w.role)])]
}

/** `clash` = 撞了的名字 → 换成什么。`template` = 这次是按模板派的：模板里的名字改不了，写一个新名字只会多出一个人 */
export function nameClash(clash: readonly (readonly [string, string])[], template = false): string {
  return `没有派：${names(clash.map(([was]) => was))} 这个项目里另一队人正用着。成员的结论按名字存在 .plans/<名字>/，同名会互相盖掉。` + // i18n-allow: 发给 AI 的原文
    `换个名字马上再派一次：${clash.map(([was, now]) => `\`${was}\` → \`${now}\``).join('、')}；别人的 after 和任务里写到它的一起改，role_id 不用变。这不是用户拒绝，不用问他。` + // i18n-allow: 发给 AI 的原文
    (template ? '模板里的名字改不了：这次别带 template，把每个人都写进 agents（role、role_id、task、after）。' : '') // i18n-allow: 发给 AI 的原文
}

/** 一个会话看得到、停得到哪些成员（team_status 与 team_dissolve 共用）。Bot 只有自己派出去的，隔几层都算；
 *  普通对话是这个项目里的成员，但 Bot 的队伍不算：那是 Bot 在带的人，普通对话收尾时不能顺手把他们停了 */
export function crewInSight(all: readonly SessionBrief[], bot: string | undefined, projectPath: string | undefined): SessionBrief[] {
  return bot ? subtreeOf(bot, all) : all.filter((x) => x.owner === 'team' && !x.botCrew && (!projectPath || belongsToProject(x.cwd, projectPath)))
}

/** 派出去的人要等窗格挂上、起会话那一步走完，会话表里才查得到。派人这一步等他们都登记上再回话：不等的话，派活的那段对话
 *  紧接着说完，那一刻查不到自己派出去的人，当场就报完成了（crewWait.ts）。起不来的、停在别的确认上的不死等 */
export async function untilListed(leaves: readonly string[], listed: (leafId: string) => boolean, maxMs = 5000): Promise<void> {
  for (const end = Date.now() + maxMs; Date.now() < end && !leaves.every(listed); ) await new Promise((r) => setTimeout(r, 50))
}

/** Bot 的编号（main/projectBot/identityStore.ts 的 randomUUID）；普通对话派的记的是画布节点号 `cnode-…` */
const BOT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/** 普通对话问「最近派过什么」时看的花名册：Bot 的队伍去掉，那不是它派的。Bot 派的记着是哪个 Bot；
 *  它的人再往下派的只记了上级的会话号 —— 号每次启动从 1 数，只认 `since`（这个窗口打开的时刻）以来的 */
export function withoutBotCrews(roster: Roster, all: readonly SessionBrief[], since: number): Roster {
  const crew = new Set(all.filter((b) => b.botCrew).map((b) => b.id))
  return { ...roster, batches: roster.batches.filter((b) => !(b.origin && BOT_ID.test(b.origin.moduleId)) && !(b.parentId && b.at >= since && crew.has(b.parentId))) }
}

/** Bot 说要停谁：什么都没带 = 整队（空串）；带了东西就得是 role 里写着一个人的名字，不然回 null。
 *  写成数组、空串、别的参数名的别当成「没带」：它只想停一位，结果整队都停了。`*` = 整队，留给非得填点什么的模型 */
export function stopWho(args: Readonly<Record<string, unknown>>): string | null {
  if (args.role === '*' || !Object.keys(args).some((k) => !k.startsWith('_'))) return ''
  return typeof args.role === 'string' && args.role.trim() ? args.role.trim() : null
}

/** 停谁没写对：一个都没停 */
export const STOP_WHO = '没有停任何人：只停一位就在 role 里写它的名字（一次一位，字符串）；整队都停就什么参数都不带（或者 role 写 *）。' // i18n-allow: 发给 AI 的原文

/** 只停一位时说的是谁：自己直接派的同名的人里，open = 还没收尾的，last = 最近派的。没有 open 时先看花名册上有没有同名的在等着开工（还没有会话） */
export function oneToStop(all: readonly SessionBrief[], id: string, role: string): { open?: SessionBrief; last?: SessionBrief } {
  const same = all.filter((b) => b.owner === 'team' && b.parentId === id && b.role === role).sort((a, b) => b.startedAt - a.startedAt)
  return { open: openCrew(id, same)[0], last: same[0] }
}

/** 点名要停的那位找不着：名字写错了、早就停掉了。列出现在有谁，它才改得对 */
export function noSuchMember(role: string, have: readonly string[]): string {
  const list = [...new Set(have)]
  return `你名下${list.length ? `没有叫 ${names([role])} 的人，现在有：${names(list)}。` : `没有还开着的成员，${names([role])} 不用停。`}` // i18n-allow: 发给 AI 的原文
}

/** 说给 AI 听的一行：这个人到哪一步了，还在不在动 */
export interface CrewRow {
  role: string
  state?: TeamTaskState
  /** 只给没走交付协议的人用 */
  running: boolean
  /** 账上没收尾，人却停在那里了：话说完了、没有交付，也不在等谁 */
  stopped?: boolean
  /** 停在等用户：要他点头，或者回一张征询卡 */
  user?: boolean
}

export function crewRow(b: SessionBrief, all: readonly SessionBrief[]): CrewRow {
  const going = b.teamTask?.state === 'assigned' || b.teamTask?.state === 'running'
  const idle = b.busy === false && !b.queued && !b.recovering && !b.waking
  return {
    role: b.role ?? b.id, state: b.teamTask?.state, running: memberUp(b),
    // 自己也派了人、还没收尾的，是在等那几位
    ...(going && b.attention ? { user: true } : going && idle && !openCrew(b.id, all).length ? { stopped: true } : {})
  }
}

const OPEN_ZH: Partial<Record<TeamTaskState, string>> = { delivered: '交付了等你验收', waiting: '在等你回话', escalated: '退回满次、在等用户拿主意' } // i18n-allow: 发给 AI 的原文

export function crewRefusal(open: readonly CrewRow[]): string {
  const where = (r: CrewRow): string => (r.user ? '在等用户' : r.stopped ? '停下来了，没有交付' : (r.state && OPEN_ZH[r.state]) ?? '还在干') // i18n-allow: 发给 AI 的原文
  return `你上一批派出去的人还没收尾：${open.map((r) => `\`${r.role}\`（${where(r)}）`).join('、')}。先把他们处理完再派新的：` + // i18n-allow: 发给 AI 的原文
    '交付了的用 team_send（action: accept / reject）验收或退回；问你的、停下来的用 team_send（action: message）回话；' + // i18n-allow: 发给 AI 的原文
    '只是其中一位不要了，用 team_dissolve（role 写它的名字）停那一位；整件事不做了或者要换一批人，先 team_dissolve 全停掉（改动和产出都留着）再派。' // i18n-allow: 发给 AI 的原文
}

/** 能写文件的岗位一律写上独立工作树。**不看派活方写没写**：只有角色卡明写了不许改文件的（caps.write === false）才留在主工作区，没套卡的按能写算 */
export function isolateWriters<T extends { role: string; roleId?: string; isolation?: 'worktree' | 'none' }>(
  agents: readonly T[],
  cardOf: (roleId: string) => AgentRole | undefined
): { agents: T[]; writers: string[] } {
  const writers: string[] = []
  const out = agents.map((a) => {
    if (a.roleId && cardOf(a.roleId)?.caps?.write === false) return a
    writers.push(a.role)
    return { ...a, isolation: 'worktree' as const }
  })
  return { agents: out, writers }
}

/** 这个项目开不开得出能用的独立工作树。null = 开得出，或者问不出来（让建树那一步给真实结果）。
 *  一次提交都没有的仓库要单独挡：git 照样建得出树，但那棵树是空的，人到了里面什么都看不到 */
export function treeBlocker(status: GitStatus | null): 'repo' | 'commit' | null {
  if (!status) return null
  return !status.isRepo ? 'repo' : status.unborn ? 'commit' : null
}

/** 开不出独立工作树、写文件的人不派时回给 AI 的话。用户在面板上亲手派的不用这段，走词典 teamUi.batch.noTree.* */
export function writersRefusal(why: 'repo' | 'commit', writers: readonly string[]): string {
  const readers = '只要查、只要审的活可以照派（role_id：scout 架构师 / inspector 测试工程师 / fetcher 资料员）。' // i18n-allow: 发给 AI 的原文
  return why === 'repo'
    ? `没有派：${names(writers)} 要改文件，必须在独立工作树里改，而这个项目还不是 git 仓库，开不出来。` + // i18n-allow: 发给 AI 的原文
      `先问用户：要不要把这个目录建成 git 仓库并提交一次（git init、git add、git commit）。他同意了你来做，做完再派。${readers}` // i18n-allow: 发给 AI 的原文
    : `没有派：${names(writers)} 要改文件，必须在独立工作树里改，而这个仓库一次提交都没有，新开的工作树会是空的。` + // i18n-allow: 发给 AI 的原文
      `先问用户：要不要把现在的文件提交一次（git add、git commit）。他同意了你来做，做完再派。${readers}` // i18n-allow: 发给 AI 的原文
}

/** 宿主和队伍自己写的东西：派过一次就会有，不是用户的改动。docs/roles/ 是某个岗位第一次上岗时宿主生成的章程（main/roles/roleCharter.ts） */
const HOST_FILES = /(^|\/)(\.(plans|eas|worktrees)|docs\/roles)(\/|$)/

/** git 把整个没跟踪过的目录合成一行：项目原来没有 docs/ 时，章程一生成就只看得见 `docs/`。
 *  给出这一行，调用方看一眼里面有什么再交给 uncommittedCount —— 不然派过一次以后，次次都说有改动没提交 */
export function foldedDocs(status: GitStatus | null): string | undefined {
  return status?.files.find((f) => f.untracked && /(^|\/)docs\/$/.test(f.path))?.path
}

/** 有几处没提交的改动。成员的工作树从最近一次提交开出来，看不到它们 —— 确认卡和回执里都要写明。
 *  `docsHold` = foldedDocs 那个目录里的东西；没看成就不给，那一行照算 */
export function uncommittedCount(status: GitStatus | null, docsHold?: readonly string[]): number {
  if (!status?.isRepo) return 0
  const charters = docsHold?.every((n) => n === 'roles' || n.startsWith('.')) ? foldedDocs(status) : undefined
  return status.files.filter((f) => !HOST_FILES.test(f.path) && f.path !== charters).length
}

// ── 落在哪 ──────────────────────────────────────────────────────────────

/** Bot 的窗格不在画布上（在分屏里，或者切走了），或者是它派的人在往下派：落在这个项目的第一块顶层画布区。
 *  一块都没有也照派（frameId 空着）—— 只是没有地方记协作预算 */
export function botPlace(
  at: { projectId?: string; cwd?: string },
  projects: readonly { id: string; path: string }[],
  frames: readonly { id: string; projectId: string | null; parentId?: string | null }[]
): { frameId: string; projectId: string; projectPath: string } | null {
  // 按目录认时取最长的：项目可以开在另一个项目的 .worktrees/ 里，两个都对得上
  const project = at.projectId
    ? projects.find((p) => p.id === at.projectId)
    : projects.filter((p) => at.cwd && belongsToProject(at.cwd, p.path)).sort((a, b) => b.path.length - a.path.length)[0]
  if (!project) return null
  return { frameId: frames.find((f) => !f.parentId && f.projectId === project.id)?.id ?? '', projectId: project.id, projectPath: project.path }
}

// ── 接的是谁的活 ────────────────────────────────────────────────────────

const ROLE = /^[a-z][a-z0-9-]{0,23}$/
const TREE = /^\.worktrees\/[a-zA-Z0-9_-]+$/
const BRANCH = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,199}$/

/** 主进程替上级接着派人时带来的上游交付（main/teamTriggers.ts）→ 能安全写进简报的形状。摘要是成员写的，不可信：限长、剥掉机读标记。
 *  **只在 ctx.hostTrigger 有值时用** —— 模型自己调 team_spawn 时写的 upstream 一律不看 */
export function upstreamOf(raw: unknown): Record<string, UpstreamWork[]> {
  const out: Record<string, UpstreamWork[]> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  const clean = (v: unknown, max: number): string => (typeof v === 'string' && v.length <= max ? stripMarkersDeep(v) : '')
  for (const [role, list] of Object.entries(raw)) {
    if (!ROLE.test(role) || !Array.isArray(list)) continue
    const works = list.slice(0, 6).flatMap((w): UpstreamWork[] => {
      if (!w || typeof w !== 'object' || !ROLE.test(String(w.role))) return []
      const tree = typeof w.worktree === 'string' && TREE.test(w.worktree) ? w.worktree : undefined
      return [{
        role: w.role,
        summary: clean(w.summary, DELIVER_SUMMARY_MAX),
        paths: (Array.isArray(w.paths) ? w.paths : []).slice(0, 10).map((p: unknown) => clean(p, 300)).filter(Boolean),
        ...(tree ? { worktree: tree, ...(typeof w.branch === 'string' && BRANCH.test(w.branch) ? { branch: w.branch } : {}) } : {})
      }]
    })
    if (works.length) out[role] = works
  }
  return out
}

// ── 派之后 ──────────────────────────────────────────────────────────────

export interface WaitingAgent { role: string; after: string[] }

/** 花名册里还在等人、没开工的。会话号每次启动从 1 数、花名册却跨重启留着，所以只认 `since`（这个窗口打开的时刻）以来派的。
 *  不会再开工的在花名册上已经标成作废了（main/teamTriggers.ts 的 dropWaiting），这里不另外猜 */
export function waitingCrew(roster: Roster, callerId: string, since: number): WaitingAgent[] {
  return waitingIn(roster, since, (parentId) => parentId === callerId)
}

function waitingIn(roster: Roster, since: number, whose: (parentId: string | undefined) => boolean): WaitingAgent[] {
  return roster.batches.filter((b) => whose(b.parentId) && b.at >= since)
    .flatMap((b) => b.agents.filter((a) => a.pending && a.after?.length).map((a) => ({ role: a.role, after: a.after! })))
}

/** 还没开工、这次一并作废的人。不点名的话它以为那几位到时候还会自己起来。`again` = 新的一张卡上又写了的：那几位照样会做，不用提 */
export function clearedNote(cleared: readonly string[], again: readonly string[] = []): string {
  const gone = cleared.filter((r) => !again.includes(r))
  return gone.length ? `${names(gone)} 还在等别人、没有开工，这次一并作废，不会再开工。还要做就重新派。` : '' // i18n-allow: 发给 AI 的原文
}

/** 没有点头。`reason` 有值 = 不是用户拒绝的（没人处理、超时） */
export function declinedNote(reason?: string): string {
  return reason
    ? `没有派：${reason}。告诉用户这件事还等他点头，他回一句你再派。别自己动手改项目文件。` // i18n-allow: 发给 AI 的原文
    : '没有派：用户在确认卡上点了「算了」。别自己动手改项目文件，也别马上再派一次 —— 用一两句话问他想怎么调（换人、缩小范围，还是先不做），等他回答。' // i18n-allow: 发给 AI 的原文
}

const waitingLine = (w: WaitingAgent): string => `\`${w.role}\` 在等 ${names(w.after)} 验收通过，到时宿主自动起，不用你再派，也不会再弹卡。` // i18n-allow: 发给 AI 的原文

export function spawnedNote(o: { started: readonly string[]; waiting: readonly WaitingAgent[]; dirty: number; cleared?: readonly string[] }): string {
  const cleared = clearedNote(o.cleared ?? [], [...o.started, ...o.waiting.map((w) => w.role)])
  return [
    `已经开工：${names(o.started)}。`, // i18n-allow: 发给 AI 的原文
    ...o.waiting.map(waitingLine),
    ...(cleared ? [cleared] : []),
    ...(o.dirty ? [`项目里有 ${o.dirty} 处没提交的改动，成员的工作树从最近一次提交开出来，看不到它们。把这一点告诉用户。`] : []), // i18n-allow: 发给 AI 的原文
    '用一两句话告诉用户派了谁、各做什么，然后结束这一轮。不要替他们干活，也不用反复查进度：', // i18n-allow: 发给 AI 的原文
    '他们交付时宿主会把【团队消息】送到你这里，你读产物、对照验收标准，用 team_send（action: accept / reject）验收或退回。' // i18n-allow: 发给 AI 的原文
  ].join('\n')
}

/** Bot 问进度：按每个人现在到哪一步，说它该做什么。`rows` 按派的先后排，同名的以最后一位为准 */
export function crewStatusNote(rows: readonly CrewRow[], waiting: readonly WaitingAgent[]): string {
  const pick = (want: (r: CrewRow) => unknown): string[] => rows.filter(want).map((r) => r.role)
  const of = (...states: TeamTaskState[]): string[] => pick((r) => r.state && states.includes(r.state) && !r.stopped && !r.user)
  const line = (list: string[], text: string): string[] => (list.length ? [`${names(list)} ${text}`] : [])
  // 等的人没做成 / 停掉了，就等不到了，再往后等「他们」的也一样。名字还在等着开工的，说的是新的那位，不看上一批的结果
  const lost = [...new Map(rows.map((r) => [r.role, r.state]))].flatMap(([role, s]) => ((s === 'failed' || s === 'cancelled') && !waiting.some((w) => w.role === role) ? [role] : []))
  const held = waitersOn({ agents: waiting.map((w) => ({ ...w, task: '', pending: true })) }, lost)
  return [
    ...line(of('delivered'), '交付了，等你验收：读产物，用 team_send（action: accept / reject）。'), // i18n-allow: 发给 AI 的原文
    ...line(of('waiting'), '在问你：用 team_send（action: message）回话，答不了就问用户。'), // i18n-allow: 发给 AI 的原文
    ...line(of('escalated'), '退回满次了，在等用户拿主意，你先别动。'), // i18n-allow: 发给 AI 的原文
    ...line(pick((r) => r.stopped), '停下来了，没有交付：要它接着做用 team_send（action: message）跟它说，不要了用 team_dissolve（role 写它的名字）只停这一位。'), // i18n-allow: 发给 AI 的原文
    ...line(pick((r) => r.user), '停下来在等用户（要他点头，或者回一张卡）。告诉用户一声，你先别动。'), // i18n-allow: 发给 AI 的原文
    ...line([...of('pending', 'assigned', 'running'), ...pick((r) => !r.state && r.running)], '还在干。不用等、也不用反复查：交付时宿主会把【团队消息】送到你这里。'), // i18n-allow: 发给 AI 的原文
    ...waiting.filter((w) => !held.includes(w.role)).map(waitingLine),
    ...line(held, '等的人没做成，开不了工。改派的时候把它们一起写上。'), // i18n-allow: 发给 AI 的原文
    ...line(of('accepted'), '已经验收。发现问题照样能退回（team_send action: reject），原来的人接着改。'), // i18n-allow: 发给 AI 的原文
    ...line(of('failed'), '没做成。失败不会自动重试：决定改派、缩小范围，还是告诉用户。'), // i18n-allow: 发给 AI 的原文
    ...line(of('cancelled'), '已经取消。'), // i18n-allow: 发给 AI 的原文
    ...line(rows.filter((r) => !r.state && !r.running).map((r) => r.role), '已经退出，没走交付。去 .plans/<role>/findings.md 看它留下了什么。') // i18n-allow: 发给 AI 的原文
  ].join('\n')
}
