// 「卡片大小」落到页面的那一层：读 / 存用户的选择，写成根节点上的 `data-card-size`（compact | standard）。
// 纯判断在 shared/cardSize.ts（有单测）；这里只碰 localStorage 与 DOM。
// 只影响界面的偏好留在渲染层（同 chatSizeDom.ts），不进主进程 prefs.json。
// CSS 默认就是紧凑档（没跑过这里也对）：chatCardV2.css 里只有 `:root:not([data-card-size=standard])` 才套紧凑样式。
import { resolveCardSize, type CardSize } from '../../shared/cardSize.ts'

// 沿用 `eas-` 前缀；key 一旦发出去就别改名，改名会丢用户已选的档位
const STORAGE_KEY = 'eas-card-size'

export function loadCardSize(): CardSize {
  try {
    return resolveCardSize(localStorage.getItem(STORAGE_KEY))
  } catch {
    return resolveCardSize(null)
  }
}

let current: CardSize | null = null
const listeners = new Set<() => void>()

/** 订阅「卡片大小变了」（设置页让选中的那张卡跟着走） */
export function subscribeCardSize(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

export function currentCardSize(): CardSize {
  return current ?? loadCardSize()
}

/** 应用一个选择：落盘 + 写根节点标记 */
export function applyCardSize(size: CardSize): void {
  current = size
  try {
    localStorage.setItem(STORAGE_KEY, size)
  } catch {
    /* 存不进去也不影响这一轮生效 */
  }
  document.documentElement.dataset.cardSize = size
  for (const cb of listeners) cb()
}
