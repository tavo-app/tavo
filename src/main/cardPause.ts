// 征询卡「摆出即暂停」的主进程登记（2026-10-17，spec 第 5 节）。
// 摆出待回应的征询卡时同步登记「等卡中」；期间网关拒绝非卡片工具（mcpBridge 的 eas-term 工具、/plugin/rpc 插件工具、/capability/rpc 的笔纵 bizone），
// 会话层据此在下一个 exec.done 结束本轮（session.ts）。用户的下一条消息（点卡回应、取消、直接打字）经 deliverMessage 清除。
// 只在内存：应用重启时卡片被 settleOnLoad 置过期，登记跟着没了，不需要落盘。
const awaiting = new Map<string, string>()

/** 拒绝时回给 AI 的原因（工具结果里的错误文字） */
export const CARD_PAUSE_REFUSAL = '有待回应的征询卡，等用户回应后再继续；本轮请直接结束，不要再调用工具。' // i18n-allow: 发给 AI 的话

/** 「等卡中」也放行的插件：执行清单只是记账，不碰用户的东西 */
const ALLOW_PLUGINS = new Set(['execution-plan'])

export function markAwaitingCard(sessionId: string, cardId: string): void { awaiting.set(sessionId, cardId) }
export function clearAwaitingCard(sessionId: string): void { awaiting.delete(sessionId) }
export function awaitingCardOf(sessionId: string | undefined): string | undefined { return sessionId ? awaiting.get(sessionId) : undefined }

export function cardPauseRefusal(sessionId: string | undefined, kind: 'workbench' | 'plugin', name: string): string | undefined {
  if (!awaitingCardOf(sessionId)) return undefined
  if (kind === 'workbench' && name.startsWith('card_')) return undefined
  if (kind === 'plugin' && ALLOW_PLUGINS.has(name)) return undefined
  return CARD_PAUSE_REFUSAL
}

/** 无人值守的会话（定时任务）不许摆征询卡：摆了没人回，任务就空跑。判据由 session.ts 注入（同 spendGate 的 setUnattendedCheck） */
let unattended: (sessionId: string) => boolean = () => false
export function setCardUnattendedCheck(fn: (sessionId: string) => boolean): void { unattended = fn }
export function isUnattendedSession(sessionId: string): boolean { return unattended(sessionId) }
