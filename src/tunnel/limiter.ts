// 隧道服务器的并发 / 流量限流件。纯逻辑（时钟可注入），node --test 直接跑；hub.ts 只负责把它们接到连接上。
//
// 为什么要这三样（hub.ts 原来有的：每台电脑 32 条流、全服 2000 台电脑、未认出连接 1024 个、连接总数 20000）：
// ① 按来源 IP 限：原来 1024 个「未认出」名额一个来源就能占满；TLS 握手要 CPU，同一来源高频新建连接也能把 CPU 打满。
// ② 限字节速率：隧道和官网 / 别的生产站共用同一台机器的出网带宽，一条大文件流（视频、几百 MB 的文本）不该挤占掉其他站。
// ③ 全服流数硬顶：每台电脑 32 条 × 2000 台 = 6.4 万，比描述符上限还大，要有一个更实际的总数。
//
// 都不碰内容，只数连接和字节。
import crypto from 'node:crypto'
import { Transform } from 'node:stream'

export interface Clock { now(): number }
const real: Clock = { now: () => Date.now() }

// ── ① 按来源 IP 的准入 ───────────────────────────────────────────

export interface IpGateOptions {
  /** 同一来源同时「还没认出是谁」的连接上限 */
  maxPendingPerIp: number
  /** 滑动窗口里同一来源最多新建多少条连接 */
  maxNewPerWindow: number
  windowMs: number
  /** 最多同时记着多少个来源（防止记账本身被撑爆）。超了先清过期的；还超就不再记新来源（放行，但计数） */
  maxTracked?: number
  clock?: Clock
}

interface IpEntry { pending: number; hits: number[] }

export type IpVerdict = 'ok' | 'too-many-pending' | 'too-fast'

export function createIpGate(opts: IpGateOptions): {
  admit(ip: string): IpVerdict
  release(ip: string): void
  stats(): { tracked: number; rejectedPending: number; rejectedRate: number; untracked: number }
} {
  const clock = opts.clock ?? real
  const maxTracked = opts.maxTracked ?? 50_000
  const map = new Map<string, IpEntry>()
  let rejectedPending = 0
  let rejectedRate = 0
  let untracked = 0

  const prune = (t: number): void => {
    for (const [ip, e] of map) {
      while (e.hits.length && t - e.hits[0] >= opts.windowMs) e.hits.shift()
      if (e.pending === 0 && e.hits.length === 0) map.delete(ip)
    }
  }

  return {
    admit(ip) {
      const t = clock.now()
      let e = map.get(ip)
      if (!e) {
        if (map.size >= maxTracked) prune(t)
        if (map.size >= maxTracked) { untracked++; return 'ok' } // 账本满了：宁可放行也不误杀（总量还有别的硬顶兜着）
        e = { pending: 0, hits: [] }
        map.set(ip, e)
      }
      while (e.hits.length && t - e.hits[0] >= opts.windowMs) e.hits.shift()
      if (e.pending >= opts.maxPendingPerIp) { rejectedPending++; return 'too-many-pending' }
      if (e.hits.length >= opts.maxNewPerWindow) { rejectedRate++; return 'too-fast' }
      e.pending++
      e.hits.push(t)
      return 'ok'
    },
    release(ip) {
      const e = map.get(ip)
      if (e && e.pending > 0) e.pending--
    },
    stats: () => ({ tracked: map.size, rejectedPending, rejectedRate, untracked })
  }
}

// ── ② 字节速率：令牌桶（可欠账） ──────────────────────────────────

export interface TokenBucket {
  /** 取走 n 字节的额度；返回要等多少毫秒才算「还清」（0 = 现在就能发）。允许先发后还，所以大块数据不会被拆得七零八落 */
  take(n: number): number
}

/** bytesPerSec <= 0 = 不限速。burstBytes = 桶容量（空闲时攒下的、可以一口气发出去的量） */
export function createTokenBucket(bytesPerSec: number, burstBytes: number, clock: Clock = real): TokenBucket {
  if (!(bytesPerSec > 0)) return { take: () => 0 }
  let tokens = burstBytes
  let last = clock.now()
  return {
    take(n) {
      const t = clock.now()
      tokens = Math.min(burstBytes, tokens + ((t - last) / 1000) * bytesPerSec)
      last = t
      tokens -= n
      return tokens >= 0 ? 0 : Math.ceil((-tokens / bytesPerSec) * 1000)
    }
  }
}

/** 套在 pipe 中间的限速流：每个数据块先问所有桶（电脑自己的 + 全服的），取最长的等待，到点再放行。
 *  靠流的背压：下游慢，上游 socket 自然停读，不会在内存里攒。销毁时清定时器，不留悬空计时。 */
