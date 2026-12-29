// Bot 的会话关了、派出去的人还没收尾：记着他们归哪段对话，攒着他们这期间说的话，等下一次会话接手。
//
// 什么时候会这样：用户改了权限档位、账号或 Bot 的资料（会话认的就是这几样，变了必须关，见 projectBot/toolConversation.ts），
// 或者那段会话出错了。成员是各自的进程，照样在干；可他们的上级只剩一个号 —— 不管的话，交的活、问的话没有人收。
//
// **只在内存**：窗口关了、页面重载、应用退出时成员本来就跟着停（session.ts 的 killAgentChatSessionsForWebContents），没有要接的人。
// 这里只管记账。谁有资格接手在 toolConversation.ts 定，怎么接（改上级、改花名册、投消息）在 botCrewHandover.ts。

import type { BotConversationKey } from '../../shared/botConversation.ts'
import type { HandoverMember } from '../../shared/botTeamTools.ts'
import { rosterRootOf } from '../teamRosterStore.ts'
import { treeOf } from '../../shared/teamPlacement.ts'
import { memberUp, taskOpen, type TeamMessageItem, type TeamTask } from '../../shared/teamProtocol.ts'
import type { PendingMember, TriggerHost } from '../teamTriggers.ts'
import { enqueueTeamItem, type InboxDir, type TeamInbox } from './teamInbox.ts'

type LaterStart = { args: Parameters<TriggerHost['dispatch']>[0]; ctx: Parameters<TriggerHost['dispatch']>[1] }

export interface LeftCrew {
  key: BotConversationKey
  wcId: number
  /** 原来那个会话用的哪家。Bot 换了引擎，原来那段对话就接不上了 */
  cli: string
  /** 会话关了以后，那段对话还接不接得回上下文（Codex 不行） */
  resumable: boolean
  inbox?: TeamInbox
  /** 等的人已经验收通过、该开工了，可没有上级替他派。用户在确认卡上点过头，接手以后照起 */
  later: LaterStart[]
}

const left = new Map<string, LeftCrew>()
/** 旧会话号 → 接手的会话号。确认卡能开好几分钟，这期间换了会话，人起来时报的还是旧号 */
const heirs = new Map<string, string>()

export function leaveCrew(id: string, crew: Omit<LeftCrew, 'later'>): void {
  left.set(id, { ...crew, later: [] })
}

export function leftCrew(id: string | undefined): LeftCrew | undefined {
  return id ? left.get(id) : undefined
}

/** 这个 Bot 在这个窗口里留下、还没人接手的，先留下的在前 */
export function leftCrewsOf(wcId: number, k: Pick<BotConversationKey, 'projectId' | 'botId'>): ({ id: string } & LeftCrew)[] {
  return [...left].flatMap(([id, c]) => (c.wcId === wcId && c.key.projectId === k.projectId && c.key.botId === k.botId ? [{ id, ...c }] : []))
}

/** 有话给已经关掉的 Bot：攒着等接手。返回 false = 不是这种会话，这句话真没人收 */
export function keepForCrew(id: string, dir: InboxDir, item: TeamMessageItem, opts: { merge?: boolean; ready?: boolean }, now: number): boolean {
  const crew = left.get(id)
  if (!crew) return false
  crew.inbox = enqueueTeamItem(crew.inbox, dir, item, opts, now)
  return true
}

/** 宿主要替已经关掉的 Bot 派工：记着，接手以后再起。返回 false = 不是这种会话 */
export function startLater(id: string, args: LaterStart['args'], ctx: LaterStart['ctx']): boolean {
  const crew = left.get(id)
  if (!crew) return false
  crew.later.push({ args, ctx })
  return true
}

/** 接手：取走即清，以后找这个旧号的都转给 `heir` */
export function takeCrew(id: string, heir: string): LeftCrew | undefined {
  const crew = left.get(id)
  if (!crew) return undefined
  left.delete(id)
  heirs.set(id, heir)
  return crew
}

