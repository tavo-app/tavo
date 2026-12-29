import { createContext, useContext, useEffect, useSyncExternalStore } from 'react'
import { createHydrationQueue } from './hydrationQueue.ts'
import { perfBudgets } from '../../perfTierLive'

/** 这个面板此刻是不是被收起不画（画布视口外 + VIEW_MARGIN、分屏里非当前标签：PaneView 的 `hidden` → display:none）。
 *
 *  面板本身**保持挂载**（03b：卸载会丢完成/审批信号、会话订阅），这里只让里面的重内容自己决定要不要少渲染一些 ——
 *  AI 对话的消息列表在用：屏外只留最近几轮（2026-10-18，长跑画布 50 个对话 10 万元素，见 MessageList）。
 *  用 context 而不是 prop：StableAgentChatView 是 memo 的，不该为了这个让整个对话组件跟着重渲染。 */
export const PaneHiddenContext = createContext(false)

/** 面板的 leaf id，给 `usePaneHydrated` 当排队的钥匙。不在面板里（null）= 不排队、直接放行。 */
export const PaneKeyContext = createContext<string | null>(null)

/** 启动分批的队列（见 hydrationQueue.ts 文件头）。每 250ms 等一次空闲，放几个随本机档位现取（低 2 / 标准 3 / 高 4，2026-10-20 档位 P4；
 *  档位还没从主进程取到时按标准 3，同原来的写死值）。 */
const hydration = createHydrationQueue({
  batch: () => perfBudgets().hydrateBatch,
  intervalMs: 250,
  schedule: (fn, ms) => {
    window.setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(fn, { timeout: 1000 })
      else fn()
    }, ms)
  }
})

/** 只读探针（验收用：main.tsx 只在验证实例里挂到 window.__hydration）：每批放了几个 = 通知前后 releasedCount 之差 */
export const hydrationProbe = { pending: () => hydration.pending(), releasedCount: () => hydration.releasedCount(), subscribe: hydration.subscribe }

/** 这个面板的「首次加载」可以开始了吗（读历史、查登录、读执行清单、读图）。
 *
 *  · 看得见 → 当场为真（同一次渲染，不多等一帧）
 *  · 看不见 → 排队，轮到了才为真；之后滚进视口会立刻插队
 *  · urgent（有活会话 / 定时任务这类后台也要干活的）→ 当场为真
 *  · 一旦为真就一直为真：再藏起来也不收回
 *
 *  **只推迟「首次加载」，不推迟写盘**：没读完历史时来了新消息照常写，主进程按序号并集（序号是毫秒时间戳，不会和旧档撞）。 */
export function usePaneHydrated(urgent = false): boolean {
  const key = useContext(PaneKeyContext)
  const hidden = useContext(PaneHiddenContext)
  const released = useSyncExternalStore(hydration.subscribe, () => key === null || hydration.released(key))
  const now = !hidden || urgent
  useEffect(() => {
    if (key === null || released) return
    if (now) hydration.now(key)
    else hydration.enqueue(key)
  }, [key, now, released])
  return released || now
}
