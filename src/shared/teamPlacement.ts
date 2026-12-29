// 小组成员在哪干活：**派活那一刻定一次，只建一棵树。**
//
// 原来有两套隔离、互不知情（2026-11-25 真机实测）：
//   · 派活参数 `agents[].isolation:'worktree'` → team_spawn 建小组工作树 `.worktrees/<批次>-<role>`
//   · 成员套的角色卡 `isolation:'worktree'` → 成员窗格发首条消息前自己再建一棵 `.worktrees/<roleId>-<id>`
// 只套卡的成员：树是窗格后来建的，简报、花名册、确认卡都不知道它在独立分支上；
// 两样都有的成员：树套树，外层那条分支空着。
//
// 现在一条规则：**卡上写了独立分支就按卡；卡没写、派活参数写了隔离才用小组工作树；都没有就在主工作区。**
// 按卡建的那棵由 team_spawn 在派活时建好、连同分支交给成员窗格（窗格认「已有工作区就复用」，不会再建第二棵）。
//
// 纯函数、不引 electron / fs，node --test 直接跑。

import { isolationOf, shortBatch, worktreeBranch, WORKTREE_DIR } from './teamWorktree.ts'
import { roleWorktreeBranch, roleWorktreeName } from './roleWorktree.ts'

/** role-tree = 按卡建 `.worktrees/<roleId>-<id>`（分支 `eas/<roleId>/<id>`）；
 *  team-tree = 小组工作树 `.worktrees/<批次>-<role>`（分支 `eas-team/<同名>`）；main = 主工作区 */
export type TeamPlacement = 'role-tree' | 'team-tree' | 'main'

/**
 * 这个成员落在哪。**卡说了算**：卡要独立分支时，派活参数里的 isolation 不再另建一棵。
 *
 * 卡的 id 拼不出工作树名字（插件岗位的 `plugin:…` 带冒号）时不按卡建 —— 那样的卡建不出树，
 * 退回看派活参数，别让整批因为一个名字失败。
 */
export function teamPlacementOf(
  a: { isolation?: string },
  card: { id: string; isolation?: string } | undefined
): TeamPlacement {
  if (card?.isolation === 'worktree' && roleWorktreeName(card.id, 'aaaaaa')) return 'role-tree'
  return isolationOf(a.isolation) === 'worktree' ? 'team-tree' : 'main'
}

/** 批次确认卡上每个成员的小标记：开工后它在哪干活。tree = 独立分支；main = 在主工作区；
 *  main-not-git = 卡上要独立分支，但这个目录不是 git 仓库、建不出树，只能落在主工作区（标记上要写明原因） */
export type PlacementMark = 'tree' | 'main' | 'main-not-git'

/**
 * 确认卡上写什么。**写的是开工后实际会怎样，不是卡上的意愿**：
 *   · 不是 git 仓库、成员只是套了要独立分支的卡 → 建不出树，如实写「在主工作区」
 *     （开工后那位成员的窗格还会照老规矩再问一次「会直接改主工作区，要继续吗」）；
 *   · 派活方明确写了 `isolation:'worktree'`（explicit）→ 照写「独立分支」：建不出树时这一批整批失败，
 *     那是派活方要的硬隔离，不悄悄降级。
 */
export function placementMark(place: TeamPlacement, o: { isRepo: boolean; explicit: boolean }): PlacementMark {
  if (place === 'main') return 'main'
  return place === 'role-tree' && !o.isRepo && !o.explicit ? 'main-not-git' : 'tree'
}

/**
 * 会话目录在不在这个项目的某棵工作树里：在就返回相对项目根的路径（统一成正斜杠），不在返回 null。
 *
 * **看会话实际所在的目录，不按命名去猜**：按卡建的树和小组工作树命名不同，旧版还留有树套树，
 * 而「这个成员到底在哪」只有它的 cwd 说得准（解散时数改动、换手时复用原树都靠它）。
 */
export function isolatedRelOf(sessionCwd: string, projectPath: string): string | null {
  if (!sessionCwd || !projectPath) return null
  for (const sep of ['/', '\\']) {
    const head = `${projectPath}${sep}${WORKTREE_DIR}${sep}`
    if (sessionCwd.startsWith(head) && sessionCwd.length > head.length) {
      return sessionCwd.slice(projectPath.length + 1).split(sep).join('/').replace(/\/+$/, '')
    }
  }
  return null
}

/** 成员交上来的产物，界面上怎么写：独立工作树里的只写树里那一段，项目里的写相对项目的路径，别处的照原样。
 *  只看不改的复核者交的多半是整条绝对路径，一个文件占两行；在哪条分支另有一行，全路径放悬停里 */
export function outputLabel(path: string, projectPath?: string): string {
  const inTree = /^(?:.*[\\/])?\.worktrees[\\/][^\\/]+[\\/](.+)$/.exec(path)?.[1]
  if (inTree) return inTree
  const root = projectPath?.replace(/[\\/]+$/, '')
  return root && (path.startsWith(root + '/') || path.startsWith(root + '\\')) ? path.slice(root.length + 1) || path : path
}

/** 这个成员改在哪：会话实际所在的那棵树（相对项目根）和它的分支。不在独立工作树里 = 空对象；分支推不出来就不写 */
export function treeOf(m: { cwd: string; roleId?: string; batchId?: string; role?: string }, projectPath: string): { worktree?: string; branch?: string } {
  const worktree = isolatedRelOf(m.cwd, projectPath)
  if (!worktree) return {}
  const branch = treeBranchOf(worktree, { roleId: m.roleId, batchId: m.batchId, role: m.role ?? '' })
  return { worktree, ...(branch ? { branch } : {}) }
}

/**
 * 一棵树对应哪条分支。两种树各按自己的命名推（建树时就是这么起的名）：
 *   · 目录名是 `<这个成员的 roleId>-<6 位>` → 按卡建的，`eas/<roleId>/<id>`
 *   · 目录名是 `<批次后 6 位>-<role>` → 小组工作树，`eas-team/<同名>`
 * 都对不上返回空串 —— **不编一个**：分支名会写进简报、会挂到窗格上给「合并 / 删除」用。
 * 树套树时取最里面那一棵（会话真正所在的）。
 */
export function treeBranchOf(relPath: string, m: { roleId?: string; batchId?: string; role: string }): string {
  const name = relPath.split('/').filter(Boolean).pop() ?? ''
  if (m.roleId && name.startsWith(`${m.roleId}-`)) {
    const id = name.slice(m.roleId.length + 1)
    const br = roleWorktreeBranch(m.roleId, id)
    if (br) return br
  }
  if (m.batchId && name === `${shortBatch(m.batchId)}-${m.role}`) return worktreeBranch(m.batchId, m.role) ?? ''
  return ''
}
