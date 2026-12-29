import type { StartOpts } from '../../../../shared/agentChat.ts'
import { effectiveSandbox } from '../../../../shared/permissionTiers.ts'

/** 启动页沙箱的兜底默认 = 收紧项「可改工作区」（2026-10-11 首启选择）。
 *  实际默认跟着用户的权限档走（`defaultStartupSandbox`）：老用户迁移为完全放开、新安装默认收紧；
 *  偏好还没读回来的那一瞬间用这个兜底 —— 宁可紧，不可误放。 */
export const DEFAULT_STARTUP_SANDBOX = 'workspace-write'

/** 权限档 → 启动页默认沙箱。`undefined`（偏好还没读回来）按收紧项。
 *  `defaultSandbox` 是档位页存的细档（2026-11-18，能选到「只读」）：存过就以它为准，没存过与之前完全一致 ——
 *  判定只在 shared/permissionTiers.ts 的 effectiveSandbox 一处。 */
export function defaultStartupSandbox(chatPermission?: string, defaultSandbox?: string): string {
  return effectiveSandbox({ chatPermission, defaultSandbox })
}

/** 本次页面没手动选过（choice 为空）就用权限档给的默认；角色写限制优先，未知值回到工作区限制。 */
export function startupSandboxParams(cli?: string, choice: string | null = DEFAULT_STARTUP_SANDBOX, readOnlyRole = false): Pick<StartOpts, 'sandbox'> {
  if (cli !== 'codex') return {}
  const sandbox = readOnlyRole ? 'read-only'
    : ['read-only', 'workspace-write', 'danger-full-access'].includes(choice ?? '') ? choice! : 'workspace-write'
  return { sandbox }
}

/** 启动页上手动选过的沙箱（AgentChatView 挂着时按 leafId 登记，卸载 / 选回默认就清）。
 *  只给「不经启动页、替用户拉起」那条路（助理代发）读：页面没挂着时用户自己再打开，也是从默认开始，两边一致 */
const pageChoices = new Map<string, string>()
export function noteStartupSandboxChoice(leafId: string, choice: string | null): void {
  if (choice) pageChoices.set(leafId, choice); else pageChoices.delete(leafId)
}
export function startupSandboxChoiceOf(leafId: string | undefined): string | null {
  return leafId ? pageChoices.get(leafId) ?? null : null
}

/** 启动页上手动选的 TAVO harness 审批档位（同 pageChoices：挂着时登记、卸载 / 选回默认就清）。没选过 = 跟全局设置走，不登记 */
const approvalChoices = new Map<string, StartOpts['approvalMode']>()
export function noteStartupApprovalChoice(leafId: string, choice: StartOpts['approvalMode'] | null): void {
  if (choice) approvalChoices.set(leafId, choice); else approvalChoices.delete(leafId)
}
export function startupApprovalChoiceOf(leafId: string | undefined): StartOpts['approvalMode'] | undefined {
  return leafId ? approvalChoices.get(leafId) : undefined
}

/** 替用户拉起一个对话（助理代发「启动并发送」）时必须和用户自己在启动页点发送带的一样（审查 I3）：
 *  不装 Claude 的审批钩子（否则主进程往项目的 .claude/settings.json 写钩子、留 .eas-backup）、带上「先问再做」、
 *  Codex 沙箱 = 页上手动选的 ?? 权限档默认（偏好读不回来按收紧项）。带角色 / 定时的不走这条路（主进程路由时已拒）。
 *  **`defaultSandbox` 每个调用点都要传**：漏一处，用户在档位页选了「谨慎（只读）」、助理代发却按「可改工作区」起会话 ——
 *  正是审查 I3 要防的「替用户拉起比用户自己点更松」。startupSandbox.test.ts 逐个调用点钉着。 */
export function userStartGuards(i: { cli: string; askFirst: boolean; chatPermission?: string; defaultSandbox?: string; pageChoice?: string | null; approvalChoice?: StartOpts['approvalMode'] }): Pick<StartOpts, 'sandbox' | 'approvalMode'> & { skipApprovalHook: true; askFirst: boolean } {
  return {
    skipApprovalHook: true, askFirst: i.askFirst,
    ...startupSandboxParams(i.cli, i.pageChoice ?? defaultStartupSandbox(i.chatPermission, i.defaultSandbox)),
    // TAVO harness：页上手动选过才带，没选就跟全局设置走
    ...(i.cli === 'omp' && i.approvalChoice ? { approvalMode: i.approvalChoice } : {})
  }
}
