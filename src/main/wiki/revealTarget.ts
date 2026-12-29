// wiki:reveal 的目标路径（2026-10-11）：`sub` 来自渲染层，以前直接 path.join(根, sub) 再 shell.openPath ——
// `../../` 就能跳出知识库根去打开任意位置（含可执行文件）。现在必须落在知识库根之内（realpath 判，软链出去也算出去）。
// 零 electron：realpath 由调用方注入，单测直接 import。
import path from 'node:path'

export function resolveRevealTarget(root: string, sub: string | undefined, real: (p: string) => string): string | null {
  if (sub !== undefined && typeof sub !== 'string') return null
  const base = real(path.resolve(root))
  const target = real(path.resolve(root, sub ?? ''))
  return target === base || target.startsWith(base + path.sep) ? target : null
}
