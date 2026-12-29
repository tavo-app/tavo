// Apple 推送（APNs）客户端：隧道服务器替电脑把一条**密文**通知转给 Apple（2026-10-21）。
//
//   电脑 ──push 行（控制连接上）──▸ 隧道服务器 ──HTTP/2──▸ Apple ──▸ 手机的通知扩展（解密后显示）
//
// 为什么在服务器上：推送密钥（.p8，团队级）能给本团队任何 App 推通知，不能随安装包分发到每台电脑。
// 服务器手里有这把密钥，**但没有任何一台手机的内容钥匙** —— 它转的是电脑加密好的一串字节，
// 线上可见的只有固定的兜底文字（由 App 本地化，见 apnsPayload）。
//
// 三件 Apple 规定的事：
// ① 鉴权用 ES256 令牌（JWT），**20 ~ 60 分钟换一次**（太勤 Apple 回 429 TooManyProviderTokenUpdates，
//    太久回 403 ExpiredProviderToken）；这里 40 分钟换一次，过期了重签再试一次 —— **但离上次签发不到 20 分钟不重签**
//    （那多半是服务器时钟不对，重签也没用，还会招来 429），直接回原结果、记一行日志。
// ② 连接要常连：每条都重新握手会被 Apple 当成攻击。一个环境一条 HTTP/2，断了下次用时再连。
//    **一条推送等 Apple 超时 → 这条连接当死了，销毁、下次另开**：连接半开（对端早没了、本机不知道）时
//    只取消那一条的话，后面每条都复用这条死连接、各等满超时（0.4.139 发版前审查）。
// ③ 410 / BadDeviceToken = 令牌作废，回告电脑删掉登记，别再推。
// 密钥必须是 EC P-256（ES256 只认这一种）：指错成 RSA 之类的私钥启动时就抛，别等每条都被 Apple 拒才发现。
//
// **日志里不出现令牌和载荷**：调用方只拿到状态码和 Apple 的原因字。
import crypto from 'node:crypto'
import http2 from 'node:http2'

import type { PushEnv, PushReq } from './protocol.ts'

const ORIGINS: Record<PushEnv, string> = {
  dev: 'https://api.sandbox.push.apple.com',
  prod: 'https://api.push.apple.com'
}
/** JWT 多久换一次。Apple：不少于 20 分钟、不超过 60 分钟 */
const JWT_TTL_MS = 40 * 60_000
/** 离上次签发不到这么久，Apple 说「过期」也不重签（Apple：20 分钟内换令牌回 429 TooManyProviderTokenUpdates） */
const JWT_MIN_MS = 20 * 60_000
/** 一条推送最多等 Apple 多久 */
const SEND_TIMEOUT_MS = 10_000
/** 推送在 Apple 那边最多留多久（手机关机 / 没网时）。提醒过了一小时就没意义了 */
const EXPIRE_SEC = 3600

export interface ApnsOptions {
  /** .p8 私钥（PEM）。只在内存里 */
  keyPem: string
  /** 密钥编号（Apple 后台给的 10 位） */
  keyId: string
  /** 团队编号（10 位） */
  teamId: string
  /** 推送的目标 App（Bundle ID） */
  topic: string
  /** **只给测试用**：换掉 Apple 的地址、信任自签证书 */
  origins?: Partial<Record<PushEnv, string>>
  ca?: string
  /** **只给本机验收用**：自己拨 TLS（本机 Clash 的 DNS 解析不出 Apple 的域名，验收脚本用境外 DoH 查到 IP 再带 SNI 直连）。
   *  服务器上不配 */
  connect?: (origin: string) => import('node:stream').Duplex
  now?: () => number
  timeoutMs?: number
  /** 运维日志（不带令牌和载荷）。不传 = 不记 */
  log?: (m: string) => void
}

