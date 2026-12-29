// 额度显示形式的存取（localStorage + 自定义事件）。
//
// 纯解析在 quotaMode.ts（有单测）；这里只碰 localStorage 与 window，单列一个文件，
// 额度条（QuotaBar）和设置页（QuotaModePicker）共用同一份读写，谁也不各写一遍。
import { DEFAULT_QUOTA_MODE, QUOTA_MODE_KEY, parseQuotaMode, type QuotaMode } from './quotaMode'

/** 同一个窗口里设置页一改，额度条要立刻反应 —— 走自定义事件而不是轮询（同 `eas:quotaBar`） */
export const QUOTA_MODE_EVENT = 'eas:quotaMode'

export function readQuotaMode(): QuotaMode {
  try {
    return parseQuotaMode(localStorage.getItem(QUOTA_MODE_KEY))
  } catch {
    return DEFAULT_QUOTA_MODE
  }
}

export function setQuotaMode(mode: QuotaMode): void {
  try {
    localStorage.setItem(QUOTA_MODE_KEY, mode)
  } catch {
    /* 隐私模式之类写不了 —— 那就这次会话内靠事件生效，不值得报错 */
  }
  window.dispatchEvent(new CustomEvent(QUOTA_MODE_EVENT))
}

/** 给 `useSyncExternalStore` 用：订阅形式变化，返回退订函数 */
export function subscribeQuotaMode(onChange: () => void): () => void {
  window.addEventListener(QUOTA_MODE_EVENT, onChange)
  return () => window.removeEventListener(QUOTA_MODE_EVENT, onChange)
}
