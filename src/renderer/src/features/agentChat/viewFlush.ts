// 流式输出合并刷新（2026-10-19，Q5）。
//
// 为什么：每个 text.delta 都 setView 一次 → 整个对话组件重渲染 → 消息列表的贴底跟随读 scrollHeight，
// 强制整列表重排。假 CLI 流式压测（scripts/perf-stream-probe.mjs）：每秒约 66 个增量，渲染进程平均 61% CPU，
// 32 秒里 15.8 秒在忙，其中 8.3 秒是这类强制重排。
//
// 规则：
//   · 高频事件（文字增量、思考计数）合并：两次刷新至少隔 intervalMs；闲下来后的第一个照常立刻刷（不让人觉得慢）
//   · 其余事件（工具、审批、卡片、结束……）urgent：连同攒着的一起马上刷
//   · 只合并「画面刷新」：事件本身的副作用由调用方照旧逐个立刻处理
//   · hold()（2026-10-23）：为真时连 urgent 也先攒着不刷，等调用方 release()。AgentChatView 拿它接画布「移动中冻结」
//     （canvasMotion）：拖动 / 缩放画布那零点几秒里，正在流式的对话不提交画面，停手一次补上。
//     实测 4 个对话同时流式时，每次刷新都触发一次整列表强制重排，正压在拖动的帧上（measure-canvas-flicker --stream 4 --phases Q）
//
// 纯逻辑：零 React、零 window，时钟与计时器可注入，`node --test` 裸跑。
import type { ChatEvent } from '../../../../shared/agentChat'

/** 合并刷新的事件种类。**只放纯增量**：新加的结构性事件默认 urgent，宁可多刷不能漏刷 */
const COALESCED: ReadonlySet<ChatEvent['k']> = new Set(['text.delta', 'thinking'])
export const coalescible = (e: Pick<ChatEvent, 'k'>): boolean => COALESCED.has(e.k)

export interface ViewFlusher<V> {
  push(view: V, urgent: boolean): void
  /** 有攒着的就马上刷掉（换会话 / 卸载前调） */
  flush(): void
  /** 丢掉攒着的、取消计时器 */
  dispose(): void
  /** hold() 由真变假时调：有攒着的就刷 */
  release(): void
}

export function createViewFlusher<V>(o: {
  /** 合并间隔；给函数时每次 push 现取（画布缩小时拉长，见 flushIntervalMs） */
  intervalMs: number | (() => number)
  set: (view: V) => void
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  /** 为真时一律先攒着（含 urgent），等 release() */
  hold?: () => boolean
}): ViewFlusher<V> {
  const now = o.now ?? Date.now
  const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = o.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  let pending: { view: V } | null = null
  let timer: unknown = null
  let last = -Infinity

  /** force：换会话 / 卸载前的显式刷新不看 hold */
  const flush = (force = false): void => {
    if (timer !== null) { clearTimer(timer); timer = null }
    if (!pending) return
    if (!force && o.hold?.()) return // 攒着，等 release()
    const { view } = pending
    pending = null
    last = now()
    o.set(view)
  }
  const soft = (): void => flush(false)

  return {
    push(view, urgent) {
      pending = { view }
      if (urgent) { soft(); return }
      if (timer !== null) return
      const iv = typeof o.intervalMs === 'function' ? o.intervalMs() : o.intervalMs
      const since = now() - last
      if (since >= iv) { soft(); return }
      timer = setTimer(soft, iv - since)
    },
    flush: () => flush(true),
    dispose() {
      if (timer !== null) { clearTimer(timer); timer = null }
      pending = null
    },
    release() {
      if (pending) soft()
    }
  }
}

/**
 * 流式画面的合并间隔随画布缩放拉长（2026-10-25）。实测（真实画布副本，0.6 倍）：每个在流式输出的对话占主线程约 37%，
 * 与对话长短 / 是不是 Markdown / 增量快慢都无关，只与「每秒提交几次画面」成正比（每次固定约 35ms）；4 个对话同时输出就把主线程占满。
 * 缩小到看全局时文字小到读不了，没必要每秒刷十次。选中的对话（用户正盯着的）封顶 base，不被拉长。
 */
export function flushIntervalMs(scale: number, selected: boolean, base = 100): number {
  if (selected) return base
  if (scale >= 0.8) return base
  if (scale >= 0.5) return base * 2
  return base * 4
}
