// 团队上下游协议的两个工具在主进程执行（协作面板 P2 T21）：
//   · team_report（成员 → 上级）：接单 / 进度 / 求助 / 交付 / 失败
//   · team_send（上级 → 成员）：追加（原来的「追加一条指令」）/ 验收 / 退回
//
// 为什么在主进程而不是渲染层的 mcpHandler：账本（teamLedger）和收件箱（session.ts）都在主进程，
// 渲染层做只会多绕一趟 IPC；更要紧的是 team_send 原来走 agentChat.send —— 成员正忙时直接被拒，
// 却告诉 AI「这轮结束才会读到」（评审 · 正确性）。现在一律进收件箱，这一轮结束后投。
//
// 会话信息由 session.ts 注入（setTeamToolsHost），不反向 import —— 那边 import 这里的话就成环了。

import { projectRootOf } from '../shared/roleWorktree.ts'
import { TEAM_UP_TYPES, TERMINAL_STATES, type TeamMsgType, type TeamUpType } from '../shared/teamProtocol.ts'
import { postTeamMessage, teamTaskOf } from './teamLedger.ts'

export interface TeamMemberRef {
  id: string
  role?: string
  parentId?: string
  cwd: string
  owner?: string
  alive: boolean
}

export interface TeamToolsHost {
  recordOf(id: string): TeamMemberRef | undefined
  /** 某个会话直接派出去的成员（parentId === id） */
  childrenOf(id: string): TeamMemberRef[]
  /** 不走协议（没有账本任务）的老成员：直接排一条追加进它的收件箱 */
  queuePlain(memberId: string, role: string, change: string): boolean
  /** 谁在等谁（teamTriggers.waitLinks）：返工后再次验收时，点名让看过旧版的人再看一遍。
   *  验收的那一下会把等着的人叫起来，所以要在记账之前问 */
  linksOf?(memberId: string): { after: string[]; by: string[]; next: string[]; held: string[] } | undefined
  /** 用户最近一次跟这个会话说话的时刻。它这一轮要是被成员的消息叫起来的，就是没有 */
  spokeAt?(id: string): number | undefined
}

let host: TeamToolsHost | null = null
export function setTeamToolsHost(h: TeamToolsHost): void { host = h }

export const TEAM_TOOLS = new Set(['team_report', 'team_send'])

/** 验收之后宿主还要做的事（Bot 成员的改动合回 Bot 分支，projectBot/botCrewTree.ts）。
 *  验收消息是同步分发的，监听方那时已经开始合了；这里按成员 id 拿到它的结果，写进回给上级的回执。没有就照旧同步返回 */
let acceptFollowUp: ((memberId: string) => Promise<string | undefined> | undefined) | null = null
export function setAcceptFollowUp(fn: typeof acceptFollowUp): void { acceptFollowUp = fn }

export interface TeamToolCtx { agentSessionId?: string; teamRole?: string }
type Out = { ok: true; data: unknown } | { ok: false; error: string }

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** MCP 入参是扁平的（模型好填），这里按类型拼回协议的 payload */
function reportPayload(type: TeamUpType, a: Record<string, unknown>): Record<string, unknown> {
  switch (type) {
    case 'ack': return { steps: a.steps }
    case 'progress': return { step: a.step, total: a.total, note: a.note }
    case 'ask': return { question: a.question, options: a.options }
    case 'deliver': return { summary: a.summary, paths: a.paths ?? [], selfCheck: a.self_check ?? a.selfCheck }
    case 'fail': return { cause: a.cause, reason: a.reason }
  }
}

const NEXT: Record<TeamUpType, string> = {
  ack: '上级会核对你的计划；没收到追加就照计划做。',
  progress: '进度已更新到面板（不打扰上级）。',
  ask: '已送到上级面前。**停下来等它回话**，别自己猜一个答案接着做。',
  deliver: '已交付，上级会验收。**这一轮到此为止**；被退回会收到理由，改完再交付。',
  fail: '已报失败。由上级决定改派、缩小范围还是告诉用户 —— 不要自己反复重试。'
}

