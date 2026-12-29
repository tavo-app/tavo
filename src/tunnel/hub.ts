// 隧道服务器。**只搬字节，不解密。**
//
// 它把两头接成一根管子：手机从公网连进来，电脑早先主动连出去挂在这里。
// 管子里跑的是**手机到电脑的一条完整 TLS** —— 加密在手机上做、解密在电脑上做，
// 这台机器两头都不是终点。它读不到内容不是因为承诺了不读，
// **是手里根本没有那把钥匙**。这条是架构红线，不是优化项。
//
//   手机 ──CONNECT──▸ ┌──────┐ ◂──出站长连接── 电脑
//                     │ 这里 │
//                     └──────┘  只负责把 A 的字节倒给 B
//
// ── 一个端口，按第一个字节分流 ──────────────────────────────────
//   0x16  TLS 握手 → 外层 TLS 握完后**再看第一个明文字节**：
//           'C' → 手机来要一条流（走 TLS 代理那条：iOS 17 的 ProxyConfiguration）
//           其它 → 电脑来挂隧道（**电脑那条必须走 TLS**，见下）
//   'C'   CONNECT  → 手机来要一条流（明文代理那条：老版本 app、网页版还在用）
//   其它  直接掐    → 不是我们的客户
//
// **电脑那条为什么必须 TLS**：它要发 agentKey 来证明「这条隧道是我的」。
// 明文发的话，路径上任何人都能抄走它、然后把发给你的连接劫走
//（劫走之后他伪造不出你的证书，手机会拒——但足以让你连不上你自己的电脑）。
//
// **手机那条为什么也要能走 TLS（2026-10-04）**：它发的 CONNECT 里只有公开的门牌号，
// 内容上不需要保密——但真机在 4G 上实测，明文的 `CONNECT` 会被运营商网络搅坏
// （CFNetwork 310 = HTTPS 代理连接失败），包上 TLS 之后它在网络眼里就是一条普通的 HTTPS 连接。
//
// **红线没动：** 这层 TLS 只是手机到 hub 这一小段（跟普通 HTTPS 代理一样，hub 要解开它才能读到
// CONNECT 那一行）。CONNECT 通了之后管子里跑的**还是手机到电脑的那条端到端 TLS**，
// hub 照旧只搬字节、手里没有电脑的私钥。`hub.test.ts` 里「手机拿到的是电脑的证书」
// 对明文和 TLS 两种进法各钉了一条。
//
// ── 为什么不做多路复用 ──────────────────────────────────────────
// 复用要自己实现分帧和流控，而流控是最容易写错、错了还表现成「偶尔卡住」
// 的那类代码。一条流一条 TCP 的话**背压是内核给的**，一行都不用写。
import crypto from 'node:crypto'
import net from 'node:net'
import type { Duplex } from 'node:stream'
import tls from 'node:tls'

import { createIpGate, createPushGate, createThrottleStream, createTokenBucket, type PushLimits, type TokenBucket } from './limiter.ts'
import {
  formatPushed,
  MAX_ENT_LINE,
  MAX_LINE,
  MAX_PUSH_LINE,
  parseConnect,
  parseEnt,
  parseHello,
  parsePush,
  takeLine,
  type EntDenyCode,
  type PushReq
} from './protocol.ts'

/** 一台电脑同时最多几条流。手机端有 keep-alive，正常就一两条；
 *  给到 32 已经很宽松。**必须有上限** —— 不然一个客户端能把服务器的
 *  文件描述符吃光，而受害的是所有其他用户。 */
const MAX_STREAMS_PER_AGENT = 32
/** 全服最多挂多少台电脑 */
const MAX_AGENTS = 2000
/** 手机连进来之后，等电脑把数据连接拨回来的时限。
 *  超了就告诉手机「电脑没响应」——**不是无限等**，那会攒下一堆半开连接 */
const STREAM_WAIT_MS = 10_000
/** 控制连接多久没动静就认为断了。电脑侧每 30 秒 ping 一次 */
const AGENT_IDLE_MS = 90_000
/** 接通之后正在转发的流：**两个方向都**这么久没有一个字节就收掉（0.4.138 发版前审查：转发中的流原来没有任何时限，
 *  手机走了没发 FIN、或者两头都不说话，这条流就一直占着两个描述符和流数名额）。
 *  电脑那头的 HTTP 服务空闲连接 5 秒就关（Node 的 keepAliveTimeout），正常的流不会安静这么久；
 *  这是兜底，不是「认出之前」的那个总时限（PRE_AUTH_MS，那个不许改成空闲时限） */
