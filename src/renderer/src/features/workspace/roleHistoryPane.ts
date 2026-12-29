// Both sidebar entry points must remount the same history, not build fresh defaults.
// List rows carry only a presence bit. Verify a marked record when actually opened, never per row.
import type { HistorySummary } from '../../../../shared/historyCatalog.ts'
import type { PublicPersonalRoleHistory } from '../../../../shared/roleSessionSnapshot.ts'

type Row = Pick<HistorySummary, 'leafId' | 'resumeId' | 'resumeCli' | 'hasPersonalRoleSnapshot'>
type Loaded = PublicPersonalRoleHistory & { resumeId: string | null; resumeCli: string | null; accountId?: string | null }
export async function sidebarHistoryPane(projectId: string, row: Row, load: (key: string) => Promise<Loaded>) {
  const opts = { projectId, historyKey: row.leafId,
    ...(row.resumeId ? { resumeId: row.resumeId } : {}), ...(row.resumeCli ? { resumeCli: row.resumeCli } : {}) }
  if (!row.hasPersonalRoleSnapshot) return opts
  const got = await load(row.leafId)
  if (!got.hasPersonalRoleSnapshot || got.personalRoleRestoreBlocked || !got.resumeId || got.resumeId !== row.resumeId ||
      !got.resumeCli || got.resumeCli !== row.resumeCli) throw Error('role-history-unverified')
  return { ...opts, restoredPersonalRole: true as const, accountId: got.accountId ?? 'default',
    ...(got.personalRoleSnapshotRoleId ? { roleId: got.personalRoleSnapshotRoleId } : {}),
    ...(got.personalRoleSnapshotWorktree ? { worktree: got.personalRoleSnapshotWorktree } : {}) }
}

// An actual git lookup is asynchronous. A second click must not create two panes that
// start the same resume ID and then race each other's history saves.
const opening = new Map<string, Promise<void>>()
export function openSidebarHistoryOnce(projectId: string, row: Row, load: (key: string) => Promise<Loaded>,
  open: (opts: Awaited<ReturnType<typeof sidebarHistoryPane>>) => Promise<unknown>): Promise<void> {
  const key = JSON.stringify([projectId, row.leafId])
  const existing = opening.get(key)
  if (existing) return existing
  const job = sidebarHistoryPane(projectId, row, load).then(open).then(() => undefined).finally(() => opening.delete(key))
  opening.set(key, job)
  return job
}
