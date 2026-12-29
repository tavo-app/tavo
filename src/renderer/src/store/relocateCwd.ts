// 项目「重新定位…」之后，把已开着的标签 / 面板里还指着旧路径的 cwd 换成新路径。
// 纯函数、只有 type import（node --test 直接跑）。
//
// 只换「等于旧路径」或「在旧路径下面」（旧路径 + 分隔符 + …，比如 worktree 子目录）的；
// 只是前缀碰巧相同的兄弟目录（/a/proj-old vs /a/proj）不动。
import type { LayoutNode, PaneState } from '../layout'

/** cwd 在 oldPath（含其子目录）下 → 换到 newPath 下对应位置；否则原样返回 */
export function rebaseCwd(cwd: string, oldPath: string, newPath: string): string {
  if (!oldPath || oldPath === newPath) return cwd
  if (cwd === oldPath) return newPath
  const old = oldPath.replace(/[\\/]+$/, '')
  if (!old) return cwd // 旧路径是根目录：不当前缀用，免得把整台机器的路径都换掉
  const to = newPath.replace(/[\\/]+$/, '')
  for (const sep of ['/', '\\']) {
    if (cwd.startsWith(old + sep)) return to + sep + cwd.slice(old.length + 1)
  }
  return cwd
}

function rebasePane(pane: PaneState, oldPath: string, newPath: string): PaneState {
  if (!('cwd' in pane) || typeof pane.cwd !== 'string') return pane
  const cwd = rebaseCwd(pane.cwd, oldPath, newPath)
  return cwd === pane.cwd ? pane : ({ ...pane, cwd } as PaneState)
}

function rebaseTree(node: LayoutNode, oldPath: string, newPath: string): LayoutNode {
  if (node.type === 'leaf') {
    const pane = rebasePane(node.pane, oldPath, newPath)
    return pane === node.pane ? node : { ...node, pane }
  }
  const [a, b] = node.children
  const na = rebaseTree(a, oldPath, newPath)
  const nb = rebaseTree(b, oldPath, newPath)
  return na === a && nb === b ? node : { ...node, children: [na, nb] }
}

/** 这个项目名下的标签：tab.cwd 与各面板的 pane.cwd 跟着换。没变的标签保持原引用；一个都没变返回原数组 */
export function relocateTabs<T extends { projectId: string | null; cwd: string; root: LayoutNode }>(
  tabs: readonly T[],
  projectId: string,
  oldPath: string,
  newPath: string
): T[] {
  let changed = false
  const next = tabs.map((t) => {
    if (t.projectId !== projectId) return t
    const cwd = rebaseCwd(t.cwd, oldPath, newPath)
    const root = rebaseTree(t.root, oldPath, newPath)
    if (cwd === t.cwd && root === t.root) return t
    changed = true
    return { ...t, cwd, root }
  })
  return changed ? next : (tabs as T[])
}
