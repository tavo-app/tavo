// 交付的文件在芯片上叫什么：只写文件名；两个重名就带上上一层目录，分得清。整条路径在悬停里。
const parts = (p: string): string[] => p.split(/[\\/]/).filter(Boolean)
export function crewFileNames(paths: readonly string[]): string[] {
  const base = paths.map((p) => parts(p).at(-1) ?? p)
  return paths.map((p, i) => (base.some((b, j) => j !== i && b === base[i] && paths[j] !== p) ? parts(p).slice(-2).join('/') : base[i]))
}