/** 这个号现在该找谁：被接手过就是接手的那个会话（可能换过不止一次），没有就是它自己 */
export function heirOf(id: string): string {
  let to = id
  for (let next = heirs.get(to); next; next = heirs.get(to)) to = next
  return to
}

/** 一位成员：会话表里那一行，加上账本里他那份活 */
export interface CrewMember { id: string; role?: string; roleId?: string; batchId?: string; cwd: string; alive: boolean; busy?: boolean; queued?: boolean; task?: TeamTask }

/** 批次是哪一刻派的（号就是毫秒时间戳） */
const bornAt = (batchId: string | undefined): number => Number(/^b-(\d+)$/.exec(batchId ?? '')?.[1] ?? NaN)

/** 留下的队伍里还没收尾的人：在干的、有话攒着的、到点该开工的，以及（有他们在时）还在等的。界面上的人数、给 Bot 的交代都从这里来。
 *  `reviews` = 他是等谁验收后才开工的。给了就把那几位已经验收的也带上：另开的对话不知道他们是谁，复核没过却要退给他们。
 *  **文字只取自主进程内存**（账本缓存、用户点过头的那一行）；花名册文件项目里谁都能改，写进宿主的话等于替他说话 */
export function handoverRows(
  crew: Pick<LeftCrew, 'inbox' | 'later'>,
  members: readonly CrewMember[],
  waiting: readonly PendingMember[],
  reviews?: (m: CrewMember) => string[]
): HandoverMember[] {
  const told = new Set(crew.inbox?.up?.items.map((i) => i.task))
  const open = members.filter((m) => told.has(m.id) || taskOpen(m.task?.state, memberUp(m)))
  // 对不上指纹的（hostTrigger: 'user'）接手后会再弹一次确认卡，这里不替他说话
  const due = crew.later.filter((l) => l.ctx.hostTrigger === 'after').map((l) => l.args as { goal?: string; agents?: { role: string; task?: string; accept?: string }[]; upstream?: Record<string, { role: string }[]> })
  if (!open.length && !due.length) return []
  const row = (m: CrewMember): HandoverMember => {
    const t = m.task, a = t?.assigned
    const last = t?.state === 'waiting' ? t.asked?.question : t?.state === 'failed' ? t.failed?.reason : t && ['delivered', 'escalated', 'accepted'].includes(t.state) ? t.delivered?.summary : undefined
    return {
      role: m.role ?? m.id, state: t?.state ?? 'running',
      ...(told.has(m.id) ? { said: true } : {}), ...(last ? { last } : {}),
      ...(a ? { goal: a.goal, task: a.task, ...(a.accept ? { accept: a.accept } : {}) } : {}),
      ...treeOf(m, rosterRootOf(m))
    }
  }
  const held = waiting.filter((w) => !members.some((m) => m.role === w.role && bornAt(m.batchId) > bornAt(w.batchId)))
  const wanted = reviews ? new Set([...open.flatMap(reviews), ...held.flatMap((w) => w.after), ...due.flatMap((d) => Object.values(d.upstream ?? {}).flat().map((u) => u.role))]) : []
  const done = [...wanted].flatMap((role) => {
    const m = members.filter((x) => x.role === role).reduce<CrewMember | undefined>((a, x) => (a && bornAt(x.batchId) < bornAt(a.batchId) ? a : x), undefined)
    return m?.task?.state === 'accepted' && !open.includes(m) ? [row(m)] : []
  })
  return [
    ...done,
    ...open.map(row),
    ...due.flatMap((d) => (d.agents ?? []).map((a): HandoverMember => ({ role: a.role, state: 'assigned', goal: d.goal, task: a.task, accept: a.accept }))),
    ...held.map((w): HandoverMember => ({ role: w.role, after: w.after, goal: w.goal, task: w.task, accept: w.accept }))
  ]
}

/** 这个窗口的会话全收了（不给 = 应用退出）：留下的也不用等了 */
export function dropCrews(wcId?: number): void {
  for (const [id, c] of left) if (wcId === undefined || c.wcId === wcId) left.delete(id)
}
