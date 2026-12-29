// 「准备起一个对话」的完整流程（2026-12-15，从 AgentChatView 的 prepareStart 原样搬出）。
// 电脑上亲手点发送、协作派发给还没起过的对话、手机起对话，三条路都走这一个函数——
// 角色（契约 / 能力边界 / 默认模型）、工作树、插件、账号、沙箱、个人角色草稿与恢复，只在这里判一次。
// 之前手机那边自己手拼参数，这些全被忽略（只读角色在手机上变成能写）。
//
// 这里不碰 React、不碰 store、不碰 window：调用方把「此刻手上有什么」和「怎么读写」通过 PaneStartContext 交进来。
// 不带消息、不带界面显示、不发起会话——只产出 start 的参数（同 startPreparation.ts 的约定）。
import type { AgentChatStartParams, CliInfo } from '../../../../shared/agentChat.ts'
import type { LastModelChoice } from '../../../../shared/lastModelChoice.ts'
import type { HarnessId } from '../../../../shared/types'
import type { PaneState } from '../../layout'
import { isDispatchKey } from '../../../../shared/dispatchTask.ts'
import { isAccountCli, resolveConversationAccount, type AccountsState, type ConversationAccount } from '../../../../shared/accounts.ts'
import { prepareManagedPaneStart } from './startPreparation.ts'
import { startupCloudAllowed } from './startupCloud.ts'
import { startupChoiceFor } from './lastChoice.ts'
import { personalStartChoice, type DraftFields } from './personalRoleDraft.ts'
import { isUnstartedPersonalRolePane } from './personalRoleEntry.ts'

type Api = Window['api']
type RoleInfo = Awaited<ReturnType<Api['roles']['list']>>[number]
type Worktree = { relPath: string; branch: string }

export interface PaneStartContext {
  /** 这次要起的那家 CLI */
  selected: CliInfo | null
  /** 选择的代数：准备途中换了 CLI / 角色就作废 */
  epoch(): number
  /** 定时运行的对话（身份、模型、边界都用任务里写的那份） */
  schedulePane: { scheduleRunId?: string; model?: string; effort?: string; bounds?: AgentChatStartParams['roleBounds'] } | null
  /** 个人助理的对话 */
  assistantPane: 'incognito' | 'normal' | null
  assistantChatKey?: string
  isTeamOwned: boolean
  teamRole?: string
  /** `批次|发起会话` */
  teamLink: string
  /** 派活内容的 JSON 字符串（没有 = 空串） */
  teamAssign: string
  teamModel?: string
  pinnedCli?: string
  roleDraftOrigin: 'manual' | 'restored' | undefined
  savedResumeId?: string
  histKey: string
  /** 已经读进来的那份历史是哪个键的（没读 = null） */
  historyLoadedKey: string | null
  restoredTurns: number
  newHistory: boolean
  /** 历史里记的个人角色快照（准备途中现读） */
  snapshot(): { key: string; roleId?: string; blocked?: boolean } | null
  leafId: string
  nodeId?: string
  attachKey: string
  roleId?: string
  cwd: string
  effectiveCwd: string
  worktree?: Worktree
  pluginIds: readonly string[]
  startupChoices: LastModelChoice
  rememberedModels(fallback?: LastModelChoice): LastModelChoice | undefined
  mayInheritModels: boolean
  ownModel(cliId: string): string | null | undefined
  paneAccountId?: string
  sessionId: string | null
  acct: ConversationAccount | null
  acctId?: string
  /** 除主账号外还有别的账号 */
  hasExtraAccounts: boolean
  /** 「在哪跑」选的机器；null = 本机 */
  startupCloudMachine: string | null
  /** 没在换 CLI、没在查登录、没被登录拦着（调用 prepareManagedPaneStart 那一刻现读） */
  ready(): boolean
  askFirst(): boolean
  sandboxChoice: string | null
  approvalChoice: 'always-ask' | 'write' | 'yolo' | null
  drafts: { read(leaf: string, hist: string, id: string, cli: string): DraftFields }
  api: {
    roles(): Promise<RoleInfo[]>
    prefs(): ReturnType<Api['prefs']['get']>
    accounts(): Promise<AccountsState>
    loadHistory(key: string, resumeId?: string): ReturnType<Api['agentChat']['loadHistory']>
    worktreeAdd(cwd: string, roleId: string): ReturnType<Api['roles']['worktreeAdd']>
    saveCanvas(): Promise<boolean>
  }
  /** 这个对话此刻在 store 里的样子（准备途中可能被别处改掉） */
  paneNow(): PaneState | undefined
  setWorktree(wt: Worktree | undefined): void | Promise<void>
  setAccount(accountId: string): void | Promise<void>
  /** 写码角色要建工作树、而项目不是 git 仓库：问用户要不要直接改主工作区。没法问的调用方（手机）回 false */
  confirmNotGit(role: RoleInfo): Promise<boolean>
  tr(key: string, vars?: Record<string, string | number>): string
  teamLinkParams(link: string): { batchId?: string; parentId?: string }
  isPluginRoleId(id: string | undefined): boolean
}

