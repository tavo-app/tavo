// 停掉成员：看板与对话右侧「协作」页的「全部叫停」、成员详情的「停掉」、上级的 team_dissolve 都走这里。只停传进来的这些，不碰用户自己的对话。
//   · 走过上下游协议的：主进程记一条取消（账本留痕）、连同它派出去的人一起停，等它验收的人一并作废（session.ts 的 endMember）
//   · 老成员（没有任务状态）：直接停进程

import type { SessionBrief } from '../../../../shared/agentChat'
import type { WaitingPick } from '../../../../shared/teamRoster'
import { memberUp } from '../../../../shared/teamProtocol.ts'
import { subtreeOf } from './delegation.ts'
import { batchEveryone, type TeamBatch } from './teamTreeModel.ts'

/** `by`：cancel = 用户在面板上点的；dissolve = 派它的上级自己不要了。返回跟着不会再开工的人，上级要说给用户听 */
export async function stopMembers(members: readonly SessionBrief[], by: 'cancel' | 'dissolve' = 'cancel'): Promise<string[]> {
  const told = (m: SessionBrief): boolean => !!m.teamTask && !!m.parentId
  const leads = new Set(members.filter(told).map((m) => m.id))
  const dropped = await Promise.all(members.map(async (m): Promise<string[]> => {
    if (!told(m)) { window.api.agentChat.stop(m.id); return [] }
    if (leads.has(m.parentId!)) return [] // 上级也在名单里：停他的时候主进程会连这位一起停
    const r = await window.api.agentChat.teamDecision(m.id, by).catch(() => undefined)
    // 主进程没认：不能点了停掉人还在跑。他底下的上面跳过了，一起直接停
    if (!r?.ok) for (const x of [m, ...subtreeOf(m.id, members)]) window.api.agentChat.stop(x.id)
    return r?.dropped ?? []
  }))
  return [...new Set(dropped.flat())]
}

/** 「全部叫停」停得到几位：在跑的、正在起的、排队的，加上还在等别人、没开工的 */
export function stoppable(batch: TeamBatch): number {
  return batchEveryone(batch).filter(memberUp).length + batch.pending.length
}

/** 「全部叫停」（看板与「协作」页共用，BatchTools）：在跑的都停掉，还没开工的也不会再开工。后一步不能省：交付完进程就退了的人（Codex 一轮一个进程）
 *  不在「在跑的」里，等他的人还挂着，他一被验收就会开工 */
export async function stopBatch(batch: TeamBatch, projectPath: string): Promise<void> {
  const everyone = batchEveryone(batch)
  await stopMembers(everyone.filter(memberUp))
  const drop = (id: string, pick: WaitingPick): Promise<unknown> => window.api.agentChat.teamDropWaiting(projectPath, id, pick, true).catch(() => undefined)
  const lead = batch.parent?.id ?? batch.members.find((m) => m.parentId)?.parentId
  await Promise.all([
    ...(lead && batch.id ? [drop(lead, { batches: [...new Set([batch.id, ...batch.pending.map((p) => p.batchId)])] })] : []),
    ...everyone.map((m) => drop(m.id, {})) // 他们自己往下派、还在等的
  ])
}
