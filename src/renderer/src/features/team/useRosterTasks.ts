// 花名册（.plans/team.json）里每一批的目标与每个成员的任务原文。
// 面板卡片要显示「派给它干什么」，而会话快照里没有这句（它只在首条消息里）。
// 批次集合变了、或者花名册落过一次盘就重读（缺批时有限次补读，见下）—— 不需要跟着状态推送一起读。

import { useEffect, useState, useSyncExternalStore } from 'react'
import { parseRoster, type Roster } from '../../../../shared/teamRoster'

let stamp = 0
const subs = new Set<() => void>()
let unsubscribePreload: (() => void) | null = null
function subscribe(fn: () => void): () => void {
  subs.add(fn)
  unsubscribePreload ??= window.api.agentChat.onTeamRoster(() => { stamp++; subs.forEach((f) => f()) })
  return () => {
    subs.delete(fn)
    if (subs.size || !unsubscribePreload) return
    unsubscribePreload()
    unsubscribePreload = null
  }
}
/** 花名册每落一次盘就换一个数，全应用只挂一个订阅。没开工就作废的人没有会话，只看成员快照变没变会漏掉他们：界面上一直写着「在等」 */
export function useRosterStamp(): number {
  return useSyncExternalStore(subscribe, () => stamp)
}

/** `asked` = 取这一份时问过哪几批：之后才冒出来的新一批，花名册里有没有它、接的是哪一批还不知道（shared/shelfCrew.ts 的 heardBriefs） */
export function useRoster(cwd: string, batchKey: string): { roster: Roster | null; asked: ReadonlySet<string> } {
  const [read, set] = useState({ roster: null as Roster | null, asked: new Set<string>() })
  const changed = useRosterStamp()
  useEffect(() => {
    if (!cwd) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    // 派活时会话先出现、花名册在全起来之后才写（mcpHandler team_spawn）：这一刻去取常拿到没这批的旧花名册，
    // 而 batchKey 不会再变 → 不重取 → 「加的下级」那批并不回原批、任务树只剩它一个（P3 夹具撞到）。
    // 缺批就隔一会儿再取，有上限：花名册只留最近 16 批，被裁掉的旧批永远等不来
    const want = batchKey ? batchKey.split(',') : []
    const load = (left: number): void => {
      void window.api.agentChat.teamRoster(cwd).then((raw) => {
        if (!alive) return
        const r = parseRoster(raw)
        set({ roster: r, asked: new Set(want) })
        if (left > 0 && want.some((id) => !r.batches.some((b) => b.id === id))) timer = setTimeout(() => load(left - 1), 400)
      }).catch(() => { if (alive) set({ roster: null, asked: new Set(want) }) })
    }
    load(6)
    return () => { alive = false; if (timer) clearTimeout(timer) }
  }, [cwd, batchKey, changed])
  return read
}

export function goalOf(roster: Roster | null, batchId: string): string | undefined {
  return roster?.batches.find((b) => b.id === batchId)?.goal
}

export function taskOf(roster: Roster | null, batchId: string | undefined, role: string | undefined): string | undefined {
  if (!roster || !batchId || !role) return undefined
  return roster.batches.find((b) => b.id === batchId)?.agents.find((a) => a.role === role)?.task
}
