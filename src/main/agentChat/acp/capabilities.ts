// 读 ACP agent 在 initialize 回包里声明的能力（`agentCapabilities`）：续接走哪一档、能不能收 `session/close` 请求（ACP 通用化 P2a 任务 5）。
//
// 单独成一个小模块，是为了让协议声明（`acp/genericProtocol.ts` 的 `reapable`）和传输层（`acp/transport.ts`）都只往「下」引用它：
// 声明不从状态机模块值 import 东西，以后 transport 要引通用声明也不会成环（任务 5 复核 Minor 1）。
// 纯函数、不碰进程与文件；electron-free（`acp/electronFree.test.ts` 钉着）。字段名照 schema 1.35.0 与 P1 握手实录
// （`docs/verification/acp-p1/2026-12-01/handshake/*.json`）：`loadSession` 是布尔，`sessionCapabilities.resume` / `close` 是「有这个对象就支持」。

/** initialize 回包里的 `agentCapabilities`（原样，只读） */
export type AgentCaps = Readonly<Record<string, unknown>>

/** 对方怎么接回上一次的会话：'resume'（`session/resume`，不重放）/ 'load'（`session/load`，回包前重放整段历史）/ 'none'（接不回） */
export type ResumeLevel = 'resume' | 'load' | 'none'

export const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** null / false / 缺省都算没声明 */
const declared = (v: unknown): boolean => v !== undefined && v !== null && v !== false

function sessionCap(caps: AgentCaps | undefined, name: string): boolean {
  const sc = caps?.sessionCapabilities
  return isObj(sc) && declared(sc[name])
}

/** 续接档位：声明了 resume 优先（不重放）；只有 loadSession 退到 load；都没有 'none' */
export function resumeLevelOf(caps: AgentCaps | undefined): ResumeLevel {
  if (sessionCap(caps, 'resume')) return 'resume'
  return caps?.loadSession === true ? 'load' : 'none'
}

/** 对方声明了 `sessionCapabilities.close`（能收 `session/close` 请求） */
export function closeCapable(caps: AgentCaps | undefined): boolean {
  return sessionCap(caps, 'close')
}

/** 对方声明了 `sessionCapabilities.systemPrompt`（session/new|resume|load 收得下 systemPrompt 字段，P2a 任务 6）。首批 10 家都没声明 */
export function systemPromptCapable(caps: AgentCaps | undefined): boolean {
  return sessionCap(caps, 'systemPrompt')
}
