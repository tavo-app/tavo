// 推送（2026-10-21，P2）：App 关着也收提醒。契约见 docs/phone/推送-接口契约.md。
//
//   手机 ──pushRegister（端到端通道）──▸ 这里：记下推送令牌，交回这台手机专用的钥匙
//   这里：动态里有新提醒、而手机这会儿没在拉 → 用那把钥匙加密 → 隧道控制连接上的 push 行 → 隧道服务器 → Apple → 手机
//
// 四条规矩：
// ① **只推 status 回包里那份 notices**（phone/status.ts），不另起「哪些事值得提醒」的判断。
// ② **送到过的不再推**：手机自己拉 status 时拿到的算送到（它自己会弹），推出去的也算；手机最近 8 秒来过请求（前台在拉）
//    这一轮就先不推，等它自己拉到。登记后 / 电脑启动后第一轮只记不推（不补发一串旧的）。
// ③ **内容只以密文离开这台电脑**：钥匙每台手机一把，只经手机 ↔ 电脑那条端到端通道交换；隧道服务器和 Apple 只看到
//    令牌、时刻、大小。钥匙落在 userData/phone-push.json（600），跟配对凭据同一级别的保护。
// ④ **推不出去就算了**：隧道没连上 / 服务器不支持 → 不推、不排队（过时的提醒没意义）。Apple 说令牌作废 → 删掉这条登记
//    （只删「设备和令牌都对得上」的那条：推的途中手机可能刚换了新令牌）。
//    503（隧道断了 / 超时 / Apple 连不上 / 服务器忙）**按条退避**：30 秒 / 2 分钟 / 10 分钟后各再试一次，第 4 次还 503 就放弃
//    （记成送到、记一行日志）。以前是每 4 秒重推、不封顶 —— Apple 断线一小时就能把这台手机当天的额度耗光（0.4.139 发版前审查）。
//
// 纯函数（参数解析、截短、加密、该推哪些）与运行时（定时看一眼、调隧道）分开，前者 push.test.ts 全覆盖。
import crypto from 'node:crypto'
import fs from 'node:fs'

import { PUSH_CIPHER_MAX, pushTokenDead, type PushEnv } from '../../tunnel/protocol.ts'
import type { TunnelHandle } from './tunnelClient.ts'
import type { PhoneNotice } from './status.ts'
import { phoneJson } from './phoneJson.ts'

export type PushKind = PhoneNotice['kind']
const KINDS: readonly PushKind[] = ['approval', 'card', 'done', 'running']

export interface PushReg {
  deviceId: string
  token: string
  env: PushEnv
  kinds: PushKind[]
  /** 钥匙编号（16 位十六进制，随机，不含身份信息） */
  keyId: string
  /** 32 字节钥匙，base64 */
  key: string
  at: number
}

export interface PushFile {
  /** 电脑上的「向手机推送提醒」开关（默认开：手机那边要自己打开「系统通知」才会来登记） */
  enabled: boolean
  regs: PushReg[]
}

export type PushReady = 'ready' | 'no-tunnel' | 'server-old' | 'off'

/** 手机最近来过请求多久之内不推（它在前台每 5 秒拉一次，自己会弹） */
export const RECENT_MS = 8_000
/** 多久看一眼动态 */
export const TICK_MS = 4_000
/** 每台手机记多少个「已送到」的 key */
const DELIVERED_CAP = 500
/** 一条提醒推送回 503 之后隔多久再试：第 1 / 2 / 3 次 503 之后各等这么久；用完（第 4 次还 503）就放弃 */
export const RETRY_MS: readonly number[] = [30_000, 120_000, 600_000]

// ── 纯函数 ───────────────────────────────────────────────────────

export const emptyPushFile = (): PushFile => ({ enabled: true, regs: [] })

