// 隧道的线路协议。**纯函数** —— 这层决定两件要命的事：
// 服务器会不会变成开放代理，以及别人能不能冒名顶替你的隧道。
// 两件都必须能单测，所以这里不碰 net / fs。
//
// ── 长什么样 ────────────────────────────────────────────────────
//
//   手机 ──CONNECT──▸ 隧道服务器 ◂──出站长连接── 电脑
//                          │
//                     把两头接成一根管子，**里面跑的是手机到电脑的 TLS**
//
// 服务器只搬字节：那条 TLS 在手机上加密、在电脑上解密，
// 两头都不是它。它没有钥匙，不是承诺不看，是看不懂。
//
// ── 为什么手机侧用 HTTP CONNECT ─────────────────────────────────
// 因为 iOS 的 URLSession 和 Android 的 OkHttp **原生就支持「走代理」**，
// 而且支持在代理之上做自定义信任评估。用 CONNECT 等于白拿了
// 「在一条管道里跑 TLS 并钉证书」这件事，一行原生代码都不用写。
// 自己发明一套协议的话，这块就得在两个平台上各实现一遍。
//
// ── 为什么电脑侧是「控制连接 + 按需数据连接」，不做多路复用 ──────
// 复用要自己实现分帧和流控，而流控正是最容易写错、错了还表现成
// 「偶尔卡住」的那类代码。每条流一条独立 TCP 的话，
// **背压是内核给的**，我们一行都不用写。
// 代价是每条流多一次握手 —— 手机端有 keep-alive，一个会话就那么一两次。
//
// ── 线路格式 ────────────────────────────────────────────────────
//
//   电脑 → 服务器（控制）  EAS-TUNNEL/1 agent <tunnelId> <agentProof>
//   电脑 → 服务器（数据）  EAS-TUNNEL/1 data <tunnelId> <streamId>
//   服务器 → 电脑          EAS-TUNNEL/1 ok        /  EAS-TUNNEL/1 error <原因>
//   服务器 → 电脑（控制上） open <streamId>
//   电脑 → 服务器（控制上） ping
//
//   ── 2026-10-04 留的订阅口子（可选，向后兼容）──
//   服务器 → 电脑（控制上） caps ent        「我接受权益令牌」。只有配置了校验的服务器才会发
//   电脑 → 服务器（控制上） ent <令牌>      **只在听到 caps ent 且手里有令牌时才发** ——
//                                           线上老服务器对控制连接上除 ping 以外的行一律掐线，
//                                           所以电脑绝不能主动先发
//   服务器 → 电脑（控制上） EAS-TUNNEL/1 error <代码> [给人看的话]   然后断开；代码见 ENT_DENY_CODES
//
//   ── 2026-10-21 推送（可选，向后兼容；App 关着也收提醒）──
//   服务器 → 电脑（控制上） caps push       「我能替你转 Apple 推送」。只有配了推送密钥的服务器才发
//   电脑 → 服务器（控制上） push <编号> <环境> <令牌> <合并键> <钥匙编号> <密文>
//                                           **只在听到 caps push 之后才发**（理由同 ent：老服务器会掐线）。
//                                           密文是电脑用这台手机的钥匙加密的，服务器手里没有那把钥匙
//   服务器 → 电脑（控制上） pushed <编号> <状态码> <原因>      状态码就是 Apple 回的（200 / 410 …），
//                                           服务器自己挡下的也借用 HTTP 码：429 = 这台电脑 / 这个令牌推太多（电脑不重试）；
//                                           503 = Apple 连不上 / 超时 / 服务器这一刻忙（HubBusy）（电脑退避再试，不计额度）
//
// 一行一条，`\n` 结尾。行长有上限 —— 不设的话一条不换行的连接就能吃穿内存。

/** 一行最多多长。最长的一行是 agent 握手：协议名 + 32 字符门牌号 + 43 字符证明，
 *  128 已经很宽松。**必须有上限**：没有的话对方不发换行就能让我们一直缓冲。 */
export const MAX_LINE = 128

/** 门牌号：sha256 的前 16 字节转十六进制。**长度和字符集都写死** ——
 *  它会被当成 DNS 名字的一段用，也会被拿去查表，宽松一点就是注入面。 */
export const TUNNEL_ID_RE = /^[0-9a-f]{32}$/

