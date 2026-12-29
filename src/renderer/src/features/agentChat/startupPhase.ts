import type { CliInfo } from '../../../../shared/agentChat.ts'

export type StartupPhase =
  /** 正在探测本机装了哪些 CLI */
  | { k: 'detecting' }
  /** 探测完了，一个可用的都没有 */
  | { k: 'none' }
  | { k: 'setup'; clis: CliInfo[]; selected: CliInfo }
  /** 可以开始了。selected 一定在 clis 里（选项就是从它渲染的） */
  | { k: 'ready'; clis: CliInfo[]; selected: CliInfo }
  /** 正在起会话（spawn + 装 hook），这段没有事件可依据，只有前端知道 */
  | { k: 'starting'; clis: CliInfo[]; selected: CliInfo }
  /** 起会话失败。**保留 clis/selected**：用户改一下就能重试，不该被打回探测态 */
  | { k: 'failed'; clis: CliInfo[]; selected: CliInfo; error: string }

/** 从几个原始信号算出当前处于哪一步。
 *
 *  顺序即优先级，每一条都要能说出「为什么它压过下面的」：
 *  · starting 压过 failed —— 重试时上一次的错误还挂着，但界面该显示"正在起"
 *  · failed 压过 ready —— 有错就得让人看见，不能因为选项还在就装作没事
 *  · clis 为 null 一定是 detecting —— 那是"还没拉回来"，不是"拉回来了但是空的" */
export function startupPhaseOf(sig: {
  clis: CliInfo[] | null
  selected: CliInfo | null
  starting: boolean
  startError: string | null
}): StartupPhase {
  const { clis, selected, starting, startError } = sig
  if (clis === null) return { k: 'detecting' }
  if (clis.length === 0) return { k: 'none' }
  // selected 为空只可能出现在「拉回来了但还没选中第一个」的一瞬间（组件挂载后
  // 的那次 setState 之间）。这时候按 detecting 处理：界面上是"正在检测"而不是
  // 一个选不了 CLI 的空壳。
  if (!selected) return { k: 'detecting' }
  if (!selected.available || !selected.chatSupported) return { k: 'setup', clis, selected }
  if (starting) return { k: 'starting', clis, selected }
  if (startError) return { k: 'failed', clis, selected, error: startError }
  return { k: 'ready', clis, selected }
}

/** A previous launch error stays visible but must not lock out an explicit retry. */
export function canSubmitStartup(kind: string): boolean {
  return kind === 'ready' || kind === 'failed'
}

/** 「马上就好」：CLI 清单还没拉回来、正在刷新、正在查登录。这时按发送不该被静默吞掉 ——
 *  记下来，准备好自动发（2026-10-02：回车改成直接发送后，刚打开那一两秒按 Enter 没反应也没提示）。
 *  清单拉回来了却没有可用 CLI 不算（那不会自己好，等下去就是永远在「准备中」）。 */
export function isPreparingStartup(kind: string, refreshingClis: boolean, authChecking: boolean): boolean {
  return kind === 'detecting' || refreshingClis || authChecking
}
