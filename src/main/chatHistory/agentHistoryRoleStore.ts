// Main-only session receipt: the adapter succeeded AND issued the CLI resume ID.
// No IPC accepts a receipt. A receipt on its own must never create a history file.
import path from 'node:path'
import fs from 'node:fs'
import { roleWorktreeName, roleWorktreeBranch } from '../../shared/roleWorktree.ts'
import { parseWorktreeList } from '../../shared/mergePreflight.ts'
import { gitExec } from '../git/gitExec.ts'
import { normalizedRoleAccount } from '../../shared/roleSessionSnapshot.ts'
// 回执的 cli 只认得不认得这个名字（内置三家 + 声明表，静态，P2b 任务 8）；能不能开会话由起会话闸管
import { isKnownAgentId } from '../../shared/agentIds.ts'
import { validPersonalRoleContract } from '../../shared/personalRoleContract.ts'
import type { PersonalRoleStartValues, PersonalRoleRestore, RoleSessionSnapshot, PublicPersonalRoleHistory } from '../../shared/roleSessionSnapshot.ts'
import { createRoleHistoryProof } from './agentHistoryRoleProof.ts'
import { safeHistoryKey } from './agentHistoryKey.ts'
import { archiveAcceptsRoleReceipt, attachArchiveRoleReceipt, readArchiveHead, saveArchive, type ArchiveMeta, type Raw } from './agentHistoryArchive.ts'

function validText(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= max && !/[\0\r\n]/.test(v)
}

function canonicalDirectory(cwd: string): string | null {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return null
  try {
    const real = fs.realpathSync.native(cwd)
    return fs.statSync(real).isDirectory() ? real : null
  } catch { return null }
}

function snapshotFrom(value: unknown, key: string, id: string, cli: string, account: unknown, expectedCwd?: string): RoleSessionSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  const acct = normalizedRoleAccount(account)
  if (v.version !== 1 || !safeHistoryKey(key) || !validText(id, 2048) ||
      !isKnownAgentId(cli) || acct === false ||
      typeof v.runtimeCwd !== 'string' || !path.isAbsolute(v.runtimeCwd) || v.runtimeCwd !== path.normalize(v.runtimeCwd) ||
      (expectedCwd !== undefined && v.runtimeCwd !== expectedCwd) ||
      v.historyKey !== key || v.resumeId !== id || v.cli !== cli || v.accountId !== acct) return null
  if ((v.roleId !== undefined && (!validText(v.roleId, 512) || v.roleId.startsWith('plugin:'))) ||
      (v.model !== undefined && !validText(v.model, 2048)) || (v.effort !== undefined && !validText(v.effort, 128)) ||
      typeof v.effectiveContract !== 'string' || v.effectiveContract.includes('\0')) return null
  if (v.contractOverride !== undefined) {
    if (!validPersonalRoleContract(v.contractOverride)) return null
    // The prompt composer may resolve whitespace-only text to no appended segment.
    if (v.effectiveContract !== v.contractOverride && (v.effectiveContract !== '' || !!v.contractOverride.trim())) return null
  }
  // Closed projection: never spread arbitrary archive fields into start parameters.
  return {
    version: 1, historyKey: key, resumeId: id, runtimeCwd: v.runtimeCwd, cli, accountId: acct,
    ...(typeof v.roleId === 'string' ? { roleId: v.roleId } : {}),
    ...(typeof v.model === 'string' ? { model: v.model } : {}),
    ...(typeof v.effort === 'string' ? { effort: v.effort } : {}),
    effectiveContract: v.effectiveContract,
    ...(typeof v.contractOverride === 'string' ? { contractOverride: v.contractOverride } : {})
  }
}

function readBoundRole(raw: Raw, key: string, id: string, cli: string, account: unknown, expectedCwd?: string): PersonalRoleRestore {
  if (!Object.hasOwn(raw, 'personalRoleSnapshot')) return { kind: 'none' }
  if (!Array.isArray(raw.turns) || !raw.turns.length || raw.resumeId !== id || raw.resumeCli !== cli ||
      normalizedRoleAccount(raw.accountId) !== normalizedRoleAccount(account)) return { kind: 'invalid' }
  const snapshot = snapshotFrom(raw.personalRoleSnapshot, key, id, cli, account, expectedCwd)
  return snapshot ? { kind: 'match', snapshot } : { kind: 'invalid' }
}

