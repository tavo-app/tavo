// 参与者端的隧道客户端：外层 TLS → CONNECT → 内层 TLS(SPKI 指纹钉死) → 复用同一条连接发 HTTP/1.1。
// 生产里 Node 这一侧原来没有这个客户端（手机用 EasNet / 浏览器）；协议见 docs/handoff/…事实核对2 Q1。
import http from 'node:http'
import net from 'node:net'
import tls from 'node:tls'

import { pinOf } from '../phone/identity.ts'

export type PeerErrorCode = 'hub-unreachable' | 'host-offline' | 'pin-mismatch' | 'timeout' | 'closed'
export class PeerError extends Error {
  code: PeerErrorCode
  constructor(code: PeerErrorCode, msg?: string) {
    super(msg ?? code)
    this.name = 'PeerError'
    this.code = code
  }
}
export interface PeerClientOptions {
  hubHost: string
  hubPort: number
  tunnelId: string
  pin: string
  /** 只给测试 / 验收：hub 是自签证书 */
  insecureHub?: boolean
  ca?: string
  /** 连接空闲多久后主动关（默认 4 分钟，小于 hub 的 5 分钟无字节关断） */
  idleMs?: number
}
export interface PeerResponse {
  status: number
  body: string
}

const CONNECT_TIMEOUT_MS = 10_000
/** 单个响应体默认上限 1 MiB */
const MAX_RESPONSE_BYTES = 1024 * 1024
/** 调用方多带的头里不认的几样（小写）：以代码自己设的为准（host 定隧道、长度 / 类型按正文算、令牌按 token、连接复用归 PinnedAgent） */
const OWN_HEADERS = new Set(['host', 'content-length', 'authorization', 'content-type', 'connection', 'transfer-encoding'])

/** 建一条已通过指纹校验的内层 TLS socket。握手期任何失败都销毁两层 socket 并抛对应 PeerError。 */
function openSecure(o: PeerClientOptions): Promise<{ inner: tls.TLSSocket; outer: tls.TLSSocket }> {
  return new Promise((resolve, reject) => {
    let settled = false
    const outer = tls.connect({
      host: o.hubHost,
      port: o.hubPort,
      // IP 地址不能当 SNI（Node 会报弃用警告）
      ...(net.isIP(o.hubHost) ? {} : { servername: o.hubHost }),
      ...(o.insecureHub ? { rejectUnauthorized: false } : o.ca ? { ca: o.ca } : {})
    })
    let inner: tls.TLSSocket | null = null
    const timer = setTimeout(() => fail(new PeerError('hub-unreachable', 'connect timeout')), CONNECT_TIMEOUT_MS)
    const onSockError = (): void => fail(new PeerError('hub-unreachable'))
    const onSockClose = (): void => fail(new PeerError('hub-unreachable', 'closed during handshake'))
    const cleanup = (): void => {
      clearTimeout(timer)
      outer.off('error', onSockError)
      outer.off('close', onSockClose)
      inner?.off('error', onSockError)
      inner?.off('close', onSockClose)
    }
    function fail(e: PeerError): void {
      if (settled) return
      settled = true
      cleanup()
      // 销毁后仍可能补发 error：留一个空处理器，别变成 unhandled
      outer.on('error', () => {})
      inner?.on('error', () => {})
      inner?.destroy()
      outer.destroy()
      reject(e)
    }
    outer.on('error', onSockError)
    outer.on('close', onSockClose)
    outer.once('secureConnect', () => {
      outer.write(`CONNECT ${o.tunnelId}.eas-term.local:443 HTTP/1.1\r\nHost: ${o.tunnelId}.eas-term.local:443\r\n\r\n`)
      let buf = Buffer.alloc(0)
      const onData = (d: Buffer): void => {
        buf = Buffer.concat([buf, d])
        const end = buf.indexOf('\r\n\r\n')
        if (end < 0) {
          if (buf.length > 4096) fail(new PeerError('hub-unreachable'))
          return
        }
        outer.off('data', onData)
        const status = Number(buf.subarray(0, end).toString('latin1').split(' ')[1])
        if (status === 502 || status === 504) return fail(new PeerError('host-offline'))
        if (status !== 200) return fail(new PeerError('hub-unreachable', `hub ${status}`))
        const rest = buf.subarray(end + 4)
        if (rest.length) outer.unshift(rest)
        inner = tls.connect({ socket: outer, servername: `${o.tunnelId}.eas-term.local`, rejectUnauthorized: false })
        inner.on('error', onSockError)
        inner.on('close', onSockClose)
        inner.once('secureConnect', () => {
          const cert = inner?.getPeerX509Certificate()
          // **发任何请求之前**先比指纹；不对就销毁，不泄露 token / proof
          if (!cert || pinOf(cert.publicKey) !== o.pin) return fail(new PeerError('pin-mismatch'))
          if (settled) return
          settled = true
          cleanup()
          resolve({ inner: inner as tls.TLSSocket, outer })
        })
      }
      outer.on('data', onData)
    })
  })
}

/** 只会把预先校验过的那一条 socket 交给 http：不允许自己另开连接 */
class PinnedAgent extends http.Agent {
  private handed = false
  private readonly sock: tls.TLSSocket
  constructor(sock: tls.TLSSocket) {
    super({ keepAlive: true, maxSockets: 1 })
    this.sock = sock
  }
  createConnection(): net.Socket {
    if (this.handed) throw new PeerError('closed')
    this.handed = true
    return this.sock
  }
}

