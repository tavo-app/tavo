// 隧道服务器的启动配置：命令行 / 环境变量 / secrets/apns.json → 限流参数与推送开关（2026-10-21 从 main.ts 抽出来）。
// 抽出来是为了能单测：main.ts 一 import 就读证书、起监听，测不了。这里只读参数和文件，不起任何东西。
//
// 0.4.139 发版前审查修的三处都在这里：
// ① **环境变量名**：以前拼成 `EAS_TUNNEL_APNS-KEY`（带连字符，shell 里根本设不出来），文档写的 `EAS_TUNNEL_APNS_KEY`
//    永远读不到 —— 部署时只会安静地「推送没开」。0.4.138 的限流参数（`--per-ip-pending` 等）同一个毛病。
// ② **计数类的上限传 0 会把服务锁死**（来源占位 0 = 谁都进不来、全服流数 0 = 一条流都开不了）：要 ≥ 1 的整数，
//    不合格就用默认值并记一行。速率类给 0 仍是「不限速」（那是有意的开关）。
// ③ **推送不改 pm2 进程定义也能开**：没给 `--apns-*` 参数 / 环境变量时，读 hub.mjs 同目录下的 `secrets/apns.json`。
//    上线只要「新增独立文件 + 换 hub.mjs + 重启」，符合服务器上「改配置只加独立文件」的红线。
//    文件不在 = 没配（跟老服务器一样，不发 caps push）；文件在但不对 = 日志说清楚、不开推送、**不崩**（隧道照常）。
//    日志里只出现路径，不出现密钥内容。
import fs from 'node:fs'
import path from 'node:path'

import { createApns, relayToApns } from './apns.ts'
import type { PushHook } from './hub.ts'

export type Getter = (name: string, dflt?: string) => string | undefined

/** `--per-ip-pending` ↔ `EAS_TUNNEL_PER_IP_PENDING`：连字符换下划线（shell 的变量名里不能有连字符） */
export const envName = (name: string): string => 'EAS_TUNNEL_' + name.toUpperCase().replace(/-/g, '_')

/** 命令行 `--name value` 优先，其次环境变量 */
export function argReader(argv: readonly string[], env: Record<string, string | undefined>): Getter {
  return (name, dflt) => {
    const i = argv.indexOf(`--${name}`)
    return i >= 0 ? argv[i + 1] : (env[envName(name)] ?? dflt)
  }
}

export interface LimitArgs {
  perIpPending?: number
  perIpNewPerWindow?: number
  maxStreamsTotal?: number
  globalBytesPerSec?: number
  agentBytesPerSec?: number
}

/** 限流参数：不传 = 用 hub.ts 的默认值。
 *  计数（来源占位 / 每分钟新建 / 全服流数）要 ≥ 1 的整数 —— **0 会把服务锁死**；
 *  速率（Mbps）要 ≥ 0 的数，**0 = 不限速**。不合格的当没给（用默认值）并记一行：宁可用默认值，也不因为手滑把限流关掉或锁死 */
export function limitsFrom(get: Getter, warn: (m: string) => void): LimitArgs {
  const count = (name: string): number | undefined => {
    const v = get(name)
    if (v === undefined) return undefined
    const n = Number(v)
    if (Number.isInteger(n) && n >= 1) return n
    warn(`--${name} ${JSON.stringify(v)} 不合格（要 ≥ 1 的整数，0 会让服务谁都进不来），用默认值`)
    return undefined
  }
  const mbps = (name: string): number | undefined => {
    const v = get(name)
    if (v === undefined) return undefined
    const n = Number(v)
    if (v.trim() !== '' && Number.isFinite(n) && n >= 0) return (n * 1_000_000) / 8
    warn(`--${name} ${JSON.stringify(v)} 不合格（要 ≥ 0 的数，0 = 不限速），用默认值`)
    return undefined
  }
  return {
    perIpPending: count('per-ip-pending'),
    perIpNewPerWindow: count('per-ip-per-min'),
    maxStreamsTotal: count('max-streams'),
    globalBytesPerSec: mbps('global-mbps'),
    agentBytesPerSec: mbps('agent-mbps')
  }
}

export const DEFAULT_TOPIC = 'com.biily.easterm.ios'
const ID_RE = /^[A-Z0-9]{10}$/
const TOPIC_RE = /^[A-Za-z0-9.-]{3,100}$/

/** 推送配置从哪来、长什么样。keyFile 已是绝对路径 */
export interface ApnsConfig {
  keyFile: string
  keyId: string
  teamId: string
  topic: string
  source: 'args' | 'file'
}

export type ApnsConfigResult = { ok: true; config: ApnsConfig } | { ok: false; off: string; broken: boolean }

/** 推送配置：`--apns-key / --apns-key-id / --apns-team [--apns-topic]`（或同名环境变量）任给一样就只认参数（缺的照旧不开）；
 *  一样都没给才读 `<secretsDir>/apns.json`：`{ "keyFile", "keyId", "teamId", "topic"? }`，keyFile 可以是相对 secrets 目录的路径。
 *  broken = 配了但不对（要用 error 级别记）；没配是正常状态 */
