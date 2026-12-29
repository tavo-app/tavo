// 刷新令牌落盘前的封装：值 + sha256 校验和一起加密，解出来先校验。
// 算法与 src/main/secrets/secrets.ts 的 seal/open 相同（那边有实测：macOS safeStorage 是无认证的 AES-CBC，
// 坏 1 bit 有 62.9% 概率静默解出错误内容）。**不改 secrets.ts**（它在 03 护栏名单里），这里另写一份可注入的。
// 纯模块：加解密函数由调用方传入（生产是 safeStorage，测试是假的），node --test 直接跑
import crypto from 'node:crypto'

export interface Cipher {
  encrypt(plain: string): Buffer
  decrypt(cipher: Buffer): string
}

export type OpenResult = { ok: true; value: string } | { ok: false; reason: 'undecryptable' | 'tampered' }

const sum = (v: string): string => crypto.createHash('sha256').update(v, 'utf8').digest('hex')

export function seal(c: Cipher, value: string): string {
  return c.encrypt(JSON.stringify({ v: value, c: sum(value) })).toString('base64')
}

export function open(c: Cipher, sealed: string): OpenResult {
  let plain: string
  try {
    plain = c.decrypt(Buffer.from(sealed, 'base64'))
  } catch {
    return { ok: false, reason: 'undecryptable' }   // 换了机器 / 钥匙串桶变了
  }
  try {
    const o = JSON.parse(plain) as { v?: unknown; c?: unknown }
    if (typeof o.v !== 'string' || typeof o.c !== 'string' || o.c.length !== 64) return { ok: false, reason: 'tampered' }
    if (!crypto.timingSafeEqual(Buffer.from(sum(o.v)), Buffer.from(o.c))) return { ok: false, reason: 'tampered' }
    return { ok: true, value: o.v }
  } catch {
    return { ok: false, reason: 'tampered' }
  }
}
