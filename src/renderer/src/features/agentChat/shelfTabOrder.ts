/**
 * 工作栏连体页签：页签顺序与现有状态（插件已开列表、资产页文件顺序）的互相换算。
 * 纯函数，不依赖 React / DOM；每个函数都返回新数组，不改入参。
 */

/** 「目录」页签在页签条里的 id（两处页签条共用） */
export const DIR_TAB = 'dir'
/** 资产页里协作文件页签的 id（等于 ShelfAssetPages 现在用的选中键 'crew-file'，别改值） */
export const CREW_TAB = 'crew-file'
/** 「+」开出来的新页签（资产页、插件页）：最多一个，总在最后 */
export const NEW_TAB = 'new'

/** 按 keys 的顺序重排 items；keys 里没有的（换位途中新开的）按原相对顺序接在后面 */
export function sortByKeys<T>(items: readonly T[], keyOf: (item: T) => string, keys: readonly string[]): T[] {
  const rank = new Map<string, number>()
  keys.forEach((k, i) => {
    if (!rank.has(k)) rank.set(k, i)
  })
  const inKeys: T[] = []
  const rest: T[] = []
  for (const it of items) (rank.has(keyOf(it)) ? inKeys : rest).push(it)
  inKeys.sort((a, b) => (rank.get(keyOf(a)) as number) - (rank.get(keyOf(b)) as number))
  return [...inKeys, ...rest]
}

/** 插件页：已开的页签按 opened 里的先后排（不是 tabs 的接入顺序）；没在 opened 里的不出 */
export function orderDockTabs<T extends { id: string }>(tabs: readonly T[], opened: readonly string[]): T[] {
  const openSet = new Set(opened)
  return sortByKeys(
    tabs.filter((t) => openSet.has(t.id)),
    (t) => t.id,
    opened
  )
}

/** 插件页：页签条报回的新顺序（含 DIR_TAB）→ 新的 opened。条里有的按新顺序排前面；opened 里此刻没有页签的（移到画布的）按原相对顺序接在后面 */
export function reorderOpened(opened: readonly string[], stripIds: readonly string[]): string[] {
  const openSet = new Set(opened)
  const head: string[] = []
  const seen = new Set<string>()
  for (const id of stripIds) {
    if (id === DIR_TAB || !openSet.has(id) || seen.has(id)) continue
    seen.add(id)
    head.push(id)
  }
  const tail: string[] = []
  for (const id of opened) {
    if (seen.has(id)) continue
    seen.add(id)
    tail.push(id)
  }
  return [...head, ...tail]
}

/** 资产页：页签条的 id 顺序 = [DIR_TAB, …文件键]，有协作文件页签时把 CREW_TAB 插在文件键的第 crewAt 位（夹到 0…文件数）；fresh = 有新页签 */
export function assetStripIds(fileKeys: readonly string[], hasCrew: boolean, crewAt: number, fresh = false): string[] {
  const files = [...fileKeys]
  if (hasCrew) {
    const at = Math.max(0, Math.min(files.length, Math.trunc(crewAt) || 0))
    files.splice(at, 0, CREW_TAB)
  }
  return fresh ? [DIR_TAB, ...files, NEW_TAB] : [DIR_TAB, ...files]
}

/** 资产页：页签条报回的新顺序 → 文件键的新顺序 + 协作文件页签排在第几个文件之前（条里没有它就是 0） */
export function splitAssetOrder(stripIds: readonly string[]): { fileKeys: string[]; crewAt: number } {
  const fileKeys: string[] = []
  let crewAt = 0
  for (const id of stripIds) {
    if (id === DIR_TAB || id === NEW_TAB) continue
    if (id === CREW_TAB) crewAt = fileKeys.length
    else fileKeys.push(id)
  }
  return { fileKeys, crewAt }
}