export interface ApnsSend {
  env: PushEnv
  token: string
  collapse?: string
  /** 整条 JSON 载荷（apnsPayload 拼的） */
  payload: string
  /** 秒级时间戳；0 = Apple 只试一次 */
  expiresAt: number
}

export interface ApnsResult {
  status: number
  reason: string
}

export interface Apns {
  send: (r: ApnsSend) => Promise<ApnsResult>
  close: () => void
}

const b64url = (b: Buffer | string): string => Buffer.from(b).toString('base64url')

/** Apple 推送鉴权令牌（ES256，签名用 IEEE P1363 格式 —— JWT 要的是 r|s 拼接，不是 DER） */
export function apnsJwt(key: crypto.KeyObject, keyId: string, teamId: string, nowMs: number): string {
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: keyId }))
  const claims = b64url(JSON.stringify({ iss: teamId, iat: Math.floor(nowMs / 1000) }))
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' })
  return `${head}.${claims}.${b64url(sig)}`
}

/** 线上那条推送长什么样。**看得见的文字是固定的兜底**（App 用本地化表翻成「Eas-Term / 有一件事等你」），
 *  真正的标题和那一句在密文 e 里，由通知扩展解开后替换；解不开就显示兜底。
 *  mutable-content:1 是让系统先把通知交给扩展的开关，少了它扩展根本不会被叫起来。 */
export function apnsPayload(r: Pick<PushReq, 'cipher' | 'keyId'>): string {
  return JSON.stringify({
    aps: {
      alert: { 'title-loc-key': 'PUSH_FALLBACK_TITLE', 'loc-key': 'PUSH_FALLBACK_BODY' },
      'mutable-content': 1,
      sound: 'default'
    },
    e: r.cipher,
    k: r.keyId
  })
}

/** 读推送密钥：必须是 EC P-256 私钥（ES256）。不是就抛 —— 报错里只有类型，不带密钥内容 */
export function apnsKey(pem: string): crypto.KeyObject {
  const key = crypto.createPrivateKey(pem)
  const type = key.asymmetricKeyType
  const curve = key.asymmetricKeyDetails?.namedCurve
  if (type !== 'ec' || curve !== 'prime256v1') throw new Error(`推送密钥要 EC P-256（ES256），这把是 ${type ?? '未知'}${curve ? ' ' + curve : ''}`)
  return key
}

