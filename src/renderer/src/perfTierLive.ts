// 本机档位在渲染层的只读镜像（2026-10-19，主进程 runtime/perfTierService.ts）。
//
// 用法：组件用 `usePerfTier()`；非组件代码（网页节点上限、启动分批批次、动效开关）用 `perfBudgets()` **现取**，
// 不在模块加载时写死 —— 档位是异步读回来的，写死的话首批会在档位到达之前按默认值跑完（评审团意见）。
// 档位到达之前一律按「标准」的预算。写入只走 `window.api.perf.setTier`，主进程改完广播 perf:tierChanged。
import { useSyncExternalStore } from 'react'
import { tierBudgets, type PerfTierSnapshot, type TierBudgets } from '../../shared/perfTier'

let current: PerfTierSnapshot | null = null
let started = false
const listeners = new Set<() => void>()

export function publishPerfTier(s: PerfTierSnapshot): void {
  current = s
  for (const f of [...listeners]) f()
}

function start(): void {
  if (started) return
  started = true
  window.api.perf.onTierChanged(publishPerfTier)
  void window.api.perf.tier().then(publishPerfTier).catch(() => { /* 读不到就一直按标准 */ })
}

/** 重新读一次（设置页打开时拿最新的「活着的会话数」） */
export function refreshPerfTier(): void {
  start()
  void window.api.perf.tier().then(publishPerfTier).catch(() => {})
}

function subscribe(f: () => void): () => void {
  listeners.add(f)
  start()
  return () => { listeners.delete(f) }
}

/** null = 还没从主进程读回来。第三个参数给服务端渲染用（输入框的 renderToString 单测会渲染到 EffortSlider；应用里不走这条） */
export function usePerfTier(): PerfTierSnapshot | null {
  return useSyncExternalStore(subscribe, () => current, () => current)
}

/** 当前预算（现取）。档位还没到时按「标准」 */
export function perfBudgets(): TierBudgets {
  start()
  return current?.budgets ?? tierBudgets('standard')
}

/** 此刻是否内存严重紧张（还没读回来按否） */
export function perfPressureCritical(): boolean {
  start()
  return current?.pressureCritical ?? false
}

/** 非组件代码订阅档位变化（网页节点预算：上限变小 / 进入紧张时硬收） */
export function onPerfTier(cb: () => void): () => void {
  return subscribe(cb)
}
