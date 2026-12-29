// 知识库文件树默认不画的「系统文件」（2026-10-08 首屏收敛）。纯函数，单测见 wikiTreeHidden.test.ts。
// 第一眼看到 .DS_Store、AGENTS.md.eas-backup 这类东西只会分散注意力：它们要么是系统垃圾，
// 要么是 Eas-Term 自己维护的（wiki/schema.ts 写知识库根的 AGENTS.md / CLAUDE.md 围栏，替换前留 .eas-backup）。
// 只管显示：文件还在磁盘上，抽屉底下的开关一点就全显示。
import type { DirEntry } from '../../../../shared/types'

/** 知识库根目录下由宿主维护的规则文件 */
const ROOT_RULE_FILES = new Set(['AGENTS.md', 'CLAUDE.md'])

export function isWikiSystemEntry(entry: Pick<DirEntry, 'name' | 'path' | 'isDir'>, rootPath: string): boolean {
  if (entry.name.startsWith('.')) return true
  if (!entry.isDir && entry.name.endsWith('.eas-backup')) return true
  const parent = entry.path.slice(0, entry.path.length - entry.name.length).replace(/[\\/]+$/, '')
  return !entry.isDir && ROOT_RULE_FILES.has(entry.name) && parent === rootPath.replace(/[\\/]+$/, '')
}