export function createApns(o: ApnsOptions): Apns {
  // 密钥不对在启动时就抛（调用方据此不开推送），别等第一条推送才发现
  const key = apnsKey(o.keyPem)
  const now = o.now ?? Date.now
  const log = o.log ?? ((): void => {})
  const timeoutMs = o.timeoutMs ?? SEND_TIMEOUT_MS
  let jwt = ''
  let jwtAt = 0
  const bearer = (force: boolean): string => {
    const t = now()
    if (force || !jwt || t - jwtAt >= JWT_TTL_MS) {
      jwt = apnsJwt(key, o.keyId, o.teamId, t)
      jwtAt = t
    }
    return jwt
  }

  const sessions = new Map<PushEnv, http2.ClientHttp2Session>()
  const session = (env: PushEnv): http2.ClientHttp2Session => {
    const cur = sessions.get(env)
    if (cur && !cur.closed && !cur.destroyed) return cur
    const origin = o.origins?.[env] ?? ORIGINS[env]
    const s = http2.connect(origin, {
      ...(o.ca ? { ca: o.ca } : {}),
      ...(o.connect ? { createConnection: () => o.connect!(origin) } : {})
    })
    const drop = (): void => {
      if (sessions.get(env) === s) sessions.delete(env)
    }
    s.on('error', drop)
    s.on('close', drop)
    // Apple 要关这条连接时先发 GOAWAY：之后的推送另开一条，已经在途的让它自己收完
    s.on('goaway', drop)
    sessions.set(env, s)
    return s
  }

  const once = (r: ApnsSend, auth: string): Promise<ApnsResult> =>
    new Promise((resolve) => {
      let done = false
      const finish = (res: ApnsResult): void => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve(res)
      }
      const timer = setTimeout(() => {
        finish({ status: 503, reason: 'Timeout' })
        // 等满了 Apple 还没回：这条连接多半已经半开（对端没了、本机不知道）。只取消这一条的话，
        // 后面的推送还会复用它、各等满超时 —— 整条销毁并摘掉，下一条另开新连接。
        // 同一条连接上别的在途推送会跟着收到 error，回 503（电脑会退避再试）
        if (s && sessions.get(r.env) === s) sessions.delete(r.env)
        if (s) log(`Apple 推送等了 ${timeoutMs}ms 没回，这条连接当死了，下次另开`)
        try {
          req?.close(http2.constants.NGHTTP2_CANCEL)
          s?.destroy()
        } catch {
          /* 已经关了 */
        }
      }, timeoutMs)
      let req: http2.ClientHttp2Stream | undefined
      let s: http2.ClientHttp2Session | undefined
      try {
        s = session(r.env)
        req = s.request({
          ':method': 'POST',
          ':path': `/3/device/${r.token}`,
          authorization: `bearer ${auth}`,
          'apns-topic': o.topic,
          'apns-push-type': 'alert',
          'apns-priority': '10',
          'apns-expiration': String(r.expiresAt),
          ...(r.collapse ? { 'apns-collapse-id': r.collapse } : {}),
          'content-type': 'application/json'
        })
      } catch {
        sessions.delete(r.env)
        finish({ status: 503, reason: 'Unavailable' })
        return
      }
      let status = 0
      let body = ''
      req.setEncoding('utf8')
      req.on('response', (h) => {
        status = Number(h[':status']) || 0
      })
      req.on('data', (c: string) => {
        if (body.length < 2048) body += c
      })
      req.on('end', () => {
        let reason = status === 200 ? 'Ok' : 'Unknown'
        try {
          const j = JSON.parse(body) as { reason?: unknown }
          if (typeof j.reason === 'string') reason = j.reason
        } catch {
          /* 200 时正文是空的 */
        }
        finish({ status: status || 503, reason: status ? reason : 'Unavailable' })
      })
      req.on('error', () => finish({ status: 503, reason: 'Unavailable' }))
      // 连接被销毁（上面某一条超时 / Apple 断线）时在途的流可能只关不报错：别让它干等到自己的超时
      req.on('close', () => finish({ status: 503, reason: 'Unavailable' }))
      req.end(r.payload)
    })

  return {
    send: async (r) => {
      const res = await once(r, bearer(false))
      // 令牌过期（服务器时钟漂了 / 进程挂起很久）：重签一次再试。别的 403 不重试 —— 密钥不对重签也没用。
      // **离上次签发不到 20 分钟不重签**：那不是令牌旧了（多半是时钟不对），重签只会招来 Apple 的 429，原样回去
      if (res.status === 403 && res.reason === 'ExpiredProviderToken') {
        if (now() - jwtAt < JWT_MIN_MS) {
          log('Apple 说推送令牌过期，但离上次签发不到 20 分钟，不重签（查一下服务器时钟）')
          return res
        }
        return once(r, bearer(true))
      }
      return res
    },
    close: () => {
      for (const s of sessions.values()) s.close()
      sessions.clear()
    }
  }
}

/** 把 hub 收到的 push 请求接到 Apple 上（main.ts 用它接线；测试也用它，配假的 Apple 服务器） */
export function relayToApns(apns: Apns, now: () => number = Date.now): (r: PushReq) => Promise<ApnsResult> {
  return (r) =>
    apns.send({
      env: r.env,
      token: r.token,
      collapse: r.collapse === '-' ? undefined : r.collapse,
      payload: apnsPayload(r),
      expiresAt: Math.floor(now() / 1000) + EXPIRE_SEC
    })
}
