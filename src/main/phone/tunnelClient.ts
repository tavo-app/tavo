// 电脑侧的隧道客户端。**主动往外连**，所以不用开端口、不用动路由器、
// 不用有公网 IP，CGNAT（手机热点、部分宽带）下也能用。
//
//   这里 ──TLS 出站──▸ 隧道服务器 ◂──CONNECT── 手机
//
// 两种连接：
// · **控制连接**（一条，长期挂着）：注册门牌号，然后等服务器说「有手机要连你」
// · **数据连接**（按需，一次一条）：每来一个手机连接就新拨一条，接到本机 HTTPS 口上
//
// 不做多路复用的理由见 src/tunnel/protocol.ts：复用要自己写流控，
// 而一条流一条 TCP 的话背压是内核给的。
//
// ── 这条链路上我们**不**做的事 ────────────────────────────────────
// 数据连接建立之后就是纯字节对倒 —— 手机到本机 HTTPS 口的那条 TLS
// 在这里**不解开也解不开**（它的两端是手机和本机的 https 服务器，
// 这个模块只是中间的一段管子）。隧道服务器同理。
import net from 'node:net'
import tls from 'node:tls'

import { formatPush, parseDeny, parsePushed, takeLine, type PushReq, type PushResult } from '../../tunnel/protocol.ts'
import type { EntDenyCode } from '../../shared/tunnelEntitlement.ts'

/** 控制连接上多久 ping 一次。服务器那边 90 秒没动静就当断了。 */
const PING_MS = 30_000
/** 重连退避：第一次 1 秒，翻倍到 60 秒封顶。
 *  **必须退避** —— 隧道服务器挂了的时候，几千台电脑一起每秒重试
 *  会让它永远起不来。 */
const BACKOFF_MS = [1000, 2000, 4000, 8000, 15_000, 30_000, 60_000]

/** 重连抖动：每次等待在 ±25% 内随机。没有它，hub 重启 / 网络抖动时所有已挂的电脑按同一张表**同步**重连
 *  （惊群）：第 N 秒整齐地涌进来，hub 的「待认出」名额与预认证时限被放大。纯函数，rand 可注入，单测钉住。
 *  下限 ≥ 0、上限不超过基准的 1.25 倍；基准 ≤ 0 原样返回。 */
export const RECONNECT_JITTER = 0.25
export function jittered(baseMs: number, jitter = RECONNECT_JITTER, rand: () => number = Math.random): number {
  if (!(baseMs > 0) || !(jitter > 0)) return baseMs
  const j = Math.min(jitter, 1)
  return Math.round(baseMs * (1 - j + 2 * j * Math.min(Math.max(rand(), 0), 1)))
}

/** 被服务器明确拒绝（没订阅 / 到期 / 额度用完）之后，隔多久自己再试一次。
 *  不用普通退避表：那张表最短 1 秒，几千个没订阅的用户每秒重连等于自己打自己。
 *  用户订阅之后不靠这个计时 —— 调 refreshEntitlement() 立刻重试 */
const BLOCKED_RETRY_MS = 5 * 60_000

export type TunnelState = 'off' | 'connecting' | 'online' | 'error'
export type { EntDenyCode }

export interface TunnelOptions {
  /** 隧道服务器 */
  host: string
  port: number
  /** **秘密**，用来证明这条隧道归我。只在这条 TLS 里发，绝不进二维码 */
  agentKey: string
  tunnelId: string
  /** 本机 HTTPS 口 —— 手机的字节最终倒进这里 */
  localHost: string
  localPort: number
  onState: (s: TunnelState, detail?: string) => void
  /** **只给测试用**：接受自签的隧道服务器证书。
   *  生产环境隧道服务器有公共 CA 签的真证书，正常校验就行。
   *  **没有从 IPC 透出去**（index.ts 不传它），所以用户设置里碰不到 */
  insecure?: boolean
  /** **只给验收用**：额外信任这张证书（本机起的隧道服务器是自签的）。比 insecure 窄：只认这一张，主机名照样校验。
   *  index.ts 只在 `EAS_VERIFY=1` 且未打包时从 `EAS_VERIFY_TUNNEL_CA` 读它 */
  ca?: string
  /** **只给测试用**：覆盖退避表。真表最长要等 60 秒，测试等不起。
   *  留这个口子是为了让退避这段逻辑**能被测到** —— 它只在失败时跑，
   *  而失败路径不测就等于没写 */
  backoff?: number[]
  /** 重连抖动比例（默认 0.25 = ±25%）。**只给测试用**设 0 来拿确定的等待时间 */
  jitter?: number
  /** **订阅口子**：取当前的权益令牌。现在永远没有（不传 / 返回 undefined），所以什么都不会多发。
   *  只有服务器说了 `caps ent`（它配了校验）且这里有令牌，才会发一行 `ent <令牌>`。
   *  线上老服务器对控制连接上多余的行会直接掐线，所以绝不能主动先发 */
  entitlement?: () => string | undefined
  /** **只给测试用**：覆盖被拒后的重试间隔 */
  blockedRetryMs?: number
  /** 服务器声明了新能力（现在只有 `caps push`）。界面上「推不推得出去」要跟着刷新：
   *  caps 行紧跟在 ok 后面到，onState('online') 那一刻还没读到它 */
  onCaps?: () => void
}