/** Renderer only needs the restore barrier and ID used to re-resolve the template's current host limits. */
export function publicRoleMetadata(raw: Raw, key: string): PublicPersonalRoleHistory {
  if (!Object.hasOwn(raw, 'personalRoleSnapshot')) return {}
  const found = readBoundRole(raw, key, typeof raw.resumeId === 'string' ? raw.resumeId : '',
    typeof raw.resumeCli === 'string' ? raw.resumeCli : '', raw.accountId)
  if (found.kind !== 'match') return { hasPersonalRoleSnapshot: true, personalRoleRestoreBlocked: true }
  return { hasPersonalRoleSnapshot: true,
    ...(found.snapshot.roleId ? { personalRoleSnapshotRoleId: found.snapshot.roleId } : {}) }
}

// Only on an actual open (never per catalog row or autosave). A project path alone is not enough:
// the worktree must be registered by THIS repository, and git must confirm the expected attached branch.
export async function publicRoleMetadataForLoad(raw: Raw, key: string): Promise<PublicPersonalRoleHistory> {
  const meta = publicRoleMetadata(raw, key)
  if (!meta.hasPersonalRoleSnapshot || meta.personalRoleRestoreBlocked) return meta
  const snapshot = raw.personalRoleSnapshot as RoleSessionSnapshot // validated by publicRoleMetadata above
  const root = typeof raw.cwd === 'string' ? canonicalDirectory(raw.cwd) : null
  const actual = canonicalDirectory(snapshot.runtimeCwd)
  const blocked = { hasPersonalRoleSnapshot: true, personalRoleRestoreBlocked: true } as const
  if (!root || !actual || actual !== snapshot.runtimeCwd) return blocked
  if (root === actual) return meta // normal shared project, no git subprocess
  const shortId = path.basename(actual).slice(-6)
  const relPath = roleWorktreeName(snapshot.roleId ?? '', shortId)
  const expectedBranch = roleWorktreeBranch(snapshot.roleId ?? '', shortId)
  if (!relPath || !expectedBranch || path.join(root, relPath) !== actual) return blocked
  const list = await gitExec(root, ['worktree', 'list', '--porcelain'], { timeoutMs: 3000 })
  const hit = list.ok && parseWorktreeList(list.out).find(e => e.branch === expectedBranch && canonicalDirectory(e.path) === actual)
  if (!hit || !hit.branch || hit.branch !== expectedBranch) return blocked
  return { ...meta, personalRoleSnapshotWorktree: { relPath, branch: hit.branch } }
}

export function publicRoleReadFailure(error: unknown): PublicPersonalRoleHistory {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? {} : { hasPersonalRoleSnapshot: true, personalRoleRestoreBlocked: true }
}

/** 一次保存以什么身份写、写之前核对什么。立计划与提交之间隔着存档线程那一段，`current` 说这份计划还算不算数 */
export interface ArchivePlan {
  meta: ArchiveMeta
  issued?: RoleSessionSnapshot
  current(): boolean
  accept(previous: Raw): boolean
  done(): void
}

