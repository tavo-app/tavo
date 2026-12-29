// 展开着的二级菜单画哪份条目（CanvasContextMenu 用；ACP 通用化 P2c-1 任务 15 修正第 2 轮）。
//
// 子菜单是悬停父项那一刻打开的，原来只有 `hoverSub` 那种（项目菜单里 hover 项目出它的对话）按 owner 每次渲染从最新的 items 重取；
// `sub` 那种拍一次快照就不变了——子菜单开着时内容变了（助理「⋯ › 用哪个 AI」的状态字从「正在检测」查回来、「模型 ▸」从「正在读取模型…」
// 换成清单）就一直停在旧的上。现在两种一视同仁：**父项带 `testId` 就记成 owner**，每次渲染按它从最新的（筛选后的）items 里找那一行，
// 取它的 `hoverSub ?? sub`；找不到（被搜索筛掉 / 那一行没了）退回打开时那份。没给 `testId` 的父项跟原来一样拍快照。
// **所以 testId 在同一个菜单里必须唯一**（最终修正波，任务 15 复核 R2-1）：重复了 `liveSubItems` 只找得到第一行（第二行开的子菜单画成第一行的），
// `sameSubParent` 也会把两行当成同一个父项。`subOwnerOf` 查到重复就不记 owner（那一行退回拍快照、内容至少是它自己的），并在控制台警告一次。
// 纯函数、不读 DOM，`menuSubOwner.test.ts` 在 Node 里跑。
import type { CanvasMenuItem } from './CanvasContextMenu'

/** 展开着的子菜单记下的那部分：打开时那份条目 + 谁开的 */
export interface SubOwnerState { items: CanvasMenuItem[]; owner?: string }

/** 已经警告过的重复 testId（每个只说一次，菜单每次渲染都会走到这里） */
const warnedDup = new Set<string>()

/** 打开子菜单时记谁开的：有 testId 就记（`sub` / `hoverSub` 都算）。shown = 这一屏的条目（筛选后，同 `liveSubItems` 找 owner 的那份）：
 *  testId 在里面重复 → 不记、警告一次 */
export function subOwnerOf(it: Pick<CanvasMenuItem, 'testId'>, shown: readonly Pick<CanvasMenuItem, 'testId'>[]): string | undefined {
  const id = it.testId
  if (!id) return undefined
  if (shown.filter((x) => x.testId === id).length > 1) {
    if (!warnedDup.has(id)) {
      warnedDup.add(id)
      console.warn(`[CanvasContextMenu] duplicate testId "${id}" in one menu: it doubles as the open submenu's parent identity and must be unique; this row's submenu falls back to a snapshot`)
    }
    return undefined
  }
  return id
}

/** 展开着的子菜单此刻该画哪份 */
export function liveSubItems(shown: readonly CanvasMenuItem[], sub: SubOwnerState | null): CanvasMenuItem[] | undefined {
  if (!sub) return undefined
  if (!sub.owner) return sub.items
  const row = shown.find((i) => i.testId === sub.owner)
  return row?.hoverSub ?? row?.sub ?? sub.items
}

/** 鼠标回到同一个父项（从子菜单移回来）：别重新定位、别把展开的折叠组收回去。带 testId 的按 owner 认（items 每次渲染重建，数组不是同一个） */
export function sameSubParent(sub: SubOwnerState | null, it: Pick<CanvasMenuItem, 'testId'>, list: CanvasMenuItem[]): boolean {
  return !!sub && (sub.items === list || (!!it.testId && sub.owner === it.testId))
}
