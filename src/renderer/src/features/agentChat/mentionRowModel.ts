
import { baseName } from '../../../../shared/baseName.ts'
/** 路径的最后一段（实现搬到了 shared/baseName.ts，这里原样再导出，老调用方不用改） */
export { baseName }

/** 上一级目录名；在项目根下就是空串 */
export function parentName(path: string): string {
  const parts = path.replaceAll('\\', '/').replace(/\/+$/, '').split('/')
  return parts.length > 1 ? parts[parts.length - 2] : ''
}

const PATH_KINDS = new Set(['file', 'folder', 'image'])
/** 这一类的名字是路径（文件 / 文件夹 / 图片） */
export const isPathKind = (kind: string): boolean => PATH_KINDS.has(kind)

export interface MentionRowText {
  /** 主文字：路径类 = 文件名，其余 = 原名 */
  title: string
  /** 撞名时跟在文件名后面的弱字（上一级目录），不撞名为空 */
  hint: string
  /** 第二行：路径类 = 完整路径，其余 = 说明。平时收起，悬停 / 选中才出现（`pinned` 为真时一直显示） */
  more: string
  /** 第二行要不要一直显示：这一行不可用（要让人看到原因），或者用户正按路径搜（不显示路径就看不出它为什么被搜出来） */
  pinned: boolean
}

/**
 * `siblings` = 当前列表里所有候选（用来判撞名：同一类里文件名相同的才补目录）。
 * `query` = @ 后面已经输入的字；带 `/` 说明在按路径找。
 */
export function mentionRowText(
  c: { category: string; name: string; description: string; disabled?: string; dim?: string },
  siblings: readonly { category: string; name: string }[],
  query: string
): MentionRowText {
  // 说明和名字一样（有的词条没写说明）就不出第二行：重复一遍名字不算信息
  if (!isPathKind(c.category)) return { title: c.name, hint: '', more: c.description.trim() === c.name.trim() ? '' : c.description, pinned: !!(c.disabled || c.dim) }
  const title = baseName(c.name)
  const clash = siblings.some((s) => s !== c && s.category === c.category && s.name !== c.name && baseName(s.name) === title)
  return { title, hint: clash ? parentName(c.name) : '', more: c.name, pinned: !!c.disabled || query.includes('/') }
}