/** 校验手机传来的登记参数（手机是不可信客户端：每个字段白名单） */
export function parseRegisterArgs(args: Record<string, unknown>): { token: string; env: PushEnv; kinds: PushKind[] } | null {
  const token = typeof args.token === 'string' ? args.token.toLowerCase() : ''
  if (!/^[0-9a-f]{64,200}$/.test(token)) return null
  const env = args.env === 'dev' || args.env === 'prod' ? args.env : null
  if (!env) return null
  if (!Array.isArray(args.kinds) || args.kinds.length > 8) return null
  const kinds = [...new Set(args.kinds.filter((k): k is PushKind => typeof k === 'string' && (KINDS as readonly string[]).includes(k)))]
  return { token, env, kinds }
}

/** 登记 / 更新。同一台手机再登记：换令牌、换类别，**钥匙不变**（在途的推送仍解得开）。
 *  同一个令牌出现在别的设备名下（同一部手机重新配对过）→ 那条旧的删掉，免得一件事推两遍 */
export function upsertReg(
  file: PushFile,
  deviceId: string,
  a: { token: string; env: PushEnv; kinds: PushKind[] },
  now: number,
  rand: (n: number) => Buffer = crypto.randomBytes
): { file: PushFile; reg: PushReg } {
  const old = file.regs.find((r) => r.deviceId === deviceId)
  const reg: PushReg = {
    deviceId,
    token: a.token,
    env: a.env,
    kinds: a.kinds,
    keyId: old?.keyId ?? rand(8).toString('hex'),
    key: old?.key ?? rand(32).toString('base64'),
    at: now
  }
  const regs = file.regs.filter((r) => r.deviceId !== deviceId && r.token !== a.token)
  return { file: { ...file, regs: [...regs, reg] }, reg }
}

/** 删登记。给了 token 就只删「设备和令牌都对得上」的那条 —— Apple 说令牌作废时用：推的途中手机可能刚换了新令牌，
 *  只按设备删会把新的那条一起删掉（之后这台手机再也收不到推送，直到它下次登记） */
export const removeReg = (file: PushFile, deviceId: string, token?: string): PushFile => ({
  ...file,
  regs: file.regs.filter((r) => r.deviceId !== deviceId || (token !== undefined && r.token !== token))
})

/** 第 tries 次（从 1 数）推送回 503 之后隔多久再试；null = 不再试（放弃这一条） */
export const retryDelay = (tries: number): number | null => (tries >= 1 && tries <= RETRY_MS.length ? RETRY_MS[tries - 1] : null)

/** 盘上的文件 → PushFile。坏条目整条丢（同 store.ts 的纪律） */
export function parsePushFile(raw: unknown): PushFile {
  if (!raw || typeof raw !== 'object') return emptyPushFile()
  const o = raw as Record<string, unknown>
  const regs = Array.isArray(o.regs)
    ? o.regs.filter((r): r is PushReg => {
        if (!r || typeof r !== 'object') return false
        const x = r as Record<string, unknown>
        return (
          typeof x.deviceId === 'string' && x.deviceId.length > 0 &&
          typeof x.token === 'string' && /^[0-9a-f]{64,200}$/.test(x.token) &&
          (x.env === 'dev' || x.env === 'prod') &&
          Array.isArray(x.kinds) && x.kinds.every((k) => (KINDS as readonly unknown[]).includes(k)) &&
          typeof x.keyId === 'string' && /^[0-9a-f]{16}$/.test(x.keyId) &&
          typeof x.key === 'string' && Buffer.from(x.key, 'base64').length === 32 &&
          typeof x.at === 'number'
        )
      })
    : []
  return { enabled: o.enabled !== false, regs }
}

const cut = (s: string, n: number): string => {
  const c = [...s]
  return c.length > n ? c.slice(0, n - 1).join('') + '…' : s
}

/** 加密前的明文：`{v:1, n:<PhoneNotice>}`，字段截短（Apple 一条 4 KB，密文要放进 PUSH_CIPHER_MAX）。
 *  slim = 还是太长时的第二档：去掉一点就答的选项（手机点开进对话里答）、正文再短一半 */