export function createThrottleStream(buckets: TokenBucket[]): Transform {
  let timer: NodeJS.Timeout | null = null
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      let wait = 0
      for (const b of buckets) wait = Math.max(wait, b.take(chunk.length))
      if (wait <= 0) return cb(null, chunk)
      timer = setTimeout(() => { timer = null; cb(null, chunk) }, wait)
    },
    destroy(err, cb) {
      if (timer) { clearTimeout(timer); timer = null }
      cb(err)
    }
  })
}

// ── ④ 推送限速（2026-10-21）────────────────────────────────────────
// 服务器替电脑转 Apple 推送，**任何挂上来的电脑都能请它推**（服务器分不出某个令牌是不是这台电脑配过的手机）。
// 所以要从两头限：按电脑（一台电脑最多推这么多）、按令牌（一台手机一天最多被推这么多，挡住别人拿着令牌刷屏）；
// 再加全服每秒上限，护住到 Apple 的那条连接和这台机器。按天计的窗口在 UTC 零点清零。
// 被刷的人最多看到的是兜底那一句「有一件事等你」—— 内容要用手机的钥匙加密，别人没有那把钥匙。
//
// **Apple 没收下的那次不算数（0.4.139 发版前审查）**：送 Apple 回 503 / 超时，hub 调 refund 把按电脑 / 按令牌的那一格退回去。
// 不退的话 Apple 断线一阵子，电脑的重试就把这台手机当天的额度耗光，之后的提醒全被 429 挡到 UTC 零点。
// 全服每秒那一格不退：那一下是真的去打了 Apple。

export interface PushLimits {
  perAgentPerMin: number
  perAgentPerDay: number
  perTokenPerDay: number
  globalPerSec: number
  /** 一天最多记多少个电脑 / 令牌（防记账本身被撑爆）。超了就不收新的（拒绝，不是放行 —— 放行等于取消限速） */
  maxTracked?: number
}

export type PushVerdict = 'ok' | 'agent-minute' | 'agent-day' | 'token-day' | 'global' | 'tracked-full'

export function createPushGate(l: PushLimits, clock: Clock = real): {
  admit(agentId: string, token: string): PushVerdict
  /** 退回一次 admit 记下的按电脑 / 按令牌额度（Apple 没收下：503 / 超时）。at = 当初 admit 的时刻；跨了 UTC 零点就不用退了（那天的账已清） */
  refund(agentId: string, token: string, at: number): void
  stats(): { agents: number; tokens: number }
} {
  const maxTracked = l.maxTracked ?? 100_000
  let day = -1
  const agents = new Map<string, { minute: number; inMinute: number; inDay: number }>()
  const tokens = new Map<string, number>()
  let sec = -1
  let inSec = 0
  // 令牌只记哈希：记账的表里不留能直接拿去推送的东西
  const tokenKey = (token: string): string => crypto.createHash('sha256').update(token).digest('hex').slice(0, 24)
  return {
    refund(agentId, token, at) {
      if (Math.floor(at / 86_400_000) !== day) return
      const a = agents.get(agentId)
      if (a) {
        if (a.minute === Math.floor(at / 60_000) && a.inMinute > 0) a.inMinute--
        if (a.inDay > 0) a.inDay--
      }
      const k = tokenKey(token)
      const n = tokens.get(k)
      if (n !== undefined && n > 0) tokens.set(k, n - 1)
    },
    admit(agentId, token) {
      const t = clock.now()
      const d = Math.floor(t / 86_400_000)
      if (d !== day) {
        day = d
        agents.clear()
        tokens.clear()
      }
      const s = Math.floor(t / 1000)
      if (s !== sec) {
        sec = s
        inSec = 0
      }
      if (inSec >= l.globalPerSec) return 'global'
      const m = Math.floor(t / 60_000)
      let a = agents.get(agentId)
      if (!a) {
        if (agents.size >= maxTracked) return 'tracked-full'
        a = { minute: m, inMinute: 0, inDay: 0 }
        agents.set(agentId, a)
      }
      if (a.minute !== m) {
        a.minute = m
        a.inMinute = 0
      }
      if (a.inMinute >= l.perAgentPerMin) return 'agent-minute'
      if (a.inDay >= l.perAgentPerDay) return 'agent-day'
      const k = tokenKey(token)
      const n = tokens.get(k)
      if (n === undefined && tokens.size >= maxTracked) return 'tracked-full'
      if ((n ?? 0) >= l.perTokenPerDay) return 'token-day'
      tokens.set(k, (n ?? 0) + 1)
      a.inMinute++
      a.inDay++
      inSec++
      return 'ok'
    },
    stats: () => ({ agents: agents.size, tokens: tokens.size })
  }
}
