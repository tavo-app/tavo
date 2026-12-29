// 重查看器的就绪计时（文件预览适配器 Task 7 评审 Important 1 / 裁定 T7-1）：120 秒（READY_TIMEOUT_MS）只在宿主看得见查看器时走。
//
// - setVisible(false) 停表、记下还剩多少；setVisible(true) 从剩下的接着走（重复调用不重开表）。
// - 到点那一刻再问一次 isVisible()：看不见就**不报超时**、停表——可见性变了却没来得及通知（visibility:hidden 不发任何事件）
//   时的兜底。这时已经走掉的时间里有一段可能是看不见的，所以下次看得见时至少再给 RESUME_GRACE_MS（3D 页要真出几帧才就绪）。
// - stop()：就绪 / 出错 / 卸载 / 重开时调，之后什么都不做。
// 纯逻辑，计时器与时钟可注入（readyClock.test.ts 用假的）。
import { READY_TIMEOUT_MS } from './heavyPhase.ts'

/** 打开中多久重算一次可见性（visibility / content-visibility 变了不发事件；就绪后不再算）。 */
export const VISIBILITY_POLL_MS = 500
/** 到点时看不见、下次看得见时至少再给这么久。 */
export const RESUME_GRACE_MS = 5_000
/** 验收实例专用：localStorage 里这个键给一个更短的就绪超时（毫秒）。只在 window.__easVerify === true 时认（preload 只在 EAS_VERIFY=1 时置真）。 */
export const VERIFY_READY_TIMEOUT_KEY = 'eas.verify.fpReadyTimeoutMs'

export type ReadyClock = {
  setVisible(visible: boolean): void
  stop(): void
  /** 还剩多少毫秒（走表中按当前时刻算）。 */
  remaining(): number
}

export function createReadyClock(o: {
  total: number
  onTimeout: () => void
  isVisible: () => boolean
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}): ReadyClock {
  const now = o.now ?? (() => performance.now())
  const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = o.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  let left = o.total
  let handle: unknown = null
  let startedAt = 0
  let done = false

  const pause = (): void => {
    if (handle === null) return
    clearTimer(handle)
    handle = null
    left = Math.max(0, left - (now() - startedAt))
  }
  const fire = (): void => {
    handle = null
    if (done) return
    if (!o.isVisible()) {
      left = RESUME_GRACE_MS
      return
    }
    done = true
    o.onTimeout()
  }
  return {
    setVisible(visible) {
      if (done) return
      if (!visible) return pause()
      if (handle !== null) return
      startedAt = now()
      handle = setTimer(fire, left)
    },
    stop() {
      pause()
      done = true
    },
    remaining: () => (handle === null ? left : Math.max(0, left - (now() - startedAt)))
  }
}

/** 就绪超时：平时 READY_TIMEOUT_MS；验收实例可以经 localStorage 缩短（1 秒到 READY_TIMEOUT_MS 之间，别的值不认）。 */
export function readyTimeoutMs(win: unknown = globalThis): number {
  const w = win as { __easVerify?: unknown; localStorage?: { getItem(k: string): string | null } }
  if (w.__easVerify !== true) return READY_TIMEOUT_MS
  let v = NaN
  try {
    v = Number(w.localStorage?.getItem(VERIFY_READY_TIMEOUT_KEY) ?? NaN)
  } catch {
    // localStorage 读不了就按默认
  }
  return Number.isFinite(v) && v >= 1000 && v <= READY_TIMEOUT_MS ? v : READY_TIMEOUT_MS
}
