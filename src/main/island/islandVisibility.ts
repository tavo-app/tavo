// 灵动岛该不该出现在屏幕上。
//
// 抽成纯函数是因为这条判定横跨两个进程、四五个事件源（窗口 focus/blur、主窗口里的
// mousedown、岛自己的展开/折叠、Dock 菜单、状态推送），散在 island.ts 里靠读代码
// 对不出来它在某个组合下到底给什么答案 —— 而它一旦给错，表现是「岛压在软件顶上
// 抢走那一片的点击」，用户会当成软件坏了。
//
// 这里不引 electron，`node --test` 直接跑。
import type { IslandState } from '../../shared/types.ts'

export interface IslandVisibility {
  /** 设置里的总开关（prefs.island）。关掉就根本不建那扇窗口 */
  enabled: boolean
  /** 主窗口有没有焦点（island.ts 的 mainInForeground） */
  mainForeground: boolean
  /** 主程序有没有窗口在当前桌面上上屏（原生宿主侦测模式量的，见 islandWatch.ts）。
   *  null / 不传 = 量不到（宿主没编、侦测进程挂了、非 macOS），退回只看 mainForeground，行为和 2026-12-06 之前一样 */
  mainOnScreen?: boolean | null
  /** 有没有东西可显示：有终端在跑，或有没被「不打扰」的待处理通知（islandHasContent） */
  hasContent: boolean
  /** 通知里有没有「等审批」那种 —— 后台时它有特权，见下 */
  hasApproval: boolean
  /** 用户主动要它留着（Dock 菜单叫出来 / 自己展开着在读）。**只在前台这一档起作用** */
  held: boolean
  enteringApp?: boolean
  /** 用户手里正拖着文件 / 有文件停在岛里等着发（islandDrop.ts 的阶段不是 off，2026-12-21）。
   *  没有别的内容也要在：这时岛就是那个投递口。能不能**开始**由 islandDrop 把关（主程序看得见时不开始），
   *  已经开始的不因为主窗口拿到焦点就消失 —— 里面装着用户还没发出去的东西 */
  dropping?: boolean
  deskbar?: boolean
  away?: boolean
}

/**
 * 岛该不该在。**所有入口最终都问这一个函数**，island.ts 里不许再有第二处判定。
 */
export function islandShouldShow(v: IslandVisibility): boolean {
  if (!v.enabled) return false
  // 用户已经表态「我要用软件了」。**放在最前面**：后台那条「审批有特权」
  // 也不该盖过它 —— 他正要进去，审批在软件里看得见，岛没有理由再挡在路上。
  if (v.enteringApp) return false
  if (v.dropping) return true
  // 看得见（有焦点，或在当前桌面上）：默认让位，**审批也一样**——审批在主程序里有卡片和状态胶囊。
  // 只有用户自己叫出来 / 正展开着在读才留着，且这一档随时会被一次点击掐掉（见文件头）。
  if (userSeesMain(v.mainForeground, v.mainOnScreen)) return v.hasContent && v.held
  // 看不见：审批是要人回话的，没它那条终端就一直卡着，所以哪怕别的都空也要露面。
  if (v.hasApproval) return true
  if (v.deskbar) return false
  return v.hasContent || v.away === true
}

/** 主窗口是不是确实不在眼前：侦测说不在当前桌面上，或者最小化 / 隐藏了。
 *  `seen` = 本次运行里用户看见过它：启动时侦测常比窗口上屏还早，会先报一次「不在」，不挡的话岛会在软件露面之前闪一下。
 *  侦测量不到（Windows、宿主缺失）又没最小化时答「不是」：宁可空闲时没有岛，也别在软件旁边冒出来。 */
export function mainAway(m: { exists: boolean; seen: boolean; focused: boolean; onScreen: boolean | null; minimized: boolean; visible: boolean }): boolean {
  if (!m.exists || !m.seen || userSeesMain(m.focused, m.onScreen)) return false
  return m.onScreen === false || m.minimized || !m.visible
}

/** 用户看不看得见主程序：有焦点，或者侦测确认它有窗口在当前桌面上上屏。
 *  `onScreen` 量不到（null / undefined）时只看焦点 —— 宁可退回老规矩，也不凭猜测把岛藏起来（藏错了任务就没出口）。 */
export function userSeesMain(focused: boolean, onScreen: boolean | null | undefined): boolean {
  return focused || onScreen === true
}

/** 有没有东西可显示：有终端在跑，或者有**没被「不打扰」**的待处理通知。
 *  「不打扰」的照样随快照下发（岛把它们收进那一栏、处理了才消失），但不该让岛为它们露面（2026-12-06）。 */
export function islandHasContent(state: Pick<IslandState, 'running' | 'notices'>): boolean {
  return state.running.length > 0 || state.notices.some((n) => !n.muted)
}

/** 有没有等审批的通知（看不见主程序时它有特权）。审批从不进「不打扰」（useIslandFeed 只给非审批打 muted）。 */
export function islandHasApproval(state: Pick<IslandState, 'notices'>): boolean {
  return state.notices.some((n) => n.kind === 'approval')
}

/**
 * 岛请求「留着别收」时，答不答应。
 *
 * **前台时一律不答应**（除非这次 hold 本身就是用户主动叫出来的，那条路在
 * island.ts 里直接置 held，不经过这里）。
 *
 * 挡的是这条真实路径：岛本来在后台露着、用户展开着在读 → 他 cmd-tab 回主体软件
 * → 主进程清 held、开始播退场动画 → 就在这 200ms 里岛的渲染层因为来了条新通知
 * **自动展开**、发来 hold(true) → 退场被撤销，岛重新压在前台软件的标题栏上。
 * 用户没做任何要它出来的动作，它自己回来了。
 *
 * 松手（false）任何时候都答应 —— 「收起来」这件事不需要许可。
 */
export function acceptHold(next: boolean, mainForeground: boolean, pointerOnIsland = false): boolean {
  // 第二个参数从 2026-12-06 起由调用方传「看得见」（userSeesMain），不只是焦点：主程序在当前桌面上时，
  // 岛同样不能自己要求留下
  if (!next) return true
  // **指针真的压在岛上 = 用户主动动作**，前台也答应（2026-11-17）。
  // 上面那段挡的是「岛自己弹出来、自己要求留下」；而鼠标停在它上面是人做的事，
  // 和从 Dock 菜单叫它出来是同一档。不认这一条的后果是实打实的：
  // 你悬停着在读结论，主窗口一拿到焦点，岛当场被收走 —— 「悬停暂停自动收起」全白做。
  return !mainForeground || pointerOnIsland
}
