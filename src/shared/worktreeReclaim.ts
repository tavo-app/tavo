// 用完的工作副本（git worktree）自动回收：主进程与设置页共用的类型。判定与删除在 main/git/worktreeReclaim.ts。

/** 为什么留着。界面文案按它取（settings.reclaim.why.*） */
export type KeepWhy =
  | 'locked' | 'unmerged' | 'dirty' | 'private' | 'inUse' | 'open' | 'recent' | 'unknown'
  /** 六条都满足，但不是 TAVO 建的，这个项目还没点过头 */
  | 'ask'

export interface TreeInfo {
  /** 工作副本的绝对路径（系统认的真实写法） */
  path: string
  /** 相对项目根，`.worktrees/x` */
  rel: string
  branch: string
  head: string
  /** 分支前缀是 TAVO 建树时起的那几种 */
  own: boolean
  lastActiveAt: number
}
export interface TreeVerdict extends TreeInfo {
  /** null = 可以收 */
  why: KeepWhy | null
  /** 挡住它的文件（dirty / private），最多几条，给人看 */
  files?: string[]
}

export interface ReclaimRow extends TreeVerdict { projectId: string; projectName: string }
export interface ReclaimState {
  enabled: boolean
  /** 上次清理完的时间；没跑过 = null */
  lastRunAt: number | null
  /** 一共收过多少份 */
  removedTotal: number
  running: boolean
  /** 上次检查时留下的 */
  kept: ReclaimRow[]
}

/** TAVO 建的树：派活 eas-team/、项目 Bot eas-bot/、角色与派发 eas/ */
export const isOwnBranch = (branch: string): boolean => /^(eas-team|eas-bot|eas)\//.test(branch)
