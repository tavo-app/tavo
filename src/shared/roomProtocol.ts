// 房间协议的纯函数部分（邀请编解码、加入证明）。主进程与渲染层共用，不依赖 electron / node 以外的东西。
import crypto from 'node:crypto'

export const MAX_PEERS = 3
export const INVITE_TTL_MS = 24 * 3600_000
export const MAX_BAD_PROOFS = 5

export interface Invite {
  tunnelId: string
  pin: string
  secret: string
}

export const TUNNEL_ID = /^[0-9a-f]{32}$/
export const PIN = /^[A-Za-z0-9_-]{43}$/
const SECRET = /^[A-Za-z0-9_-]{22,64}$/

export const inviteUrl = (i: Invite): string =>
  `eas-room://join?t=${i.tunnelId}&p=${i.pin}&s=${i.secret}`

export function parseInvite(u: string): Invite | null {
  if (typeof u !== 'string' || u.length > 300 || !u.startsWith('eas-room://join?')) return null
  const q = new URLSearchParams(u.slice('eas-room://join?'.length))
  const t = q.get('t') ?? '', p = q.get('p') ?? '', s = q.get('s') ?? ''
  if (!TUNNEL_ID.test(t) || !PIN.test(p) || !SECRET.test(s)) return null
  return { tunnelId: t, pin: p, secret: s }
}

/** HMAC-SHA256(secret, "eas-room-join/1" + 各字段按「长度:内容」拼接)。
 *  用长度前缀而不是分隔符：字段里含 `|` 也拼不出同一条消息 */
export function joinProof(secret: string, tunnelId: string, pin: string, cn: string, hn: string, name: string): string {
  const msg = ['eas-room-join/1', tunnelId, pin, cn, hn, name].map((f) => `${Buffer.byteLength(f)}:${f}`).join('|')
  return crypto.createHmac('sha256', secret).update(msg).digest('hex')
}

export function proofEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

/** 邀请 id：由 secret 派生（sha256 十六进制前 16 位）。邀请链接里没有单独的 id 字段，
 *  房主发邀请时必须用 addInvite(room, inviteIdOf(secret), secret, …)，参与者据此填 start/claim 的 inviteId。
 *  不可由 id 反推 secret。 */
export const inviteIdOf = (secret: string): string => crypto.createHash('sha256').update(secret).digest('hex').slice(0, 16)

export const NAME_MAX = 24

// 控制符 + 零宽 / 双向 / 格式字符（按码点判断，源码里不放字面字符）
const isCtl = (c: number): boolean =>
  c <= 0x1f || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029 ||
  (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x206f) ||
  c === 0xfeff || c === 0x00ad || c === 0x061c || c === 0x180e || (c >= 0xfff9 && c <= 0xfffb) || (c >= 0xe0000 && c <= 0xe007f)

/** 名字共用的控制 / 零宽 / 双向字符清洗；不截断、不 trim。 */
export const stripNameControls = (v: string): string => Array.from(v).filter((c) => !isCtl(c.codePointAt(0) as number)).join('')

/** 去控制字符后截到 24 个字符再 trim；空 / 非字符串返回 null。
 *  房主在验证明之前就用它清洗名字，参与者必须对同一个清洗结果算证明 */
export function cleanName(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = Array.from(stripNameControls(v)).slice(0, NAME_MAX).join('').trim()
  return s.length >= 1 ? s : null
}