/** 一次请求的选项。`headers` = 多带的请求头（令牌、长度、类型以客户端自己算的为准，多带的盖不掉）；
 *  产品里没有用到它，是验收脚本扮演「报了自己在哪些网络上的手机」时用的（X-Eas-Net，见 phone/netHint.ts） */
export interface PeerRequestOptions {
  body?: string
  token?: string
  timeoutMs?: number
  maxBytes?: number
  headers?: Record<string, string>
}

export function createPeerClient(o: PeerClientOptions): {
  request(method: string, path: string, opts?: PeerRequestOptions): Promise<PeerResponse>
  close(): void
  connectionsOpened(): number
} {
  let sock: tls.TLSSocket | null = null
  let agent: PinnedAgent | null = null
  let opened = 0
  let closed = false
  let tail: Promise<unknown> = Promise.resolve()
  let idleTimer: NodeJS.Timeout | null = null

  /** 丢掉当前连接（下一次请求会重建） */
  const drop = (): void => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = null
    const s = sock
    const a = agent
    sock = null
    agent = null
    s?.destroy()
    a?.destroy()
  }

  async function ensure(): Promise<{ ag: PinnedAgent; reused: boolean }> {
    if (closed) throw new PeerError('closed')
    if (sock && !sock.destroyed && agent) return { ag: agent, reused: true }
    drop()
    const { inner: s, outer } = await openSecure(o)
    if (closed) {
      s.destroy()
      outer.destroy()
      throw new PeerError('closed')
    }
    opened++
    // 握手后的 socket 错误 / 对端关闭：只重置状态，绝不抛出
    s.on('error', () => {})
    outer.on('error', () => {})
    outer.once('close', () => s.destroy())
    s.once('close', () => {
      if (sock === s) {
        if (idleTimer) clearTimeout(idleTimer)
        idleTimer = null
        agent?.destroy()
        sock = null
        agent = null
      }
    })
    sock = s
    agent = new PinnedAgent(s)
    return { ag: agent, reused: false }
  }

  function once(method: string, path: string, opts: PeerRequestOptions, canRetry = true): Promise<PeerResponse> {
    return ensure().then(
      ({ ag, reused }) =>
        new Promise<PeerResponse>((resolve, reject) => {
          if (idleTimer) clearTimeout(idleTimer)
          idleTimer = null
          const body = opts.body ?? ''
          let gotResponse = false
          let done = false // 超时 / 已出结果后，error 回调不得再重试或重复 reject
          const req = http.request(
            {
              agent: ag,
              method,
              path,
              host: `${o.tunnelId}.eas-term.local`,
              headers: {
                // 多带的头放最前、键一律转小写；由代码自己定的几样（OWN_HEADERS）一律丢掉，不许调用方带——
                // 以前只靠后面覆盖，host 能盖掉 `${tunnelId}.eas-term.local`，没带令牌 / 正文时 authorization / content-type 也能塞进去（发版前修复 T2 / S6）
                ...Object.fromEntries(
                  Object.entries(opts.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v] as const).filter(([k]) => !OWN_HEADERS.has(k))
                ),
                'content-length': Buffer.byteLength(body),
                ...(body ? { 'content-type': 'application/json' } : {}),
                ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {})
              }
            },
            (res) => {
              gotResponse = true
              const chunks: Buffer[] = []
              let got = 0
              const cap = opts.maxBytes ?? MAX_RESPONSE_BYTES
              res.on('data', (c: Buffer) => {
                if (done) return
                got += c.length
                // 响应体超上限：对端可能是恶意的，直接断开不再收
                if (got > cap) {
                  done = true
                  drop()
                  reject(new PeerError('closed', 'response too large'))
                  return
                }
                chunks.push(c)
              })
              res.on('error', () => {})
              res.on('end', () => {
                // 对端要关（Connection: close，如服务端 maxRequestsPerSocket 到顶）：下一次请求必须重建
                if (/\bclose\b/i.test(String(res.headers.connection ?? '')) || !sock || sock.destroyed) drop()
                else {
                  idleTimer = setTimeout(drop, o.idleMs ?? 240_000)
                  idleTimer.unref()
                }
                done = true
                resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })
              })
              // 响应中途连接断了：res 会 aborted/close 而不触发 end
              res.on('close', () => {
                if (!res.complete) {
                  done = true
                  drop()
                  reject(new PeerError('closed'))
                }
              })
            }
          )
          req.setTimeout(opts.timeoutMs ?? 15_000, () => {
            done = true
            reject(new PeerError('timeout')) // 先标记再 drop，免得被 socket hang up 抢成 closed / 触发重试
            drop()
          })
          req.on('error', () => {
            drop()
            if (done) return
            done = true
            // 仅 GET：复用的旧连接在还没收到任何响应字节前就断了（对端已关）→ 在新连接上重试一次。
            // 非 GET（join/start、join/claim 的 POST 不幂等，claim 会消耗握手）一律不重发，抛 closed 交调用方重来。
            if (reused && canRetry && !gotResponse && method === 'GET') return resolve(once(method, path, opts, false))
            reject(new PeerError('closed'))
          })
          req.end(body)
        })
    )
  }

  return {
    /** 请求排队串行执行：同一条连接上不并发（hub 一请求一流，无多路复用） */
    request(method, path, opts = {}) {
      const run = tail.then(() => once(method, path, opts))
      tail = run.catch(() => undefined)
      return run
    },
    close(): void {
      closed = true
      drop()
    },
    connectionsOpened: (): number => opened
  }
}
