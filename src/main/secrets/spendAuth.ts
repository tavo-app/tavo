// 付费授权（2026-10-14，卡片二期）：花钱的操作先要用户在确认卡上输口令，口令对了才开一段「授权窗口」，窗口内不再问。
//
// 为什么在主进程、口令不进对话：卡片上输的口令经 IPC 直接送到这里校验，**不经过模型、不进对话记录、不进回应 JSON**；
// 模型只会收到「用户已授权 N 分钟」。授权窗口只存内存（重启即失效），模型能做的只有「摆卡」，开窗只有用户在界面里输对口令这一条路。
// 口令只是「人在场证明」（防的是走开时 AI 自己花钱 / 别人借用电脑），和 secrets.ts 的六位码同一思路：scrypt 加盐存 userData，不参与加密。
// 防爆破：连错 5 次锁 60 秒，之后每多错一次锁定翻倍（上限 15 分钟）。
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const GRANT_MINUTES = [5, 30, 120] as const
export type GrantMinutes = (typeof GRANT_MINUTES)[number]
export const PASSCODE_MIN = 4
export const PASSCODE_MAX = 32

export type AuthorizeResult =
  | { ok: true; minutes: GrantMinutes; until: number }
  | { ok: false; reason: 'unset' | 'bad' | 'locked' | 'invalid'; retryMs?: number }
export type SetupResult = { ok: true } | { ok: false; reason: 'exists' | 'invalid' | 'write' }
export interface SpendStatus { configured: boolean; grantUntil: number | null; lockedMs: number }

interface Stored { v: 1; salt: string; hash: string }
const hashOf = (code: string, salt: string): string => crypto.scryptSync(code, salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex')
const validCode = (c: unknown): c is string => typeof c === 'string' && c.length >= PASSCODE_MIN && c.length <= PASSCODE_MAX

export function createSpendAuth(deps: { file: string; now?: () => number }) {
  // 单调时钟：系统时间被往回调不会延长授权窗口 / 锁定（performance.now 不受系统时钟影响）
  const now = deps.now ?? (() => performance.timeOrigin + performance.now())
  let grantUntil = 0
  let fails = 0
  let lockedUntil = 0

  const read = (): Stored | null => {
    try {
      const j = JSON.parse(fs.readFileSync(deps.file, 'utf8')) as Partial<Stored>
      return j.v === 1 && typeof j.salt === 'string' && typeof j.hash === 'string' ? (j as Stored) : null
    } catch { return null }
  }
  const lockedMs = (): number => Math.max(0, lockedUntil - now())
  /** 口令对不对（含防爆破计数）。**authorize 与 verify 共用**：两条路在同一份计数与锁定上 */
  const check = (code: unknown): { ok: true } | { ok: false; reason: 'unset' | 'bad' | 'locked' | 'invalid'; retryMs?: number } => {
    if (typeof code !== 'string') return { ok: false, reason: 'invalid' }
    const s = read()
    if (!s) return { ok: false, reason: 'unset' }
    if (lockedMs() > 0) return { ok: false, reason: 'locked', retryMs: lockedMs() }
    const got = hashOf(code, s.salt)
    if (got.length === s.hash.length && crypto.timingSafeEqual(Buffer.from(got, 'hex'), Buffer.from(s.hash, 'hex'))) { fails = 0; return { ok: true } }
    fails++
    if (fails >= 5) { lockedUntil = now() + Math.min(15 * 60_000, 60_000 * 2 ** (fails - 5)) }
    return { ok: false, reason: 'bad', ...(lockedMs() > 0 ? { retryMs: lockedMs() } : {}) }
  }

  return {
    status(): SpendStatus { return { configured: read() !== null, grantUntil: grantUntil > now() ? grantUntil : null, lockedMs: lockedMs() } },
    /** 首次使用设口令。已有口令时拒绝（改口令要走「先验旧口令」的另一条路，这里不提供，避免 AI 或网页偷偷重置） */
    setup(code: unknown): SetupResult {
      if (!validCode(code)) return { ok: false, reason: 'invalid' }
      if (read()) return { ok: false, reason: 'exists' }
      const salt = crypto.randomBytes(16).toString('hex')
      try {
        fs.mkdirSync(path.dirname(deps.file), { recursive: true })
        fs.writeFileSync(deps.file, JSON.stringify({ v: 1, salt, hash: hashOf(code, salt) } satisfies Stored), { mode: 0o600 })
      } catch { return { ok: false, reason: 'write' } }
      return { ok: true }
    },
    /** 校验口令并开窗口。minutes 只认 GRANT_MINUTES 里的值 */
    authorize(code: unknown, minutes: unknown): AuthorizeResult {
      const m = GRANT_MINUTES.find((x) => x === minutes)
      if (!m) return { ok: false, reason: 'invalid' }
      const r = check(code)
      if (!r.ok) return r
      grantUntil = now() + m * 60_000
      return { ok: true, minutes: m, until: grantUntil }
    },
    /** **只验口令，不开窗口**（2026-11-12，手机上的插件面板）。
     *  面板里用户亲手点的那一下只该授权**这一块面板**（pluginHost 自己记一段短授权），
     *  不能顺手把 AI 的授权窗口也打开 —— 用户授的是「这个按钮」，不是「模型接下来花钱」。
     *  错误计数与锁定和 authorize **共用同一份**（在这里暴力试和在确认卡上试是同一件事）。 */
    verify(code: unknown): { ok: true } | { ok: false; reason: 'unset' | 'bad' | 'locked' | 'invalid'; retryMs?: number } {
      const r = check(code)
      return r.ok ? { ok: true } : r
    },
    /** 改口令：必须先验旧口令（和 authorize 共用错误计数 / 锁定，防止在这里暴力试）；成功后撤销现有授权窗口，要用新口令重新授权 */
    change(oldCode: unknown, newCode: unknown): AuthorizeResult | { ok: true } {
      if (typeof oldCode !== 'string' || !validCode(newCode)) return { ok: false, reason: 'invalid' }
      const s = read()
      if (!s) return { ok: false, reason: 'unset' }
      if (lockedMs() > 0) return { ok: false, reason: 'locked', retryMs: lockedMs() }
      const got = hashOf(oldCode, s.salt)
      if (!(got.length === s.hash.length && crypto.timingSafeEqual(Buffer.from(got, 'hex'), Buffer.from(s.hash, 'hex')))) {
        fails++
        if (fails >= 5) { lockedUntil = now() + Math.min(15 * 60_000, 60_000 * 2 ** (fails - 5)) }
        return { ok: false, reason: 'bad', ...(lockedMs() > 0 ? { retryMs: lockedMs() } : {}) }
      }
      const salt = crypto.randomBytes(16).toString('hex')
      try { fs.writeFileSync(deps.file, JSON.stringify({ v: 1, salt, hash: hashOf(newCode, salt) } satisfies Stored), { mode: 0o600 }) } catch { return { ok: false, reason: 'invalid' } }
      fails = 0; grantUntil = 0
      return { ok: true }
    },
    /** 重置（忘记口令）：删文件并撤销授权。**调用方必须先过主进程的原生确认框**（spendAuthIpc.ts）——这里不问，因为这是纯状态模块 */
    reset(): void { try { fs.rmSync(deps.file, { force: true }) } catch { /* 删不掉也要撤授权 */ } grantUntil = 0; fails = 0; lockedUntil = 0 },
    /** 付费闸门问：现在有没有有效授权 */
    active(): boolean { return grantUntil > now() },
    revoke(): void { grantUntil = 0 }
  }
}
export type SpendAuth = ReturnType<typeof createSpendAuth>
