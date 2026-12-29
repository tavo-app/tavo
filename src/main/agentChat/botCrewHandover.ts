// Bot 的会话换了一个，派出去的人怎么交过去：关的时候留下（leave），下一次会话起的时候先跟它交代（opening）、起成了再改归属（adopt）。
//
// 会话表在 session.ts 手里，这里只经 host 碰要用的那几样；记账在 botCrew.ts；谁有资格接手在 projectBot/toolConversation.ts 的 heirTo。
// 换的只有「上级是谁」：成员的会话记录、用户点过头的等待名单、花名册三处一起换。消息账本不改 —— 前半程记在旧会话名下，后半程记在新会话名下，
// 读的人都不核上级（teamProtocol.ts 的 nextTaskState、shelfCrewArchive.ts）。

import type { BotConversationKey } from '../../shared/botConversation.ts'
import { handoverNote, type HandoverMember } from '../../shared/botTeamTools.ts'
import type { TeamMessageView, TeamTask } from '../../shared/teamProtocol.ts'
import { applyRosterChange, rosterRootOf } from '../teamRosterStore.ts'
import { pendingApprovedOf, reparentPendingApproved, type TriggerHost } from '../teamTriggers.ts'
import { handoverRows, leaveCrew, leftCrew, leftCrewsOf, takeCrew, type CrewMember } from './botCrew.ts'
import { botSessionHeld } from './botSession.ts'
import { nextInboxDue, putBackInboxBox, type TeamInbox } from './teamInbox.ts'

/** session.ts 里一个活会话的切面 */
export interface CrewSession {
  wcId: number
  inbox?: TeamInbox
  rec: { id: string; owner?: string; cli: string; cwd: string; alive: boolean; busy?: boolean; queued?: boolean; role?: string; roleId?: string; batchId?: string; parentId?: string }
}
export interface CrewHost {
  sessions: ReadonlyMap<string, CrewSession>
  taskOf(s: CrewSession): TeamTask | undefined
  /** 他是等谁验收后才开工的 */
  reviewsOf(s: CrewSession): string[]
  dispatch: TriggerHost['dispatch']
  /** 这次启动的时刻：花名册跨重启留着，会话号却从 1 数，更早的同号批次不是它的 */
  since: number
  /** 收件箱或归属变了：排一次投递、推一次快照 */
  changed(id: string): void
}

/** 用户直接打的斜杠命令（不是路径）：后面垫了字就不是命令了 */
const SLASH = /^\s*\/[a-z][\w:-]*(\s|$)/i

export function createCrewHandover(host: CrewHost) {
  const crewOf = (id: string): CrewSession[] => [...host.sessions.values()].filter((s) => s.rec.owner === 'team' && s.rec.parentId === id)
  const rows = (id: string, full: boolean): HandoverMember[] => {
    const crew = leftCrew(id)
    if (!crew) return []
    const people = crewOf(id)
    const members = people.map(({ rec: { id, role, roleId, batchId, cwd, alive, busy, queued } }, i): CrewMember => ({ id, role, roleId, batchId, cwd, alive, busy, queued, task: host.taskOf(people[i]) }))
    return handoverRows(crew, members, pendingApprovedOf(id), full ? (m) => host.reviewsOf(people[members.indexOf(m)]) : undefined)
  }
  return {
    /** Bot 的会话要停了。`hearing` = 正投给它、它那一轮还没说完的那一箱：等于没听见，接手以后再投一次 */
    leave(id: string, key: BotConversationKey, resumable: boolean, hearing?: TeamMessageView): void {
      const live = host.sessions.get(id)
      if (!live || live.rec.owner !== 'bot') return
      const inbox = hearing?.items.length ? putBackInboxBox(live.inbox, hearing.dir, { items: hearing.items, dueAt: 0 }) : live.inbox
      if (!botSessionHeld(id) && nextInboxDue(inbox) === undefined && !crewOf(id).length) return
      leaveCrew(id, { key: { ...key }, wcId: live.wcId, cli: live.rec.cli, resumable, ...(inbox ? { inbox } : {}) })
    },
    left(wcId: number, key: BotConversationKey): { id: string; key: BotConversationKey; resumable: boolean; open: boolean }[] {
      return leftCrewsOf(wcId, key).map((c) => ({ id: c.id, key: c.key, resumable: c.resumable, open: rows(c.id, false).length > 0 }))
    },
    /** 成员那一行快照上带的：他的上级已经不在、还没人接手，这支队伍还有 n 位没收尾（shared/agentChat.ts 的 SessionBrief.leftBy） */
    leftBy(parentId: string | undefined): (BotConversationKey & { cli: string; resumable: boolean; n: number }) | undefined {
      const crew = leftCrew(parentId)
      const n = crew ? rows(parentId!, false).length : 0
      return crew && n ? { ...crew.key, cli: crew.cli, resumable: crew.resumable, n } : undefined
    },
    opening(ids: readonly string[], key: BotConversationKey, p: { message: string; resumeId?: string }): string {
      if (!ids.length || SLASH.test(p.message)) return p.message
      const full = !p.resumeId || ids.some((id) => leftCrew(id)?.key.conversationId !== key.conversationId)
      const note = handoverNote(ids.flatMap((id) => rows(id, full)), full)
      return note ? `${p.message}\n\n${note}` : p.message
    },
    /** 新会话起成了：队伍归它。它正忙着答用户这一句，攒着的话等这一轮说完再投 */
    adopt(ids: readonly string[], heir: string, key: BotConversationKey): void {
      const to = host.sessions.get(heir)
      if (!to) return
      const later = ids.flatMap((id) => {
        const crew = takeCrew(id, heir)
        if (!crew) return []
        // 花名册在派这一批的那个项目根下（rosterRootOf 认批次登记的家）。别拿接手会话的目录：
        // Bot 自己在 `.worktrees/bot-…` 里干活，那里的 .plans 不是这支队伍的花名册
        const people = crewOf(id)
        const roots = new Set([...people.map((s) => rosterRootOf(s.rec)), ...pendingApprovedOf(id).map((p) => rosterRootOf({ batchId: p.batchId, cwd: to.rec.cwd }))])
        for (const s of people) s.rec = { ...s.rec, parentId: heir }
        reparentPendingApproved(id, heir)
        for (const root of roots.size ? roots : [to.rec.cwd]) void applyRosterChange(root, { kind: 'reparent', from: id, to: heir, since: host.since, botId: key.botId, conversationId: key.conversationId })
        for (const dir of ['up', 'down'] as const) {
          const box = crew.inbox?.[dir]
          if (box) to.inbox = putBackInboxBox(to.inbox, dir, box)
        }
        return crew.later
      })
      for (const { args, ctx } of later) host.dispatch(args, { ...ctx, agentSessionId: heir })
      host.changed(heir)
    }
  }
}
