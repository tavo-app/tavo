// 把一件事交给另一段对话去做 · 交出去与点开（spec 2026-12-21-dispatch-to-chat-design.md）。
// 对方是一段普通对话，开在后台窗格里：不抢焦点、不弹窗口。检查、独立分支、背景都由主进程备好，这里只管窗格。
import type { DispatchInput, DispatchReason, DispatchTask } from '../../../../shared/dispatchTask.ts'
import { accountIdForOwner, DEFAULT_ACCOUNT_ID, DEFAULT_OWNER_KEY, ownerOfAccount, resolveConversationAccount, type AccountsState } from '../../../../shared/accounts.ts'
import type { SwitchCli } from '../../../../shared/agentRuns.ts'
import { collectLeaves } from '../../layout'
import { useStore } from '../../store'
import { historyMountOf } from '../../store/canvas/historyMount.ts'
import { focusLeaf } from '../status/useStatus.ts'

/** 对方用哪个账号：同一个人在那家的账号；这个人在那边没有就不交，绝不用别人的（同中途换 agent） */
export function dispatchAccount(accounts: AccountsState, cli: SwitchCli, from: string | null): string | null {
  const owner = !from || from === DEFAULT_ACCOUNT_ID ? DEFAULT_OWNER_KEY : ownerOfAccount(accounts, from)
  const id = owner === null ? null : accountIdForOwner(accounts, cli, owner)
  return id && !resolveConversationAccount(accounts, cli, id, true).missing ? id : null
}

export type DispatchFailure = { reason: DispatchReason; error?: string }
/** null = 交出去了。没交成时什么都没留下（独立分支、记录都撤掉），原话由调用方放回输入框 */
export async function sendDispatch(input: DispatchInput, projectId: string | null): Promise<DispatchFailure | null> {
  const r = await window.api.dispatch.create(input).catch((e) => ({ ok: false as const, reason: 'failed' as const, error: e instanceof Error ? e.message : String(e) }))
  if (!r.ok) return { reason: r.reason, ...(r.error ? { error: r.error } : {}) }
  const t = r.task
  const leafId = await useStore.getState().openAgentPane({
    background: true, projectId, cwd: t.cwd, cli: t.cli, historyKey: t.child, initialMessage: r.message,
    accountId: t.accountId ?? DEFAULT_ACCOUNT_ID, ...(t.role ? { roleId: t.role.id } : {}), ...(t.worktree ? { worktree: t.worktree } : {})
  }).catch(() => undefined)
  if (leafId) {
    // 标签默认叫项目名：灵动岛和状态列表里几件活会分不清谁是谁
    const s = useStore.getState(), tab = s.tabs.find((x) => collectLeaves(x.root).some((l) => l.id === leafId))
    if (tab) s.setTabTitle(tab.id, t.title)
    return null
  }
  await window.api.dispatch.undo(t.id).catch(() => undefined)
  return { reason: 'failed' }
}

const leafOf = (child: string): { leafId: string; tabId: string; projectId: string | null; sessionId?: string } | null => {
  const s = useStore.getState(), at = historyMountOf(s.canvas.frames, s.tabs, child)
  if (!at) return null
  const id = at.kind === 'pane' ? at.leafId : s.canvas.frames.find((f) => f.id === at.frameId)?.nodes.find((n) => n.id === at.nodeId)?.leafId
  for (const tab of s.tabs) for (const l of collectLeaves(tab.root)) {
    if (l.id === id) return { leafId: l.id, tabId: tab.id, projectId: tab.projectId, ...(l.pane.kind === 'agent' && l.pane.sessionId ? { sessionId: l.pane.sessionId } : {}) }
  }
  return null
}
/** 对方那段对话此刻的会话号（没在跑 = undefined）。给 useStore 当选择器用 */
export const sessionOfChild = (child: string): string | undefined => leafOf(child)?.sessionId

/** 点开对方那段对话。开着就过去；关掉了 / 应用重启过就从存档重开，接着能聊。false = 打不开 */
export async function openDispatch(t: DispatchTask, projectId: string | null): Promise<boolean> {
  const s = useStore.getState(), split = s.viewMode === 'split'
  if (!split && s.maximizedNode) s.setMaximizedNode(null)
  const at = leafOf(t.child)
  if (at) {
    if (!split && await s.revealAgentSession(at.leafId)) return true
    focusLeaf(at)
    return true
  }
  const h = await window.api.dispatch.reopen(t.id).catch(() => null)
  if (!h) return false
  const opts = {
    cwd: t.cwd, cli: h.cli, historyKey: t.child, accountId: h.accountId ?? DEFAULT_ACCOUNT_ID, ...(h.roleId ? { roleId: h.roleId } : {}),
    ...(h.draft ? { draft: h.draft } : {}), ...(h.resumeId ? { resumeId: h.resumeId, resumeCli: h.cli } : {}), ...(t.worktree ? { worktree: t.worktree } : {})
  }
  const frame = split ? undefined : s.canvas.frames.find((f) => f.projectId === projectId)
  const leafId = frame ? await s.addAgentNode(frame.id, opts) : await s.openAgentPane({ projectId, ...opts })
  if (!leafId) return false
  if (frame) await useStore.getState().revealAgentSession(leafId)
  return true
}
