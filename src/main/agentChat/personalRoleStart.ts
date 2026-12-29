import { safeHistoryKey } from '../chatHistory/agentHistoryKey.ts'
import { validPersonalRoleContract } from '../../shared/personalRoleContract.ts'
import { isKnownAgentId } from '../../shared/agentIds.ts'
import type { PersonalRoleStartValues } from '../../shared/roleSessionSnapshot.ts'

type OptionalFields = 'roleId' | 'model' | 'effort' | 'owner' | 'accountId' | 'role' | 'batchId' | 'parentId' |
  'teamAssign' | 'scheduleRunId' | 'assistantChatKey' | 'assistantIncognito' | 'roleContract' | 'sessionRoleContract' |
  'personalRoleHistoryKey' | 'personalRoleRestore' | 'resumeId' | 'agentNodeId' | 'agentLeafId' | 'attachKey'
type Input = { cli: string; cwd: string } & Partial<Record<OptionalFields, unknown>>
interface Deps {
  admit(p: Input, historyKey: string, restoring: boolean): boolean
  read(key: string, resumeId: string, cli: string, accountId?: string): { kind: 'none' | 'invalid' } | { kind: 'match'; snapshot: PersonalRoleStartValues }
}
type Result = { ok: true; values?: PersonalRoleStartValues; historyKey?: string } | { ok: false; reason: 'input' | 'scope' | 'restore' }
const validTag = (v: unknown, limit: number): boolean => v === undefined ||
  (typeof v === 'string' && v.length > 0 && v.length <= limit && !/[\0\r\n]/.test(v))
export function resolvePersonalRoleStart(p: Input, d: Deps): Result {
  if (p.sessionRoleContract === undefined && p.personalRoleHistoryKey === undefined && p.personalRoleRestore === undefined) return { ok: true }
  const key = p.personalRoleHistoryKey
  const restoring = p.personalRoleRestore === true
  // 存取层只认得不认得这个名字（内置三家 + 声明表，P2b 任务 8）；能不能开会话由起会话闸管，不在这里判
  if (typeof key !== 'string' || !safeHistoryKey(key) || !isKnownAgentId(p.cli) ||
      !validTag(p.model, 2048) || !validTag(p.effort, 128) || !validTag(p.roleId, 512) || !validTag(p.accountId, 128) ||
      (p.sessionRoleContract !== undefined && !validPersonalRoleContract(p.sessionRoleContract)) ||
      (p.personalRoleRestore !== undefined && !restoring) ||
      (restoring ? (typeof p.resumeId !== 'string' || !p.resumeId || p.sessionRoleContract !== undefined) : p.resumeId !== undefined)) {
    return { ok: false, reason: 'input' }
  }
  if (p.owner !== undefined || p.role !== undefined || p.batchId !== undefined || p.parentId !== undefined ||
      p.teamAssign !== undefined || p.assistantChatKey !== undefined || p.assistantIncognito !== undefined ||
      p.scheduleRunId !== undefined || (typeof p.roleId === 'string' && p.roleId.startsWith('plugin:')) || !d.admit(p, key, restoring)) {
    return { ok: false, reason: 'scope' }
  }
  if (restoring && typeof p.resumeId === 'string') {
    const receipt = d.read(key, p.resumeId, p.cli, typeof p.accountId === 'string' ? p.accountId : undefined)
    if (receipt.kind !== 'match' || receipt.snapshot.roleId !== p.roleId) return { ok: false, reason: 'restore' }
    return { ok: true, historyKey: key, values: receipt.snapshot }
  }
  const override = p.sessionRoleContract
  return { ok: true, historyKey: key, values: {
    ...(typeof p.roleId === 'string' ? { roleId: p.roleId } : {}),
    ...(typeof p.model === 'string' ? { model: p.model } : {}),
    ...(typeof p.effort === 'string' ? { effort: p.effort } : {}),
    effectiveContract: typeof override === 'string' ? override : typeof p.roleContract === 'string' ? p.roleContract : '',
    ...(typeof override === 'string' ? { contractOverride: override } : {})
  } }
}

// Split panes have no persisted canvas node. Register NEW identities on manual desktop creation,
// never as a side effect of agentChat:start. Enrollment from one WebContents cannot be used by another.
const leaves = new WeakMap<object, Set<string>>()
export const personalRoleLeafRegistry = {
  register(sender: object, id: unknown): boolean {
    if (typeof id !== 'string' || !safeHistoryKey(id)) return false
    const ids = leaves.get(sender) ?? new Set<string>()
    if (!ids.has(id) && ids.size >= 8192) return false
    ids.add(id); leaves.set(sender, ids)
    return true
  },
  has(sender: object, id: string): boolean { return leaves.get(sender)?.has(id) === true }
}
