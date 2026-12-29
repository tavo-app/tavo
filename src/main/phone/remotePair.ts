// 在外面绑定电脑（A3）的纯逻辑：安全码、凭票格式、限流。设计见 docs/账号-A3-在外面绑定设计.html。
//
// 三层：① 同账号凭票（电脑用自己的登录去账号服务核对，见 account/service.ts verifyPairTicket）
//       ② 6 位安全码（这里）：两边各自用「电脑证书指纹 + 双方随机数」算，手机连到冒充的电脑时必然对不上
//       ③ 人在电脑前点允许（pairing.ts approve，和局域网配对同一道）
import crypto from 'node:crypto'

/** 在外面绑定这一单活多久：要人走到电脑前、对 6 个数字 */
export const REMOTE_PAIR_TTL_MS = 120_000
/** 限流：每 10 分钟最多 5 次「在外面绑定」请求（不论成败）。超了冷却到窗口滑过去 */
export const REMOTE_WINDOW_MS = 10 * 60_000
export const REMOTE_MAX_PER_WINDOW = 5

const B64URL = /^[A-Za-z0-9_-]+$/

/** 凭票原文：32 字节随机数的 base64url（43 字符）。格式不对的直接拒，不去碰账号服务 */
export function validTicket(t: unknown): t is string {
  return typeof t === 'string' && t.length === 43 && B64URL.test(t)
}

/** 双方随机数：16 字节的 base64url（22 字符） */
export function validNonce(n: unknown): n is string {
  return typeof n === 'string' && n.length === 22 && B64URL.test(n)
}

export function ticketHash(ticket: string): string {
  return crypto.createHash('sha256').update(ticket).digest('hex')
}

export function newNonce(): string {
  return crypto.randomBytes(16).toString('base64url')
}

/** 6 位安全码。**手机端（EasAccount）必须一字不差地照这个算** —— 前缀、分隔符、取前 4 字节、模一百万、补零 */
export function sasOf(pin: string, phoneNonce: string, desktopNonce: string): string {
  const h = crypto.createHash('sha256').update(`eas-pair-v1|${pin}|${phoneNonce}|${desktopNonce}`).digest()
  return String(h.readUInt32BE(0) % 1_000_000).padStart(6, '0')
}

/** 滑动窗口限流。纯函数：传进旧的时间戳列表，返回能不能放行和新列表 */
export function rateLimit(hits: number[], now: number): { ok: boolean; hits: number[] } {
  const recent = hits.filter((t) => now - t < REMOTE_WINDOW_MS)
  if (recent.length >= REMOTE_MAX_PER_WINDOW) return { ok: false, hits: recent }
  return { ok: true, hits: [...recent, now] }
}