/** 手机连的主机名后缀。CONNECT 的目标必须是 `<tunnelId>.eas-term.local`。 */
export const TUNNEL_HOST_SUFFIX = '.eas-term.local'

export type Line = { ok: true; line: string; rest: Buffer } | { ok: false; reason: 'need-more' | 'too-long' }

/** 从缓冲里切一行出来。收不全就说 need-more，让调用方继续读。
 *  max 默认 MAX_LINE；只有「权益令牌」那一行放宽到 MAX_ENT_LINE，其它行一律不放宽。 */
export function takeLine(buf: Buffer, max: number = MAX_LINE): Line {
  const i = buf.indexOf(0x0a) // \n
  if (i < 0) {
    // **还没收到换行**：要么真的没收全，要么对方根本不打算发换行。
    // 靠长度区分这两种情况 —— 超了就是后者，直接掐
    return buf.length > max ? { ok: false, reason: 'too-long' } : { ok: false, reason: 'need-more' }
  }
  if (i > max) return { ok: false, reason: 'too-long' }
  // 容忍 \r\n：手机那边可能是任何 HTTP 客户端
  const end = i > 0 && buf[i - 1] === 0x0d ? i - 1 : i
  // **必须按 UTF-8 解。** 协议行本身都是 ASCII（十六进制 id、base64url），
  // latin1 看起来也没问题 —— 但 `EAS-TUNNEL/1 error <原因>` 里的原因是
  // **给人看的中文**，latin1 会把它解成一串乱码，然后原样显示在界面上。
  // 2026-08-30 写客户端测试时当场撞到：期望「服务器满了」，
  // 拿到 'æ\x9C\x8Då\x8A¡å\x99¨æ»¡äº\x86'。
  //
  // 换成 utf8 没有副作用：rest 是 Buffer 的切片，偏移按字节算，
  // 跟怎么解码这个字符串无关。
  return { ok: true, line: buf.subarray(0, end).toString('utf8'), rest: buf.subarray(i + 1) }
}

export type Hello =
  | { kind: 'agent'; tunnelId: string; proof: string }
  | { kind: 'data'; tunnelId: string; streamId: string }
  | { kind: 'bad'; reason: string }

/** 解析电脑发来的握手行。**只认这两种，其它一律 bad** —— 白名单不是黑名单。 */
export function parseHello(line: string): Hello {
  const p = line.split(' ')
  if (p[0] !== 'EAS-TUNNEL/1') return { kind: 'bad', reason: '不是这个协议' }
  if (p[1] === 'agent') {
    if (!TUNNEL_ID_RE.test(p[2] ?? '')) return { kind: 'bad', reason: '门牌号格式不对' }
    // 证明是 base64url，长度固定 —— 松了就等于给暴力猜留门
    if (!/^[A-Za-z0-9_-]{43}$/.test(p[3] ?? '')) return { kind: 'bad', reason: '缺少或格式不对的凭证' }
    return { kind: 'agent', tunnelId: p[2], proof: p[3] }
  }
  if (p[1] === 'data') {
    if (!TUNNEL_ID_RE.test(p[2] ?? '')) return { kind: 'bad', reason: '门牌号格式不对' }
    if (!/^[0-9a-f]{32}$/.test(p[3] ?? '')) return { kind: 'bad', reason: '流水号格式不对' }
    return { kind: 'data', tunnelId: p[2], streamId: p[3] }
  }
  return { kind: 'bad', reason: '不认识的角色' }
}

export type Connect =
  | { ok: true; tunnelId: string; rest: Buffer }
  | { ok: false; reason: 'need-more' | 'bad-request' | 'not-a-tunnel' }

/**
 * 解析手机发来的 HTTP CONNECT。
 *
 * **目标必须是 `<32位十六进制>.eas-term.local:443`，别的一律拒。**
 * 这一条就是「这台服务器不是开放代理」的全部实现 —— 放宽成
 * 「任意 host:port」的话，它立刻变成一台谁都能白嫖的匿名跳板，
 * 而滥用的后果（IP 被拉黑、被追责）落在运营方身上。
 */
