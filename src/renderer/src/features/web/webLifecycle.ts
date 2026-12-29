// 网页节点与重查看器（3D / PDF）共用的「预算 + 离屏回收 + 离屏截图」生命周期。
// 原先整段写在 WebView.tsx 的主 effect 里（档位 P2，2026-10-19）；文件预览适配器 Task 8 让重查看器进同一套预算时抽出来（裁定 P11：
// 不复制第二份），WebView 与 features/preview/useViewerBudget 都用它。运行时接线（IntersectionObserver、档位时长、截图 IPC、
// 预算单例）在 webBudgetRuntime.ts 的 attachWebLifecycle，这里是纯逻辑：零 React、零 window，时钟 / 计时器 / 截图由调用方给，单测裸跑。
//
// 一个节点一条：
//   · 进视口 → 先问预算（wantCreate：满了先让 60 秒以上没看到的休眠；腾不出平时照建，内存严重紧张才等名额）→ 准了就 create
//   · 离开视口（还活着）→ 截一张（同一节点 60 秒内不重拍；首帧前不截）+ 起离屏计时（档位给的时长，低档 60 秒、标准 / 高 120 秒）
//   · 到点：受保护的（宿主判：选中 / 最大化 / 10 分钟内聚焦过 / 正在出声 / 常驻…）这回不拆，过一个周期再看；不受保护就 destroy
//   · 宿主建好 / 拆掉之后各回调一次 born / died（died(true) = 马上原地重建，不放名额——放了会叫醒另一个等名额的，两边一起建）
// 键：网页节点 `<frameId>|<nodeId>` / `free|<nodeId>`，重查看器 `view|<frameId>|<nodeId>` / `view|free|<nodeId>`（同一张表，前缀不撞）。
import type { BudgetEntry, WebBudget } from './webBudget.ts'

/** 10 分钟内聚焦过（点进去打过字 / 操作过）的不休眠：宿主不知道页面里有没有没提交的表单、查看器里看到哪了，用这个兜大多数情况 */
export const FOCUS_KEEP_MS = 10 * 60_000
/** 同一节点离开视口时多久内不重拍截图 */
export const SNAPSHOT_EVERY_MS = 60_000

export function focusedRecently(lastFocusedAt: number, now: number): boolean {
  return now - lastFocusedAt < FOCUS_KEEP_MS
}

export interface LifecycleHost {
  key: string
  isProtected(): boolean
  /** 现在能截图的 guest webContents id；没建 / 首帧还没画出来 → -1 */
  snapshotGuest(): number
  /** 建：网页节点建 webview；重查看器让 live 变真（它自己领票建 webview）。建好要回调 born()；已经活着时什么都不做 */
  create(): void
  /** 拆：建的反面，拆完回调 died()；没活着时什么都不做 */
  destroy(): void
  /** 内存严重紧张、等名额（网页节点显示「已休眠 · 点一下重新加载」） */
  setWaiting(waiting: boolean): void
}

export interface LifecycleDeps {
  budget: WebBudget
  now(): number
  /** 离屏多久拆（现取：档位会变） */
  idleMs(): number
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(t: unknown): void
  /** 按 guest 截一张小图（主进程 web:snapshot）；失败回 null */
  snapshot(guestId: number): Promise<string | null>
  getSnapshot(key: string): { url: string; at: number } | undefined
  putSnapshot(key: string, url: string): void
}

export interface WebLifecycle {
  readonly entry: BudgetEntry
  /** IntersectionObserver 说进 / 出视口了 */
  seen(visible: boolean): void
  /** 宿主刚建好 */
  born(): void
  /** 宿主刚拆掉；keepSlot = 马上在原地重建（不放名额、不叫醒别人） */
  died(keepSlot?: boolean): void
  /** 选中 / 最大化：现在就建，不等名额（软上限，暂时超出） */
  forceCreate(): void
  /** 现在截一张封面（看得见时截）：按需出帧的 guest（重查看器）离屏后不再出帧，capturePage 等不到帧——真机实测离屏截图回空，
   *  所以由宿主在就绪 / 不再活跃时趁看得见截。force = 不管 60 秒节流；首帧前（snapshotGuest() < 0）照样不截 */
  snapshot(force?: boolean): void
  isLive(): boolean
  /** 节点卸载：停计时、退登记（名额由宿主随后的 died() 放出） */
  dispose(): void
}

export function createWebLifecycle(h: LifecycleHost, d: LifecycleDeps): WebLifecycle {
  let timer: unknown
  let armed = false
  const stopIdle = (): void => {
    if (armed) d.clearTimer(timer)
    armed = false
  }
  const arm = (): void => {
    armed = true
    timer = d.setTimer(idleCheck, d.idleMs())
  }
  /** 离屏计时到点：受保护的这回不拆，过一个周期再看 */
  const idleCheck = (): void => {
    armed = false
    if (!entry.live || entry.visible) return
    if (h.isProtected()) { arm(); return }
    h.destroy()
  }
  /** 离开视口那一刻截一张（同一节点 60 秒内不重拍；首帧前不截）。回来时 guest 已经换了（重建过）就不收：那是旧页面的图。失败只是少一张封面 */
  const snapshot = (force = false): void => {
    const gid = h.snapshotGuest()
    if (gid < 0) return
    const hit = force ? undefined : d.getSnapshot(h.key)
    if (hit && d.now() - hit.at < SNAPSHOT_EVERY_MS) return
    d.snapshot(gid).then((url) => { if (url && h.snapshotGuest() === gid) d.putSnapshot(h.key, url) }, () => {})
  }
  // sleep = 预算让它休眠：停计时、拆（截图在离开视口时已经截了）；create 给「等名额结束」用
  const entry: BudgetEntry = {
    key: h.key,
    live: false,
    visible: false,
    lastShownAt: d.now(),
    createdAt: 0,
    isProtected: () => h.isProtected(),
    sleep: () => { stopIdle(); h.destroy() },
    create: () => h.create(),
    setWaiting: (w) => h.setWaiting(w)
  }
  const unregister = d.budget.register(entry)
  return {
    entry,
    seen(visible) {
      entry.visible = visible
      entry.lastShownAt = d.now() // 进视口 = 正在看；离开视口 = 最后看到的那一刻
      if (visible) {
        stopIdle()
        // 先问预算：满了会先让 60 秒以上没看到的休眠；腾不出平时照建，只有内存严重紧张时才等名额
        if (!entry.live && d.budget.wantCreate(h.key)) h.create()
      } else if (entry.live) {
        snapshot()
        if (!armed) arm()
      }
    },
    born() {
      entry.live = true
      entry.createdAt = d.now()
    },
    died(keepSlot = false) {
      entry.live = false
      if (!keepSlot) d.budget.released() // 名额空出：等名额的、看得见的节点会被叫去建
    },
    forceCreate() {
      if (d.budget.wantCreate(h.key, true)) h.create()
    },
    snapshot: (force) => snapshot(force),
    isLive: () => entry.live,
    dispose() {
      stopIdle()
      unregister()
    }
  }
}
