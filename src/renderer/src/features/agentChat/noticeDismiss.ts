
/** 自动消失的等待时长（毫秒）。hover 会打断它。 */
export const NOTICE_AUTO_MS = 5000

/** 这条提示会不会自动消失。**只有非 fatal 的警告会。** */
export function autoDismisses(fatal: boolean): boolean {
  return !fatal
}

// ── 自动关的计时器该怎么起停 ────────────────────────────────────────────────
// 抽出来是为了能测「hover 暂停、移开重新计时、fatal 从不计时」这套状态机 ——
// 组件里那几个 setTimeout/clearTimeout 光看是对是错，出过一次「hover 完不重新计时」
// 就再也关不掉。这里把「此刻该不该有一个计时器在跑」变成纯判断。

export interface TimerIntent {
  /** 现在应不应该有一个自动关计时器在跑 */
  running: boolean
}

/** 给定 (fatal, 是否正被 hover)，算出此刻计时器该不该跑。
 *  · fatal → 永远不跑
 *  · 非 fatal 且没在 hover → 跑（5s 后关）
 *  · 非 fatal 但正被 hover → 不跑（暂停），移开后这个函数返回 true，调用方重新起 */
export function timerIntent(fatal: boolean, hovering: boolean): TimerIntent {
  return { running: autoDismisses(fatal) && !hovering }
}
