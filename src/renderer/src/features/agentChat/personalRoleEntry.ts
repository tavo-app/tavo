// Only explicit desktop UI entry points opt in; an absent owner alone is not proof of a manual new chat.
import type { PaneState } from '../../layout'
type AgentPane = Extract<PaneState, { kind: 'agent' }>

export function isManualPersonalPane(pane: PaneState | undefined): pane is AgentPane & { manualRoleChoice: true } {
  return pane?.kind === 'agent' && pane.manualRoleChoice === true && !pane.owner &&
    !pane.role && !pane.teamAssign && !pane.scheduleRunId && !pane.initialMessage && !pane.historyKey
}

// A preflight may already have created a tree before failing/cancelling. It belongs to
// that unstarted draft's role, never to a new role, a live session or an archived one.
export function isUnstartedPersonalRolePane(pane: PaneState | undefined): boolean {
  return pane?.kind === 'agent' && !!(pane.manualRoleChoice || pane.restoredPersonalRole) &&
    !pane.owner && !pane.role && !pane.teamAssign && !pane.scheduleRunId && !pane.initialMessage &&
    !pane.historyKey && !pane.sessionId && !pane.resumeId
}

/** Used only by the desktop's split / new-sibling gestures. Do not promote a dispatch.
 * A known personal source can have a worktree, attached plugins or a restored history;
 * on older, unmarked sources only the plain neutral case is unambiguous. */
export function canOpenPersonalSibling(pane: PaneState | undefined): boolean {
  if (pane?.kind !== 'agent' || pane.owner || pane.role || pane.teamAssign || pane.scheduleRunId || pane.initialMessage) return false
  if (pane.manualRoleChoice === true || pane.restoredPersonalRole === true) return true
  return !pane.roleId && !pane.worktree && !pane.draft && !pane.historyKey && !pane.pluginId && !pane.pluginIds?.length
}

/** Main must acknowledge the fresh ID before the renderer exposes the role editor. */
export async function registerFreshPersonalLeaf(id: string, register: (leafId: string) => Promise<boolean>): Promise<boolean> {
  try { return await register(id) === true } catch { return false }
}

export function canShowPersonalRoles(manual: boolean, historyReady: boolean, resumeId: string | undefined, turnCount: number, starting: boolean): boolean {
  return manual && historyReady && !resumeId && turnCount === 0 && !starting
}

/** If we drop a role/worktree from the old node we lose the boundary needed to resume it.
 * Never infer that an unmarked preassigned role (plugin, team or older dispatch) may be reset. */
export function personalRenewal(pane: PaneState | undefined): 'separate' | 'neutral' | 'keep' {
  if (pane?.kind !== 'agent' || pane.owner || pane.role || pane.teamAssign || pane.scheduleRunId ||
    pane.initialMessage || pane.historyKey || pane.draft) return 'keep'
  // pluginIds describe current attachments, not who created this chat. Only an explicit
  // manual origin distinguishes “user attached MCP later” from a plugin-dispatched pane.
  const personal = isManualPersonalPane(pane) || pane.restoredPersonalRole === true
  if (!personal && (pane.pluginId || pane.pluginIds?.length)) return 'keep'
  if (pane.roleId || pane.worktree) return personal ? 'separate' : 'keep'
  return 'neutral'
}
