// 角色会话的 worktree 命名与定位。**纯函数、零依赖。** git 操作在 main/teamWorktreeOps.ts。
//
// 与团队派活的 `.worktrees/<批次>-<role>` / `eas-team/…` 并存：目录同一个，前缀不同，
// `git branch` 里一眼分得清哪些是派活的、哪些是角色会话自己开的。
import { WORKTREE_DIR } from './teamWorktree.ts' // 带 .ts：本文件要在 node --test 下裸跑

const ROLE_RE = /^[a-z][a-z0-9-]*$/

export function roleWorktreeName(roleId: string, id: string): string | null {
  if (!ROLE_RE.test(roleId) || !/^[a-z0-9]{6}$/.test(id)) return null
  return `${WORKTREE_DIR}/${roleId}-${id}`
}

export function roleWorktreeBranch(roleId: string, id: string): string | null {
  if (!ROLE_RE.test(roleId) || !/^[a-z0-9]{6}$/.test(id)) return null
  return `eas/${roleId}/${id}`
}

/** 6 位 [a-z0-9]。随机源可注入，测试才钉得住 */
export function newShortId(rand: () => number = Math.random): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  let s = ''
  for (let i = 0; i < 6; i++) s += alphabet[Math.floor(rand() * alphabet.length) % alphabet.length]
  return s
}

/** 会话 cwd → 项目根：worktree 里的 cwd 剥到 `.worktrees/` 之前；其余原样。两种分隔符都认。 */
export function projectRootOf(cwd: string): string {
  for (const sep of ['/', '\\']) {
    const i = cwd.indexOf(`${sep}${WORKTREE_DIR}${sep}`)
    if (i >= 0) return cwd.slice(0, i)
    if (cwd.endsWith(`${sep}${WORKTREE_DIR}`)) return cwd.slice(0, cwd.length - WORKTREE_DIR.length - 1)
  }
  return cwd
}

/**
 * 这个会话目录是不是某个项目的一棵工作树（隔离到独立分支上的会话）。
 *
 * `projectPaths`（已登记的项目根）给了就按它判：先找包含这个目录的**最长**那个项目根，
 * 目录就是项目根本身 → 不是隔离（项目本身开在别人的 `.worktrees/` 里时，只看路径形状会误判）；
 * 在它的 `.worktrees/` 之下 → 是。对不上任何项目、或没给清单 → 退回只看路径形状（同 projectRootOf）。
 * 两种分隔符都认。
 */
const trim = (p: string): string => p.replace(/[\\/]+$/, '')

/** 包含这个目录的**最长**那个已登记项目根（项目可以开在另一个项目的 `.worktrees/` 里，所以要取最长的）；对不上返回 null */
export function ownerProjectOf(cwd: string, projectPaths: readonly string[] | undefined): string | null {
  const c = trim(cwd)
  if (!c) return null
  return (projectPaths ?? [])
    .map(trim)
    .filter((p) => p && (c === p || c.startsWith(`${p}/`) || c.startsWith(`${p}\\`)))
    .sort((a, b) => b.length - a.length)[0] ?? null
}

export function isIsolatedCwd(cwd: string, projectPaths?: readonly string[]): boolean {
  const c = trim(cwd)
  if (!c) return false
  const owner = ownerProjectOf(c, projectPaths)
  if (owner === null) return projectRootOf(c) !== c
  if (c === owner) return false
  const rest = c.slice(owner.length + 1)
  return rest === WORKTREE_DIR || rest.startsWith(`${WORKTREE_DIR}/`) || rest.startsWith(`${WORKTREE_DIR}\\`)
}
