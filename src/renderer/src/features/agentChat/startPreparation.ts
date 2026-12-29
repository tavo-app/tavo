import { roleWorktreeName, roleWorktreeBranch } from '../../../../shared/roleWorktree.ts'
import type { AgentChatStartParams } from '../../../../shared/agentChat.ts'
import {strictLocalSupported} from '../../../../shared/roleAccessSummary.ts'
import {tm} from '../../../../shared/i18n/current.ts'
import { validPersonalRoleContract } from '../../../../shared/personalRoleContract.ts'
import { startupParams, type StartupChoice } from './startupParams.ts'
import { startupSandboxParams, userStartGuards } from './startupSandbox.ts'

/** No message, display, composer or dispatch authority. Filesystem preflight is explicitly
 * separate from main's pure reservation; both human start entrypoints use this pipeline. */
export interface ManagedPaneStartInput {
  cli: { id: string; available: boolean; chatSupported?: boolean } | null
  ready: boolean; cloudPreferred?:boolean; account?: { accountId?: string; missing?: boolean } | null
  cwd: string; effectiveCwd: string; leafId: string; nodeId?: string; attachKey: string
  worktree?: { relPath: string; branch: string }; resumeId?: string; askFirst: boolean; chatPermission?: string; defaultSandbox?: string
  sandboxChoice?: string | null; approvalChoice?: 'always-ask' | 'write' | 'yolo' | null
  role?: { id: string; contract?: string; isolation?: string; caps?: { write?: boolean; requireLocalReadOnly?:true }; model?: Record<string, string | undefined>; effort?: Record<string, string | undefined> }
  roleId?: string; roleBounds?: AgentChatStartParams['roleBounds']; readOnlyRole?: boolean
  roleModel?: string; roleEffort?: string; choice?: StartupChoice; schedule?: boolean
  sessionRoleContract?: string; personalRoleHistoryKey?: string; personalRoleRestore?: true
  pluginIds: readonly string[]; identity: Pick<AgentChatStartParams, 'owner' | 'role' | 'batchId' | 'parentId' | 'teamAssign' | 'scheduleRunId' | 'assistantIncognito' | 'assistantChatKey'>
}
export interface StartPreparationDeps {
  current(): boolean
  /** Original worktreeAdd/not-git confirmation + guarded pane persistence. No launch. */
  worktree(): Promise<string>
  /** Only supplied for an unstarted, personal draft. Strip an obsolete pane binding, never remove a Git tree. */
  detachPreparedTree?(): Promise<void>
  afterCwd?(cwd: string): Promise<void>
  saveCanvas(): Promise<boolean>
  bindAccount(): Promise<void>
}
export async function prepareManagedPaneStart(i: ManagedPaneStartInput, d: StartPreparationDeps): Promise<Omit<AgentChatStartParams, 'message'>> {
  const check = (): void => { if (!d.current()) throw Error('stale') }
  check()
  if (!i.ready || !i.cli?.available || !i.cli.chatSupported || i.account?.missing) throw Error('not-ready')
  // Snapshot before first await: no late caller mutation changes the selected configuration.
  if((i.role?.caps?.requireLocalReadOnly||i.roleBounds?.caps?.requireLocalReadOnly)&&!strictLocalSupported(i.cli.id,i.cloudPreferred===true))throw Error(tm('chat.roleSafety.unsupported'))
  if (i.sessionRoleContract !== undefined && !validPersonalRoleContract(i.sessionRoleContract)) throw Error('invalid-personal-role-contract')
  const cli = i.cli.id
  const pluginIds = [...i.pluginIds]
  const guards = userStartGuards({ cli, askFirst: i.schedule ? false : i.askFirst, chatPermission: i.chatPermission, defaultSandbox: i.defaultSandbox, pageChoice: i.schedule ? 'workspace-write' : i.sandboxChoice, approvalChoice: i.approvalChoice ?? undefined })
  const params: Omit<AgentChatStartParams, 'message'> = {
    agentLeafId: i.leafId, ...(i.nodeId ? { agentNodeId: i.nodeId } : {}), attachKey: i.attachKey,
    cli, ...(i.account?.accountId && i.account.accountId !== 'default' ? { accountId: i.account.accountId } : {}), cwd: i.effectiveCwd,
    ...(i.sessionRoleContract !== undefined ? { sessionRoleContract: i.sessionRoleContract } : {}),
    ...(i.personalRoleHistoryKey !== undefined ? { personalRoleHistoryKey: i.personalRoleHistoryKey } : {}),
    ...(i.personalRoleRestore === true ? { personalRoleRestore: true as const } : {}),
    ...guards, ...startupSandboxParams(cli, guards.sandbox, i.readOnlyRole ?? i.role?.caps?.write === false),
    ...(i.role?.contract?.trim() ? { roleContract: i.role.contract.trim() } : {}),
    ...(i.roleBounds ? { roleBounds: structuredClone(i.roleBounds) } : {}),
    ...startupParams(i.choice, i.roleModel ?? i.role?.model?.[cli], i.roleEffort ?? i.role?.effort?.[cli]),
    ...(i.role?.id || i.roleId ? { roleId: i.role?.id || i.roleId } : {}),
    ...structuredClone(i.identity), ...(pluginIds.length ? { pluginIds } : {}), ...(i.resumeId ? { resumeId: i.resumeId } : {})
  }
  const wantsTree = i.role?.isolation === 'worktree'
  const wt = i.worktree
  let reuse = !!wt
  // Read today's template, not the one that happened to create this tree on a previous
  // failed startup. A live/resumed/tool-owned pane is not an editable personal draft.
  if (wt && !i.resumeId && d.detachPreparedTree) {
    const shortId = wt.relPath.slice(-6), roleId = i.role?.id ?? ''
    reuse = wantsTree && wt.relPath === roleWorktreeName(roleId, shortId) && wt.branch === roleWorktreeBranch(roleId, shortId)
    if (!reuse) { await d.detachPreparedTree(); check(); params.cwd = i.cwd }
  }
  if (wantsTree && !reuse && !i.resumeId) { params.cwd = await d.worktree(); check() }
  if (d.afterCwd) { await d.afterCwd(params.cwd); check() }
  if (i.nodeId) { if (!await d.saveCanvas()) throw Error('canvas-save'); check() }
  await d.bindAccount(); check()
  return params
}
