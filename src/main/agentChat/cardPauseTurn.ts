// 征询卡摆出即暂停的会话层判据（纯函数，spec 5.2 / 5.7）。session.ts 只负责接线。
import type { ChatEvent } from '../../shared/agentChat.ts'

type TurnDone = Extract<ChatEvent, { k: 'turn.done' }>

/** Claude 有会话级钩子会自己结束本轮；钩子万一没生效，等这么久还没有 turn.done 就兜底停进程 */
export const CLAUDE_HOOK_GRACE_MS = 4000

/** 摆卡之后这条会话的下一个 exec.done 触发结束本轮。三家统一用宿主信号：omp 认不出工具名、Codex 代码模式会同一段脚本连调。
 *  每张卡只暂停一次（pausedForCardId = 已为哪张卡触发过）：暂停结束后、用户回应前，后台跑完 CLI 自起的一轮不能再被结束（Claude 会被 4 秒兜底停进程） */
export function shouldPauseForCard(input: { awaitingCardId?: string; pausedForCardId?: string; pausing: boolean; busy: boolean; event: ChatEvent }): boolean {
  return !!input.awaitingCardId && input.awaitingCardId !== input.pausedForCardId && !input.pausing && input.busy && input.event.k === 'exec.done'
}

/** 暂停结束的这一轮：不是中断 */
export function asPausedDone(e: TurnDone): TurnDone {
  const { interrupted: _drop, ...rest } = e
  return { ...rest, pausedForCard: true }
}