/** 网关走这个：验收那一下要等宿主把成员的改动合回去（acceptFollowUp），结果接在回执后面。其余与 handleTeamTool 一样 */
export async function runTeamTool(tool: string, args: unknown, ctx: TeamToolCtx): Promise<Out> {
  const { out, follow } = teamTool(tool, args, ctx)
  if (!follow || !out.ok) return out
  const note = await follow.catch(() => undefined)
  const data = out.data as { next?: string }
  return note ? { ok: true, data: { ...data, next: data.next ? `${data.next}\n${note}` : note } } : out
}

export function handleTeamTool(tool: string, args: unknown, ctx: TeamToolCtx): Out {
  return teamTool(tool, args, ctx).out
}

function teamTool(tool: string, args: unknown, ctx: TeamToolCtx): { out: Out; follow?: Promise<string | undefined> } {
  const out = teamToolOut(tool, args, ctx)
  const follow = accepted ? acceptFollowUp?.(accepted) : undefined
  accepted = null
  return { out, ...(follow ? { follow } : {}) }
}

/** 这一次调用验收通过的成员（teamToolOut 里记、teamTool 里取走）。同步调用之内用完，不跨调用 */
let accepted: string | null = null

function teamToolOut(tool: string, args: unknown, ctx: TeamToolCtx): Out {
  if (!host) return { ok: false, error: '团队协议还没就绪' }
  const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>
  const me = ctx.agentSessionId ? host.recordOf(ctx.agentSessionId) : undefined

  if (tool === 'team_report') {
    if (!me || me.owner !== 'team' || !me.parentId) {
      return { ok: false, error: 'team_report 只给团队成员用（派你活的对话是你的上级）。你不是团队成员，有事直接回复用户。' }
    }
    const type = str(a.type) as TeamUpType
    if (!(TEAM_UP_TYPES as readonly string[]).includes(type)) return { ok: false, error: `type 只能是 ${TEAM_UP_TYPES.join(' / ')}` }
    const project = projectRootOf(me.cwd)
    if (!teamTaskOf(project, me.id)) {
      return { ok: false, error: '这份活没走上下游协议（老方式派的），不用 team_report：按派活简报交结论就行（让你写 findings.md 就写进去；说了「宿主替你存」就把完整结论写在最后一条回复里），上级会去读。' }
    }
    const r = postTeamMessage(project, { task: me.id, parent: me.parentId, from: me.id, to: me.parentId, type, payload: reportPayload(type, a) })
    if (!r.ok) return { ok: false, error: r.error }
    return { ok: true, data: { sent: true, state: r.task.state, next: NEXT[type] } }
  }

  if (tool === 'team_send') {
    const role = str(a.role)
    if (!role) return { ok: false, error: '要指名给谁：role 是派活时定的那个角色名（team_status 里能看到）' }
    if (!me) return { ok: false, error: '认不出是哪个对话在调（终端里调的不支持 team_send）' }
    const mine = host.childrenOf(me.id)
    // 一段对话里会反复派同名的人（第二件事又派一个 builder）：说的是还没收尾的那个；都收尾了就是最近派的那个（childrenOf 按起会话先后给）
    const named = mine.filter((x) => x.role === role).reverse()
    const open = (x: TeamMemberRef): boolean => {
      const state = teamTaskOf(projectRootOf(x.cwd), x.id)?.state
      return state ? !TERMINAL_STATES.includes(state) : x.alive
    }
    const hit = named.find(open) ?? named[0]
    if (!hit) {
      const names = mine.map((x) => x.role ?? '?')
      return { ok: false, error: `你派出去的人里没有 \`${role}\`。` + (names.length ? `现在有：${names.join('、')}` : '你还没派过人，或者都已经停掉了。') }
    }
    const action = str(a.action) || 'message'
    const project = projectRootOf(hit.cwd)
    const task = teamTaskOf(project, hit.id)
    const text = str(a.message) || str(a.change)
    const reason = str(a.reason) || text
    // 已经验收过的：退回 / 追加都要带上这个标记，协议才肯把它放回运行（teamProtocol.ts 的 reopen）。失败、取消了的不在此列
    const reopen = task?.state === 'accepted' ? { reopen: true as const } : {}
    const upToUser = task?.state === 'escalated'
    if (upToUser && !((host.spokeAt?.(me.id) ?? 0) > task.updatedAt)) {
      return { ok: false, error: `\`${role}\` 的活退回满次了，在等用户拿主意，你先别动它。告诉用户卡在哪、要他定什么；他说了怎么办，再照他说的验收或退回（他也可以直接在面板上定）。` } // i18n-allow: 回给 AI 的工具结果
    }
    if (action === 'accept' || action === 'reject') {
      if (!task) return { ok: false, error: `\`${role}\` 是老方式派的，没有交付可验收；读它的 findings.md 自己判断即可。` }
      const type: TeamMsgType = action
      const links = action === 'accept' ? host.linksOf?.(hit.id) : undefined
      const r = postTeamMessage(project, { task: hit.id, parent: me.id, from: me.id, to: hit.id, type, payload: action === 'reject' ? { reason, ...reopen } : { note: text || undefined } })
      if (!r.ok) return { ok: false, error: r.error }
      const names = (list: string[]): string => list.map((x) => `\`${x}\``).join('、')
      // 验收的是夹在中间的那位，它看的那一份却又退回去改了：等它的人不会开工（teamTriggers 的 settled），不说的话上级会一直等
      const redo = links?.next.length ? names(links.after.filter((x) => mine.some((m) => m.role === x && open(m) && host?.linksOf?.(m.id)?.by.includes(role)))) : ''
      // 返工后再次验收：复核的人看的还是旧版。宿主不会再叫它（它早就开过工了），不提醒就漏了复验
      const recheck = links && r.task.accepts > 1 ? names(links.by) : ''
      const next =
        links && redo ? `已验收，但它看的 ${redo} 又退回去改了，${names(links.next)} 先不开工：等那边改好、你验收以后，用 team_send（action: message）让 \`${role}\` 再看一遍，它说过了再验收它。` // i18n-allow: 回给 AI 的工具结果
          : links && recheck ? `已验收（返工后的第二版）。${recheck} 看的还是旧版：用 team_send（action: message）让它再看一遍，说清改了什么；${links.held.length ? `它也说过了就验收它，${names(links.held)} 才接着开工。` : '它也说过了，再告诉用户做好了。'}` // i18n-allow: 回给 AI 的工具结果
          : action === 'accept' ? '已验收。它的进程稍后会被回收（产出都在 .plans/ 下）；之后复核发现问题，照样能 reject 退回给它接着改。'
          : r.task.state === 'escalated' ? `这是第 ${r.task.rejects} 次退回，已上浮给用户裁决（面板上的上浮卡），**不再退回给它**。告诉用户卡在哪、要他定什么，他说了怎么办再照做。`
          : upToUser ? '照用户说的退回给它了，理由会在它这一轮结束后送到。再没过，还是由用户定。' // i18n-allow: 回给 AI 的工具结果
          : `已退回（第 ${r.task.rejects} 次），理由会在它这一轮结束后送到。再退 ${3 - r.task.rejects} 次就上浮给用户。`
      if (action === 'accept') accepted = hit.id
      return { ok: true, data: { sent: true, state: r.task.state, next } }
    }
    if (action !== 'message' && action !== 'revise') return { ok: false, error: 'action 只能是 message（追加）/ accept（验收）/ reject（退回）' }
    if (!text) return { ok: false, error: 'message 不能为空：一句话说清让它接下来做什么' }
    if (task) {
      // 用户让退回满次的那位再改一次，上级多半用「追加」转达：账上同样是再退一次（revise 不收这种状态）
      const say = upToUser ? { type: 'reject' as const, payload: { reason: text } } : { type: 'revise' as const, payload: { change: text, ...reopen } }
      const r = postTeamMessage(project, { task: hit.id, parent: me.id, from: me.id, to: hit.id, ...say })
      if (!r.ok) return { ok: false, error: r.error }
    } else if (!host.queuePlain(hit.id, role, text)) {
      return { ok: false, error: `\`${role}\` 的会话已经不在了，要继续这块工作得重新派一个。` }
    }
    return {
      ok: true,
      data: {
        sent: true,
        next: '已排进它的收件箱：它这一轮结束后就会读到（进程被回收了会自动接上）。**别重复发**，也别接着轮询 team_status。'
      }
    }
  }
  return { ok: false, error: `未知工具 ${tool}` }
}
