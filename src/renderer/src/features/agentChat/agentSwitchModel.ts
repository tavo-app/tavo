// 同一段对话中途换 agent · 渲染层的纯判断（spec 2026-12-21-agent-switch-design.md 第 8、9 节）。
// 能不能换以主进程为准（agentChat:switchAgent 会再判一次）；这里只决定界面上出不出入口、说什么。
import type { AgentChatStartParams, CliInfo } from '../../../../shared/agentChat.ts'
import type { LastModelChoice } from '../../../../shared/lastModelChoice.ts'
import { currentRun, handoffDividers, isSwitchCli, type AgentRuns, type HandoffDivider, type SwitchCli } from '../../../../shared/agentRuns.ts'
import { HAS_SANDBOX } from '../../../../shared/agentIds.ts'
import { sandboxFor } from '../../../../shared/agentSwitch.ts'
import { accountIdForOwner, DEFAULT_ACCOUNT_ID, DEFAULT_OWNER_KEY, ownerOfAccount, resolveConversationAccount, type AccountsState } from '../../../../shared/accounts.ts'
import type { ChatPermission } from '../../../../shared/firstRunChoice.ts'
import { prepareManagedPaneStart } from './startPreparation.ts'
import { startupChoiceFor } from './lastChoice.ts'
import { defaultStartupSandbox } from './startupSandbox.ts'

/** 这段对话出不出换 agent 的入口：开关开着（或已经换过），且是用户自己的普通对话、当前是能换的两家之一 */
export function switchOffered(i: { enabled: boolean; runs: AgentRuns | null; owned: boolean; role: boolean; cloud: boolean; cli?: string }): boolean {
  return (i.enabled || !!i.runs) && !i.owned && !i.role && !i.cloud && isSwitchCli(i.cli)
}

/** 没起会话的旧对话：它现在归谁。换过的看接手记录，没换过的看续接 id 是谁签发的 */
export const heldBy = (runs: AgentRuns | null, resumeCli?: string | null): string | undefined => (runs ? currentRun(runs).cli : resumeCli ?? undefined)

/** 重开的旧对话里选了另一家 = 准备换（下一条由它接手） */
export function idleTakeover(i: { offered: boolean; turns: number; runs: AgentRuns | null; resumeCli?: string | null; selected?: string }): boolean {
  const held = heldBy(i.runs, i.resumeCli)
  return i.offered && i.turns > 0 && isSwitchCli(held) && isSwitchCli(i.selected) && held !== i.selected
}

/** 这段对话里它以前用过的那一条（不分账号，取最近的） */
export const usedRun = (runs: AgentRuns | null, cli: string): AgentRuns['runs'][number] | null => runs?.runs.filter((r) => r.cli === cli).at(-1) ?? null

/** 选好了、还没发的「下一条由谁接手」，按对话记。只在内存：滚出视口再回来还在，重启应用就作废 */
export const stagedPicks = new Map<string, string>()

export type SwitchEffect = 'usual' | 'codexWrite' | 'codexRead' | 'codexFull' | 'readonly'
/** 换过去之后的实际权限，用来写在提示条上。和主进程同一个 sandboxFor */
export function switchEffect(to: SwitchCli, runs: AgentRuns | null, i: { sandboxChoice?: string | null; chatPermission?: string; defaultSandbox?: string }): SwitchEffect {
  const requested = i.sandboxChoice ?? defaultStartupSandbox(i.chatPermission, i.defaultSandbox)
  const r = sandboxFor(to, { requested, from: runs ? currentRun(runs).sandbox : null, used: usedRun(runs, to) })
  if (!r.ok) return 'readonly'
  if (!HAS_SANDBOX[to]) return 'usual'
  return r.sandbox === 'read-only' ? 'codexRead' : r.sandbox === 'danger-full-access' ? 'codexFull' : 'codexWrite'
}

export const dividersBySeq = (runs: AgentRuns | null | undefined): ReadonlyMap<number, HandoffDivider> => new Map(handoffDividers(runs ?? null).map((d) => [d.fromSeq, d]))

export interface SwitchParamsInput {
  to: CliInfo; runs: AgentRuns | null; histKey: string
  /** 这段对话现在用的账号（null = 默认）：第一次换到另一家时，用同一个人在那家的账号 */
  account: string | null
  cwd: string; effectiveCwd: string; leafId: string; nodeId?: string; attachKey: string
  worktree?: { relPath: string; branch: string }; pluginIds: readonly string[]
  askFirst: boolean; sandboxChoice: string | null; localChoices: LastModelChoice
  api: { prefs(): Promise<{ chatPermission: ChatPermission; defaultSandbox?: string; lastModelChoice?: LastModelChoice }>; accounts(): Promise<AccountsState>; saveCanvas(): Promise<boolean> }
}
/** 换过去要用的启动参数。null = 目标账号不在了（不改用别的账号）。
 *  账号依次取：这段对话里它用过的 → 这段对话现在这位使用者在它那边的；这个人在那边没有账号就不换，绝不用别人的。模型同理：用过的由主进程照接手记录恢复，这里不带。 */
export async function switchStartParams(i: SwitchParamsInput): Promise<(Omit<AgentChatStartParams, 'message'> & { historyKey: string }) | null> {
  const [prefs, accounts] = await Promise.all([i.api.prefs(), i.api.accounts()])
  const used = usedRun(i.runs, i.to.id)
  const owner = !i.account || i.account === DEFAULT_ACCOUNT_ID ? DEFAULT_OWNER_KEY : ownerOfAccount(accounts, i.account)
  const wanted = used ? used.accountId ?? DEFAULT_ACCOUNT_ID : owner === null ? null : accountIdForOwner(accounts, i.to.id as SwitchCli, owner)
  if (!wanted) return null
  const account = resolveConversationAccount(accounts, i.to.id as SwitchCli, wanted, true)
  if (account.missing) return null
  const params = await prepareManagedPaneStart({
    cli: i.to, ready: true, account, cwd: i.cwd, effectiveCwd: i.effectiveCwd, leafId: i.leafId, nodeId: i.nodeId, attachKey: i.attachKey,
    worktree: i.worktree, askFirst: i.askFirst, chatPermission: prefs.chatPermission, defaultSandbox: prefs.defaultSandbox, sandboxChoice: i.sandboxChoice,
    choice: used ? undefined : startupChoiceFor(i.to.id, i.localChoices, prefs.lastModelChoice, true), pluginIds: i.pluginIds, identity: {}
  }, { current: () => true, worktree: async () => i.effectiveCwd, saveCanvas: i.api.saveCanvas, bindAccount: async () => undefined })
  return { ...params, historyKey: i.histKey }
}
