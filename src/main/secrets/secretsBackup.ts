
import crypto from 'node:crypto'
import { argon2idAsync } from '@noble/hashes/argon2.js'

// ── 文件格式 ───────────────────────────────────────────────────────
// 头（40 字节，全部当 AAD）：
//   magic 'EASV'(4) · 版本(1) · 标志(1, bit0 = 带密钥码) · t(1) · p(1) · m(KiB, u32 BE) · 盐(16) · nonce(12)
// 体：AES-256-GCM 密文（明文 = u32 BE 长度 + JSON + 零填充到 4 KiB 的整数倍）+ 16 字节认证标签
const MAGIC = Buffer.from('EASV')
const VERSION = 1
const HEADER_LEN = 4 + 1 + 1 + 1 + 1 + 4 + 16 + 12
const TAG_LEN = 16
const PAD = 4096

/** 默认参数（OWASP 推荐档之上）。导出时用；导入时只认「不低于下限」的文件。 */
export const KDF_DEFAULT = { m: 131072, t: 3, p: 1 } as const
/** 下限：低于它的文件拒收（防被人换成弱参数的文件；也防「降级」后更容易暴力破解）。上限防恶意文件把主进程内存吃光。 */
export const KDF_LIMITS = { mMin: 65536, mMax: 524288, tMin: 2, tMax: 10, pMin: 1, pMax: 4 } as const

export interface BackupVar {
  varName: string
  value: string
  /** 文件型（SSH 私钥 / .p8 / .pem）：值是文件文本，这里记原文件名 */
  file?: { name: string }
}
export interface BackupItem {
  name: string
  /** 备注 = 写给 agent 看的「什么场景用哪组」（secret_check 不带参数时就返回它）。必须随备份走，新电脑上的 agent 才知道什么时候用什么 */
  note?: string
  autoInject: boolean
  createdAt: number
  vars: BackupVar[]
}
export interface BackupPayload {
  v: 1
  exportedAt: number
  from: { app: string; platform: string }
  items: BackupItem[]
}

export type DecodeError = 'format' | 'version' | 'params' | 'needSecretKey' | 'unexpectedSecretKey' | 'wrong' | 'content'
export class BackupError extends Error {
  readonly code: DecodeError
  constructor(code: DecodeError, message?: string) {
    super(message ?? code)
    this.code = code
  }
}

export interface KdfParams { m: number; t: number; p: number }

/** 测试专用：允许绕过下限，让单测不用每次跑 0.8 秒。**产品代码路径绝不传。** */
export interface TestOnly { unsafeKdf?: KdfParams }

// ── 口令 / 密钥码 ──────────────────────────────────────────────────
// Crockford base32：没有 I L O U，抄写不容易看错
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

function randomBase32(chars: number): string {
  let out = ''
  // 32 个字符正好 5 位，没有取模偏差
  const bytes = crypto.randomBytes(chars)
  for (let i = 0; i < chars; i++) out += B32[bytes[i] & 31]
  return out
}
const groups = (s: string, n: number): string => s.match(new RegExp(`.{1,${n}}`, 'g'))?.join('-') ?? s

/** 应用生成的口令：20 个 base32 字符 = 100 位熵，写成 5 组 4 个。没有词表依赖，抄写 / 粘贴都方便。 */
export function generatePassphrase(): string {
  return groups(randomBase32(20), 4)
}

/** 自定口令的最低要求。**拦的是「人想得出来的规律」**，不是估算熵（估算熵对人类口令几乎没用）。 */
const COMMON = ['password', 'passw0rd', 'qwerty', 'asdfgh', 'zxcvbn', 'letmein', 'iloveyou', 'welcome', 'admin', 'abc123', '123456', '654321', '111111', '000000', 'monkey', 'dragon', 'secret', 'easterm', 'vault', 'miyao', 'mima', '密码', '密钥']
export type PassphraseCheck = { ok: true } | { ok: false; reason: 'short' | 'weak' }
export function checkPassphrase(p: string): PassphraseCheck {
  const s = p.normalize('NFKC')
  if ([...s].length < 14) return { ok: false, reason: 'short' }
  const distinct = new Set([...s.toLowerCase()]).size
  if (distinct < 7) return { ok: false, reason: 'weak' }
  const flat = s.toLowerCase().replace(/[^a-z0-9一-鿿]/g, '')
  if (/^\d+$/.test(flat)) return { ok: false, reason: 'weak' } // 全数字
  if (COMMON.some((w) => flat.includes(w))) return { ok: false, reason: 'weak' }
  // 一个短单元重复（abcabcabc…）、或连续递增 / 递减的键盘行
  for (let u = 1; u <= 4; u++) {
    if (flat.length >= u * 3 && flat === flat.slice(0, u).repeat(Math.ceil(flat.length / u)).slice(0, flat.length)) return { ok: false, reason: 'weak' }
  }
  return { ok: true }
}