// Shared parameter-only preflight. Filesystem preparation is not message delivery.
export const preparePaneStart = async (c: PaneStartContext, current: () => boolean, write: (action: () => void | Promise<void>) => Promise<void>, afterCwd?: (cwd: string) => Promise<void>): Promise<Omit<AgentChatStartParams, 'message'>> => {
    const { selected, schedulePane, assistantPane, assistantChatKey, isTeamOwned, teamRole, teamLink, teamAssign, teamModel, pinnedCli, roleDraftOrigin, savedResumeId, histKey, historyLoadedKey, newHistory,
      leafId, attachKey, roleId, cwd, effectiveCwd, worktree, pluginIds, startupChoices, mayInheritModels, paneAccountId, sessionId, acct, acctId, startupCloudMachine, sandboxChoice, approvalChoice, tr } = c
    const manualRoleChoice = roleDraftOrigin === 'manual'
    if (!selected || !current()) throw Error('not-ready')
    const preparationEpoch = c.epoch()
    const scopedContext = !schedulePane && !assistantPane && !isTeamOwned
    const freshScope = manualRoleChoice && scopedContext && !savedResumeId && historyLoadedKey===histKey && c.restoredTurns===0
    const slot=freshScope?c.drafts.read(leafId,histKey,roleId||'',selected.id):{}
    const overridden=slot.choice!==undefined||slot.contractOverride!==undefined
    const originalCurrent = current
    current = () => originalCurrent() && preparationEpoch === c.epoch()
    const [freshRoles, freshPrefs, freshAccounts] = await Promise.all([c.api.roles(), c.api.prefs(), c.api.accounts()])
    if (!current()) throw Error('stale')
    // Some direct sends can precede the first history hydration; never silently default a resumed chat.
    const known = c.snapshot()
    let memo = known?.key === histKey ? known : null
    let emptyHistory = newHistory
    let emptyPersonalHistory = !!roleDraftOrigin && emptyHistory
    if (scopedContext && (savedResumeId || historyLoadedKey !== histKey)) {
      const h = await c.api.loadHistory(histKey, savedResumeId || undefined)
      if (!current()) throw Error('stale')
      emptyHistory = !h.resumeId && Array.isArray(h.turns) && h.turns.length === 0
      emptyPersonalHistory = emptyHistory
      if (h.hasPersonalRoleSnapshot) memo = {key: histKey, roleId: h.personalRoleSnapshotRoleId, blocked: h.personalRoleRestoreBlocked}
    }
    const restoring = !!memo && scopedContext
    if (restoring && (memo?.blocked || !savedResumeId || (roleId && roleId !== memo?.roleId))) {
      throw Error(tr('chat.view.personalRoleRestoreBlocked'))
    }
    const boundRoleId = restoring ? memo?.roleId : roleId
    const card = freshRoles.find(r => r.id === boundRoleId)
    // 用户 @ 角色交出去的那段：在哪做是交的时候定的（同一个目录 / 已开好的分支），角色自己的「另开工作树」不再叠一层
    const role = card && isDispatchKey(histKey) ? { ...card, isolation: undefined } : card
    const scopedRole = freshScope && !!role && !role.plugin && !c.isPluginRoleId(boundRoleId)
    const baseChoice = startupChoiceFor(selected.id, startupChoices, c.rememberedModels(freshPrefs.lastModelChoice), mayInheritModels && emptyHistory && !restoring, c.ownModel(selected.id))
    const preparedChoice = freshScope ? personalStartChoice(role,selected.id,slot,baseChoice) : baseChoice
    if ((restoring || overridden) && boundRoleId && !role) {
      throw Error(restoring ? tr('chat.view.personalRoleRestoreBlocked') : 'not-ready')
    }
    const freshAccount = isAccountCli(selected.id) ? resolveConversationAccount(freshAccounts, selected.id, paneAccountId, !!sessionId || !!savedResumeId) : null
    if (freshAccount?.accountId !== acct?.accountId || freshAccount?.missing) throw Error('not-ready')
    const freshBounds = schedulePane?.bounds ?? (role && (role.caps || role.raw) ? { caps: role.caps, raw: role.raw } : undefined)
    // 选了机器、而刚读回的角色 / agent 用不了它：这次不发，由用户自己改回本机（芯片还在，灰的）。**别改成悄悄在本机跑**；放在建 worktree / 绑账号 / 存画布之前（startupCloud.ts）
    if (startupCloudMachine && !startupCloudAllowed(selected, freshBounds, !scopedContext)) throw Error('cloud-blocked')

      const identity = schedulePane
        ? { owner: 'schedule' as const, scheduleRunId: schedulePane.scheduleRunId }
        : assistantPane ? { owner: 'assistant' as const, assistantIncognito: assistantPane === 'incognito', ...(assistantChatKey ? { assistantChatKey } : {}) }
        : isTeamOwned ? { owner: 'team' as const, role: teamRole, ...c.teamLinkParams(teamLink), ...(teamAssign ? { teamAssign: JSON.parse(teamAssign) as NonNullable<AgentChatStartParams['teamAssign']> } : {}) } : {}
      // 角色的默认模型 / 档位按 harness 取；没填就交给 CLI 默认。会话起来后工具栏改的以那次为准。定时运行用任务里写的那份。
      // 团队成员：派活时指定的模型优先，但只在实际起的正是派活时定的那家（pinnedCli）时才用
      const roleModel = schedulePane?.model ?? (teamModel && selected.id === pinnedCli ? teamModel : undefined) ?? role?.model?.[selected.id as HarnessId]
      const roleEffort = schedulePane?.effort ?? role?.effort?.[selected.id as HarnessId]
    const params = await prepareManagedPaneStart({
      cli: selected, ready: c.ready(),
      account: freshAccount, cwd, effectiveCwd, leafId, nodeId: c.nodeId, attachKey,
      worktree, resumeId: savedResumeId || undefined, askFirst: c.askFirst(),
      chatPermission: freshPrefs.chatPermission, defaultSandbox: freshPrefs.defaultSandbox, sandboxChoice, approvalChoice, role, roleId: c.isPluginRoleId(roleId) ? roleId : undefined,
      cloudPreferred: !!startupCloudMachine, roleBounds: freshBounds, readOnlyRole: role?.caps?.write === false || schedulePane?.bounds?.caps?.write === false, roleModel, roleEffort, choice: preparedChoice,
      ...(scopedRole||overridden||restoring ? {personalRoleHistoryKey:histKey} : {}),
      ...(restoring ? {personalRoleRestore:true as const} : {}),
      ...(slot.contractOverride!==undefined ? {sessionRoleContract:slot.contractOverride} : {}),
      schedule: !!schedulePane, pluginIds, identity
    }, {
      current,
      ...(roleDraftOrigin && scopedContext && !sessionId && !savedResumeId && !restoring
        ? { detachPreparedTree: () => write(() => {
          // Zustand may already own a live session before React adopts its id. Refuse to
          // switch its workspace (or one with historical turns but a missing resume id).
          const pane = c.paneNow()
          if (!current() || !emptyPersonalHistory || !isUnstartedPersonalRolePane(pane)) throw Error('stale')
          return c.setWorktree(undefined)
        }) } : {}),
      worktree: async () => {
        if (!role || !current()) throw Error('stale')
      // 写码角色第一次起会话前先把 worktree 建好，cwd 直接指过去 —— 模型没有「不开分支」的选项。
      // 只在**全新**会话且还没有 worktree 时建；恢复会话沿用 pane 上记的那棵。
        const r = await c.api.worktreeAdd(cwd, role.id)
        if (!current()) throw Error('stale') // a role edit can win while Git is creating the tree
        if (r.ok) {
          await write(() => {
            if (!current()) throw Error('stale')
            return c.setWorktree({ relPath: r.relPath, branch: r.branch })
          })
          return r.absPath
        } else if (r.reason === 'not-git') {
          // 不静默降级：告诉用户会直接改主工作区，点「继续」才起
          const go = await c.confirmNotGit(role)
          if (!go) throw Error('cancelled')
        } else {
          throw Error(tr('chat.view.branchFail', { err: r.error }))
        }
        return cwd // non-Git continuation explicitly accepts the project root, never a detached tree
      },
      afterCwd,
      saveCanvas: () => c.api.saveCanvas(),
      bindAccount: async () => {
        if (acctId && acctId !== paneAccountId && (acctId !== 'default' || c.hasExtraAccounts))
          await write(() => c.setAccount(acctId))
      }
    })
    // 换过 agent 的对话：主进程按这个键读接手记录，确认现在归谁、续哪个会话（没换过的读不到，照旧）
    return scopedContext ? { ...params, historyKey: histKey } : params
}