export function createRoleHistoryStore(dir: () => string) {
  const proof = createRoleHistoryProof(dir)
  const blocked = { hasPersonalRoleSnapshot:true, personalRoleRestoreBlocked:true } as const
  const pending = new Map<string, RoleSessionSnapshot>()
  const fileOf = (key: string) => path.join(dir(), key + '.json')
  // Both values come from snapshotFrom's closed, ordered projection above.
  const same = (a: RoleSessionSnapshot, b: RoleSessionSnapshot) => JSON.stringify(a) === JSON.stringify(b)
  function archived(raw: Raw, key: string): PersonalRoleRestore {
    return readBoundRole(raw,key,typeof raw.resumeId==='string'?raw.resumeId:'',typeof raw.resumeCli==='string'?raw.resumeCli:'',raw.accountId)
  }
  function verify(raw: Raw, key: string, found: PersonalRoleRestore): PersonalRoleRestore {
    if (found.kind==='match') return proof.bind(found.snapshot) ? found : {kind:'invalid'}
    if (found.kind==='none' && (proof.byKey(key) || (typeof raw.resumeId==='string' && proof.byResume(raw.resumeId)))) return {kind:'invalid'}
    return found
  }
  function plan(key: string, meta: ArchiveMeta): ArchivePlan | null {
    if (!safeHistoryKey(key)) return null
    const receipt = pending.get(key)
    if (receipt && !archiveAcceptsRoleReceipt(meta, receipt)) return null
    return {
      meta: receipt ? { ...meta, resumeId: receipt.resumeId, resumeCli: receipt.cli, accountId: receipt.accountId } : meta,
      issued: receipt,
      current: () => pending.get(key) === receipt,
      accept(previous) {
        if (receipt) return proof.bind(receipt) // do not expose a pending receipt if either index failed
        if (verify(previous,key,archived(previous,key)).kind==='invalid') return false
        return Object.hasOwn(previous,'personalRoleSnapshot') || !meta.resumeId || !proof.byResume(meta.resumeId)
      },
      done() { if (receipt && pending.get(key) === receipt) pending.delete(key) }
    }
  }
  return {
    requiresRestore: proof.byResume,
    requiresHistoryRestore: proof.byKey,
    readFailure(key: string,error: unknown,resumeHint?: string): PublicPersonalRoleHistory {
      return (proof.byKey(key) || (resumeHint && proof.byResume(resumeHint))) ? blocked : publicRoleReadFailure(error)
    },
    async metadata(raw: Raw,key: string,resumeHint?: string): Promise<PublicPersonalRoleHistory> {
      const found = verify(raw,key,archived(raw,key))
      if (found.kind==='invalid' || (resumeHint && (found.kind==='match' ? found.snapshot.resumeId!==resumeHint : proof.byResume(resumeHint)))) return blocked
      return publicRoleMetadataForLoad(raw,key)
    },
    restore(key: string, id: string, cli: string, account: string | undefined, cwd: string): PersonalRoleRestore {
      const runtimeCwd = canonicalDirectory(cwd)
      if (!runtimeCwd || !safeHistoryKey(key)) return { kind: 'invalid' }
      const raw = readArchiveHead(fileOf(key))
      if (!raw) return {kind:'invalid'}
      const found = verify(raw,key,readBoundRole(raw, key, id, cli, account, runtimeCwd))
      return found.kind==='none' && proof.byResume(id) ? {kind:'invalid'} : found
    },
    write(key: string, id: string, cli: string, account: string | undefined, v: PersonalRoleStartValues, cwd: string): boolean {
      const runtimeCwd = canonicalDirectory(cwd)
      if (!runtimeCwd) return false
      const s = snapshotFrom({ ...v, runtimeCwd, version: 1, historyKey: key, resumeId: id, cli, accountId: normalizedRoleAccount(account) },
        key, id, cli, account)
      if (!s) return false
      const previous = pending.get(key)
      if (previous && !same(previous, s)) return false
      const file = fileOf(key), raw = readArchiveHead(file)
      if (raw === null) return false
      const initial = readBoundRole(raw, key, id, cli, account, runtimeCwd)
      if (initial.kind === 'match') return same(initial.snapshot, s) && proof.bind(s)
      if (!previous && (proof.byKey(key) || proof.byResume(id))) return false
      if (initial.kind === 'invalid' || (Object.keys(raw).length && !archiveAcceptsRoleReceipt(raw, s))) return false
      const hasTurns = Array.isArray(raw.turns) && raw.turns.length > 0
      // A fast ready can precede the first user's normal autosave. Never create a transcript without turns. Persist the independent proof first.
      if (!hasTurns && !previous && pending.size >= 256) return false
      pending.set(key, s)
      if (!proof.bind(s)) return false
      if (!hasTurns) return true
      try {
        if (!attachArchiveRoleReceipt(file, s)) return false
      } catch { return false } // Preserve pending for the next normal autosave; never log the prompt.
      pending.delete(key)
      return true
    },
    plan,
    save(key: string, meta: ArchiveMeta, turns: Parameters<typeof saveArchive>[2],
      transform: NonNullable<Parameters<typeof saveArchive>[3]>): boolean {
      const p = plan(key, meta)
      if (!p) return false
      const ok = saveArchive(fileOf(key), p.meta, turns, transform, p.issued, p.accept)
      if (ok) p.done()
      return ok
    },
    forget(key: string) { pending.delete(key) }
  }
}
