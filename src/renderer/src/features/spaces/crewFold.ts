import type { SessionBrief } from '../../../../shared/agentChat.ts'
import { memberMoving } from '../../../../shared/teamProtocol.ts'
import { statusIdOf } from '../status/botActivity.ts'
import { urgencyCmp } from '../status/machine.ts'
import { subtreeOf } from '../team/delegation.ts'
import type { StatusRow } from './spaceTally.ts'

/** 一个 Bot 名下此刻的成员：all = 全部（会话号），waiting = 停下来等用户的，moving = 还在干活的人数 */
export interface Crew { all: string[]; waiting: string[]; moving: number }
/** 键 = Bot 在状态栏里的 id（bot-chat:…），不是它的会话号 */
export type CrewIndex = Record<string, Crew>

export function crewIndexOf(briefs: readonly SessionBrief[] | null): CrewIndex {
  const out: CrewIndex = {}
  for (const b of briefs ?? []) {
    if (!b.botKey) continue
    const crew = subtreeOf(b.id, briefs!)
    if (!crew.length) continue
    out[statusIdOf(b)] = {
      all: crew.map((m) => m.id),
      waiting: crew.filter((m) => m.attention).map((m) => m.id),
      moving: crew.filter((m) => !m.attention && memberMoving(m)).length
    }
  }
  return out
}

/** 把在等用户的成员收到 Bot 的行下面。**Bot 没有行就不收**（它的窗口关着，没人替成员亮）：成员照旧自己占一行，不然没有谁提醒用户。
 *  成员那边先变、Bot 的状态晚一拍才跟上，所以有人在等时这一行直接按「等你」算 */
export function foldCrew(rows: StatusRow[], index: CrewIndex): StatusRow[] {
  const folded = new Set<string>(), leads = new Map<string, StatusRow>()
  for (const r of rows) {
    const crew = r.bot && index[r.ptyId]
    if (!crew) continue
    const asking = rows.filter((x) => x.state === 'approval' && crew.all.includes(x.ptyId)).map((x) => x.ptyId)
    asking.forEach((id) => folded.add(id))
    const waiting = crew.all.filter((id) => crew.waiting.includes(id) || asking.includes(id))
    leads.set(r.ptyId, { ...r, ...(waiting.length ? { state: 'approval' as const } : {}), crew: { waiting, moving: crew.moving } })
  }
  if (!leads.size) return rows
  return rows.filter((r) => !folded.has(r.ptyId)).map((r) => leads.get(r.ptyId) ?? r).sort((a, b) => urgencyCmp(a.state, a.at, b.state, b.at))
}
