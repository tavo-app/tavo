// 成员会话的任务状态（给 SessionBrief.teamTask）。单独成文件：session.ts 的 vm 测试沙箱只要给这一个名字打桩。
// 账本按项目缓存，第一次读文件后都走内存 —— 面板快照 200ms 一推也不会反复读盘。

import { projectRootOf } from '../../shared/roleWorktree.ts'
import { taskBrief, type TeamTaskBrief } from '../../shared/teamProtocol.ts'
import { teamTaskOf } from '../teamLedger.ts'

export function teamTaskBriefOf(r: { id: string; cwd: string }): TeamTaskBrief | undefined {
  const t = teamTaskOf(projectRootOf(r.cwd), r.id)
  return t && t.state !== 'pending' ? taskBrief(t) : undefined
}
