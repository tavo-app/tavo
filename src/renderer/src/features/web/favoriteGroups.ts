// 浏览器页签落地页上「哪几条横排、什么顺序、用户删了分类怎么办」——**纯函数，零 import**。
//
// 单独一个文件是为了能测（同 shared/mediaExts.ts 立的规矩）：从 browserFavorites.ts 引类型
// 会把 i18n 和 browserRoutes.json 一并牵进来，`node --test` 加载这条链很别扭。
// 用泛型约束代替具体类型 —— 这几个函数只认 `id` / `folderId` 两个字段，别的都不关它的事。

/** 落地页那四条横排，**顺序就是渲染顺序**（设计在最前：这个页签是来找设计参考的）。
 *  办公 / 服务器 / 自媒体不在这里 —— 它们和设计参考无关，藏在「显示全部分类」后面。 */
export const BROWSER_GROUP_IDS: readonly string[] = ['design', 'motion', 'spec', 'dev']

/** groupIds 里**真实存在**的分类，按 groupIds 的顺序。
 *  用户右键删掉过某个内置分类 → 它就不该在落地页上留一个空标题。 */
export function groupFolders<T extends { id: string }>(folders: T[], groupIds: readonly string[]): T[] {
  return groupIds.map((id) => folders.find((f) => f.id === id)).filter((f): f is T => !!f)
}

/** 左侧导轨：落地那几条在前，`showAll` 时其余分类按收藏夹里的原顺序接在后面。 */
export function navFolders<T extends { id: string }>(
  folders: T[],
  groupIds: readonly string[],
  showAll: boolean
): T[] {
  const primary = groupFolders(folders, groupIds)
  if (!showAll) return primary
  return [...primary, ...folders.filter((f) => !groupIds.includes(f.id))]
}

/** 每条横排的站点。**空分类保留**（标题和「0 个站点」要在，不然用户以为那一类没加上）。 */
export function groupedSites<S extends { folderId: string }, F extends { id: string }>(
  sites: S[],
  folders: F[]
): { folder: F; sites: S[] }[] {
  return folders.map((folder) => ({ folder, sites: sites.filter((s) => s.folderId === folder.id) }))
}