export function parseConnect(buf: Buffer): Connect {
  // 请求头以空行结束。**先找完整的头再解析** —— 半个头解析出来的东西不能信
  // **取先出现的那个终止符，不是优先 CRLF。** 混着换行的请求里
  // `\n\n` 可能出现在 `\r\n\r\n` 之前 —— 那时候头其实已经结束了，
  // 挑后面那个会把正文的头几个字节当成头吞掉
  const crlf = buf.indexOf('\r\n\r\n')
  const lf = buf.indexOf('\n\n')
  const ends = [crlf >= 0 ? crlf + 4 : -1, lf >= 0 ? lf + 2 : -1].filter((v) => v >= 0)
  const hdrEnd = ends.length ? Math.min(...ends) : -1
  if (hdrEnd < 0) {
    // 头也有上限：8KB 还没收到空行就是不正常的东西
    return buf.length > 8192 ? { ok: false, reason: 'bad-request' } : { ok: false, reason: 'need-more' }
  }
  const first = buf.subarray(0, hdrEnd).toString('latin1').split(/\r?\n/)[0]
  const m = /^CONNECT ([^ ]+) HTTP\/1\.[01]$/.exec(first)
  if (!m) return { ok: false, reason: 'bad-request' }

  const target = m[1]
  // 端口只认 443。允许任意端口等于允许拿它扫内网
  if (!target.endsWith(':443')) return { ok: false, reason: 'not-a-tunnel' }
  const host = target.slice(0, -4)
  if (!host.endsWith(TUNNEL_HOST_SUFFIX)) return { ok: false, reason: 'not-a-tunnel' }
  const id = host.slice(0, -TUNNEL_HOST_SUFFIX.length)
  if (!TUNNEL_ID_RE.test(id)) return { ok: false, reason: 'not-a-tunnel' }

  return { ok: true, tunnelId: id, rest: buf.subarray(hdrEnd) }
}

/** 手机应该连的主机名 */
export const tunnelHost = (tunnelId: string): string => `${tunnelId}${TUNNEL_HOST_SUFFIX}`


// ── 订阅口子（2026-10-04）：权益令牌与拒绝代码 ────────────────────────────
// 现在不收费，所以这一整块**线上还没有人用**。留它是为了以后接订阅时不用改线路协议。

/** 权益令牌那一行最长多长。握手行 128 够用，但令牌（签名过的短期凭证）动辄几百字节。
 *  **只放宽 `ent` 这一行**，别的行一律 MAX_LINE。上限仍然要有：不设的话不发换行就能吃内存 */
export const MAX_ENT_LINE = 2048

/** 令牌的字符集：base64url 加 `.`（JWT 那种三段式）。**白名单**，不是黑名单 */
export const ENT_TOKEN_RE = /^[A-Za-z0-9_.-]{1,1900}$/

import { isEntDenyCode, type EntDenyCode } from '../shared/tunnelEntitlement.ts'
// 拒绝代码清单在 src/shared/tunnelEntitlement.ts（界面也要用，不能只放在这）
export { ENT_DENY_CODES, type EntDenyCode } from '../shared/tunnelEntitlement.ts'

/** 解析电脑在控制连接上发来的 `ent <令牌>`。格式不对 → null（调用方掐线，同「别的一律掐」的纪律） */
export function parseEnt(line: string): string | null {
  if (!line.startsWith('ent ')) return null
  const token = line.slice(4)
  return ENT_TOKEN_RE.test(token) ? token : null
}

/** 解析服务器发来的拒绝行 `EAS-TUNNEL/1 error <代码> [话]`。不是已知代码 → null（按普通错误原话显示） */
export function parseDeny(line: string): { code: EntDenyCode; text: string } | null {
  const m = /^EAS-TUNNEL\/1 error (\S+)(?: (.*))?$/.exec(line)
  if (!m) return null
  return isEntDenyCode(m[1]) ? { code: m[1], text: m[2] ?? '' } : null
}


// ── 推送（2026-10-21）：电脑请服务器转一条 Apple 推送 ─────────────────────────
// 服务器在这件事上能看到的只有：哪台电脑、发给哪个推送令牌、什么时候、多大。
// **内容是密文**（电脑用这台手机专用的钥匙加密，钥匙只经手机 ↔ 电脑的端到端通道交换过）；
// 连「这是卡片还是完成」都不在线上 —— 通知扩展解开之后自己挂按钮。

