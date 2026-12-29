// /pair/pake/{params,start,finish} 三个路由的逻辑（手机连接码配对，SPAKE2+）。
// 从 server.ts 抽出来是为了能单测：依赖全部由调用方注入，不碰 electron / 网络。顺序保证写在这里：
//   格式 → 开关 → 限流 → 是否设了码 → **是否锁着（在用掉票之前）** → 票 → 协议。
// 锁着时不白烧一张一次性的票；没设码时不去打扰账号服务。
import { newNonce, REMOTE_MAX_PER_WINDOW, REMOTE_WINDOW_MS, ticketHash, validNonce, validTicket } from './remotePair.ts'
import type { FinishResult, ParamsResult, StartResult } from './pinPair.ts'

/** params / finish 的限流：它们不碰账号服务也不计猜测，所以比 start 宽；start 沿用在外面绑定那套（每 10 分钟 5 次） */
export const PAKE_LIGHT_MAX_PER_WINDOW = 30

export interface PakeCtx {
  via: 'lan' | 'tunnel'
  now: number
  remotePairAllowed: () => boolean
  verifyTicket: (ticketHash: string) => Promise<{ ok: true; phoneName: string } | { ok: false; reason: string }>
  certPin: () => string
  pin: {
    status: () => { configured: boolean; lockedMs: number }
    params: () => ParamsResult
    start: (a: { shareP: unknown; phoneNonce: string; desktopNonce: string; certPin: string; name: string }) => StartResult
    finish: (claim: unknown, confirmP: unknown) => FinishResult
    mint: (name: string) => string
  }
  audit: (action: string, name: string, detail: string, outcome?: 'allowed' | 'denied' | 'expired') => void
  /** 限流记录（时间戳）由调用方持有；这里读，处理完把新值交回去 */
  hits: { start: number[]; light: number[] }
  saveHits: (h: { start: number[]; light: number[] }) => void
}
export interface PakeRes { code: number; body: unknown }

function limit(hits: number[], now: number, max: number): { ok: boolean; hits: number[] } {
  const recent = hits.filter((t) => now - t < REMOTE_WINDOW_MS)
  if (recent.length >= max) return { ok: false, hits: recent }
  return { ok: true, hits: [...recent, now] }
}

export async function handlePake(url: string, rawBody: string, c: PakeCtx): Promise<PakeRes> {
  if (c.via !== 'tunnel') return { code: 404, body: { error: 'no-route' } }
  let j: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(rawBody || '{}')
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { code: 400, body: { error: 'bad-json' } }
    j = parsed as Record<string, unknown>
  } catch {
    return { code: 400, body: { error: 'bad-json' } }
  }
  if (!c.remotePairAllowed()) { c.audit('pair-pake', '-', 'disabled', 'denied'); return { code: 403, body: { error: 'remote-disabled' } } }

  const isStart = url === '/pair/pake/start'
  const rl = isStart ? limit(c.hits.start, c.now, REMOTE_MAX_PER_WINDOW) : limit(c.hits.light, c.now, PAKE_LIGHT_MAX_PER_WINDOW)
  c.saveHits(isStart ? { start: rl.hits, light: c.hits.light } : { start: c.hits.start, light: rl.hits })
  if (!rl.ok) { c.audit('pair-pake', '-', 'rate-limited', 'denied'); return { code: 429, body: { error: 'rate-limited' } } }

  if (url === '/pair/pake/params') {
    const p = c.pin.params()
    return p.ok ? { code: 200, body: { salt: p.salt, scrypt: p.scrypt } } : { code: 409, body: { error: 'no-pin' } }
  }

  if (isStart) {
    const name = typeof j.name === 'string' ? j.name : ''
    if (!validTicket(j.ticket) || !validNonce(j.nonce) || typeof j.shareP !== 'string') return { code: 400, body: { error: 'bad-request' } }
    const ps = c.pin.status()
    if (!ps.configured) return { code: 409, body: { error: 'no-pin' } }
    if (ps.lockedMs > 0) { c.audit('pair-pake', name, 'locked', 'denied'); return { code: 429, body: { error: 'locked', retryMs: ps.lockedMs } } }
    const v = await c.verifyTicket(ticketHash(j.ticket))
    if (!v.ok) { c.audit('pair-pake', name, 'ticket-' + v.reason, 'denied'); return { code: 403, body: { error: 'bad-ticket' } } }
    const desktopNonce = newNonce()
    const shown = v.phoneName || name
    const r = c.pin.start({ shareP: j.shareP, phoneNonce: j.nonce, desktopNonce, certPin: c.certPin(), name: shown })
    if (!r.ok) {
      // store：电脑这边写不进猜测计数（磁盘满 / 权限），留痕说清是这边的问题；对手机按「暂时锁定、稍后再试」回（手机端已有这条提示）。
      // 这时账号凭票已经核销了，手机要重新申请（极少见，接口契约里写明）
      c.audit('pair-pake', shown, r.reason === 'store' ? 'store-failed' : r.reason, 'denied')
      if (r.reason === 'locked' || r.reason === 'store') return { code: 429, body: { error: 'locked', retryMs: r.retryMs } }
      if (r.reason === 'unset') return { code: 409, body: { error: 'no-pin' } }
      return { code: 400, body: { error: 'bad-share' } }
    }
    c.audit('pair-pake', shown, 'started', 'allowed')
    return { code: 200, body: { claim: r.claim, shareV: r.shareV, confirmV: r.confirmV, nonce: desktopNonce, ttlMs: r.ttlMs } }
  }

  if (url === '/pair/pake/finish') {
    const f = c.pin.finish(j.claim, j.confirmP)
    if (!f.ok) {
      c.audit('pair-pake', '-', 'finish-' + f.reason, 'denied')
      if (f.reason === 'gone') return { code: 410, body: { error: 'gone' } }
      return { code: 403, body: { error: f.reason === 'bad-claim' ? 'bad-claim' : 'bad-confirm' } }
    }
    const token = c.pin.mint(f.name)
    c.audit('pair-pake', f.name, 'paired', 'allowed')
    return { code: 200, body: { token } }
  }
  return { code: 404, body: { error: 'no-route' } }
}
