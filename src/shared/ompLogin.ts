/** OMP owns OAuth callbacks, token exchange, persistence and refresh. UI only presents its requests. */
export interface OmpLoginState {
  provider: string
  phase: 'starting' | 'browser' | 'input' | 'working' | 'done' | 'failed' | 'cancelled'
  url?: string
  launchUrl?: string
  prompt?: string
  progress?: string
  instructions?: string
  /** Sanitized diagnostic messages only; never authorization URLs / raw output. */
  lines: string[]
  error?: string
}

/** Navigation only. A pasted code/redirect is NOT a navigation URL. */
export function ompLoginUrl(raw: string): string | undefined {
  try {
    const u = new URL(raw)
    if (u.username || u.password) return undefined
    if (u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))) return u.href
  } catch { /* not a navigation URL */ }
  return undefined
}

export function ompPromptKind(prompt?: string): 'secret' | 'code' | 'text' {
  if (/api[ -]?(key|token)|access token|secret|password|bearer/i.test(prompt ?? '')) return 'secret'
  if (/authorization code|redirect|callback|auth code/i.test(prompt ?? '')) return 'code'
  return 'text'
}

/** Never let incidental dismissal cancel an active native authorization. */
export function ompLoginDismiss(phase: OmpLoginState['phase'] | undefined, busy: boolean, explicit: boolean): 'ignore' | 'confirm' | 'close' {
  if (busy) return 'ignore'
  if (phase && ['starting', 'browser', 'input', 'working'].includes(phase)) return explicit ? 'confirm' : 'ignore'
  return 'close'
}

/** 登录这一步想让用户做什么。判据只看 broker 这一步给的东西，不猜厂商名：
 *  本地地址类提示 → 本机模型；给了网页地址（要浏览器授权）→ 订阅；要密钥 → API Key。 */
export type LoginChannel = 'local' | 'subscription' | 'api'

export function ompLoginChannel(i: { url?: string; prompt?: string; instructions?: string }): LoginChannel {
  const hay = `${i.prompt ?? ''}\n${i.instructions ?? ''}`
  if (/localhost|127\.0\.0\.1|base[ -]?url|endpoint|ollama|lm[ -]?studio/i.test(hay)) return 'local'
  if (i.url) return 'subscription'
  return 'api'
}

/** 登录面板每一步只传达一件事（2026-11-06）：先给一个行动点，用户做了才进下一步。
 *  · start：说明 + 「开始登录」
 *  · browser：订阅授权 —— 主行动「打开授权页面」，次行动「复制链接」
 *  · waiting：用户已经点了打开（或 broker 正在验证）→ 只剩等待，不再给按钮
 *  · input：API Key / 授权码 —— 只有输入框 + 提交 */
export type LoginUiStep = 'start' | 'browser' | 'waiting' | 'input' | 'done' | 'failed' | 'cancelled'

export function loginStepOf(i: {
  phase?: OmpLoginState['phase']
  hasUrl: boolean
  opened: boolean
}): LoginUiStep {
  if (!i.phase) return 'start'
  if (i.phase === 'done' || i.phase === 'failed' || i.phase === 'cancelled') return i.phase
  if (i.phase === 'input') return 'input'
  if (i.phase === 'browser') return i.opened ? 'waiting' : 'browser'
  return 'waiting'
}