export interface TunnelHandle {
  stop: () => void
  state: () => TunnelState
  /** 订阅口子：权益变了（刚订阅、续费了、令牌换新了）时调。
   *  在线且服务器接受令牌 → 把新令牌发过去；因为被拒而在等待重试 → 立刻重试 */
  refreshEntitlement: () => void
  /** 推送（2026-10-21）：当前这条控制连接上服务器说过 `caps push` 没有 */
  canPush: () => boolean
  /** 请服务器转一条推送。**服务器没说过 `caps push` 就不发、直接回 null**（老服务器对多余的行会掐线）。
   *  回执就是 Apple 的状态码；断线 / 超时回 503 */
  push: (r: Omit<PushReq, 'id'>) => Promise<PushResult | null>
}

/** 推送回执最多等多久（服务器那边等 Apple 最多 10 秒） */
const PUSH_REPLY_MS = 15_000

export function startTunnel(opt: TunnelOptions): TunnelHandle {
  const table = opt.backoff ?? BACKOFF_MS
  let control: tls.TLSSocket | null = null
  let stopped = false
  let attempt = 0
  let state: TunnelState = 'connecting'
  let pingTimer: NodeJS.Timeout | null = null
  let retryTimer: NodeJS.Timeout | null = null
  /** 订阅口子：上一次被服务器明确拒绝过 → 重连走慢速间隔 */
  let blocked = false
  /** 订阅口子：当前这条控制连接上，服务器是否声明接受令牌 */
  let serverTakesEnt: ((t: string) => void) | null = null
  /** 推送：当前这条控制连接上服务器说过 caps push → 往它上面写一行 */
  let serverTakesPush: ((line: string) => boolean) | null = null
  /** 发出去还没收到回执的推送（编号 → 收尾）。断线时一起回 503 */
  const pushWaits = new Map<string, (r: PushResult) => void>()
  let pushSeq = 0
  const settlePushes = (reason: string): void => {
    for (const [id, done] of [...pushWaits]) done({ id, status: 503, reason })
  }
  /** 正在跑的数据连接。stop() 时要一起收掉，否则关了隧道手机还能连一会儿 */
  const streams = new Set<net.Socket | tls.TLSSocket>()

  const setState = (s: TunnelState, detail?: string): void => {
    if (state === s) return
    state = s
    opt.onState(s, detail)
  }

  const dial = (): tls.TLSSocket =>
    tls.connect({
      host: opt.host,
      port: opt.port,
      // 隧道服务器是公网服务，用真证书。**这里正常校验** ——
      // 钉死那套是给「手机 → 本机」那条 TLS 用的，两条不要混
      rejectUnauthorized: !opt.insecure,
      ...(opt.ca ? { ca: opt.ca } : {}),
      // **host 是 IP 时不能设 servername** —— Node 会当场抛
      // `Setting the TLS ServerName to an IP address is not permitted`。
      // 生产环境这里是域名所以撞不到，但本地用 127.0.0.1 一测就炸
      ...(net.isIP(opt.host) ? {} : { servername: opt.host })
    })

  /** 服务器说「有手机要连你」→ 新拨一条数据连接，接到本机 HTTPS 口上 */
  function openStream(streamId: string): void {
    if (stopped) return
    let up: tls.TLSSocket
    try {
      up = dial()
    } catch {
      return // 拨不出去就是这条流没了，控制连接不受影响
    }
    streams.add(up)
    let acked = false
    let buf: Buffer = Buffer.alloc(0)

    const cleanup = (): void => {
      streams.delete(up)
      up.destroy()
    }
    up.on('error', cleanup)
    up.on('close', () => streams.delete(up))

    up.on('secureConnect', () => {
      up.write(`EAS-TUNNEL/1 data ${opt.tunnelId} ${streamId}\n`)
    })
    up.on('data', (chunk: Buffer) => {
      if (acked) return // 已经交给 pipe 了
      buf = Buffer.concat([buf, chunk])
      const r = takeLine(buf)
      if (!r.ok) {
        if (r.reason === 'too-long') cleanup()
        return
      }
      if (r.line !== 'EAS-TUNNEL/1 ok') {
        console.log('[tunnel] 开流被拒：' + r.line)
        return cleanup()
      }
      acked = true
      const rest = Buffer.from(r.rest)
      // **立刻暂停。** 本机那条是异步连的，而在它连上之前 up 上还会来字节 ——
      // 不暂停的话这段数据会掉进「已 acked 所以直接 return」的空档里被吃掉。
      //
      // 这个 bug 一开始没被测出来：测试里手机规规矩矩等 200 才发下一句，
      // 于是这个窗口是空的。补了「粘包」测试之后当场炸出来。
      // 暂停之后这些字节留在流的内部缓冲里，pipe 一接上就会补发。
      up.pause()

      // 接到本机那个 HTTPS 口。**从这里往下就是纯字节** ——
      // 手机到本机的 TLS 在这条管子里跑，我们看不到也不需要看到
      const local = net.connect({ host: opt.localHost, port: opt.localPort })
      streams.add(local)
      const kill = (): void => {
        streams.delete(local)
        streams.delete(up)
        local.destroy()
        up.destroy()
      }
      local.on('error', kill)
      local.on('close', kill)
      up.on('close', kill)
      local.on('connect', () => {
        // **握手行之后粘着的字节要先倒过去** —— 那是手机 TLS 的第一段，
        // 丢了的话握手会一直卡着，而症状看起来像「网络慢」
        if (rest.length) local.write(rest)
        up.pipe(local)
        local.pipe(up)
      })
    })
  }

  function connect(): void {
    if (stopped) return
    setState('connecting')
    // **绝不同步抛给调用方。** 拨号失败（配置不对、参数非法）是这个模块
    // 自己的状态，不是调用方的异常 —— 抛出去的话一个配置错误就能崩掉
    // 整个手机功能的开关
    let sock: tls.TLSSocket
    try {
      sock = dial()
    } catch (e) {
      setState('error', e instanceof Error ? e.message : String(e))
      const wait = jittered(table[Math.min(attempt++, table.length - 1)], opt.jitter)
      retryTimer = setTimeout(connect, wait)
      return
    }
    control = sock
    let ready = false
    let buf: Buffer = Buffer.alloc(0)

    sock.on('secureConnect', () => {
      sock.write(`EAS-TUNNEL/1 agent ${opt.tunnelId} ${opt.agentKey}\n`)
    })

    sock.on('data', (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk])
      for (;;) {
        const r = takeLine(buf)
        if (!r.ok) {
          if (r.reason === 'too-long') sock.destroy()
          return
        }
        buf = Buffer.from(r.rest)
        if (!ready) {
          if (r.line !== 'EAS-TUNNEL/1 ok') {
            // **把服务器的原话带出去。** 「凭证对不上」和「服务器满了」
            // 用户的下一步完全不同，糊成「连不上」等于什么都没说
            setState('error', r.line.replace(/^EAS-TUNNEL\/1 error /, ''))
            sock.destroy()
            return
          }
          ready = true
          attempt = 0 // 连上了就把退避清零
          blocked = false // 连上并通过握手 = 之前的拒绝已经过去；真被再次拒绝会重新置位
          setState('online')
          pingTimer = setInterval(() => {
            try {
              sock.write('ping\n')
            } catch {
              sock.destroy()
            }
          }, PING_MS)
          continue
        }
        const m = /^open ([0-9a-f]{32})$/.exec(r.line)
        if (m) {
          openStream(m[1])
          continue
        }
        if (r.line === 'caps ent') {
          // 服务器说它接受令牌。有就发；没有就什么都不发（现在的常态）
          serverTakesEnt = (t: string): void => {
            try {
              sock.write(`ent ${t}\n`)
            } catch {
              sock.destroy()
            }
          }
          const t = opt.entitlement?.()
          if (t) serverTakesEnt(t)
          continue
        }
        if (r.line === 'caps push') {
          // 服务器说它能转 Apple 推送（配了推送密钥）。之后 push() 才会真的发
          serverTakesPush = (line: string): boolean => {
            try {
              sock.write(line + '\n')
              return true
            } catch {
              sock.destroy()
              return false
            }
          }
          opt.onCaps?.()
          continue
        }
        const pushed = parsePushed(r.line)
        if (pushed) {
          pushWaits.get(pushed.id)?.(pushed)
          continue
        }
        const deny = parseDeny(r.line)
        if (deny) {
          // 明确的拒绝：把代码带出去让界面按本地语言说，然后慢速重试（见 BLOCKED_RETRY_MS）
          blocked = true
          setState('error', deny.code)
          sock.destroy()
          return
        }
        // 不认识的行**忽略而不是断开**：以后服务器加了新指令，
        // 老客户端不该因此掉线
      }
    })

    const onGone = (): void => {
      if (pingTimer) {
        clearInterval(pingTimer)
        pingTimer = null
      }
      if (stopped || control !== sock) return
      control = null
      serverTakesEnt = null
      serverTakesPush = null
      settlePushes('Gone')
      // error 状态是「有明确原因」，不要被普通断线覆盖掉
      if (state !== 'error') setState('connecting')
      const wait = jittered(blocked ? (opt.blockedRetryMs ?? BLOCKED_RETRY_MS) : table[Math.min(attempt++, table.length - 1)], opt.jitter)
      retryTimer = setTimeout(connect, wait)
    }
    sock.on('error', () => sock.destroy())
    sock.on('close', onGone)
  }

  connect()

  return {
    stop: (): void => {
      // **`stopped` 是第二道保险，不是唯一那道。** 真正拦住「关了还重连」的是
      // 下面那句 `control = null` 加上 onGone 里的 `control !== sock` 身份检查 ——
      // 把这一行改成 false，行为一点不变（变异测试验过）。
      // 写在这里免得以后有人看到测试全绿就以为这一行被覆盖着。
      // 它管的是另一件事：stop() 之后才到达的 `open` 指令不再拨新连接。
      stopped = true
      if (pingTimer) clearInterval(pingTimer)
      if (retryTimer) clearTimeout(retryTimer)
      control?.destroy()
      control = null
      serverTakesPush = null
      settlePushes('Gone')
      // **正在跑的流也要收掉** —— 不收的话「关了隧道」之后
      // 已经建立的连接还能继续用，那等于没关
      for (const s of streams) s.destroy()
      streams.clear()
      setState('off')
    },
    state: () => state,
    refreshEntitlement: (): void => {
      if (stopped) return
      const t = opt.entitlement?.()
      if (serverTakesEnt && t) {
        serverTakesEnt(t)
        return
      }
      // 因为被拒而在等重试：立刻重试，别让刚订阅的人再等 5 分钟
      if (blocked && !control) {
        if (retryTimer) clearTimeout(retryTimer)
        retryTimer = null
        connect()
      }
    },
    canPush: () => !stopped && serverTakesPush !== null,
    push: (r) => {
      const write = serverTakesPush
      if (stopped || !write) return Promise.resolve(null)
      const id = (++pushSeq % 2 ** 40).toString(36)
      const line = formatPush({ ...r, id })
      // 拼不出合法行（字段不合格）就不发：发出去服务器会掐线，连带把隧道打掉
      if (!line) return Promise.resolve(null)
      return new Promise((resolve) => {
        const timer = setTimeout(() => done({ id, status: 503, reason: 'Timeout' }), PUSH_REPLY_MS)
        const done = (res: PushResult): void => {
          clearTimeout(timer)
          pushWaits.delete(id)
          resolve(res)
        }
        pushWaits.set(id, done)
        if (!write(line)) done({ id, status: 503, reason: 'Gone' })
      })
    }
  }
}
