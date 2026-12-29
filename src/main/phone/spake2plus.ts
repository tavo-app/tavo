// SPAKE2+（RFC 9383）P256-SHA256-HKDF-SHA256-HMAC-SHA256 的最小实现：只做手机连接码配对用得到的部分。
// 只用审计过的原语（@noble/curves 的 P-256 点运算、@noble/hashes 的 SHA-256 / HKDF / HMAC、Node 自带的 scrypt），
// 协议本身按 RFC 3.2–3.4 逐条写，并以 RFC 附录 C 的官方测试向量作合格线（spake2plus.test.ts）。
// 纯逻辑，不碰 fs / 网络 / electron。
import crypto from 'node:crypto'
import { p256 } from '@noble/curves/nist.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'

const Pt = p256.Point
const G = Pt.BASE
const ORDER: bigint = Pt.Fn.ORDER

/** RFC 9383 第 4 节 P-256 的 M、N（压缩点） */
const M = Pt.fromHex('02886e2f97ace46e55ba9dd7242579f2993b64e16ef3dcab95afd497333d8fa12f')
const N = Pt.fromHex('03d8bbd6c639c62937b04d997f38c3770719c629d7014d49a24b4f98baa1292b49')

/** RFC 3.2 建议的 scrypt 缺省参数（无应用自定义时）：N=32768, r=8, p=1；P-256 的输出不少于 80 字节 */
export const SCRYPT_PARAMS = { N: 32768, r: 8, p: 1 } as const
const PBKDF_BYTES = 80

const te = new TextEncoder()
const u8 = (s: string | Uint8Array): Uint8Array => (typeof s === 'string' ? te.encode(s) : s)
const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex')
const unhex = (h: string): Uint8Array => Uint8Array.from(Buffer.from(h, 'hex'))

/** len(S)：8 字节小端长度（RFC 第 2 节） */
function lenPrefix(b: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + b.length)
  new DataView(out.buffer).setBigUint64(0, BigInt(b.length), true)
  out.set(b, 8)
  return out
}
const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}
const scalarBytes = (n: bigint): Uint8Array => unhex(n.toString(16).padStart(64, '0'))
const bytesToBig = (b: Uint8Array): bigint => BigInt('0x' + (hex(b) || '0'))
const mod = (n: bigint): bigint => ((n % ORDER) + ORDER) % ORDER

/** 随机标量 [1, ORDER-1] */
export function randomScalar(): bigint {
  for (;;) {
    const n = bytesToBig(crypto.randomBytes(48)) % ORDER // 多取 128 位再取模，偏差可忽略
    if (n !== 0n) return n
  }
}

/** 解一个对方给的点：必须在曲线上、不是无穷远点（P-256 余因子为 1，在曲线上即在素数阶子群里）。不合格抛错 */
export function decodePoint(bytes: Uint8Array): InstanceType<typeof Pt> {
  if (bytes.length !== 65 || bytes[0] !== 0x04) throw new Error('bad-point')
  const p = Pt.fromHex(hex(bytes))
  p.assertValidity()
  if (p.is0()) throw new Error('bad-point')
  return p
}
const enc = (p: InstanceType<typeof Pt>): Uint8Array => p.toBytes(false)

export interface Verifier { w0: Uint8Array; L: Uint8Array }

/** RFC 3.2：由六位码派生 w0、w1（手机端用）；电脑端只留 w0 和 L = w1·P，不留码本身。
 *  PBKDF 输入 = len(pw)||pw||len(idProver)||idProver||len(idVerifier)||idVerifier */
export function deriveWs(pin: string, idProver: string, idVerifier: string, salt: Uint8Array): { w0: Uint8Array; w1: Uint8Array } {
  const input = concat(lenPrefix(u8(pin)), lenPrefix(u8(idProver)), lenPrefix(u8(idVerifier)))
  const out = crypto.scryptSync(input, salt, PBKDF_BYTES, { ...SCRYPT_PARAMS, maxmem: 128 * 1024 * 1024 })
  const w0s = new Uint8Array(out.subarray(0, 40))
  const w1s = new Uint8Array(out.subarray(40, 80))
  return { w0: scalarBytes(mod(bytesToBig(w0s))), w1: scalarBytes(mod(bytesToBig(w1s))) }
}
export function verifierFromW(w0: Uint8Array, w1: Uint8Array): Verifier {
  return { w0, L: enc(G.multiply(bytesToBig(w1))) }
}

