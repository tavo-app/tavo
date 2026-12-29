import path from 'node:path'

/** 只推荐系统确认的文档目录；查不到不是建库失败，更不能拿 home 或 cwd 代替。 */
export function suggestWikiPath(
  getDocuments: () => string,
  remember: (root: string) => void,
  paths: Pick<typeof path, 'isAbsolute' | 'parse' | 'join' | 'sep'> = path
): string | null {
  let docs: string
  try { docs = getDocuments() } catch { return null }
  if (!docs || docs.includes('\0') || !paths.isAbsolute(docs)) return null
  // Windows 的 \folder 虽通过 isAbsolute，却仍相对于当前盘；只接受带盘符或完整 UNC 的根。
  if (paths.sep === '\\' && paths.parse(docs).root.length < 2) return null
  const root = paths.join(docs, 'eas-wiki')
  remember(root)
  return root
}