export function plainOf(n: PhoneNotice, slim = false): { v: 1; n: PhoneNotice } {
  const card = n.card
    ? {
        ...n.card,
        title: cut(n.card.title, 80),
        ...(n.card.quick && !slim ? { quick: n.card.quick.slice(0, 4).map((q) => ({ ...q, label: cut(q.label, 40) })) } : { quick: undefined })
      }
    : undefined
  return {
    v: 1,
    n: {
      ...n,
      key: n.key.slice(0, 200),
      title: cut(n.title, 80),
      projectName: cut(n.projectName, 40),
      body: cut(n.body, slim ? 80 : 160),
      ...(card ? { card } : {})
    }
  }
}

/** AES-256-GCM：base64(nonce 12 ‖ 密文 ‖ tag 16)，即 CryptoKit 的 SealedBox(combined:) */
export function seal(keyB64: string, plain: unknown, iv: Buffer = crypto.randomBytes(12)): string {
  const c = crypto.createCipheriv('aes-256-gcm', Buffer.from(keyB64, 'base64'), iv)
  // 同样过 phoneJson：通知正文可能带审批标题 / 工具标签，里面的半个表情会让 iOS 的通知扩展解不开整条（裁定 R39）
  const ct = Buffer.concat([c.update(phoneJson(plain), 'utf8'), c.final()])
  return Buffer.concat([iv, ct, c.getAuthTag()]).toString('base64')
}

/** 测试与验收用：解开 seal 的输出 */
export function open(keyB64: string, e: string): unknown {
  const raw = Buffer.from(e, 'base64')
  const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(keyB64, 'base64'), raw.subarray(0, 12))
  d.setAuthTag(raw.subarray(raw.length - 16))
  return JSON.parse(Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]).toString('utf8'))
}

/** 同一件事合成一条（apns-collapse-id）：用 key 的哈希，线上不露会话 id */
export const collapseOf = (key: string): string => crypto.createHash('sha256').update(key).digest('hex').slice(0, 32)

/** 加密一条；两档都放不下就不推（返回 null） */
export function cipherOf(reg: Pick<PushReg, 'key'>, n: PhoneNotice): string | null {
  for (const slim of [false, true]) {
    const e = seal(reg.key, plainOf(n, slim))
    if (e.length <= PUSH_CIPHER_MAX) return e
  }
  return null
}

/** 这台手机这一轮该推哪些：要的类别、还没送到过、不在 503 退避的等待里；手机最近来过就一条都不推（等它自己拉） */
export function dueFor(
  notices: PhoneNotice[],
  reg: Pick<PushReg, 'kinds'>,
  delivered: ReadonlySet<string>,
  lastSeenAt: number,
  now: number,
  waits: ReadonlyMap<string, { at: number }> = new Map()
): PhoneNotice[] {
  if (now - lastSeenAt < RECENT_MS) return []
  const seen = new Set<string>()
  return notices.filter((n) => {
    if (delivered.has(n.key) || seen.has(n.key) || !reg.kinds.includes(n.kind)) return false
    if ((waits.get(n.key)?.at ?? 0) > now) return false
    seen.add(n.key)
    return true
  })
}

// ── 运行时 ───────────────────────────────────────────────────────

export interface PushDeps {
  file: string
  /** 已配对的设备（id + 最近一次来请求的时刻） */
  devices: () => { id: string; lastSeenAt: number }[]
  tunnel: () => Pick<TunnelHandle, 'canPush' | 'push' | 'state'> | null
  /** 这一刻的提醒（同 status 回包的 notices） */
  notices: () => Promise<PhoneNotice[]>
  now?: () => number
  log?: (m: string) => void
  /** 验收用：每轮的决定（几条提醒、推了几条、为什么没推）。正式运行不传 */
  trace?: (m: string) => void
}

export interface PushService {
  /** 成功时带回**校验后的** env / kinds（留痕只记这两样，不记手机原样传来的东西） */
  register: (deviceId: string, args: Record<string, unknown>) => { ok: true; keyId: string; key: string; push: PushReady; env: PushEnv; kinds: PushKind[] } | { ok: false }
  unregister: (deviceId: string) => void
  /** 手机自己拉 status 拿到了这些提醒 → 算送到 */
  noteDelivered: (deviceId: string, keys: string[]) => void
  setEnabled: (on: boolean) => void
  summary: () => { enabled: boolean; deviceIds: string[]; ready: PushReady }
  tick: () => Promise<void>
  start: () => void
  stop: () => void
}

