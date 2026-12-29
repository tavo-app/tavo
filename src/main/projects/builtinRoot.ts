// builtin 项目根（起步项目）的身份判据（首启 C 期任务 8；护栏 03b「起步项目」）。**零 import**。
//
// 起步项目登记时记下 realpath 与 dev / ino（bigint 的十进制字符串）。之后这条记录只有在
// 「realpath 仍严格等于记录的路径、dev / ino 也对得上」时才算项目根；被换成同名新目录、软链、
// 或者路径中间被插了软链 → 当「文件夹不见了」：fsGuard 不当写边界、本机网页不当根、侧栏显示找不到文件夹。
//
// fsGuard.ts 不能 import 这里（它的两份测试去掉全部 import 后按固定形参注入），所以那边内联了**逐字相同**的一份
// builtinRootOk；builtinRoot.test.ts 拿同一张表跑两边并比对函数体文本——改这里必须同步改 fsGuard.ts。

/** 非 builtin → true（不碰文件系统）；builtin：real(path) === path 且 dev / ino 与记录一致，任何一步抛错 → false */
export function builtinRootOk(
  p: { path?: string; builtin?: string; dev?: string; ino?: string },
  io: { real(p: string): string; stat(p: string): { dev: bigint; ino: bigint } }
): boolean {
  if (p.builtin === undefined || p.builtin === null) return true
  if (typeof p.path !== 'string' || !p.path || typeof p.dev !== 'string' || typeof p.ino !== 'string') return false
  try {
    if (io.real(p.path) !== p.path) return false
    const st = io.stat(p.path)
    return st.dev.toString() === p.dev && st.ino.toString() === p.ino
  } catch {
    return false
  }
}

/** projects.json 原样内容 → 能当根的项目路径（本机网页 localPageSession.listRoots 用）：
 *  只留 path 是非空字符串的条目；builtin 条目再过 builtinRootOk（同步 realpath / stat 只对 builtin 条目做，普通项目不碰盘） */
export function projectRootPaths(
  list: unknown,
  io: { real(p: string): string; stat(p: string): { dev: bigint; ino: bigint } }
): string[] {
  if (!Array.isArray(list)) return []
  const out: string[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const p = item as { path?: unknown; builtin?: string; dev?: string; ino?: string }
    if (typeof p.path !== 'string' || !p.path) continue
    if (!builtinRootOk(p as { path: string }, io)) continue
    out.push(p.path)
  }
  return out
}