const STREAM_IDLE_MS = 5 * 60_000
/** 一条连接从被接受到「认出是谁」的总时限：TLS 握手 → 第一个明文字节 → 手机的 CONNECT 头 / 电脑的握手行。
 *  **总时限，不是空闲时限** —— 一秒滴一个字节也拖不过它。正常客户端握手完立刻就发，给 10 秒是留给很差的网络。
 *  认出之后各走各的计时（等电脑拨回来 STREAM_WAIT_MS、控制连接空闲 AGENT_IDLE_MS、数据连接对倒期间不计时） */
const PRE_AUTH_MS = 10_000
/** 同时有多少条「还没认出是谁」的连接。**必须有上限**：裸连后不发字节、TLS 握一半、半个 CONNECT 头，
 *  每条都占一个文件描述符；没有上限时一个来源就能把描述符耗光，受害的是所有已经挂着的电脑。
 *  认出之后的连接不计入，所以攻击者占满这个额度也踢不掉已挂上的电脑和正在对倒的流，
 *  代价只是新连接最多排队 PRE_AUTH_MS（占着的那些到点自己断） */
const MAX_PENDING = 1024
/** 全服连接总数的硬顶（net.Server.maxConnections）。线上进程的描述符上限是 65535，
 *  一台电脑一条控制连接 + 每条流两条，2000 台 × 常态一两条流远低于此；
 *  这是兜底，不是容量规划 */
const MAX_CONNECTIONS = 20_000

/** 同一个来源 IP 同时「还没认出是谁」的连接上限。原来 1024 个名额一个来源就能占满。
 *  手机走运营商 CGNAT 时一个出口 IP 后面有很多人，所以给得比单人需要宽很多（一个手机正常同时 1~6 条） */
const MAX_PENDING_PER_IP = 64
/** 同一个来源 IP 每分钟最多新建多少条连接（TLS 握手要 CPU，高频新建能把 CPU 打满；正常手机一分钟几条） */
const MAX_NEW_PER_IP_PER_MIN = 240
/** 全服同时在转发 + 等接上的流总数硬顶。每台电脑 32 条 × 2000 台 = 6.4 万，比描述符上限还大，这个才是实际的容量规划 */
const MAX_STREAMS_TOTAL = 4000
const MB = 1024 * 1024
/** 全服转发字节速率（≈200 Mbps）。这台机器的出网是 342 Mbps，官网 / 别的生产站共用，留出余量，别让大文件流把它们挤掉 */
const GLOBAL_BYTES_PER_SEC = 25 * MB
/** 每台电脑转发字节速率（≈48 Mbps）：一个人的一条大文件流不该占掉全服的大头 */
const AGENT_BYTES_PER_SEC = 6 * MB
/** 推送限速（2026-10-21）：一台电脑每分钟 30 条、每天 500 条；一个令牌（一台手机）每天 200 条；全服每秒 50 条。
 *  正常一个人一天几十条提醒，这些上限只挡失控的电脑和拿着别人令牌刷屏的人。
 *  前两样超了回 429（电脑不重试），全服那样超了回 503（电脑退避再试）；Apple 回 503 / 超时的那次不计数（relayPush） */
const PUSH_LIMITS: PushLimits = { perAgentPerMin: 30, perAgentPerDay: 500, perTokenPerDay: 200, globalPerSec: 50 }

/** tunnelId 是 agentKey 的 sha256 前 16 字节。**单向** ——
 *  知道门牌号推不出密钥，所以冒名顶替这条路是堵死的。 */
const tunnelIdOf = (agentKey: string): string => crypto.createHash('sha256').update(agentKey).digest('hex').slice(0, 32)

/** 一句话回给手机，然后关掉。**三种失败要分开说** ——
 *  糊成一个「连接失败」等于什么都没说，用户的下一步完全不同：
 *  电脑没开 → 去开电脑；隧道满了 → 等一下；请求不对 → 是 app 的 bug。 */
function refuse(sock: Duplex, code: number, text: string): void {
  try {
    sock.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  } catch {
    /* 对方可能已经走了 */
  }
}

/** 一条等着被接上的流 */
interface Stream {
  phone: net.Socket
  /** CONNECT 头之后粘着的字节 —— 那是 TLS 的第一段，不能丢 */
  buffered: Buffer
  timer: NodeJS.Timeout
  /** 接上之后摘掉「先攒着」那个监听 */
  unstash?: () => void
}
/** 一个门牌号名下正在转发的流数与字节速率桶。**跟着门牌号走，不跟着控制连接走**（0.4.138 发版前审查）：
 *  原来记在 Agent 上，电脑重连一次（新控制连接顶掉旧的）就换一份从 0 数的计数和一只满的桶，
 *  而旧连接下正在对倒的流并不会断 —— 反复重连就能绕过每台 32 条的上限和每台的限速，全服流数硬顶也跟着漏算。
 *  现在顶替时沿用同一份；名下没有流、也没有电脑挂着时才删 */
