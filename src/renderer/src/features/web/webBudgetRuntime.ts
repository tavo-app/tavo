// 网页节点预算的运行时单例 + 离屏截图缓存（2026-10-19，档位 P2）。策略在 webBudget.ts（纯逻辑、有单测）。
// 上限 / 是否硬收从 perfTierLive 现取；档位或紧张状态一变就 reconcile（上限变小或进入紧张时硬收，解除时放行等名额的）。
// 重查看器（3D / PDF，文件预览适配器 Task 8）进的也是这同一个单例与截图缓存，键 `view|…`；两边的生命周期都经 attachWebLifecycle（webLifecycle.ts）。
import { createWebBudget } from './webBudget'
import { createWebLifecycle, type LifecycleHost, type WebLifecycle } from './webLifecycle'
import { onPerfTier, perfBudgets, perfPressureCritical } from '../../perfTierLive'

export const webBudget = createWebBudget({
  now: () => Date.now(),
  cap: () => perfBudgets().webLive,
  hard: () => perfPressureCritical()
})

let bound = false
/** 第一个网页节点挂载时才订阅（没有网页节点的窗口不必读档位） */
export function ensureWebBudgetBound(): void {
  if (bound) return
  bound = true
  let lastKey = ''
  onPerfTier(() => {
    const key = `${perfBudgets().webLive}|${perfPressureCritical()}`
    if (key === lastKey) return
    lastKey = key
    webBudget.reconcile()
  })
}

// 截图缓存：节点 key → JPEG dataURL。最多 24 张，按最近使用淘汰（每张约 30KB）
const MAX_SNAPSHOTS = 24
const snapshots = new Map<string, { url: string; at: number }>()
export function putSnapshot(key: string, url: string): void {
  snapshots.delete(key)
  snapshots.set(key, { url, at: Date.now() })
  while (snapshots.size > MAX_SNAPSHOTS) snapshots.delete(snapshots.keys().next().value as string)
}
/** 作废这个节点的截图：页面换了（本机网页 ↔ 网页、允许联网后重建），旧图会在新页首帧前盖一下旧页面 */
export function dropSnapshot(key: string): void {
  snapshots.delete(key)
}
export function getSnapshot(key: string): { url: string; at: number } | undefined {
  const hit = snapshots.get(key)
  if (hit) { snapshots.delete(key); snapshots.set(key, hit) }
  return hit
}

/**
 * 网页节点（WebView.tsx）与重查看器（features/preview/useViewerBudget.ts）共用的生命周期接线：登记进预算单例、
 * IntersectionObserver（threshold 0.01）盯 el 进出视口、离屏时长现取 perfBudgets().webIdleKillMs、截图走 web:snapshot（主进程只认本窗口自己的 webview guest）。
 * 策略在 webLifecycle.ts（纯逻辑、有单测）。dispose 断开观察、停计时、退登记；名额由宿主随后拆 guest 时的 died() 放出。
 */
export function attachWebLifecycle(el: HTMLElement, h: LifecycleHost): WebLifecycle {
  ensureWebBudgetBound()
  const lc = createWebLifecycle(h, {
    budget: webBudget,
    now: () => Date.now(),
    idleMs: () => perfBudgets().webIdleKillMs,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
    snapshot: (gid) => window.api.perf.webSnapshot(gid),
    getSnapshot,
    putSnapshot
  })
  const io = new IntersectionObserver((ents) => lc.seen(ents.some((e) => e.isIntersecting)), { threshold: 0.01 })
  io.observe(el)
  return {
    entry: lc.entry,
    seen: lc.seen,
    born: lc.born,
    died: lc.died,
    forceCreate: lc.forceCreate,
    snapshot: lc.snapshot,
    isLive: lc.isLive,
    dispose() {
      io.disconnect()
      lc.dispose()
    }
  }
}
