// 手机连接码配对（SPAKE2+，RFC 9383）的电脑端会话逻辑。纯逻辑：网络与「怎么签发设备凭证」在 server.ts / index.ts。
// 协议与取舍见 docs/reports/2026-10-17-phone-pin-pairing-design.html。
//
//   params ：手机先问盐和 scrypt 参数（公开信息、不计猜测）——手机要有盐才能派生 w0、算出 shareP
//   start  ：手机带 shareP → 电脑先数一次猜测（pinGate.attempt，锁着就拒）→ 回 shareV、confirmV、claim
//   finish ：手机带 claim + confirmP → 对上 = 手机也知道码 = 通过（调用方此时才签发设备凭证）
//
// 一次只放一单：新的 start 顶掉旧的（但每次 start 都已经计过猜测，顶不掉计数）。claim 一次性，用过 / 过期即清。
import crypto from 'node:crypto'
import { safeEqual, verifierRespond, type Ids } from './spake2plus.ts'
import { ID_PROVER, ID_VERIFIER, type PinGate } from './pinGate.ts'

export const PIN_PAIR_TTL_MS = 120_000

const te = new TextEncoder()
const b64 = (b: Uint8Array): string => Buffer.from(b).toString('base64')
const unb64 = (s: unknown): Uint8Array | null => {
  if (typeof s !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return null
  return Uint8Array.from(Buffer.from(s, 'base64'))
}
const sha = (s: string): Buffer => crypto.createHash('sha256').update(s).digest()

/** Context：把电脑证书指纹和两边随机数绑进协议。冒充的电脑转发给真电脑时指纹 / 随机数对不上，确认码必然失败 */
export function contextOf(certPin: string, phoneNonce: string, desktopNonce: string): Uint8Array {
  return te.encode(`eas-phone-pake/1|fp=${certPin}|pn=${phoneNonce}|dn=${desktopNonce}`)
}

interface Session { claimHash: Buffer; expectConfirmP: Uint8Array; expiresAt: number; name: string }

export type ParamsResult = { ok: true; salt: string; scrypt: { N: number; r: number; p: number } } | { ok: false; reason: 'unset' }
export type StartResult =
  | { ok: true; shareV: string; confirmV: string; claim: string; ttlMs: number }
  | { ok: false; reason: 'unset' | 'locked' | 'store' | 'bad-share'; retryMs?: number }
export type FinishResult = { ok: true; name: string } | { ok: false; reason: 'gone' | 'bad-claim' | 'bad-confirm' }

export function createPinPairing(deps: { gate: PinGate; now?: () => number }) {
  const now = deps.now ?? Date.now
  let current: Session | null = null

  return {
    params(): ParamsResult {
      const r = deps.gate.publicParams()
      return r ? { ok: true, ...r } : { ok: false, reason: 'unset' }
    },
    start(a: { shareP: unknown; phoneNonce: string; desktopNonce: string; certPin: string; name: string }): StartResult {
      const at = deps.gate.attempt() // **先计数**：从这一刻起这就是一次猜测，哪怕后面 shareP 不合格
      if (!at.ok) return at.reason === 'locked' || at.reason === 'store' ? { ok: false, reason: at.reason, retryMs: at.retryMs } : { ok: false, reason: 'unset' }
      const shareP = unb64(a.shareP)
      if (!shareP) return { ok: false, reason: 'bad-share' }
      const ids: Ids = { context: contextOf(a.certPin, a.phoneNonce, a.desktopNonce), idProver: te.encode(ID_PROVER), idVerifier: te.encode(ID_VERIFIER) }
      let r: ReturnType<typeof verifierRespond>
      try {
        r = verifierRespond(ids, at.verifier, shareP)
      } catch {
        return { ok: false, reason: 'bad-share' }
      }
      const claim = crypto.randomBytes(24).toString('base64url')
      current = { claimHash: sha(claim), expectConfirmP: r.expectConfirmP, expiresAt: now() + PIN_PAIR_TTL_MS, name: a.name }
      return { ok: true, shareV: b64(r.shareV), confirmV: b64(r.confirmV), claim, ttlMs: PIN_PAIR_TTL_MS }
    },
    finish(claim: unknown, confirmP: unknown): FinishResult {
      const s = current
      if (!s) return { ok: false, reason: 'gone' }
      if (now() > s.expiresAt) { current = null; return { ok: false, reason: 'gone' } }
      if (typeof claim !== 'string' || !crypto.timingSafeEqual(sha(claim), s.claimHash)) return { ok: false, reason: 'bad-claim' } // 不清单：别人乱猜 claim 不该把真手机的这一单作废
      current = null // 一次性：不管对不对都用掉
      const c = unb64(confirmP)
      if (!c || !safeEqual(c, s.expectConfirmP)) return { ok: false, reason: 'bad-confirm' }
      deps.gate.success()
      return { ok: true, name: s.name }
    },
    /** 测试 / 设置变了时清掉进行中的一单 */
    reset(): void { current = null }
  }
}
export type PinPairing = ReturnType<typeof createPinPairing>
