import { ACCOUNT_ID_RE, DEFAULT_ACCOUNT_ID } from './accounts.ts'
import type { AgentId } from './agentIds.ts'

// Private history metadata, never a role definition or a capability grant.
export interface PersonalRoleStartValues {
  roleId?: string
  model?: string
  effort?: string
  /** Already-resolved role prompt only; no host guidance, charter, MCP settings or credentials. */
  effectiveContract: string
  /** Absent = template, '' = explicitly omit. */
  contractOverride?: string
}
export interface RoleSessionSnapshot extends PersonalRoleStartValues {
  version: 1
  historyKey: string
  /** Canonical adapter directory, which can be a worktree rather than the history list project. */
  runtimeCwd: string
  resumeId: string
  cli: AgentId
  /** Account actually used by the adapter. Never the currently selected owner. */
  accountId: string|null
}
export type PersonalRoleRestore = {kind:'none'} | {kind:'invalid'} | {kind:'match';snapshot:RoleSessionSnapshot}

export interface PublicPersonalRoleHistory {
  hasPersonalRoleSnapshot?: true
  personalRoleSnapshotRoleId?: string
  /** Resolved only when registered by this project’s git worktree list, not an absolute path grant. */
  personalRoleSnapshotWorktree?: { relPath: string; branch: string }
  /** Existing archive unreadable, or present receipt failed identity/schema validation. No retry as a fresh chat. */
  personalRoleRestoreBlocked?: true
}

/** Absent and built-in default are identical; a malformed named id must never be treated as default. */
export function normalizedRoleAccount(id: unknown): string | null | false {
  if (id == null || id === DEFAULT_ACCOUNT_ID) return null
  return typeof id === 'string' && ACCOUNT_ID_RE.test(id) ? id : false
}