/** Prover（手机）第一步：shareP = x·P + w0·M */
export function proverShare(w0: Uint8Array, x: bigint = randomScalar()): { x: bigint; shareP: Uint8Array } {
  const X = G.multiply(x).add(M.multiply(bytesToBig(w0)))
  return { x, shareP: enc(X) }
}

export interface Ids { context: Uint8Array; idProver: Uint8Array; idVerifier: Uint8Array }
export interface Keys { Kmain: Uint8Array; KconfirmP: Uint8Array; KconfirmV: Uint8Array; Kshared: Uint8Array }

/** RFC 3.3 的 TT 与 3.4 的密钥派生 */
export function deriveKeys(ids: Ids, shareP: Uint8Array, shareV: Uint8Array, Z: Uint8Array, V: Uint8Array, w0: Uint8Array): Keys {
  const TT = concat(
    lenPrefix(ids.context), lenPrefix(ids.idProver), lenPrefix(ids.idVerifier),
    lenPrefix(enc(M)), lenPrefix(enc(N)),
    lenPrefix(shareP), lenPrefix(shareV), lenPrefix(Z), lenPrefix(V), lenPrefix(w0)
  )
  const Kmain = sha256(TT)
  const confirm = hkdf(sha256, Kmain, undefined, u8('ConfirmationKeys'), 64)
  const Kshared = hkdf(sha256, Kmain, undefined, u8('SharedKey'), 32)
  return { Kmain, KconfirmP: confirm.subarray(0, 32), KconfirmV: confirm.subarray(32, 64), Kshared }
}

/** Verifier（电脑）响应：校验 shareP，算 shareV、Z、V 与密钥。shareP 不合格抛 'bad-point' */
export function verifierRespond(
  ids: Ids,
  verifier: Verifier,
  shareP: Uint8Array,
  y: bigint = randomScalar()
): { shareV: Uint8Array; keys: Keys; confirmV: Uint8Array; expectConfirmP: Uint8Array } {
  const X = decodePoint(shareP)
  const w0 = bytesToBig(verifier.w0)
  const L = decodePoint(verifier.L)
  const Y = G.multiply(y).add(N.multiply(w0))
  const base = X.subtract(M.multiply(w0))
  const Z = base.multiply(y)
  const V = L.multiply(y)
  const shareV = enc(Y)
  const keys = deriveKeys(ids, shareP, shareV, enc(Z), enc(V), verifier.w0)
  return {
    shareV,
    keys,
    confirmV: hmac(sha256, keys.KconfirmV, shareP),
    expectConfirmP: hmac(sha256, keys.KconfirmP, shareV)
  }
}

/** Prover（手机）收到 shareV 之后：算密钥并校验电脑的 confirmV，通过才返回自己的 confirmP */
export function proverFinish(
  ids: Ids,
  w0: Uint8Array,
  w1: Uint8Array,
  x: bigint,
  shareP: Uint8Array,
  shareV: Uint8Array,
  confirmV: Uint8Array
): { ok: true; keys: Keys; confirmP: Uint8Array } | { ok: false } {
  const Y = decodePoint(shareV)
  const base = Y.subtract(N.multiply(bytesToBig(w0)))
  const Z = base.multiply(x)
  const V = base.multiply(bytesToBig(w1))
  const keys = deriveKeys(ids, shareP, shareV, enc(Z), enc(V), w0)
  const expect = hmac(sha256, keys.KconfirmV, shareP)
  if (!safeEqual(expect, confirmV)) return { ok: false }
  return { ok: true, keys, confirmP: hmac(sha256, keys.KconfirmP, shareV) }
}

export function safeEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

export const __test = { M, N, enc, hex, unhex, scalarBytes, bytesToBig }
