// 新页签里列哪些项目文件：没打字 = 最近的几个；打了字 = 按名字、再按路径找。纯函数。
import type { RecentFile } from '../../../../shared/types'
import { fuzzyPick } from '../../ui/fuzzy.ts'

export const FILE_ROWS_IDLE = 12
export const FILE_ROWS_FOUND = 30

export function projectFileRows(files: readonly RecentFile[], query: string): RecentFile[] {
  if (!query.trim()) return files.slice(0, FILE_ROWS_IDLE)
  // 名字写在前面：整段命中名字的排在只命中路径的前面
  return fuzzyPick([...files], query, (f) => f.name + ' ' + f.rel).slice(0, FILE_ROWS_FOUND)
}
