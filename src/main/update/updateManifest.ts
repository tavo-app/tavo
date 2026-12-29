// 更新清单（latest.json）的签名校验与资产选择。**零 electron**，node --test 直接测。
//
// 为什么要有它（2026-10-11 商业化审计，一期阻断项）：
// 以前 latest.json 与安装包同源明文信任 —— 官网服务器或域名被攻破，改一行 url 就能让全体用户
// 装到别人的包；url 还能是任意 host / http；文件名取地址末段解码后拼路径，下完直接 openPath。
// 现在的约束（缺一不可，改任何一条先读 docs/architecture/03b 同名护栏）：
//   1. latest.json 的**原始字节**必须有 Ed25519 签名（旁边的 latest.json.sig，base64），公钥内置在应用里。
//      验签对象是原始字节而不是「解析后再规范化」—— 省掉规范化 JSON 的一整类坑。
//   2. 下载地址必须是 https 且 host 等于更新站点自己的 host（相对路径视为站内）。
//   3. 安装包文件名只认 [A-Za-z0-9._-]+ 且扩展名 dmg / zip / exe；不合格整条资产作废。
//   4. 清单里必须带该资产的 sha256，下完先核对再允许打开；核对不过就删文件。
//   5. minSupported / blocked：旧版本被判为「不再受支持」时给更新提示打上 required 标记。
//   6. 可选的 CDN 镜像（清单里的 `cdn.<平台键>`，2026-10-12）：只认 https + host 在 TRUSTED_MIRROR_HOSTS 里 +
//      文件名与主地址完全相同；sha256 沿用主地址那一条（清单已签名）。镜像不合格只是丢掉镜像，不影响主地址。
//      旧客户端不认识 `cdn` 字段，照旧走主地址 —— 所以主地址永远要保留。
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/** 内置公钥：Ed25519 裸公钥 32 字节的 base64。私钥只在发布者本机密钥库（见 scripts/update-sign.mjs）。 */
export const UPDATE_PUBLIC_KEY_B64 = 'Iv35obAkF/Sgjvh6g3W1MgHpCq3hhMG88vrrI/hmsvg=' // 主钥，指纹 34e20a4dfd9845c4，2026-10-11 生成

/** 受信公钥清单：**主钥 + 备用钥**，签名对其中任意一把验过即可。
 *  为什么要两把：私钥是单点——丢了就再也发不出让旧客户端接受的更新；泄露了又没法撤销。
 *  备用钥的私钥离线保管、平时不用；一旦主钥丢失 / 泄露，用备用钥签一个「公钥清单里去掉主钥」的新版本，
 *  用户就能平滑切走，不必人人重新手动下载安装。**这一条必须在第一次发带验签的版本之前定下来**：
 *  发出去之后再加备用钥，旧客户端里根本没有它，等于没加。
 *  备用钥：指纹 dbda1939fde5ed0b，2026-10-11 生成（私钥 ~/keys-vault/eas-update-signing-backup.env，发版前应移到离线介质）。 */
export const UPDATE_PUBLIC_KEYS_B64: readonly string[] = [
  UPDATE_PUBLIC_KEY_B64,
  '4gHijPnmJ/oz/SFXoD106aXyNEy127yRsr7o1kbKA8g='
]

/** Ed25519 的 SPKI DER 前缀：拼上 32 字节裸公钥就是 Node 认的 SPKI */
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

export function publicKeyFromRaw(rawB64: string): crypto.KeyObject {
  const raw = Buffer.from(rawB64, 'base64')
  if (raw.length !== 32) throw new Error('更新公钥长度不对')
  return crypto.createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: 'der', type: 'spki' })
}

/** 验 latest.json 原始字节的签名：公钥可以是一把，也可以是一份清单（任意一把验过即通过）。
 *  任何异常（公钥坏、签名不是 base64、长度不对）一律当作验签失败，坏掉的那把不影响清单里其余的。 */
