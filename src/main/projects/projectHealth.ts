// 项目文件夹健康检查：哪些项目的文件夹已经找不到了（被删、改名、移走、或在没接上的磁盘上）。
// 纯函数，不碰文件系统 —— isDir 由调用方传进来（主进程用 statSync，测试用假的）。
import type { Project, RelocateResult } from '../../shared/types'

/** 重新定位的落盘决定（纯函数，弹框之后、写盘之前调）。
 *  选中的文件夹已是**另一个**项目 → taken（同一路径不该有两个项目，和 addViaDialog 跳过已登记路径同一条规矩）；
 *  选的就是原路径 → 原样返回列表；否则旧路径进 pastPaths、换新路径，显示名不动。 */
export function planRelocate(list: Project[], id: string, dirPath: string): RelocateResult {
  const idx = list.findIndex((p) => p.id === id)
  if (idx < 0) return { ok: false, reason: 'gone' }
  const other = list.find((p) => p.id !== id && p.path === dirPath)
  if (other) return { ok: false, reason: 'taken', name: other.name }
  const old = list[idx]
  if (old.path === dirPath) return { ok: true, projects: list }
  const projects = list.slice()
  projects[idx] = { ...withoutBuiltin(withPastPath(old, old.path)), path: dirPath }
  return { ok: true, projects }
}

/** 去掉 builtin / dev / ino（首启 C 期任务 8）：起步项目被重新定位 / 改了目录名，就不再是应用建的那个目录，
 *  变成普通项目（否则 fsGuard 拿旧的 dev / ino 比新路径，永远对不上、整个项目不再是工作区）。返回新对象 */
export function withoutBuiltin(p: Project): Project {
  const { builtin: _b, dev: _d, ino: _i, ...rest } = p
  return rest
}

/** 缺失的项目 id。路径存在但是个文件也算缺失（isDir 返回 false） */
export function missingProjectIds(projects: Project[], isDir: (p: string) => boolean): string[] {
  return projects.filter((p) => !p.path || !isDir(p.path)).map((p) => p.id)
}

/** 同上，isDir 是异步的（主进程用 fs.promises.stat 并发查，免得一个卡住的网络盘把主进程同步卡死）。
 *  判定规则与 missingProjectIds 同一份（空路径 / 不是目录 = 缺失），顺序与列表一致。
 *  sameIdentity（首启 C 期任务 8）：给了就对 builtin 条目（起步项目）再查一次身份（realpath ＋ dev / ino，见 builtinRoot.ts），
 *  对不上也算缺失——与 fsGuard / 本机网页不再当根一致，侧栏显示「找不到文件夹」。普通项目不查 */
export async function missingProjectIdsAsync(
  projects: Project[],
  isDir: (p: string) => Promise<boolean>,
  sameIdentity?: (p: Project) => Promise<boolean>
): Promise<string[]> {
  const okOf = async (p: Project): Promise<boolean> => {
    if (!p.path) return false
    if (!(await isDir(p.path).catch(() => false))) return false
    if (!sameIdentity || p.builtin === undefined) return true
    return sameIdentity(p).catch(() => false)
  }
  const ok = await Promise.all(projects.map(okOf))
  return projects.filter((_, i) => !ok[i]).map((p) => p.id)
}

/** 把旧路径记进 pastPaths（最前面、去重、最多 5 条）。pastPaths 只用来找历史会话，不是审计日志。
 *  返回新对象，不改原对象。改目录名（projects:renameFolder）与重新定位（projects:relocate）共用 */
export function withPastPath(p: Project, oldPath: string): Project {
  const past = [oldPath, ...(p.pastPaths ?? [])].filter(
    (v, i, a) => a.indexOf(v) === i // 去重：改回原名再改回去会重复
  )
  return { ...p, pastPaths: past.slice(0, 5) }
}
