// 「刚刚新建」登记处 —— Frame / 节点出生动画的**唯一**触发信号（2026-10-08）。
//
// ── 为什么不用「组件挂载」当信号 ─────────────────────────────────────────
// 挂载在这个画布上不等于新建：启动恢复存档（loadCanvas → materializeCanvas 回填 leafId）、
// 切换空间（后台空间的 Frame 不渲染，切回来整批重挂）、折叠展开（节点卸载再挂）、
// 节点挪到别的 Frame（换父）都会挂载。拿挂载当信号，启动时几十个节点一起闪 ——
// 那是「闪烁」那一类事故（见 memory「闪烁两类真凶」）。
// 终端 / AI 对话更极端：PaneView 从 leaf 建出来就一直挂着（PaneLayer 保挂载），
// 挂载时刻跟「出现在画布上」根本不是同一时刻。
//
// 所以反过来：**只有 store 里那几个「新建」action 在这里登记 id**，渲染侧在元素第一次
// 可见时 `takeBorn(id)` 取走（一次性）。恢复、切空间、折叠、拖动、缩放都不经过这几个
// action，天然不会登记，也就不会播。
//
// ── 三条约定 ──────────────────────────────────────────────────────────
// 1. **登记要在 set 之前**：zustand 的 set 之后 React 随时可能渲染，晚登记就错过那一帧。
// 2. **一次性**：取走即删。同一个 id 第二次挂载（折叠再展开、切空间回来）取不到。
// 3. **有保质期**：建在视口外 / 后台空间 / 折叠的 Frame 里的节点不会马上可见，
//    过了 TTL 再出现就不播 —— 那时它已经不是「刚刚」了。
//
// 这里刻意**不进 store state**：进了就是一次额外的订阅与重渲染，而出生动画只是装饰。
// 也不落盘（模块级变量，重载即清空 —— 这正是「恢复不播」的另一道保险）。

/** 登记后多久之内第一次可见才算「刚刚新建」。新建后通常一两帧内就可见；给宽一点，
 *  覆盖「建完立刻 focusCanvasNode 平移过去」那一段。 */
export const BORN_TTL_MS = 1500

const pending = new Map<string, number>()

/** 新建 action 调用：把刚生成的 id 登记为「待出生」。 */
export function markBorn(ids: string | readonly string[], now: number = Date.now()): void {
  // 顺手清掉过期的，免得「建了却一直没露面」的 id 越攒越多
  if (pending.size > 32) for (const [id, at] of pending) if (now - at > BORN_TTL_MS) pending.delete(id)
  for (const id of typeof ids === 'string' ? [ids] : ids) if (id) pending.set(id, now)
}

/** 渲染侧调用：这个 id 是不是刚新建、还没播过。**取走即删**，同一个 id 只会返回一次 true。 */
export function takeBorn(id: string, now: number = Date.now()): boolean {
  const at = pending.get(id)
  if (at === undefined) return false
  pending.delete(id)
  return now - at <= BORN_TTL_MS
}

/** 有没有任何待出生的 id —— 给「每次 frames 变化都会跑」的 effect 做 O(1) 早退。 */
export function hasPendingBorn(): boolean {
  return pending.size > 0
}

/** 只看不取（找元素之前先判一下要不要找）。 */
export function isPendingBorn(id: string): boolean {
  return pending.has(id)
}

/** 测试用。 */
export function clearBorn(): void {
  pending.clear()
}