export function createPushService(d: PushDeps): PushService {
  const now = d.now ?? Date.now
  const log = d.log ?? ((): void => {})
  const trace = d.trace ?? ((): void => {})
  let file = load()
  const delivered = new Map<string, { list: string[]; set: Set<string> }>()
  /** 还没记基线的手机 → 基线时刻（登记那一刻 / 电脑启动那一刻）。**早于它发生的**提醒记成送到、不补推；
   *  晚于它的照推。只按「第一轮看到的」记的话，登记后几秒内冒出来的新卡会被当成旧的吞掉（2026-10-21 验收踩到） */
  const baseline = new Map<string, number>(file.regs.map((r) => [r.deviceId, now()]))
  /** 503 退避：手机 → 提醒 key → 已经 503 了几次、什么时候再试。送到 / 放弃 / 提醒不在动态里了就删 */
  const retries = new Map<string, Map<string, { tries: number; at: number }>>()
  const waitsOf = (id: string): Map<string, { tries: number; at: number }> => {
    let w = retries.get(id)
    if (!w) retries.set(id, (w = new Map()))
    return w
  }
  let timer: NodeJS.Timeout | null = null
  let ticking = false

  function load(): PushFile {
    try {
      return parsePushFile(JSON.parse(fs.readFileSync(d.file, 'utf8')))
    } catch {
      return emptyPushFile()
    }
  }
  function save(): void {
    try {
      fs.writeFileSync(d.file, JSON.stringify(file, null, 2), { mode: 0o600 })
    } catch (e) {
      log('写 phone-push.json 失败：' + (e instanceof Error ? e.message : String(e)))
    }
  }
  const bag = (id: string): { list: string[]; set: Set<string> } => {
    let b = delivered.get(id)
    if (!b) delivered.set(id, (b = { list: [], set: new Set() }))
    return b
  }
  const mark = (id: string, key: string): void => {
    retries.get(id)?.delete(key)
    const b = bag(id)
    if (b.set.has(key)) return
    b.set.add(key)
    b.list.push(key)
    if (b.list.length > DELIVERED_CAP) b.set.delete(b.list.shift()!)
  }
  const ready = (): PushReady => {
    if (!file.enabled) return 'off'
    const t = d.tunnel()
    if (!t || t.state() !== 'online') return 'no-tunnel'
    return t.canPush() ? 'ready' : 'server-old'
  }

  async function tick(): Promise<void> {
    if (ticking || !file.enabled || file.regs.length === 0) return
    const t = d.tunnel()
    if (!t?.canPush()) return
    ticking = true
    try {
      const devs = new Map(d.devices().map((x) => [x.id, x]))
      // 手机已解除配对：它的登记一并删掉
      const live = file.regs.filter((r) => devs.has(r.deviceId))
      if (live.length !== file.regs.length) {
        file = { ...file, regs: live }
        save()
      }
      const at = now()
      // 每台都在前台拉（且都已记过基线）→ 这一轮不用去算动态
      if (live.every((r) => !baseline.has(r.deviceId) && at - (devs.get(r.deviceId)?.lastSeenAt ?? 0) < RECENT_MS)) return trace('都在前台，跳过')
      let notices: PhoneNotice[]
      try {
        notices = await d.notices()
      } catch (e) {
        return trace('取动态失败：' + (e instanceof Error ? e.message : String(e))) // 渲染层忙 / 没就绪：下一轮再看
      }
      for (const reg of live) {
        const base = baseline.get(reg.deviceId)
        if (base !== undefined) {
          // 时刻不明（at=0）的也算旧的：宁可少推一条，不补发一串
          for (const n of notices) if (!(n.at > 0 && n.at >= base)) mark(reg.deviceId, n.key)
          baseline.delete(reg.deviceId)
        }
        const waits = waitsOf(reg.deviceId)
        // 提醒已经不在动态里了（卡答掉了 / 过期了）：它的退避记录也不要了，免得越攒越多
        for (const k of [...waits.keys()]) if (!notices.some((n) => n.key === k)) waits.delete(k)
        const due = dueFor(notices, reg, bag(reg.deviceId).set, devs.get(reg.deviceId)?.lastSeenAt ?? 0, now(), waits)
        trace(`提醒 ${notices.length} 条，该推 ${due.length} 条（${notices.map((n) => n.kind).join(',')}）`)
        for (const n of due) {
          const cipher = cipherOf(reg, n)
          if (!cipher) {
            mark(reg.deviceId, n.key)
            continue
          }
          const res = await t.push({ env: reg.env, token: reg.token, collapse: collapseOf(n.key), keyId: reg.keyId, cipher })
          trace(`推 ${n.kind} → ${res ? `${res.status} ${res.reason}` : '没发（服务器不支持 / 断了）'}`)
          if (!res) return // 服务器不支持了 / 隧道断了：整轮作罢，下一轮再说
          if (res.status === 503) {
            // 断线 / 超时 / Apple 连不上 / 服务器忙：这一条退避再试，次数用完就放弃（记成送到，不再推）
            const tries = (waits.get(n.key)?.tries ?? 0) + 1
            const delay = retryDelay(tries)
            if (delay === null) {
              mark(reg.deviceId, n.key)
              log(`推送试了 ${tries} 次都没送出（503 ${res.reason}），放弃这一条`)
            } else {
              waits.set(n.key, { tries, at: now() + delay })
              log(`推送没送出：503 ${res.reason}，${Math.round(delay / 1000)} 秒后再试`)
            }
            continue
          }
          // 别的（成功、限速、Apple 拒收）都算处理过，不重推
          mark(reg.deviceId, n.key)
          if (pushTokenDead(res)) {
            // 只删「设备和令牌都对得上」的那条：推的途中手机可能刚换了新令牌，那条新的要留着
            const left = removeReg(file, reg.deviceId, reg.token)
            if (left.regs.length !== file.regs.length) {
              file = left
              save()
              retries.delete(reg.deviceId)
              log(`推送令牌作废（${res.status} ${res.reason}），删掉这台手机的登记`)
            } else log(`推送令牌作废（${res.status} ${res.reason}），但这台手机已换了新令牌，登记保留`)
            break
          }
          if (res.status !== 200) log(`推送没送出：${res.status} ${res.reason}`)
        }
      }
    } finally {
      ticking = false
    }
  }

  return {
    register: (deviceId, args) => {
      const a = parseRegisterArgs(args)
      if (!a) return { ok: false }
      const r = upsertReg(file, deviceId, a, now())
      file = r.file
      save()
      // 重新记基线：登记那一刻之前的提醒手机多半已经看过（它是在前台打开开关的）；之后冒出来的照推
      baseline.set(deviceId, now())
      // 可能换了令牌：之前的 503 退避从头算
      retries.delete(deviceId)
      return { ok: true, keyId: r.reg.keyId, key: r.reg.key, push: ready(), env: a.env, kinds: a.kinds }
    },
    unregister: (deviceId) => {
      if (!file.regs.some((r) => r.deviceId === deviceId)) return
      file = removeReg(file, deviceId)
      save()
      delivered.delete(deviceId)
      baseline.delete(deviceId)
      retries.delete(deviceId)
    },
    noteDelivered: (deviceId, keys) => {
      if (!file.regs.some((r) => r.deviceId === deviceId)) return
      for (const k of keys) mark(deviceId, k)
      // 手机自己拉过一遍 = 它看到了此刻的全部提醒，基线不用再记
      baseline.delete(deviceId)
    },
    setEnabled: (on) => {
      file = { ...file, enabled: on }
      save()
    },
    summary: () => ({ enabled: file.enabled, deviceIds: file.regs.map((r) => r.deviceId), ready: ready() }),
    tick,
    start: () => {
      if (timer) return
      timer = setInterval(() => void tick(), TICK_MS)
      timer.unref?.()
    },
    stop: () => {
      if (timer) clearInterval(timer)
      timer = null
    }
  }
}
