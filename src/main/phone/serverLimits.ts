// 手机服务三个 HTTP(S) 口的统一限额（2026-10-11 商业化一期，发版前修复）。零 electron，node --test 直接测。
//
// 实测 Electron 42 内置的 Node 24 默认值：headersTimeout 60s、requestTimeout 300s、keepAliveTimeout 5s、
// **maxConnections 不限**、TLS 握手超时 120s。所以 slowloris 不是「没防」，而是「防得太松」：
// 一个同网段的连接可以占 60s 发不完请求头、占 5 分钟发不完 1MB 的请求体、占 2 分钟握不完手，而连接数没有上限。
// 手机 App 的请求都很小（读：几 KB 的 JSON；写：请求体 ≤ 1MB，见 server.ts 的 MAX_BODY），
// 所以收紧到下面这些值不会误伤正常使用。响应的流式传输不受 requestTimeout 影响（它只管「收齐请求」）。
import type http from 'node:http'
import type https from 'node:https'

export interface ServerLimits {
  /** 多久扫一遍「超时连接」。**Node 默认 30 秒**——headersTimeout / requestTimeout 都靠这个定时器执行，
   *  不改它的话，设 10 秒的 headersTimeout 实际要拖到最多 40 秒才断（单测里实测过：设 400ms 4 秒都没断）。
   *  只能在 createServer 的选项里给（见 serverOptions），建好之后改不了。 */
  connectionsCheckingIntervalMs: number
  headersTimeoutMs: number
  requestTimeoutMs: number
  maxConnections: number
  maxRequestsPerSocket: number
}

/** 局域网口（明文 + TLS）：一台手机并行请求约 6 条连接，128 够十来台手机同时用 */
export const LAN_LIMITS: ServerLimits = { connectionsCheckingIntervalMs: 2_000, headersTimeoutMs: 10_000, requestTimeoutMs: 30_000, maxConnections: 128, maxRequestsPerSocket: 1000 }
/** 隧道专用口（只听 127.0.0.1，来自本机的隧道客户端；hub 每个 agent 最多 32 条流） */
export const TUNNEL_LIMITS: ServerLimits = { connectionsCheckingIntervalMs: 2_000, headersTimeoutMs: 10_000, requestTimeoutMs: 30_000, maxConnections: 64, maxRequestsPerSocket: 1000 }
/** TLS 握手超时：Node 默认 120s，收紧到 10s（https.createServer 的 handshakeTimeout 选项） */
export const TLS_HANDSHAKE_TIMEOUT_MS = 10_000

/** createServer 的选项部分：**必须**在建 server 时传（connectionsCheckingInterval 建好后改不了）。 */
export function serverOptions(limits: ServerLimits): { connectionsCheckingInterval: number; headersTimeout: number; requestTimeout: number } {
  return { connectionsCheckingInterval: limits.connectionsCheckingIntervalMs, headersTimeout: limits.headersTimeoutMs, requestTimeout: limits.requestTimeoutMs }
}

/** 给一个已创建的 http / https server 套上限额。返回同一个 server，方便链式写。 */
export function hardenServer<T extends http.Server | https.Server>(server: T, limits: ServerLimits): T {
  server.headersTimeout = limits.headersTimeoutMs
  server.requestTimeout = limits.requestTimeoutMs
  server.maxConnections = limits.maxConnections
  server.maxRequestsPerSocket = limits.maxRequestsPerSocket
  return server
}