interface TunnelUse {
  /** 已经接通、正在转发的流数。**原来的 streams 只装「等着被接上」的，接通就摘掉了，
   *  所以 MAX_STREAMS_PER_AGENT 实际没管住正在转发的流**（2026-10-17 补） */
  active: number
  /** 这台电脑的字节速率桶 */
  bucket: TokenBucket
}
interface Agent {
  control: Duplex
  streams: Map<string, Stream>
  /** 这个门牌号的转发计数与限速桶（重连沿用，见 TunnelUse） */
  use: TunnelUse
  // ── 订阅口子（没配 entitlement 时这几项永远是 undefined）──
  /** 校验通过后的套餐名，只用来在 onUsage 里带出去 */
  plan?: string
  /** 这台电脑的同时流数上限（套餐给的），不会超过全局 MAX_STREAMS_PER_AGENT */
  maxStreams?: number
  /** 握手后等令牌的计时器 */
  grace?: NodeJS.Timeout
  /** 套餐到期的计时器 */
  expire?: NodeJS.Timeout
}

// ═══ 订阅口子（2026-10-04）══════════════════════════════════════════
// 现在不收费，**所以默认一个都不配、行为和以前完全一样**。留这几个挂钩是为了
// 以后接订阅时只要「配上」，不用再动隧道的结构。只锁「在外面也能连」这一件事
// （同一个 Wi-Fi 下的手机功能根本不经过这里）。
//
//   校验   握手 ok 之后服务器发 `caps ent`，电脑（手里有令牌时）回 `ent <令牌>`；
//          没带令牌的（老版本 / 还没订阅）等 graceMs 后按「无令牌」去 verify。
//          verify 决定放行（可带到期时间、流数上限）还是拒绝（plan-required 等代码）。
//   计量   每条流结束报一次 onUsage（两个方向各多少字节、持续多久）。**只有数量，没有内容**。
//   强制   额度用完 / 订阅取消 → 调 hub.kick(tunnelId, code)。到期则 hub 自己踢。
//
// **verify 自己出错时放行**（只记日志）：收费后端挂了，不该把所有人在外面的连接一起踢掉。
// 代价是后端挂的那段时间无法拦新来的未订阅用户 —— 比起全员掉线，这个可以接受。
export type EntitlementVerdict =
  | { ok: true; plan?: string; /** 毫秒时间戳，到点服务器踢人（电脑可在到期前重发新令牌续上） */ expiresAt?: number; maxStreams?: number }
  | { ok: false; code: EntDenyCode; text?: string }

export interface EntitlementHook {
  /** token 为 undefined = 电脑没带令牌。同步或异步都行 */
  verify: (input: { tunnelId: string; token: string | undefined }) => EntitlementVerdict | Promise<EntitlementVerdict>
  /** 握手后最多等多久令牌；默认 3 秒 */
  graceMs?: number
}

/** 一条流的用量。**没有任何内容信息**，也没有手机的 IP */
export interface Usage {
  tunnelId: string
  plan?: string
  /** 手机 → 电脑 的字节数 */
  bytesToComputer: number
  /** 电脑 → 手机 的字节数 */
  bytesToPhone: number
  ms: number
}
/** 推送（2026-10-21）：替电脑把一条密文通知转给 Apple。不配 = 不发 `caps push`，电脑就不会请求（老服务器同理） */
export interface PushHook {
  /** 真的去推（main.ts 接 apns.ts 的 relayToApns）。回 Apple 的状态码与原因 */
  send: (r: PushReq) => Promise<{ status: number; reason: string }>
  /** 限速；不配用 PUSH_LIMITS。**只给测试缩小用** */
  limits?: Partial<PushLimits>
  /** 测试用时钟（限速按分钟 / 天算） */
  now?: () => number
}