/** 密钥码：16 字节随机数。显示成 `ESK1-` + 26 位 base32 + 2 位校验，分组便于抄写；输错一位能当场发现。 */
export function generateSecretKey(): { bytes: Buffer; display: string } {
  const bytes = crypto.randomBytes(16)
  return { bytes, display: formatSecretKey(bytes) }
}
function b32Encode(buf: Buffer): string {
  let bits = 0, acc = 0, out = ''
  for (const b of buf) {
    acc = (acc << 8) | b; bits += 8
    while (bits >= 5) { out += B32[(acc >>> (bits - 5)) & 31]; bits -= 5 }
  }
  if (bits > 0) out += B32[(acc << (5 - bits)) & 31]
  return out
}
const checkChars = (bytes: Buffer): string => b32Encode(crypto.createHash('sha256').update('eas-secret-key').update(bytes).digest().subarray(0, 2)).slice(0, 2)
export function formatSecretKey(bytes: Buffer): string {
  return 'ESK1-' + groups(b32Encode(bytes) + checkChars(bytes), 4)
}
/** 解析用户抄回来的密钥码；格式或校验不对返回 null（**不区分是哪种错**，也不提示哪一位错了）。 */
export function parseSecretKey(text: string): Buffer | null {
  const s = text.normalize('NFKC').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  if (!s.startsWith('ESK1')) return null
  const body = s.slice(4)
  if (body.length !== 26 + 2 || [...body].some((c) => !B32.includes(c))) return null
  const bytes = Buffer.alloc(16)
  let bits = 0, acc = 0, idx = 0
  for (const c of body.slice(0, 26)) {
    acc = (acc << 5) | B32.indexOf(c); bits += 5
    if (bits >= 8) { bytes[idx++] = (acc >>> (bits - 8)) & 255; bits -= 8 }
    if (idx >= 16) break
  }
  return checkChars(bytes) === body.slice(26) ? bytes : null
}

// ── 派生密钥 ───────────────────────────────────────────────────────
async function deriveKey(passphrase: string, salt: Buffer, kdf: KdfParams, secretKey?: Buffer): Promise<Buffer> {
  // NFKC：同一个口令在不同输入法 / 平台下写出的 Unicode 形式可能不同，不规范化会「明明输对了却解不开」
  const pw = Buffer.from(passphrase.normalize('NFKC'), 'utf8')
  const ikm = await argon2idAsync(pw, salt, { m: kdf.m, t: kdf.t, p: kdf.p, dkLen: 32, asyncTick: 10 })
  // 无论有没有密钥码都过一遍 HKDF，格式只有一种；密钥码当 HKDF 的盐混进去
  return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(ikm), secretKey ?? Buffer.alloc(0), 'eas-vault-backup/v1', 32))
}

function checkKdf(k: KdfParams): boolean {
  const L = KDF_LIMITS
  return Number.isInteger(k.m) && Number.isInteger(k.t) && Number.isInteger(k.p) &&
    k.m >= L.mMin && k.m <= L.mMax && k.t >= L.tMin && k.t <= L.tMax && k.p >= L.pMin && k.p <= L.pMax
}

// ── 编码 / 解码 ────────────────────────────────────────────────────
function pad(json: Buffer): Buffer {
  const total = 4 + json.length
  const size = Math.ceil(total / PAD) * PAD
  const out = Buffer.alloc(size)
  out.writeUInt32BE(json.length, 0)
  json.copy(out, 4)
  return out
}

export async function encodeBackup(
  payload: BackupPayload,
  passphrase: string,
  opts: { secretKey?: Buffer } & TestOnly = {}
): Promise<Buffer> {
  const kdf = opts.unsafeKdf ?? KDF_DEFAULT
  if (!opts.unsafeKdf && !checkKdf(kdf)) throw new BackupError('params')
  const salt = crypto.randomBytes(16)
  const nonce = crypto.randomBytes(12)
  const header = Buffer.alloc(HEADER_LEN)
  MAGIC.copy(header, 0)
  header[4] = VERSION
  header[5] = opts.secretKey ? 1 : 0
  header[6] = kdf.t
  header[7] = kdf.p
  header.writeUInt32BE(kdf.m, 8)
  salt.copy(header, 12)
  nonce.copy(header, 28)
  const key = await deriveKey(passphrase, salt, kdf, opts.secretKey)
  const c = crypto.createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_LEN })
  c.setAAD(header)
  const body = Buffer.concat([c.update(pad(Buffer.from(JSON.stringify(payload), 'utf8'))), c.final()])
  const tag = c.getAuthTag()
  key.fill(0)
  return Buffer.concat([header, body, tag])
}

