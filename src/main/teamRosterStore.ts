// 团队花名册（`<项目>/.plans/team.json`）的写入：**主进程串行、原子合并**。
//
// 原来渲染层自己「读 → addBatch → 整份写回」。只有派活一处写时没事；换手（T6b）也要改它，
// 两条路径各读各的旧版本再整份写回，后写的会把先写的那一批静默抹掉。
// 现在渲染层只送一个改动（RosterOp），这里按项目排队：每次都读磁盘上的最新版、应用、
// 写临时文件再 rename —— 写到一半崩了也只会留下旧版本，不会留下半个 JSON。
//
// 写失败不抛给调用方：花名册是记录不是前提（见 shared/teamRoster.ts 文件头）。

import fs from 'node:fs'
import path from 'node:path'
import { projectRootOf } from '../shared/roleWorktree.ts'
import { applyRosterOp, parseRoster, type RosterOp } from '../shared/teamRoster.ts'

const queues = new Map<string, Promise<void>>()

export function rosterFileOf(projectPath: string): string {
  return path.join(projectPath, '.plans', 'team.json')
}

/** 这次启动以来，每一批记在哪个项目的花名册里。超了丢最早的（丢了的退回按目录推） */
const homes = new Map<string, string>()
const HOMES_MAX = 512

/** 这位成员那一批的花名册在哪个项目下。**别拿成员的目录推**（projectRootOf）：项目自己可以开在别的仓库的 `.worktrees/` 里，
 *  会推到外层仓库去，读不到花名册 —— 等他验收的人就一直没人叫。没记过的（上次启动派的）才按目录推。
 *  账本（teamLedger）不归这里管：它读写都按 projectRootOf，自己对得上 */
export function rosterRootOf(m: { batchId?: string; cwd: string }): string {
  return homes.get(m.batchId ?? '') ?? projectRootOf(m.cwd)
}

const listeners = new Set<() => void>()
/** 落盘之后叫一声，返回退订。界面靠它重读：没起成的、被作废的人没有会话，只看成员快照变没变会漏掉 */
export function onRosterChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/** 把一次改动排进这个项目的队列。返回的 Promise 在它真正落盘（或失败被吞掉）后 resolve */
export function applyRosterChange(projectPath: string, op: RosterOp, file = rosterFileOf(projectPath)): Promise<void> {
  if (op.kind === 'addBatch') {
    homes.set(op.batch.id, projectPath)
    if (homes.size > HOMES_MAX) homes.delete(homes.keys().next().value as string)
  }
  const key = path.resolve(file)
  const prev = queues.get(key) ?? Promise.resolve()
  const next = prev.then(() => {
    try {
      let raw: string | null = null
      try { raw = fs.readFileSync(file, 'utf8') } catch { raw = null }
      const out = applyRosterOp(parseRoster(raw), op)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(out, null, 2))
      fs.renameSync(tmp, file)
    } catch (e) {
      console.error('[team] 花名册写入失败', e)
      return
    }
    for (const fn of listeners) try { fn() } catch { /* 界面没听到不影响记账 */ }
  })
  queues.set(key, next)
  // 队列尾巴写完就把条目清掉，不让 Map 随项目数一直涨
  void next.then(() => { if (queues.get(key) === next) queues.delete(key) })
  return next
}