/** push 那一行最长多长：协议字段约 300 字节 + 密文上限 PUSH_CIPHER_MAX。**只放宽这一行** */
export const MAX_PUSH_LINE = 3400
/** 密文（base64）最长多长。Apple 每条载荷上限 4 KB，外面还要包一层 JSON（约 200 字节）；
 *  base64 前约 2.2 KB —— 电脑那边把明文截到 2 KB 以内 */
export const PUSH_CIPHER_MAX = 3000

export type PushEnv = 'dev' | 'prod'
export interface PushReq {
  /** 电脑自己编的请求编号，回执原样带回 */
  id: string
  /** dev = Apple 沙盒网关（开发构建），prod = 正式网关（TestFlight / App Store） */
  env: PushEnv
  /** 推送令牌（十六进制）。Apple 说别写死长度，今天是 64 位 */
  token: string
  /** 同一件事合成一条（apns-collapse-id）；'-' = 不合并。电脑给的是哈希，不是会话 id */
  collapse: string
  /** 手机用哪把钥匙解（电脑生成的随机编号，不含任何身份信息） */
  keyId: string
  /** AES-256-GCM 密文：nonce(12) | 密文 | tag(16)，标准 base64 */
  cipher: string
}

const PUSH_ID_RE = /^[0-9a-z]{1,12}$/
const PUSH_TOKEN_RE = /^[0-9a-f]{64,200}$/
const PUSH_COLLAPSE_RE = /^(?:-|[0-9a-f]{8,32})$/
const PUSH_KEY_ID_RE = /^[0-9a-f]{16}$/
const PUSH_CIPHER_RE = /^[A-Za-z0-9+/]+={0,2}$/

/** 解析电脑发来的 `push …`。**每个字段都是白名单**，不对 → null（调用方掐线，同「别的一律掐」） */
export function parsePush(line: string): PushReq | null {
  const p = line.split(' ')
  if (p.length !== 7 || p[0] !== 'push') return null
  const [, id, env, token, collapse, keyId, cipher] = p
  if (!PUSH_ID_RE.test(id) || (env !== 'dev' && env !== 'prod')) return null
  if (!PUSH_TOKEN_RE.test(token) || !PUSH_COLLAPSE_RE.test(collapse) || !PUSH_KEY_ID_RE.test(keyId)) return null
  if (cipher.length > PUSH_CIPHER_MAX || cipher.length < 40 || !PUSH_CIPHER_RE.test(cipher)) return null
  return { id, env, token, collapse, keyId, cipher }
}

/** 电脑那边拼 push 行（同一套白名单，拼不出合法行就返回 null —— 别把坏行发出去被掐线） */
export function formatPush(r: PushReq): string | null {
  const line = `push ${r.id} ${r.env} ${r.token} ${r.collapse} ${r.keyId} ${r.cipher}`
  return parsePush(line) ? line : null
}

export interface PushResult {
  id: string
  /** Apple 回的 HTTP 状态码；服务器自己挡下的：429 按电脑 / 按令牌限速 / 503 连不上 Apple 或服务器忙 */
  status: number
  /** Apple 的 reason（如 Unregistered、BadDeviceToken），或服务器自己的（HubRateLimit / HubBusy / Unavailable / Timeout） */
  reason: string
}

/** 原因只留字母，最多 40 个 —— 回执里不该带出任何别的东西 */
const cleanReason = (s: string): string => s.replace(/[^A-Za-z]/g, '').slice(0, 40) || 'None'

export function formatPushed(r: PushResult): string {
  return `pushed ${r.id} ${Math.max(0, Math.min(999, Math.trunc(r.status)))} ${cleanReason(r.reason)}`
}

export function parsePushed(line: string): PushResult | null {
  const m = /^pushed ([0-9a-z]{1,12}) (\d{1,3}) ([A-Za-z]{1,40})$/.exec(line)
  return m ? { id: m[1], status: Number(m[2]), reason: m[3] } : null
}

/** 这个回执说明令牌已经作废（手机删了 App / 换了令牌 / 令牌不属于这个 App）：电脑应把这条登记删掉 */
export const pushTokenDead = (r: Pick<PushResult, 'status' | 'reason'>): boolean =>
  r.status === 410 || (r.status === 400 && (r.reason === 'BadDeviceToken' || r.reason === 'DeviceTokenNotForTopic'))
