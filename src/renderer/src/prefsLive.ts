// 主进程偏好（main/prefs.ts）在渲染层的一份**只读镜像**，给需要「跟着设置立刻变」的组件用
// （首启选择、额度条的「未启用」、AI 对话启动页的默认沙箱）。
//
// 写入仍然只走 `window.api.prefs.set / firstRunChoose`；写完把主进程回来的整份快照交给 `publishPrefs`，
// 同一窗口里所有用到它的组件一起更新 —— 不另存一份渲染层状态，免得出现「设置里改了、额度条还是旧的」两套真相。
import { useSyncExternalStore } from 'react'

// 取 Window 接口上的类型、不写 `typeof window`：工程是 composite（要出声明），干净缓存下 tsc 会把 `typeof window` 判成
// 「用了私有名字」（TS4081；增量缓存在时不报，2026-12-09 P2c-1 任务 11 清掉缓存全量查才露出来，BASE 同样报）
export type PrefsSnapshot = Awaited<ReturnType<Window['api']['prefs']['get']>>

let current: PrefsSnapshot | null = null
let loading = false
const listeners = new Set<() => void>()

export function publishPrefs(p: PrefsSnapshot): void {
  current = p
  for (const f of listeners) f()
}

// 主进程自己改了偏好（额度读取被系统框拒绝 → 扣回「还没读取」，F8）时会推整份过来：模块一加载就订阅，
// 不等哪个组件挂载 —— 推送时没人订阅的话这一份就丢了，之后 load() 又因为 current 已有值不会重读
if (typeof window !== 'undefined' && window.api) window.api.prefs.onChanged(publishPrefs)

function load(): void {
  if (loading || current) return
  loading = true
  void window.api.prefs
    .get()
    .then(publishPrefs)
    .catch(() => {})
    .finally(() => {
      loading = false
    })
}

function subscribe(f: () => void): () => void {
  listeners.add(f)
  load()
  return () => listeners.delete(f)
}

/** null = 还没从主进程读回来。调用方必须把 null 当「未知」处理（按收紧项），别当「关」也别当「开」。 */
export function usePrefsLive(): PrefsSnapshot | null {
  return useSyncExternalStore(subscribe, () => current)
}
