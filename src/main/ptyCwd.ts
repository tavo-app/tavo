/** 决定终端的工作目录。指定了 cwd 却不存在 / 不是目录时**不再悄悄回落主目录**，
 *  返回 missing 让调用方报错；只有调用方显式 fallback:'home' 才回落。 */
export function resolvePtyCwd(
  cwd: string | undefined,
  isDir: (p: string) => boolean,
  home: string,
  fallback?: 'home'
): { cwd: string } | { missing: string } {
  if (!cwd) return { cwd: home }
  if (isDir(cwd)) return { cwd }
  if (fallback === 'home') return { cwd: home }
  return { missing: cwd }
}
