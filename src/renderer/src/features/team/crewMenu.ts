// 「项目协作看板」在右键菜单里出不出：画布上在 Frame 右键（canvas/stageMenu.ts），分屏侧栏与画布抽屉在项目右键（workspace/projectMenu.ts），
// 三处同一个条件 —— 这个项目开着协作，或者名下有派出去的成员。终端里派的、派人的那段对话已经关掉的、分屏里普通对话派的，
// 只有从这儿看得到、停得下来（03 号红线：关掉成员的对话不会停它的进程）；平时没有协作的项目不出。
import { belongsToProject } from '../../../../shared/teamWorktree.ts'
import { teamModeOf, type TeamFrame } from '../canvas/teamMode.ts'
import { getTeamBriefs } from './useTeamBriefs.ts'

export function boardInMenu(frames: readonly TeamFrame[], frameId: string | null, projectPath: string): boolean {
  return teamModeOf(frames, frameId) || (getTeamBriefs() ?? []).some((b) => b.owner === 'team' && belongsToProject(b.cwd, projectPath))
}