/** 只读头部：导入前先看「要不要密钥码」，不用先问用户口令。格式不对抛 BackupError。 */
export function peekBackup(file: Buffer): { needsSecretKey: boolean; kdf: KdfParams } {
  if (file.length < HEADER_LEN + TAG_LEN + PAD || !file.subarray(0, 4).equals(MAGIC)) throw new BackupError('format')
  if (file[4] !== VERSION) throw new BackupError('version')
  const kdf = { t: file[6], p: file[7], m: file.readUInt32BE(8) }
  return { needsSecretKey: (file[5] & 1) === 1, kdf }
}

export async function decodeBackup(
  file: Buffer,
  passphrase: string,
  opts: { secretKey?: Buffer } & TestOnly = {}
): Promise<BackupPayload> {
  const head = peekBackup(file)
  if (!opts.unsafeKdf && !checkKdf(head.kdf)) throw new BackupError('params')
  if (head.needsSecretKey && !opts.secretKey) throw new BackupError('needSecretKey')
  if (!head.needsSecretKey && opts.secretKey) throw new BackupError('unexpectedSecretKey')
  const header = file.subarray(0, HEADER_LEN)
  const salt = file.subarray(12, 28)
  const nonce = file.subarray(28, 40)
  const tag = file.subarray(file.length - TAG_LEN)
  const body = file.subarray(HEADER_LEN, file.length - TAG_LEN)
  let key: Buffer
  try {
    key = await deriveKey(passphrase, Buffer.from(salt), head.kdf, opts.secretKey)
  } catch {
    // 头里的参数被改成 KDF 根本不接受的值（比如 t=0）：库会抛一个普通 Error，统一成「参数不合法」，别把库的原始报错甩给调用方
    throw new BackupError('params')
  }
  let plain: Buffer
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_LEN })
    d.setAAD(header)
    d.setAuthTag(tag)
    plain = Buffer.concat([d.update(body), d.final()])
  } catch {
    // 口令错、密钥码错、文件被改 —— GCM 分不出来，**也不该分出来**（分得出来就成了口令猜测的提示）
    throw new BackupError('wrong')
  } finally {
    key.fill(0)
  }
  return parsePayload(plain)
}

// ── 内容校验 ───────────────────────────────────────────────────────
const MAX_ITEMS = 500, MAX_VARS = 100, MAX_VALUE = 256 * 1024, MAX_TEXT = 4096
const VAR_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

function parsePayload(plain: Buffer): BackupPayload {
  try {
    const len = plain.readUInt32BE(0)
    if (len > plain.length - 4) throw new Error('len')
    const o = JSON.parse(plain.subarray(4, 4 + len).toString('utf8')) as Partial<BackupPayload>
    if (o.v !== 1 || !Array.isArray(o.items) || o.items.length > MAX_ITEMS) throw new Error('shape')
    const items: BackupItem[] = o.items.map((x) => {
      const it = x as Partial<BackupItem>
      if (typeof it.name !== 'string' || !it.name.trim() || it.name.length > MAX_TEXT) throw new Error('name')
      if (!Array.isArray(it.vars) || !it.vars.length || it.vars.length > MAX_VARS) throw new Error('vars')
      const vars = it.vars.map((v) => {
        const bv = v as Partial<BackupVar>
        if (typeof bv.varName !== 'string' || !VAR_RE.test(bv.varName) || typeof bv.value !== 'string' || bv.value.length > MAX_VALUE) throw new Error('var')
        const file = bv.file && typeof bv.file.name === 'string' && bv.file.name.length <= 255 ? { name: bv.file.name } : undefined
        return { varName: bv.varName, value: bv.value, ...(file ? { file } : {}) }
      })
      return {
        name: it.name.trim(),
        note: typeof it.note === 'string' && it.note.trim() ? it.note.slice(0, MAX_TEXT) : undefined,
        autoInject: it.autoInject === true,
        createdAt: typeof it.createdAt === 'number' ? it.createdAt : Date.now(),
        vars
      }
    })
    return {
      v: 1,
      exportedAt: typeof o.exportedAt === 'number' ? o.exportedAt : 0,
      from: { app: String(o.from?.app ?? ''), platform: String(o.from?.platform ?? '') },
      items
    }
  } catch {
    throw new BackupError('content')
  }
}
