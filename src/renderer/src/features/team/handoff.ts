// 换手：把一个成员从一家 CLI 换到另一家（计划 T6b）。
//
// 顺序是硬的：**新会话接上（不只是进程起来，见 handoffVerdict）→ 停旧 → 写花名册**。新的起不来就标「换手失败」、旧的原样留着、不自动重试 ——
// 先停旧再起新的话，起不来就两头落空，活干到一半没人接。
// 复用原工作树路径（不重走 `git worktree add -b`：分支已存在，teamWorktreeOps 会失败）。
// **套了独立分支角色卡的成员，原来那棵树要连同分支一起交给新窗格**（2026-11-25）：只把 cwd 指过去的话，
// 新窗格照卡会在原树里再建一棵（树套树），接手者就不在前任留下改动的那棵树里了。
// 接手者不带原对话记忆，只带交接简报（brief.ts handoffBriefFor）和 .plans/ 里的结论。

import type { SessionBrief } from '../../../../shared/agentChat'
import type { HarnessId } from '../../../../shared/types'
import { picksOwnModel } from '../../../../shared/agentIds'
import { isolatedRelOf, treeBranchOf } from '../../../../shared/teamPlacement'
import { stillOnTask } from './delegation'
import { collectLeaves } from '../../layout'
import { useStore } from '../../store'
import { handoffBriefFor } from './brief'
import { handoffVerdict } from './handoffVerdict'
import { harnessModelFor } from './harnessModel'

/** 等新会话起来最多多久。起会话含冷启动与资源准入，排队等名额时更久 —— 那也算起来了（queued） */
export const HANDOFF_WAIT_MS = 90_000

/** `'failed'` = 新会话一开工就出错了（不是没起来），界面据此说清原因 */
export type HandoffResult = { ok: true; newId: string } | { ok: false; error: 'timeout' | 'open' | 'failed' | 'reports' }

/** 它名下还没收尾的下级（在跑、正在起、在排队、交了等它验收）。换手 = 新起一个会话、停掉旧的：下级的上级还指着旧会话，
 *  交付会送给一个已经停了的对话、没人验收（P3 夹具撞到）。所以有下级时不换手，让用户先处理下级 */
export function liveReportsOf(m: Pick<SessionBrief, 'id'>, all: readonly SessionBrief[]): SessionBrief[] {
  return all.filter((b) => b.owner === 'team' && b.parentId === m.id && stillOnTask(b))
}

export async function handoffMember(
  m: SessionBrief,
  to: HarnessId,
  ctx: { projectPath: string; goal?: string; task?: string; fromCliName: string },
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))
): Promise<HandoffResult> {
  const role = m.role ?? m.cli
  const everyone = await window.api.agentChat.listSessions().catch(() => [] as SessionBrief[])
  if (liveReportsOf(m, everyone).length) return { ok: false, error: 'reports' }
  // 它实际在哪棵树：看会话目录，不按命名去猜（按卡建的和小组工作树命名不同，shared/teamPlacement.ts）
  const rel = isolatedRelOf(m.cwd, ctx.projectPath)
  // 分支先按建树时的命名推；推不出来（终端里派的没有批次 id 等）再问 git 当前在哪条分支上，不编一个
  const branch = rel
    ? treeBranchOf(rel, { roleId: m.roleId, batchId: m.batchId, role }) || (await window.api.git.status(m.cwd).catch(() => null))?.branch || ''
    : ''
  const worktree = rel ? { relPath: rel, branch, mainRoot: ctx.projectPath } : undefined
  // 卡上写了独立分支：把这棵树交给新窗格（cwd 留项目根 + worktree，和派活时按卡建的那条路一致），
  // 窗格认「已有工作区就复用」。卡没要隔离的（小组工作树）照旧只把 cwd 指过去
  const card = useStore.getState().roles.find((r) => r.id === m.roleId)
  const paneTree = rel && card?.isolation === 'worktree' ? { relPath: rel, branch } : undefined
  // 还是同一家（改派）：接着用它这会儿用的模型。换了一家，模型名就不认识了；换到 TAVO harness 的同派活时一个规矩（teamCli.ts 的 memberModels），不然它自己挑
  const model = (to === m.cli ? m.model : undefined) ?? (picksOwnModel(to) ? card?.model?.[to] ?? await harnessModelFor(everyone.find((b) => b.id === m.parentId)) : undefined)
  const leafId = await useStore.getState().openAgentPane({
    background: true,
    owner: 'team',
    role,
    ...(m.roleId ? { roleId: m.roleId } : {}),
    // 插件岗位的成员（P3 T35）带着插件起的：接手的也要带，不然换完手导演就没有导演台了
    ...(m.pluginIds?.length ? { pluginIds: [...m.pluginIds] } : {}),
    ...(m.batchId ? { teamBatchId: m.batchId } : {}),
    ...(m.parentId ? { teamParentId: m.parentId } : {}),
    // 接手者是一个新任务（新会话 id）：账本里再记一条 assign，它才能接单 / 交付（P2）
    ...(m.parentId ? { teamAssign: { goal: ctx.goal ?? '', task: ctx.task ?? '' } } : {}),
    cli: to,
    ...(model ? { model } : {}),
    // 复用原来的目录（工作树就是原工作树）
    cwd: paneTree ? ctx.projectPath : m.cwd,
    ...(paneTree ? { worktree: paneTree } : {}),
    initialMessage: handoffBriefFor({ role, goal: ctx.goal ?? '', task: ctx.task ?? '', worktree, fromCli: ctx.fromCliName, protocol: !!m.parentId, readOnly: useStore.getState().roles.find((r) => r.id === m.roleId)?.caps?.write === false })
  })
  if (!leafId) return { ok: false, error: 'open' }

  // 新会话接上了才停旧的：同一批、同一角色、换成的那家，判据见 handoffVerdict。
  // **不能只看进程起来**：第一轮当场失败（模型不支持之类）时旧的已经停了，活就没人接了
  const isNew = (b: SessionBrief): boolean => b.id !== m.id && b.owner === 'team' && b.role === role && b.batchId === m.batchId && b.cli === to
  let newId: string | undefined
  let failed = false
  let list: SessionBrief[] = []
  for (let t = 0; t < HANDOFF_WAIT_MS && !newId && !failed; t += 1000) {
    list = await window.api.agentChat.listSessions().catch(() => [] as SessionBrief[])
    const now = Date.now()
    const fresh = list.filter(isNew)
    newId = fresh.find((b) => handoffVerdict(b, now) === 'ok')?.id
    // 已经中断、也不会自己爬起来了：不用等满时限
    failed = !newId && fresh.length > 0 && fresh.every((b) => handoffVerdict(b, now) === 'failed')
    if (!newId && !failed) await wait(1000)
  }
  if (!newId) {
    // 起不来：停掉那个起不来的新会话（不然任务树里多一张「中断」卡）、收掉新开的窗格，旧的原样留着，不自动重试
    for (const b of list.filter(isNew)) window.api.agentChat.stop(b.id)
    const tab = useStore.getState().tabs.find((tb) => collectLeaves(tb.root).some((l) => l.id === leafId))
    if (tab) await useStore.getState().closeLeafSafely(tab.id, leafId)
    return { ok: false, error: failed ? 'failed' : 'timeout' }
  }
  window.api.agentChat.stop(m.id)
  if (m.batchId) {
    void window.api.agentChat.teamRosterApply(ctx.projectPath, { kind: 'patchAgent', batchId: m.batchId, role, patch: { cli: to, ...(model ? { model } : {}) } }).catch(() => undefined)
  }
  return { ok: true, newId }
}
