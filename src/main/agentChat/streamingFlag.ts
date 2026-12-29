// 手机对话的「正在说」（chat 回包的 status.streaming，裁定 R28 / R30）：这一刻 AI 是不是正在往外吐字。
//
// 不能拿「正在说的那半句非空」（transcript.ts 的 partial）当判据：那半句只在 text.done / 新一轮 turn.start 时清。
// omp 同一条 message 中途开工具时**故意不收口**（acp/translator.ts 的 tool_call 分支只发 exec.start、不发 text.done；
// acp/translator.test.ts「同一条 message 中途不收口」钉着），于是工具开始前说的那句一直挂在半句里——整个工具运行期间、
// 跑完之后模型在想的那段，手机都会在旧字上闪光标、写「正在回答…」，把「运行 …」盖掉。
//
// 所以单独跟一位：吐出一小截（text.delta）= 正在说；开始 / 结束一个工具、这一段说完（text.done）、这一轮开始 / 结束、
// 致命错误（error 且 fatal——归约器 chatReduce.ts 的 fatal 分支同样当这一轮结束收尾）= 不在说；非致命的 error 不改它。
// streamingAfter 是纯函数；createStreamingFlags 按会话存这一位（只存 true 的），session.ts 在 appendPartial 那一处逐个事件喂进来
// （静默期吞掉的事件不喂），会话没了随其他按会话的记录一起 drop（接线由 streamingFlag.test.ts 的源码正则钉着）。
import type { ChatEvent } from '../../shared/agentChat.ts'

/** 判这一位只要事件种类，外加 error 的 fatal */
export type StreamingFlagEvent = Pick<ChatEvent, 'k'> & { fatal?: boolean }

export function streamingAfter(prev: boolean, e: StreamingFlagEvent): boolean {
  switch (e.k) {
    case 'text.delta':
      return true
    case 'exec.start':
    case 'exec.done':
    case 'text.done':
    case 'turn.start':
    case 'turn.done':
      return false
    case 'error':
      return e.fatal === true ? false : prev
    default:
      return prev
  }
}

export interface StreamingFlags {
  /** 喂一个事件，更新这个会话的那一位 */
  feed(sessionId: string, e: StreamingFlagEvent): void
  /** 此刻是不是正在吐字 */
  has(sessionId: string): boolean
  /** 会话没了 */
  drop(sessionId: string): void
}

export function createStreamingFlags(): StreamingFlags {
  const on = new Set<string>()
  return {
    feed(id, e) { if (streamingAfter(on.has(id), e)) on.add(id); else on.delete(id) },
    has: (id) => on.has(id),
    drop(id) { on.delete(id) }
  }
}
