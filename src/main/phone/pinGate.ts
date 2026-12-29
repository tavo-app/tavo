// 「手机连接码」的存储与在线防爆破。纯逻辑（文件路径、时钟、随机数由调用方给），node --test 直接跑。
//
// 存什么：只存 SPAKE2+ 的验证记录（盐、w0、L = w1·P），**不存码本身，也不存 w1**。
// 防爆破的要点（别改成「只数最后确认失败的」）：SPAKE2+ 里电脑先发 confirmV，
// 一个不知道码的手机每发起一次 start，就能拿它离线验证一个猜测 —— 所以**每一次 start 就是一次猜测**，
// 不管后面有没有走到 finish；只有 finish 成功才清零。
// 锁定：连续 5 次猜测后锁 60 秒，之后每多一次锁定时间翻倍，上限 15 分钟（稳态每 15 分钟一次、一天约 96 次）。
// **落盘**：重启不清零（手机侧攻击者不能让电脑重启，但不落盘的计数在升级 / 崩溃重启后会白送一轮机会）。
// 与密钥柜六位码、付费授权口令各用各的计数，别人乱猜这个码不会把你自己锁在别处之外。
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { SCRYPT_PARAMS, deriveWs, verifierFromW, type Verifier } from './spake2plus.ts'

export const PIN_LENGTH = 6
/** 手机端和电脑端约定的身份串（RFC 9383 要求非空，防 unknown key-share） */
export const ID_PROVER = 'eas-phone'
export const ID_VERIFIER = 'eas-computer'

const FREE_TRIES = 5
const BASE_LOCK_MS = 60_000
const MAX_LOCK_MS = 15 * 60_000
/** 猜测计数写不进磁盘时让手机等多久再试（不放行，见 attempt） */
const WRITE_FAIL_RETRY_MS = 60_000

export interface PinRecord {
  v: 1
  /** base64 */
  salt: string
  w0: string
  L: string
  scrypt: { N: number; r: number; p: number }
  createdAt: number
}
interface Stored { record: PinRecord | null; fails: number; lockedUntil: number }

export type SetResult = { ok: true } | { ok: false; reason: 'invalid' | 'write' }
/** store：猜测计数写不进磁盘，这次不放行（见 attempt） */
export type AttemptResult = { ok: true; record: PinRecord; verifier: Verifier } | { ok: false; reason: 'unset' | 'locked' | 'store'; retryMs?: number }
export interface PinStatus { configured: boolean; lockedMs: number }

const b64 = (b: Uint8Array): string => Buffer.from(b).toString('base64')
const unb64 = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s, 'base64'))
const validPin = (p: unknown): p is string => typeof p === 'string' && new RegExp(`^\\d{${PIN_LENGTH}}$`).test(p)

/** 第 n 次猜测之后要锁多久（n 从 1 起；前 FREE_TRIES-1 次不锁） */
export function lockMsAfter(fails: number): number {
  if (fails < FREE_TRIES) return 0
  return Math.min(BASE_LOCK_MS * 2 ** (fails - FREE_TRIES), MAX_LOCK_MS)
}

export function createPinGate(deps: { file: string; now?: () => number; randomBytes?: (n: number) => Uint8Array }) {
  const now = deps.now ?? Date.now
  const rnd = deps.randomBytes ?? ((n: number): Uint8Array => crypto.randomBytes(n))

  const read = (): Stored => {
    try {
      const j = JSON.parse(fs.readFileSync(deps.file, 'utf8')) as Partial<Stored>
      const r = j.record
      const okRecord = r && r.v === 1 && typeof r.salt === 'string' && typeof r.w0 === 'string' && typeof r.L === 'string'
      return { record: okRecord ? (r as PinRecord) : null, fails: Number.isInteger(j.fails) && (j.fails as number) >= 0 ? (j.fails as number) : 0, lockedUntil: typeof j.lockedUntil === 'number' ? j.lockedUntil : 0 }
    } catch {
      return { record: null, fails: 0, lockedUntil: 0 }
    }
  }
  const write = (s: Stored): boolean => {
    try {
      fs.mkdirSync(path.dirname(deps.file), { recursive: true })
      const tmp = deps.file + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 })
      fs.renameSync(tmp, deps.file)
      return true
    } catch {
      return false
    }
  }

  return {
    status(): PinStatus {
      const s = read()
      return { configured: s.record !== null, lockedMs: Math.max(0, s.lockedUntil - now()) }
    },
    /** 设置 / 修改。同时清零猜测计数（用户在电脑前自己改的，不是攻击） */
    set(pin: unknown): SetResult {
      if (!validPin(pin)) return { ok: false, reason: 'invalid' }
      const salt = rnd(16)
      const { w0, w1 } = deriveWs(pin, ID_PROVER, ID_VERIFIER, salt)
      const v = verifierFromW(w0, w1)
      const record: PinRecord = { v: 1, salt: b64(salt), w0: b64(v.w0), L: b64(v.L), scrypt: { ...SCRYPT_PARAMS }, createdAt: now() }
      return write({ record, fails: 0, lockedUntil: 0 }) ? { ok: true } : { ok: false, reason: 'write' }
    },
    clear(): void {
      try { fs.rmSync(deps.file, { force: true }) } catch { /* 没有就算了 */ }
    },
    /** 盐和 scrypt 参数：公开信息（SPAKE2+ 里盐本来就是公开的），手机要先拿到它才能派生 w0、算 shareP。**不计猜测** */
    publicParams(): { salt: string; scrypt: { N: number; r: number; p: number } } | null {
      const r = read().record
      return r ? { salt: r.salt, scrypt: r.scrypt } : null
    },
    /** 每次 start 前调用：锁着就拒（不计数）；没锁就**先计一次猜测并落盘**，再把验证记录交出去 */
    attempt(): AttemptResult {
      const s = read()
      if (!s.record) return { ok: false, reason: 'unset' }
      const t = now()
      if (s.lockedUntil > t) return { ok: false, reason: 'locked', retryMs: s.lockedUntil - t }
      const fails = s.fails + 1
      const lock = lockMsAfter(fails)
      // 计数没落盘就不交出验证记录（发版前审查 2026-10-19）：写不进去（磁盘满 / 权限不对）时照样放行，计数和锁定就都不生效，
      // 只剩内存限流。单独回 store（不冒充 locked：留痕要说清是电脑这边写不进去，不是手机输错太多）；手机端按「稍后再试」处理，等磁盘恢复自然又能用
      if (!write({ record: s.record, fails, lockedUntil: lock ? t + lock : 0 })) return { ok: false, reason: 'store', retryMs: WRITE_FAIL_RETRY_MS }
      return { ok: true, record: s.record, verifier: { w0: unb64(s.record.w0), L: unb64(s.record.L) } }
    },
    /** finish 通过之后清零 */
    success(): void {
      const s = read()
      if (!s.record) return
      write({ record: s.record, fails: 0, lockedUntil: 0 })
    }
  }
}
export type PinGate = ReturnType<typeof createPinGate>
