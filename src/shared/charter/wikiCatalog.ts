// 「你有这些知识库」那一句：让 AI 知道用户连了库、该先调 wiki_list。纯函数，shared 层。
// 旧拼装（main/capabilityGuidance.ts，现网在用）和总纲领（build.ts，影子期）共用这一个函数，措辞不会分叉。
// 一个库都没连时返回空串——不给没建知识库的用户白添一行。
export const WIKI_CATALOG_NAMES_MAX = 200

export function wikiCatalogLine(names: string[]): string {
  const list = names.map((n) => n.trim()).filter(Boolean)
  if (!list.length) return ''
  let joined = list.join('、')
  const chars = [...joined]
  if (chars.length > WIKI_CATALOG_NAMES_MAX) joined = chars.slice(0, WIKI_CATALOG_NAMES_MAX - 1).join('') + '…'
  return `你有这些知识库：${joined}，先 wiki_list。` // i18n-allow: AI 面向文本
}
