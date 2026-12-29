// Main-only bridge. The caller must be the successful native dispatch/approval path, NOT IPC,
// a model, or a workspace file. It observes evidence, never admits work or starts a process.
import fs from 'node:fs'
import type { BotBindingReceipt, BotRunKey } from '../../shared/projectBot.ts'
import type { TeamEnvelope, TeamTask } from '../../shared/teamProtocol.ts'
import { builtinRootOk } from '../projects/builtinRoot.ts'
import { projectRootOf } from '../../shared/roleWorktree.ts'
import { BotStoreError, type BotRepository } from './identityStore.ts'
import { createBotRunReview, type BotDeliveryPin, type BotTaskBinding } from './runReview.ts'

export interface ApprovedBotBatch extends BotRunKey, BotBindingReceipt {
  senderId: number
  sessionEpoch: number
}
interface NativeParent {
  sessionId: string
  senderId: number
  sessionEpoch: number
  cwd: string
  cli: string
}
interface Host {
  repo: BotRepository
  projects(): readonly { id: string; path: string; builtin?: string; dev?: string; ino?: string }[]
  liveParent(id: string): NativeParent | null
  subscribe(fn: (projectPath: string, e: TeamEnvelope, t: TeamTask) => void): () => void
}
const conflict = (): never => {
  throw new BotStoreError('binding-conflict')
}
const diskIdentity = (dir: string | undefined) => {
  try {
    if (!dir) return undefined
    const st = fs.statSync(dir, { bigint: true })
    return st.isDirectory() ? st.dev.toString() + ':' + st.ino.toString() : undefined
  } catch {
    return undefined
  }
}
const real = (p: string) => {
  try {
    return fs.realpathSync.native(p)
  } catch {
    return undefined
  }
}
type Review = ReturnType<typeof createBotRunReview>
export interface BotEvidenceHandle {
  currentPin(ref: BotTaskBinding): BotDeliveryPin | undefined
  inspect(refs: readonly BotDeliveryPin[]): ReturnType<Review['inspect']> | undefined
  close(): void
}

export function createBotLedgerBindings(host: Host) {
  type Entry = {
    key: string
    fingerprint: string
    handle: BotEvidenceHandle
    onEvent: (path: string, e: TeamEnvelope, t: TeamTask) => void
    valid: () => boolean
  }
  const parents = new Map<string, Entry>(),
    runs = new Map<string, Entry>()
  let detach: (() => void) | undefined
  function attachApproved(proof: ApprovedBotBatch): BotEvidenceHandle {
    const { projectId, botId, runId, parentId, senderId, sessionEpoch } = proof
    if (!Number.isSafeInteger(senderId) || senderId <= 0 || !Number.isSafeInteger(sessionEpoch) || sessionEpoch <= 0)
      conflict()
    const key = { projectId, botId, runId },
      scope = { ...key, parentId },
      id = JSON.stringify([projectId, botId, runId])
    const members = proof.members
      .map((m) => ({ ...m }))
      .sort((a, b) => (a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0))
    const fp = JSON.stringify([parentId, senderId, sessionEpoch, members]),
      byId = new Set(members.map((m) => m.taskId))
    const engine = host.repo.identityFor({ projectId, botId }).coordinatorCliId
    // Compare to the currently registered unique root, not its display name or a past path alias.
    const projectRoot = (): string | undefined => {
      const list = host.projects(),
        match = list.filter((p) => p.id === projectId)
      if (match.length !== 1) return
      if (
        !builtinRootOk(match[0], {
          real: (p) => fs.realpathSync.native(p),
          stat: (p) => fs.statSync(p, { bigint: true })
        })
      )
        return
      const dir = real(match[0].path)
      return dir && list.filter((p) => real(p.path) === dir).length === 1 ? dir : undefined
    }
    const pinnedDir = diskIdentity(projectRoot())
    const validParent = (root: string | undefined) => {
      const live = host.liveParent(parentId)
      return (
        !!root &&
        !!pinnedDir &&
        diskIdentity(root) === pinnedDir &&
        !!live &&
        live.sessionId === parentId &&
        live.sessionEpoch === sessionEpoch &&
        live.senderId === senderId &&
        live.cli === engine &&
        real(projectRootOf(live.cwd)) === root
      )
    }
    if (!validParent(projectRoot())) conflict()
    for (const previous of [runs.get(id), parents.get(parentId)]) {
      if (!previous) continue
      if (!previous.valid()) {
        previous.handle.close()
        continue
      }
      if (previous.key === id && previous.fingerprint === fp) return previous.handle
      conflict()
    }
    const view = createBotRunReview(scope, members)
    // The disk copy is a history pointer only: never read it to reconstruct a live lease.
    host.repo.keepBinding(key, { parentId, members })
    let closed = false
    const close = () => {
      if (closed) return
      closed = true
      if (parents.get(parentId) === entry) parents.delete(parentId)
      if (runs.get(id) === entry) runs.delete(id)
      if (!parents.size) {
        detach?.()
        detach = undefined
      }
    }
    const valid = () => !closed && validParent(projectRoot())
    const usable = () => {
      if (valid()) return true
      close()
      return false
    }
    const handle: BotEvidenceHandle = {
      currentPin(ref) {
        return usable() ? view.currentPin(scope, ref) : undefined
      },
      inspect(refs) {
        return usable() ? view.inspect(scope, refs) : undefined
      },
      close
    }
    const entry: Entry = {
      key: id,
      fingerprint: fp,
      handle,
      valid,
      onEvent: (dir, e, t) => {
        if (closed || !byId.has(e.task)) return
        const root = projectRoot()
        if (!validParent(root)) {
          close()
          return
        }
        if (root !== real(dir)) return
        view.observe(scope, e, t)
      }
    }
    parents.set(parentId, entry)
    runs.set(id, entry)
    try {
      detach ??= host.subscribe((dir, e, t) => parents.get(e.parent)?.onEvent(dir, e, t))
    } catch (err) {
      close()
      throw err
    }
    return handle
  }
  return {
    attachApproved,
    dispose: () => {
      for (const v of [...parents.values()]) v.handle.close()
    }
  }
}
