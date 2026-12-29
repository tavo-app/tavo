// 手机起对话时，把「这个节点此刻的样子」整理成电脑那条准备流程（agentChat/paneStartPrep.ts）要的上下文（2026-12-15，W5-3）。
// 流程本体只有一份，这里只回答「手机手上有什么」：没有启动页，所以——
//   · 模型 / 强度只认手机自己选的，没选就交给角色默认 / CLI 默认（不沿用电脑上次用的：手机的模型键显示的是「默认」）
//   · 云执行恒关、没有换 CLI 的中途态
//   · 要用户在电脑上点确认的（写码角色遇到非 git 项目），手机一律当「没同意」
// store / IPC 的读写由 provider.ts 接进来，这里是纯逻辑，单测直接跑。
import type { CliInfo } from '../../../../shared/agentChat.ts'
import { isAccountCli, resolveConversationAccount, type AccountsState } from '../../../../shared/accounts.ts'
import type { PaneState } from '../../layout'
import type { PaneStartContext } from '../agentChat/paneStartPrep.ts'
import { isManualPersonalPane, isUnstartedPersonalRolePane } from '../agentChat/personalRoleEntry.ts'

type AgentPane = Extract<PaneState, { kind: 'agent' }>

export interface PhoneStartInput {
  pane: AgentPane
  /** 叶子 id。画布节点、助理面板都有；只有很老的「自带 pane」节点没有 */
  leafId?: string
  nodeId?: string
  /** 这段对话的存档键（节点：chatId ?? 节点 id；助理：它那一段的键） */
  histKey: string
  cwd: string
  /** 起会话的那家 CLI（CLI 不由手机选，见 startPlan.ts） */
  cli: CliInfo
  /** 接得上才给（startPlan.ts 的 planStart 判） */
  resumeId?: string
  /** 手机先选好、已按那家 CLI 的清单校验过的模型 / 强度 */
  launch?: { model?: string; effort?: string }
  /** 这段对话的存档现状（provider 起之前现读）。读不到 = null，流程里会自己再读一次 */
  history: { turns: number; resumeId?: string | null; snapshot: { roleId?: string; blocked?: boolean } | null } | null
  accounts: AccountsState
  askFirst: boolean
  sandboxChoice: string | null
  approvalChoice: 'always-ask' | 'write' | 'yolo' | null
}

export type PhoneStartIo = Pick<PaneStartContext, 'api' | 'paneNow' | 'setWorktree' | 'setAccount' | 'tr' | 'drafts' | 'isPluginRoleId'>

export function phoneStartContext(i: PhoneStartInput, io: PhoneStartIo): PaneStartContext {
  const p = i.pane, leafId = i.leafId ?? '', team = p.owner === 'team'
  const savedResumeId = i.resumeId
  const acct = isAccountCli(i.cli.id) ? resolveConversationAccount(i.accounts, i.cli.id, p.accountId, !!savedResumeId) : null
  const local = i.launch?.model || i.launch?.effort ? { [i.cli.id]: { model: i.launch.model ?? '', effort: i.launch.effort ?? '' } } : {}
  return {
    selected: i.cli, epoch: () => 0,
    schedulePane: p.owner === 'schedule' && p.scheduleRunId ? p : null,
    assistantPane: p.owner === 'assistant' ? (p.assistantIncognito ? 'incognito' : 'normal') : null,
    assistantChatKey: p.owner === 'assistant' ? p.assistantChatKey : undefined,
    isTeamOwned: team, teamRole: p.role, teamLink: team ? `${p.teamBatchId ?? ''}|${p.teamParentId ?? ''}` : '',
    teamAssign: team && p.teamAssign ? JSON.stringify(p.teamAssign) : '', teamModel: team ? p.model : undefined, pinnedCli: p.cli,
    roleDraftOrigin: isManualPersonalPane(p) ? 'manual' : isUnstartedPersonalRolePane(p) ? 'restored' : undefined,
    savedResumeId, histKey: i.histKey,
    historyLoadedKey: i.history ? i.histKey : null, restoredTurns: i.history?.turns ?? 0,
    newHistory: !!i.history && !i.history.resumeId && !i.history.turns,
    snapshot: () => (i.history?.snapshot ? { key: i.histKey, ...i.history.snapshot } : null),
    leafId, nodeId: i.nodeId, attachKey: i.nodeId ?? leafId, roleId: p.roleId,
    cwd: i.cwd, effectiveCwd: p.worktree ? `${i.cwd}/${p.worktree.relPath}` : i.cwd, worktree: p.worktree, pluginIds: p.pluginIds ?? [],
    startupChoices: local, rememberedModels: () => undefined, mayInheritModels: false, ownModel: () => undefined,
    paneAccountId: p.accountId, sessionId: null, acct, acctId: acct && !acct.missing ? acct.accountId : undefined, hasExtraAccounts: i.accounts.accounts.length > 0,
    startupCloudMachine: null, ready: () => true, askFirst: () => i.askFirst, sandboxChoice: i.sandboxChoice, approvalChoice: i.approvalChoice,
    confirmNotGit: async () => false,
    teamLinkParams: (link) => { const [batchId, parentId] = link.split('|'); return { ...(batchId ? { batchId } : {}), ...(parentId ? { parentId } : {}) } },
    ...io
  }
}

/** 准备流程抛出来的原因 → 手机上显示的一句话。内部码（没就绪 / 中途变了 / 要在电脑上确认 / 云执行）统一说「到电脑上启动」；已经是人话的原样给 */
export function phoneStartError(e: unknown, tr: (key: string) => string): string {
  const m = e instanceof Error ? e.message : String(e)
  if (m === 'canvas-save') return tr('chat.view.canvasSaveFail')
  if (['cancelled', 'not-ready', 'stale', 'cloud-blocked', 'invalid-personal-role-contract'].includes(m)) return tr('misc.phone.startNeedsDesk')
  return m
}