export function verifyManifestSignature(body: Buffer, sigB64: string, pub: string | readonly string[]): boolean {
  const sig = Buffer.from(sigB64.trim(), 'base64')
  if (sig.length !== 64) return false
  for (const k of typeof pub === 'string' ? [pub] : pub) {
    try {
      if (crypto.verify(null, body, publicKeyFromRaw(k), sig)) return true
    } catch {
      /* 这一把坏了，试下一把 */
    }
  }
  return false
}

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.(dmg|zip|exe)$/i
const SHA_RE = /^[0-9a-f]{64}$/i

/** 从下载地址取出安全的安装包文件名；不合格返回 null。只看路径最后一段，且不做 decodeURIComponent
 *  （解码正是旧版路径穿越的入口：`..%2F..%2Fx` 解开后是 `../../x`）。含 `%` 一律拒绝。 */
export function safeInstallerName(url: string): string | null {
  let last: string
  try {
    last = new URL(url).pathname.split('/').pop() ?? ''
  } catch {
    return null
  }
  if (last.includes('%')) return null
  return NAME_RE.test(last) ? last : null
}

/** 受信的下载镜像域名（阿里云 CDN，源站是私有 OSS 桶 eas-term-dl，见 docs/architecture/03b）。
 *  写死在应用里：清单被篡改也指不到别的域名；要加域名必须发新版客户端。 */
export const TRUSTED_MIRROR_HOSTS: readonly string[] = ['eas-dl.biily.top']

export interface UpdateAsset {
  url: string
  name: string
  sha256: string
  /** CDN 镜像地址（已校验）；没有或不合格时缺省 */
  mirrorUrl?: string
}

/** 挑本机该下的那个包，并做全部校验。任何一条不满足返回 null（= 这个平台「暂时没有出包」）。 */
export function pickAsset(
  j: Record<string, unknown>,
  platform: string,
  arch: string,
  siteOrigin: string,
  opts: { allowLoopbackHttp?: boolean; mirrorHosts?: readonly string[] } = {}
): UpdateAsset | null {
  const get = (k: string): string | null => (typeof j[k] === 'string' ? (j[k] as string) : null)
  const key =
    platform === 'darwin'
      ? get(arch === 'arm64' ? 'mac_arm64' : 'mac_x64')
        ? arch === 'arm64' ? 'mac_arm64' : 'mac_x64'
        : 'mac'
      : platform === 'win32'
        ? 'win'
        : null
  if (!key) return null
  const rel = get(key)
  if (!rel) return null
  let abs: URL
  try {
    abs = new URL(rel, siteOrigin)
  } catch {
    return null
  }
  const site = new URL(siteOrigin)
  // 只认 https 且与更新站点同 host；http、别的域名、带凭据的地址都不要。
  // 例外：未打包的验收实例允许 http 回环地址（本机假更新服务），正式包永远不走这条。
  const loopbackOk = !!opts.allowLoopbackHttp && abs.protocol === 'http:' && site.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(abs.hostname)
  if ((abs.protocol !== 'https:' && !loopbackOk) || abs.host !== site.host || abs.username || abs.password) return null
  const name = safeInstallerName(abs.href)
  if (!name) return null
  const shas = j.sha256
  const sha = shas && typeof shas === 'object' ? (shas as Record<string, unknown>)[key] : undefined
  if (typeof sha !== 'string' || !SHA_RE.test(sha)) return null
  const asset: UpdateAsset = { url: abs.href, name, sha256: sha.toLowerCase() }
  const mirror = pickMirror(j, key, name, opts)
  if (mirror) asset.mirrorUrl = mirror
  return asset
}

function pickMirror(
  j: Record<string, unknown>,
  key: string,
  name: string,
  opts: { allowLoopbackHttp?: boolean; mirrorHosts?: readonly string[] }
): string | null {
  const cdn = j.cdn
  const raw = cdn && typeof cdn === 'object' ? (cdn as Record<string, unknown>)[key] : undefined
  if (typeof raw !== 'string') return null
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  const hosts = opts.mirrorHosts ?? TRUSTED_MIRROR_HOSTS
  const loopbackOk = !!opts.allowLoopbackHttp && u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname) && hosts.includes(u.host)
  if ((u.protocol !== 'https:' && !loopbackOk) || !hosts.includes(u.host) || u.username || u.password) return null
  if (safeInstallerName(u.href) !== name) return null
  return u.href
}