export interface HubOptions {
  /** 电脑那条走 TLS，所以要证书。**没有就不接受任何 agent** */
  key?: string
  cert?: string
  log?: (m: string) => void
  /** 推送：不配 = 不转推送（现在线上的状态，直到 P4 上线） */
  push?: PushHook
  /** 订阅口子：校验权益。不配 = 不校验（现在的状态） */
  entitlement?: EntitlementHook
  /** 订阅口子：每条流结束报一次用量。不配 = 不计量。**回调里抛错不会影响转发** */
  onUsage?: (u: Usage) => void
  /** 连接限额。**只给测试缩小用**（不然要真等 10 秒）；生产不配，用上面的默认值 */
  limits?: {
    preAuthMs?: number
    maxPending?: number
    maxConnections?: number
    perIpPending?: number
    perIpNewPerWindow?: number
    ipWindowMs?: number
    maxStreamsTotal?: number
    /** 每台电脑同时最多几条流（默认 MAX_STREAMS_PER_AGENT） */
    maxStreamsPerAgent?: number
    /** 转发中的流两头都安静多久收掉（默认 STREAM_IDLE_MS） */
    streamIdleMs?: number
    /** 字节速率，0 = 不限速 */
    globalBytesPerSec?: number
    agentBytesPerSec?: number
  }
}
export interface Hub {
  server: net.Server
  stats: () => {
    agents: number
    streams: number
    /** 还没认出是谁的连接数 */
    pending: number
    /** 正在转发的流数 */
    active: number
    /** 被限流挡掉的次数（累计，只有数量） */
    rejected: { ipPending: number; ipRate: number; streamsTotal: number }
    /** 推送（累计，只有数量）：Apple 收了 / Apple 拒了或连不上 / 被这里限速挡下 */
    push: { ok: number; failed: number; limited: number }
  }
  /** 换证书。**certbot 每 60 天续一次，续完这个进程手里还是旧的** ——
   *  不换的话续期之后电脑连不上来（证书过期），而这件事要两个月后才发作。
   *  certbot 的定时任务和 deploy-hook 是不能碰的，所以自己盯文件（见 main.ts）。 */
  setCert: (key: string, cert: string) => void
  /** 订阅口子：把一台电脑踢下线并告诉它原因（额度用完、订阅取消时调）。没这台电脑返回 false */
  kick: (tunnelId: string, code: EntDenyCode, text?: string) => boolean
  /** 测试用 */
  _agents: Map<string, Agent>
}

