// 会话进程预算（2026-10-20，档位 P3）：同时活着的 AI 对话进程按本机档位软上限（低 3 / 标准 4 / 高 8，shared/perfTier.ts）。
// 方案：docs/superpowers/plans/2026-10-19-按机器分档的资源预算.md T7。
//
// 超了就把「进程活着、闲着、受得起冷启动」里最久没动的停掉 —— 只杀进程、保留 resumeId，下次发消息自动接上（同空闲回收，
// 动作是 session.ts 的同一个函数）；挑不到就照常起（软上限，不拦用户）。
// 不收的（每条都有单测）：Codex（一轮一个进程，不计占用）、正在启动、这一轮还在跑、待审批、待回的征询卡、有后台任务、
// 团队成员（team_send 推不动已死成员）、定时任务、还有活成员在它目录底下的派活方、没有 resumeId（接不上）、
// 在用（渲染层报的：对话看得见或输入框有草稿）、1 分钟内刚动过。
//
// 纯逻辑：零 electron、零时钟（now 由调用方给），node --test 裸跑。
export const RECENT_MS = 60_000

export interface BudgetSession {
  id: string
  cli: string
  cwd: string
  owner?: 'team' | 'schedule' | 'assistant' | 'bot'
  /** 进程活着 */
  alive: boolean
  /** 正在启动：排队等资源 / 派发中 / ACP 握手中（runtimeStartupId / dispatchAbort / acp opening） */
  starting: boolean
  busy: boolean
  pendingApproval: boolean
  pendingCard: boolean
  backgroundTask: boolean
  hasResumeId: boolean
  inUse: boolean
  lastActiveAt: number
  /** 团队成员的上级（派它的那个会话）；不是成员没有 */
  parentId?: string
  /** 排队等名额的成员（还没起进程，alive=false、也不算 starting） */
  queued?: boolean
}

export type ReapBlock =
  | 'not-alive' | 'codex' | 'starting' | 'busy' | 'approval' | 'card' | 'background'
  | 'team' | 'schedule' | 'dispatcher' | 'no-resume' | 'in-use' | 'recent'

/** 占不占名额：Codex 一轮一个进程、说完就退，不计（同 sessionState.planSend 的判据）；正在启动的要计 */
export function countsTowardBudget(s: BudgetSession): boolean {
  return s.cli !== 'codex' && (s.alive || s.starting)
}

/** 这个目录（或它底下的 worktree）里还有活着的团队成员吗 —— 与 session.ts reapIdleSessions 里的 teamAliveUnder 同一判据 */
export function teamAliveUnder(all: readonly BudgetSession[], cwd: string): boolean {
  if (!cwd) return false
  return all.some((o) => o.owner === 'team' && o.alive && (o.cwd === cwd || o.cwd.startsWith(`${cwd}/`) || o.cwd.startsWith(`${cwd}\\`)))
}

/** 为什么不能收；null = 可以收 */
export function reapBlock(s: BudgetSession, all: readonly BudgetSession[], now: number): ReapBlock | null {
  if (s.cli === 'codex') return 'codex'
  if (s.starting) return 'starting'
  if (!s.alive) return 'not-alive'
  if (s.busy) return 'busy'
  if (s.pendingApproval) return 'approval'
  if (s.pendingCard) return 'card'
  if (s.backgroundTask) return 'background'
  if (s.owner === 'team') return 'team'
  if (s.owner === 'schedule') return 'schedule'
  if (teamAliveUnder(all, s.cwd)) return 'dispatcher'
  if (!s.hasResumeId) return 'no-resume'
  if (s.inUse) return 'in-use'
  if (now - s.lastActiveAt < RECENT_MS) return 'recent'
  return null
}

export function pickToReap(all: readonly BudgetSession[], cap: number, now: number): string[] {
  const over = all.filter((s) => countsTowardBudget(s) && s.owner !== 'team').length - Math.max(1, cap)
  if (over <= 0) return []
  return all
    .filter((s) => reapBlock(s, all, now) === null)
    .sort((a, b) => a.lastActiveAt - b.lastActiveAt)
    .slice(0, over)
    .map((s) => s.id)
}

/** 这个成员是不是「空闲、在等自己的下级」：这一轮说完了（不忙、不在启动、没有后台任务），名下有排队 / 正在起 / 在跑的下级
 *  （`selfId` = 正要起的那个；它这时还没标 queued，也要算进去）。 */
export function waitingOnChildren(s: BudgetSession, all: readonly BudgetSession[], selfId?: string): boolean {
  if (s.owner !== 'team' || !s.alive || s.busy || s.starting || s.backgroundTask) return false
  return all.some((c) => c.parentId === s.id && (c.id === selfId || c.queued === true || c.alive || c.starting))
}

/** 团队成员现在能不能起进程（不能就排队，等名额空出来）。
 *  Codex 一轮一个进程、不计占用，直接起；其余要「除自己以外的占用 < 上限」才起。
 *  **只管成员**：用户自己的对话永远不排队（软上限，超了由 pickToReap 收闲置的非成员会话）。
 *
 *  **空闲、在等自己下级的成员不计占用**（2026-10-21 发版前审查，低档机真机复现）：能写文件的第 1 层成员派了下级后，
 *  自己这一轮说完、进程闲着等下级交活；它若照算，低档（上限 3）里「主对话 + 两个架构师」就把名额占满，下级永远排队 ——
 *  成员不被预算回收、没交活的空闲成员要 2 小时才被空闲回收，父子互等最长约 2 小时。闲着的进程只占内存不占 CPU，
 *  软上限按「真在干活的」算；它一忙起来（收到下级交付开新一轮）就重新计入，后面排队的照常等。 */
export function memberMayStart(self: { id: string; cli: string }, all: readonly BudgetSession[], cap: number): boolean {
  if (self.cli === 'codex') return true
  return all.filter((s) => s.id !== self.id && countsTowardBudget(s) && !waitingOnChildren(s, all, self.id)).length < Math.max(1, cap)
}