/** 纯数字三段式比较。remote > local 才是新版本 */
export function isNewerVersion(remote: string, local: string): boolean {
  const p = (v: string): number[] => v.split('.').map((n) => parseInt(n, 10) || 0)
  const a = p(remote)
  const b = p(local)
  for (let i = 0; i < 3; i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    if (x !== y) return x > y
  }
  return false
}

export type UpdateRequirement = { required: false } | { required: true; reason: 'below-min' | 'blocked' }

/** 当前版本是否已被清单判为「不再受支持」：低于 minSupported，或在 blocked 名单里 */
export function updateRequirement(local: string, j: Record<string, unknown>): UpdateRequirement {
  const blocked = Array.isArray(j.blocked) ? (j.blocked as unknown[]).filter((x): x is string => typeof x === 'string') : []
  if (blocked.includes(local)) return { required: true, reason: 'blocked' }
  const min = typeof j.minSupported === 'string' ? j.minSupported : null
  if (min && isNewerVersion(min, local)) return { required: true, reason: 'below-min' }
  return { required: false }
}

/** 流式算文件 sha256（安装包 200MB+，不整个读进内存） */
export function sha256OfFile(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256')
    const s = fs.createReadStream(file)
    s.on('data', (c) => h.update(c))
    s.on('error', reject)
    s.on('end', () => resolve(h.digest('hex')))
  })
}

/** 下载完成后的核对：不符就删文件并抛错。返回 true 才允许打开。 */
export async function verifyDownloadedAsset(file: string, expectedSha256: string): Promise<void> {
  const got = await sha256OfFile(file)
  if (got !== expectedSha256.toLowerCase()) {
    fs.rmSync(file, { force: true })
    throw new Error('sha256-mismatch')
  }
}

/** 下载目标：下载目录 + 已校验的文件名（不是 url 末段解码结果） */
export function installerDest(downloadsDir: string, name: string): string {
  const dest = path.join(downloadsDir, name)
  // 双保险：拼出来的路径必须还在下载目录里
  if (path.dirname(dest) !== path.resolve(downloadsDir) && path.dirname(path.resolve(dest)) !== path.resolve(downloadsDir)) {
    throw new Error('installer path escapes downloads dir')
  }
  return dest
}

/** 作废原因（清单可选字段 blockedReason，2026-10-22）：每份只收字符串、截到 200 字；界面当纯文本显示 */
export function pickReason(m: unknown): { zh?: string; en?: string } | undefined {
  if (!m || typeof m !== 'object') return undefined
  const o = m as Record<string, unknown>
  const one = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? [...v.trim()].slice(0, 200).join('') : undefined)
  const zh = one(o.zh), en = one(o.en)
  return zh || en ? { ...(zh ? { zh } : {}), ...(en ? { en } : {}) } : undefined
}

export type RevokeVerdict = { revoked: false } | { revoked: true; reason: 'below-min' | 'blocked'; latest: string | null; message?: { zh?: string; en?: string } }

/** 本机版本是否被清单作废（版本作废与强制更新，2026-10-22）。与「有没有新版本」解耦：同版本被作废也要判出来。
 *  只看签过名的清单（调用方负责验签）；字段坏了当没作废 —— 绝不因为清单写错把人挡住 */
export function revokeVerdict(local: string, manifest: Record<string, unknown>): RevokeVerdict {
  const req = updateRequirement(local, manifest)
  if (!req.required) return { revoked: false }
  const message = pickReason(manifest.blockedReason)
  return { revoked: true, reason: req.reason, latest: typeof manifest.version === 'string' ? manifest.version : null, ...(message ? { message } : {}) }
}