export function apnsConfigFrom(get: Getter, secretsDir: string): ApnsConfigResult {
  const keyFile = get('apns-key')
  const keyId = get('apns-key-id')
  const teamId = get('apns-team')
  const argTopic = get('apns-topic')
  const file = path.join(secretsDir, 'apns.json')
  let cfg: { keyFile: string; keyId: string; teamId: string; topic: string; source: 'args' | 'file' }
  if (keyFile !== undefined || keyId !== undefined || teamId !== undefined) {
    if (!keyFile || !keyId || !teamId) return { ok: false, broken: true, off: '推送没开：--apns-key / --apns-key-id / --apns-team 要配齐三样' }
    cfg = { keyFile, keyId, teamId, topic: argTopic ?? DEFAULT_TOPIC, source: 'args' }
  } else {
    let raw: string
    try {
      raw = fs.readFileSync(file, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { ok: false, broken: false, off: `推送没开（没配 --apns-* 参数，也没有 ${file}）` }
      return { ok: false, broken: true, off: `推送没开：${file} 读不了（${(e as NodeJS.ErrnoException).code ?? '未知错误'}）` }
    }
    let j: unknown
    try {
      j = JSON.parse(raw)
    } catch {
      return { ok: false, broken: true, off: `推送没开：${file} 不是合法的 JSON` }
    }
    const o = (j && typeof j === 'object' && !Array.isArray(j) ? j : {}) as Record<string, unknown>
    const str = (k: string): string | undefined => (typeof o[k] === 'string' && (o[k] as string).length > 0 ? (o[k] as string) : undefined)
    const missing = ['keyFile', 'keyId', 'teamId'].filter((k) => !str(k))
    if (missing.length) return { ok: false, broken: true, off: `推送没开：${file} 缺 ${missing.join(' / ')}（要 { "keyFile", "keyId", "teamId", "topic" }）` }
    if (o.topic !== undefined && !str('topic')) return { ok: false, broken: true, off: `推送没开：${file} 的 topic 要是字符串` }
    const kf = str('keyFile')!
    cfg = { keyFile: path.isAbsolute(kf) ? kf : path.join(secretsDir, kf), keyId: str('keyId')!, teamId: str('teamId')!, topic: str('topic') ?? DEFAULT_TOPIC, source: 'file' }
  }
  if (!ID_RE.test(cfg.keyId) || !ID_RE.test(cfg.teamId) || !TOPIC_RE.test(cfg.topic))
    return { ok: false, broken: true, off: `推送没开：密钥编号 / 团队编号（10 位大写字母数字）/ Bundle ID 格式不对（来自${cfg.source === 'file' ? ' ' + file : '启动参数'}）` }
  return { ok: true, config: cfg }
}

/** 文件 / 目录对同组或别人有任何权限就提醒一句（不拦：权限是部署那一步的事，这里只把问题说出来） */
function looseMode(p: string): boolean {
  try {
    return (fs.statSync(p).mode & 0o077) !== 0
  } catch {
    return false
  }
}

/** 按配置开推送：配了且一切对得上 → PushHook（日志「推送已开」，publish-tunnel.sh 的「期望推送」自检认这几个字）；
 *  否则 undefined，并用 log / error 说清楚为什么没开。**不抛**：推送配错不该把隧道本身带崩 */
export function pushFrom(get: Getter, secretsDir: string, out: { log: (m: string) => void; error: (m: string) => void }): PushHook | undefined {
  const r = apnsConfigFrom(get, secretsDir)
  if (!r.ok) {
    ;(r.broken ? out.error : out.log)(r.off)
    return undefined
  }
  const c = r.config
  let keyPem: string
  try {
    keyPem = fs.readFileSync(c.keyFile, 'utf8')
  } catch (e) {
    out.error(`推送没开：密钥文件 ${c.keyFile} 读不了（${(e as NodeJS.ErrnoException).code ?? '未知错误'}）`)
    return undefined
  }
  try {
    const apns = createApns({ keyPem, keyId: c.keyId, teamId: c.teamId, topic: c.topic, log: out.log })
    if (c.source === 'file') {
      const loose = [
        looseMode(secretsDir) ? `${secretsDir}（应为 700）` : '',
        looseMode(path.join(secretsDir, 'apns.json')) ? `${path.join(secretsDir, 'apns.json')}（应为 600）` : '',
        looseMode(c.keyFile) ? `${c.keyFile}（应为 600）` : ''
      ].filter(Boolean)
      if (loose.length) out.error(`提醒：推送密钥的权限过宽 —— ${loose.join('、')}`)
    }
    out.log(`推送已开（配置来自${c.source === 'file' ? ' secrets/apns.json' : '启动参数'}）`)
    return { send: relayToApns(apns) }
  } catch (e) {
    // createApns 的报错只说类型（apns.ts 的 apnsKey），不带密钥内容
    out.error(`推送没开：密钥不是 EC P-256 私钥（${e instanceof Error ? e.message : String(e)}）`)
    return undefined
  }
}