export function createHub({ key, cert, log = (): void => {}, entitlement, onUsage, limits, push }: HubOptions = {}): Hub {
  let tlsKey = key
  let tlsCert = cert
  const agents = new Map<string, Agent>()
  const preAuthMs = limits?.preAuthMs ?? PRE_AUTH_MS
  const maxPending = limits?.maxPending ?? MAX_PENDING
  let pending = 0
  const ipGate = createIpGate({
    maxPendingPerIp: limits?.perIpPending ?? MAX_PENDING_PER_IP,
    maxNewPerWindow: limits?.perIpNewPerWindow ?? MAX_NEW_PER_IP_PER_MIN,
    windowMs: limits?.ipWindowMs ?? 60_000
  })
  const maxStreamsTotal = limits?.maxStreamsTotal ?? MAX_STREAMS_TOTAL
  const maxStreamsPerAgent = limits?.maxStreamsPerAgent ?? MAX_STREAMS_PER_AGENT
  const streamIdleMs = limits?.streamIdleMs ?? STREAM_IDLE_MS
  const agentRate = limits?.agentBytesPerSec ?? AGENT_BYTES_PER_SEC
  const globalRate = limits?.globalBytesPerSec ?? GLOBAL_BYTES_PER_SEC
  // 桶容量 = 半秒的量：空闲后能一口气发一小段，但不会攒出大突发
  const globalBucket = createTokenBucket(globalRate, globalRate / 2)
  let rejectedStreamsTotal = 0
  /** 门牌号 → 转发计数与限速桶（见 TunnelUse：重连沿用，不跟控制连接一起丢） */
  const uses = new Map<string, TunnelUse>()
  const useOf = (id: string): TunnelUse => {
    let u = uses.get(id)
    if (!u) uses.set(id, (u = { active: 0, bucket: createTokenBucket(agentRate, agentRate / 2) }))
    return u
  }
  /** 全服正在转发的流数。**单独数**：按 agents 表去加的话，被顶替下线的那台名下还在对倒的流就漏算了 */
  let activeTotal = 0
  const totalStreams = (): number => { let n = activeTotal; for (const a of agents.values()) n += a.streams.size; return n }

  // ── 推送（2026-10-21）──────────────────────────────────────────
  const pushNow = push?.now ?? Date.now
  const pushGate = push ? createPushGate({ ...PUSH_LIMITS, ...push.limits }, { now: pushNow }) : null
  const pushStats = { ok: 0, failed: 0, limited: 0 }
  /** 挂上之后控制连接上最长允许多长的一行：只有配了校验 / 推送才放宽，各放宽各的那一行 */
  const agentLineMax = Math.max(MAX_LINE, entitlement ? MAX_ENT_LINE : 0, push ? MAX_PUSH_LINE : 0)

  /** 替电脑推一条，回执写回它的控制连接。**日志只记计数**：令牌、密文、哪台电脑推给谁都不进日志 */
  async function relayPush(agentId: string, sock: Duplex, req: PushReq): Promise<void> {
    if (!push || !pushGate) return
    const reply = (status: number, reason: string): void => {
      if (sock.destroyed) return
      try {
        sock.write(formatPushed({ id: req.id, status, reason }) + '\n')
      } catch {
        /* 电脑已经走了，回执没处送 */
      }
    }
    const at = pushNow()
    const verdict = pushGate.admit(agentId, req.token)
    if (verdict !== 'ok') {
      pushStats.limited++
      // **按电脑 / 按令牌超了 → 429**：这台电脑或这个令牌推太多了，电脑当处理过、不重试。
      // **全服每秒满 / 记账表满 → 503**：是服务器这一刻忙，跟这台电脑无关，电脑会退避再试（push.ts 的 RETRY_MS）。
      // 回 429 的话电脑会把这条当处理过吞掉（0.4.139 发版前审查）
      return verdict === 'global' || verdict === 'tracked-full' ? reply(503, 'HubBusy') : reply(429, 'HubRateLimit')
    }
    let res: { status: number; reason: string }
    try {
      res = await push.send(req)
    } catch {
      res = { status: 503, reason: 'Unavailable' }
    }
    // Apple 没收下（503 / 超时 / 连不上）：这次不算进按电脑 / 按令牌的额度，电脑退避重试时不白扣
    if (res.status === 503) pushGate.refund(agentId, req.token, at)
    if (res.status === 200) pushStats.ok++
    else pushStats.failed++
    reply(res.status, res.reason)
  }

  function dropAgent(id: string, why: string): void {
    const a = agents.get(id)
    if (!a) return
    agents.delete(id)
    if (a.grace) clearTimeout(a.grace)
    if (a.expire) clearTimeout(a.expire)
    for (const s of a.streams.values()) {
      clearTimeout(s.timer)
      refuse(s.phone, 502, 'Computer Gone')
    }
    // 名下还有流在对倒：计数和桶留着，同一个门牌号重连上来接着用（见 TunnelUse）；都收完了再删
    if (a.use.active === 0 && uses.get(id) === a.use) uses.delete(id)
    try {
      a.control.destroy()
    } catch {
      /* 已经断了 */
    }
    log(`agent ${id.slice(0, 8)} 下线：${why}（在线 ${agents.size}）`)
  }

  /** 踢下线并说明原因。先把那一行写完再断 —— 直接 destroy 的话这行多半发不出去，
   *  客户端只会看到莫名其妙的断线，然后不停重连 */
  function kick(id: string, code: EntDenyCode, text?: string): boolean {
    const a = agents.get(id)
    if (!a) return false
    let done = false
    const finish = (): void => {
      if (done) return
      done = true
      if (agents.get(id) === a) dropAgent(id, code)
    }
    try {
      a.control.end(`EAS-TUNNEL/1 error ${code}${text ? ' ' + text : ''}\n`, finish)
    } catch {
      finish()
    }
    setTimeout(finish, 1000) // 对端不收的话也别一直挂着
    return true
  }

  /** 拿令牌（或没有令牌）去问一次，按结果放行 / 记下限额 / 踢人 */
  async function judge(id: string, entry: Agent, token: string | undefined): Promise<void> {
    if (!entitlement) return
    if (entry.grace) {
      clearTimeout(entry.grace)
      entry.grace = undefined
    }
    let v: EntitlementVerdict
    try {
      v = await entitlement.verify({ tunnelId: id, token })
    } catch (e) {
      log(`agent ${id.slice(0, 8)} 权益校验出错，放行：${e instanceof Error ? e.message : String(e)}`)
      return
    }
    if (agents.get(id) !== entry) return // 校验期间已经下线或被顶替
    if (!v.ok) {
      log(`agent ${id.slice(0, 8)} 被拒：${v.code}`)
      kick(id, v.code, v.text)
      return
    }
    entry.plan = v.plan
    entry.maxStreams = v.maxStreams
    if (entry.expire) {
      clearTimeout(entry.expire)
      entry.expire = undefined
    }
    if (v.expiresAt !== undefined) {
      const wait = v.expiresAt - Date.now()
      if (wait <= 0) {
        kick(id, 'plan-expired')
        return
      }
      // setTimeout 超过 2^31-1 毫秒会立刻触发，封个顶；到点后电脑重连会重新校验
      entry.expire = setTimeout(() => kick(id, 'plan-expired'), Math.min(wait, 2 ** 31 - 1))
    }
  }

  // ── 电脑那一侧（TLS 之内）────────────────────────────────────
  function handleAgentSide(sock: Duplex, identified: () => void): void {
    let buf: Buffer = Buffer.alloc(0)
    let role: 'agent' | 'data' | null = null // 握手完之前是 null
    let agentId = '' // 挂上之后记下门牌号，ent 行要用

    ;(sock as net.Socket).setTimeout(AGENT_IDLE_MS)
    sock.on('timeout', () => sock.destroy())

    sock.on('data', (chunk: Buffer) => {
      if (role === 'data') return // 已经交给 pipe 了，不该再走这里
      buf = Buffer.concat([buf, chunk])
      for (;;) {
        // 令牌 / 推送那一行才放宽长度，且只在配了校验 / 推送、已挂上之后；握手行和别的行一律 MAX_LINE
        const r = takeLine(buf, role === 'agent' ? agentLineMax : MAX_LINE)
        if (!r.ok) {
          if (r.reason === 'too-long') sock.destroy()
          return
        }
        buf = Buffer.from(r.rest)
        if (role === 'agent') {
          // 挂上之后控制连接上只允许 ping（配了校验时再多一种：ent；配了推送时再多一种：push）。**别的一律掐** ——
          // 一条已鉴权的连接不代表之后想说什么都行
          if (r.line === 'ping') continue
          if (push && r.line.startsWith('push ')) {
            // 格式不对同样掐线：电脑那边拼行时已经过了同一套白名单，到这里还不对就不是我们的客户端
            const req = parsePush(r.line)
            if (!req) return sock.destroy()
            void relayPush(agentId, sock, req)
            continue
          }
          const tok = entitlement ? parseEnt(r.line) : null
          if (tok === null) return sock.destroy()
          const mine = agents.get(agentId)
          if (mine && mine.control === sock) void judge(agentId, mine, tok)
          continue
        }
        const h = parseHello(r.line)
        if (h.kind === 'bad') {
          sock.end(`EAS-TUNNEL/1 error ${h.reason}\n`)
          return
        }
        if (h.kind === 'agent') {
          // **验证：sha256(agentKey) 必须等于它声称的门牌号。**
          // 这一条就是「别人不能冒名顶替你的隧道」的全部实现
          if (tunnelIdOf(h.proof) !== h.tunnelId) {
            sock.end('EAS-TUNNEL/1 error 凭证跟门牌号对不上\n')
            return
          }
          if (agents.size >= MAX_AGENTS && !agents.has(h.tunnelId)) {
            sock.end('EAS-TUNNEL/1 error 服务器满了\n')
            return
          }
          // **同一个门牌号重复注册 → 新的顶掉旧的。**
          // 常见情形是电脑掉线重连、而服务器还没发现那条死连接。
          // 拒绝新的会让电脑在旧连接超时之前一直连不上（最长 90 秒）
          if (agents.has(h.tunnelId)) dropAgent(h.tunnelId, '被新连接顶替')
          role = 'agent'
          agentId = h.tunnelId
          const entry: Agent = { control: sock, streams: new Map(), use: useOf(h.tunnelId) }
          agents.set(h.tunnelId, entry)
          identified() // 认出了：之后只受控制连接的空闲时限管
          sock.write('EAS-TUNNEL/1 ok\n')
          if (entitlement) {
            // 告诉电脑「我接受令牌」，并开始计时：没等到令牌就按「无令牌」去校验。
            // 老版本电脑听不懂 caps 会忽略；它也永远不会回 ent
            sock.write('caps ent\n')
            entry.grace = setTimeout(() => void judge(h.tunnelId, entry, undefined), entitlement.graceMs ?? 3000)
          }
          // 推送：告诉电脑「我能转推送」。老版本电脑不认识这行会忽略（tunnelClient 对不认识的行不断线）
          if (push) sock.write('caps push\n')
          log(`agent ${h.tunnelId.slice(0, 8)} 上线（在线 ${agents.size}）`)
          sock.on('close', () => {
            if (agents.get(h.tunnelId) === entry) dropAgent(h.tunnelId, '连接关闭')
          })
          continue
        }
        // h.kind === 'data'：电脑来接一条流
        const a = agents.get(h.tunnelId)
        const st = a?.streams.get(h.streamId)
        if (!a || !st) {
          // 流水号不对/已超时。**不说明是哪一种** —— 区分了等于告诉
          // 探测方「这个流水号曾经存在」
          sock.end('EAS-TUNNEL/1 error 没有这条流\n')
          return
        }
        a.streams.delete(h.streamId)
        clearTimeout(st.timer)
        st.unstash?.()
        role = 'data'
        identified()
        sock.write('EAS-TUNNEL/1 ok\n')
        // 告诉手机通了，然后两边直接对倒
        st.phone.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        // **握手行之后可能还粘着字节**，要原样转过去，不然那段就丢了
        if (buf.length) st.phone.write(buf)
        if (st.buffered.length) sock.write(st.buffered)
        ;(sock as net.Socket).setTimeout(0) // 交给 pipe 之后不再按控制连接的空闲时限算
        pipeBoth(sock, st.phone, a, h.tunnelId, st.buffered.length, buf.length)
        return
      }
    })
    sock.on('error', () => sock.destroy())
  }

  // ── 手机那一侧 ──────────────────────────────────────────────
  function handlePhoneSide(sock: net.Socket, firstChunk: Buffer, identified: () => void): void {
    let buf = firstChunk
    let done = false
    const onData = (chunk: Buffer): void => {
      if (done) return
      buf = Buffer.concat([buf, chunk])
      step()
    }
    const step = (): void => {
      const r = parseConnect(buf)
      if (!r.ok) {
        if (r.reason === 'need-more') return
        done = true
        sock.off('data', onData)
        // **「不是隧道」跟「请求坏了」分开回** —— 前者多半是有人拿它
        // 当开放代理试水，后者是客户端 bug
        return refuse(sock, r.reason === 'not-a-tunnel' ? 403 : 400, 'Forbidden')
      }
      done = true
      sock.off('data', onData)
      const a = agents.get(r.tunnelId)
      if (!a) return refuse(sock, 502, 'Computer Offline')
      if (a.streams.size + a.use.active >= Math.min(maxStreamsPerAgent, a.maxStreams ?? maxStreamsPerAgent)) return refuse(sock, 429, 'Too Many Streams')
      if (totalStreams() >= maxStreamsTotal) {
        rejectedStreamsTotal++
        return refuse(sock, 503, 'Server Busy')
      }

      // 流水号 128 位随机、一次性。**猜不到**：猜得到的话第三方
      // 可以抢在电脑之前接上这条流
      const streamId = crypto.randomBytes(16).toString('hex')
      const st: Stream = {
        phone: sock,
        // CONNECT 头后面粘着的字节就是 TLS 的第一段，**必须留着**
        buffered: r.rest,
        timer: setTimeout(() => {
          a.streams.delete(streamId)
          refuse(sock, 504, 'Computer Not Responding')
        }, STREAM_WAIT_MS)
      }
      a.streams.set(streamId, st)
      identified() // 认出了：之后由上面的 STREAM_WAIT_MS 管（等电脑拨回来）
      sock.on('close', () => {
        if (a.streams.get(streamId) === st) {
          clearTimeout(st.timer)
          a.streams.delete(streamId)
        }
      })
      // 手机后续发来的字节先攒着 —— 电脑那条还没拨回来。
      // **接上之后要把这个监听摘掉**，否则它会跟 pipe 并行地一直往
      // 一个再也不会被读的 Buffer 里堆字节（一条长连接下来就是泄漏）
      const stash = (c: Buffer): void => {
        st.buffered = Buffer.concat([st.buffered, c])
      }
      st.unstash = () => sock.off('data', stash)
      sock.on('data', stash)
      try {
        a.control.write(`open ${streamId}\n`)
      } catch {
        clearTimeout(st.timer)
        a.streams.delete(streamId)
        refuse(sock, 502, 'Computer Gone')
      }
    }
    sock.on('data', onData)
    sock.on('error', () => sock.destroy())
    step()
  }

  /** 两条 socket 对倒。**一头断了另一头也断** —— 留着半条的话
   *  手机会一直等一个永远不来的回复。 */
  function pipeBoth(a: Duplex, b: Duplex, agent?: Agent, tunnelId?: string, preToComputer = 0, preToPhone = 0): void {
    // a = 电脑那条数据连接，b = 手机。计量：a→b 是电脑发给手机，b→a 是手机发给电脑。
    // 握手后粘着、已经直接写过去的那几个字节也算（preTo*）。**只数字节，不碰内容**
    let toPhone = preToPhone
    let toComputer = preToComputer
    const t0 = Date.now()
    if (onUsage) {
      a.on('data', (c: Buffer) => (toPhone += c.length))
      b.on('data', (c: Buffer) => (toComputer += c.length))
    }
    // 限速：电脑自己的桶 + 全服的桶，取较慢者。靠背压，不在内存里攒。
    // 计数和桶记在门牌号上（use），不是这条控制连接上：电脑重连顶掉旧连接之后，这条流照样算在它名下
    const use = agent?.use
    const buckets = use ? [use.bucket, globalBucket] : [globalBucket]
    const down = createThrottleStream(buckets)
    const up = createThrottleStream(buckets)
    if (use) use.active++
    activeTotal++
    let counted = true
    a.pipe(down).pipe(b)
    b.pipe(up).pipe(a)
    // 空闲时限：两个方向都 streamIdleMs 没有一个字节 → 收掉（STREAM_IDLE_MS 的注释）。只看「有没有字节」，不碰内容
    let last = Date.now()
    const touch = (): void => {
      last = Date.now()
    }
    a.on('data', touch)
    b.on('data', touch)
    const idle = setInterval(() => {
      if (Date.now() - last >= streamIdleMs) kill()
    }, Math.max(50, Math.min(streamIdleMs / 4, 30_000)))
    idle.unref()
    let reported = false
    const kill = (): void => {
      clearInterval(idle)
      if (counted) {
        counted = false
        activeTotal--
        if (use) {
          use.active--
          // 名下最后一条流收完、门牌号也没有电脑挂着（或已换了一份）：这份计数不用留了
          if (use.active === 0 && tunnelId && uses.get(tunnelId) === use && agents.get(tunnelId)?.use !== use) uses.delete(tunnelId)
        }
      }
      down.destroy()
      up.destroy()
      a.destroy()
      b.destroy()
      if (onUsage && !reported && tunnelId) {
        reported = true
        try {
          onUsage({ tunnelId, plan: agent?.plan, bytesToComputer: toComputer, bytesToPhone: toPhone, ms: Date.now() - t0 })
        } catch (e) {
          log(`onUsage 出错（不影响转发）：${e instanceof Error ? e.message : String(e)}`)
        }
      }
    }
    a.on('error', kill)
    b.on('error', kill)
    // 源端关了 ≠ 马上收尾：它发出来、还卡在限速流里没放行的字节要先放完，否则大文件的尾巴会被丢掉
    //（没限速时数据早已写出去，所以以前这样收尾没问题；限速之后就会截尾）。出错走上面的 kill，不等。
    // 最多等 30 秒：对端不收的话也别一直挂着
    const closeAfterDrain = (thr: typeof down): (() => void) => () => {
      if (thr.destroyed || (thr.writableLength === 0 && thr.readableLength === 0)) return kill()
      const t = setTimeout(kill, 30_000)
      t.unref()
      const done = (): void => {
        clearTimeout(t)
        kill()
      }
      thr.once('end', done)
      thr.once('close', done)
    }
    a.on('close', closeAfterDrain(down))
    b.on('close', closeAfterDrain(up))
  }

  const server = net.createServer((sock) => {
    sock.setNoDelay(true)
    // 还没认出是谁的连接：占一个名额 + 一个总时限。名额满了直接断（不回任何东西）
    if (pending >= maxPending) return sock.destroy()
    // 按来源 IP 限：同一来源占太多「未认出」名额 / 新建太快 → 直接断，不回任何东西（跟名额满一个口径）
    const ip = (sock.remoteAddress ?? 'unknown').replace(/^::ffff:/, '')
    if (ipGate.admit(ip) !== 'ok') return sock.destroy()
    pending++
    const tops: Duplex[] = [sock] // 要断的时候，外层 TLS 套着的那个也得一起断
    let counted = true
    const identified = (): void => {
      if (!counted) return
      counted = false
      pending--
      ipGate.release(ip)
      clearTimeout(deadline)
    }
    const deadline = setTimeout(() => {
      for (const t of tops) t.destroy()
    }, preAuthMs)
    sock.once('close', identified)
    sock.once('readable', () => {
      const head = sock.read(1)
      if (!head) return sock.destroy()
      sock.unshift(head)
      if (head[0] === 0x16) {
        // TLS → 外层握手之后看第一个明文字节：'C' = 手机（TLS 代理），其它 = 电脑挂隧道
        if (!tlsKey || !tlsCert) return sock.destroy()
        const t = new tls.TLSSocket(sock, { isServer: true, key: tlsKey, cert: tlsCert })
        tops.push(t)
        t.on('error', () => t.destroy())
        t.once('close', identified)
        t.once('readable', () => {
          const first = t.read(1) as Buffer | null
          if (!first) return t.destroy()
          t.unshift(first)
          // 'C' 是 CONNECT 的第一个字母；电脑的握手行以 'E'（EAS-TUNNEL/1）开头，不会撞上
          if (first[0] === 0x43) handlePhoneSide(t, Buffer.alloc(0), identified)
          else handleAgentSide(t, identified)
        })
      } else if (head[0] === 0x43 /* 'C' */) {
        handlePhoneSide(sock, Buffer.alloc(0), identified)
      } else {
        // 不是我们的客户。**不回任何东西** —— 回一句话等于确认这里有服务
        sock.destroy()
      }
    })
    sock.on('error', () => sock.destroy())
  })
  server.maxConnections = limits?.maxConnections ?? MAX_CONNECTIONS

  return {
    server,
    setCert: (k: string, c: string): void => {
      tlsKey = k
      tlsCert = c
      log('证书已换新')
    },
    /** 运维指标。**只有数量，没有内容** —— 你不该有能力回答
     *  「某某用户昨天在干什么」，而这不靠自律，是手里没有那些数据 */
    stats: () => {
      const g = ipGate.stats()
      return {
        agents: agents.size,
        streams: [...agents.values()].reduce((n, a) => n + a.streams.size, 0),
        pending,
        active: activeTotal,
        rejected: { ipPending: g.rejectedPending, ipRate: g.rejectedRate, streamsTotal: rejectedStreamsTotal },
        push: { ...pushStats }
      }
    },
    kick,
    _agents: agents
  }
}
