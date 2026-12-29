// 谁现在能操作电脑：一次只有一段对话，用户亲手开始，停了就收回（2026-12-21；纯状态，零 electron）。
// signal 是「停」的唯一信号：等点头的、排着队的、正在做的一批都看它。
export type GrantEnd = 'stopped' | 'ended' | 'locked' | 'closed' | 'failed'
export interface Grant { sessionId: string; signal: AbortSignal }
export interface Grants {
  start(sessionId: string): boolean
  /** 不带 sessionId = 不管是谁都收回 */
  end(why: GrantEnd, sessionId?: string): boolean
  current(): string | null
  /** 拿到授权，或为什么没有 */
  check(sessionId: string | null | undefined): Grant | 'none' | 'busy' | GrantEnd
}
export function createGrants(onChange: (sessionId: string | null, why: GrantEnd | null) => void = () => {}): Grants {
  let now: { sessionId: string; ac: AbortController } | null = null
  // 上一次为什么停：只对那段对话说，好让它的 AI 知道是用户喊停、不是出错
  let last: { sessionId: string; why: GrantEnd } | null = null
  return {
    start(sessionId) {
      if (!sessionId || (now && now.sessionId !== sessionId)) return false
      if (now) return true
      now = { sessionId, ac: new AbortController() }; last = null
      onChange(sessionId, null)
      return true
    },
    end(why, sessionId) {
      if (!now || (sessionId && sessionId !== now.sessionId)) return false
      const { ac } = now
      last = { sessionId: now.sessionId, why }; now = null
      ac.abort()
      onChange(null, why)
      return true
    },
    current: () => now?.sessionId ?? null,
    check(sessionId) {
      if (!sessionId) return 'none'
      if (now) return now.sessionId === sessionId ? { sessionId, signal: now.ac.signal } : 'busy'
      return last?.sessionId === sessionId ? last.why : 'none'
    }
  }
}
