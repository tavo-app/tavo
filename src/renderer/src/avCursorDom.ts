// 「TAVO 指针」落到页面的那一层：读 / 存用户的选择，写成根节点上的 `data-av-cursor`（on | off）。
// 纯判断在 shared/avCursor.ts（有单测）；样式在 styles/av-cursor.css。
// 只影响界面的偏好留在渲染层（同 cardSizeDom.ts），不进主进程 prefs.json。
import { resolveAvCursor, type AvCursor } from '../../shared/avCursor.ts'

// key 一旦发出去就别改名，改名会丢用户的选择
const STORAGE_KEY = 'eas-av-cursor'

export function loadAvCursor(): AvCursor {
  try {
    return resolveAvCursor(localStorage.getItem(STORAGE_KEY))
  } catch {
    return resolveAvCursor(null)
  }
}

let current: AvCursor | null = null
const listeners = new Set<() => void>()

/** 订阅「开关变了」（设置页的开关跟着走） */
export function subscribeAvCursor(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

export function currentAvCursor(): AvCursor {
  return current ?? loadAvCursor()
}

/** 应用一个选择：落盘 + 写根节点标记 */
export function applyAvCursor(v: AvCursor): void {
  current = v
  try {
    localStorage.setItem(STORAGE_KEY, v)
  } catch {
    /* 存不进去也不影响这一轮生效 */
  }
  document.documentElement.dataset.avCursor = v
  for (const cb of listeners) cb()
}
