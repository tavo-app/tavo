import {applicationHome} from './appHome.ts'
// 直连 `/api/oauth/usage` 取 Claude 额度。**一次普通的 HTTPS GET，不花任何推理 token**
// —— 问的是用户自己账号的用量。
//
// ── 为什么要有这条路（2026-08-23 实测打通，HTTP 200）───────────────────────
// 百分比本来就是服务端下发的，CLI 只是转述，而它唯一会转述出来的出口是
// **statusline** —— 那是交互式 TUI 才有的东西。AI 对话走 `claude -p`，没有状态栏，
// 过去只能吃事件流那条残缺通道（实测：五小时那格连 `utilization` 字段都没有）。
// 当天验证过的三条死路，别再重试：
//   · 起 TUI 不发消息 —— statusline **确实被调用**，但 payload 里没有 `rate_limits` 键
//   · TUI 空跑 100 秒 —— 全程只调用 1 次 statusline，**没有定时拉取**
//   · 发一句极短消息 —— 拿得到，但 `"hi"` 的账单是 48,440 input token / $0.33，
//     地板是系统提示词+工具定义，**发多短都一样**
//
// ── 四条纪律 ───────────────────────────────────────────────────────────────
// 1. **token 只在内存里过一遍，绝不落盘、绝不进日志。** 每次现从 keychain 取 ——
//    CLI 自己会刷新它，我们缓存反而会拿到过期的那份。
// 2. **失败一律安静降级。** 拿不到就是拿不到，事件流那条路还在兜着。
//    为一个百分比弹错误框，比额度条空着更烦人。
// 3. **401 之后退避。** token 过期时每轮对话都去撞一次没有意义，
//    等用户重新登录、CLI 把新 token 写回 keychain。
// 4. **认账号。** 响应本身不带 accountUuid，但 `~/.claude.json` 带。
//    2026-08-23 实测过一次真事故：`/login` 换账号后，落盘的额度快照还是上一个账号的
//    （缓存里 seven_day 94%，接口实际 3%）—— 那已经不是「显示个旧数字」，
//    是**显示别人的额度**。所以每次取数都把 accountUuid 一起带出去比对。
// 5. **用户显式同意才动（2026-10-11，商业化 D4）。** 读别家 CLI 存在钥匙串里的令牌、调非公开接口，
//    是条款风险，所以**默认不做**：同意闸在本文件最底层（`fetchUsage` 第一行），
//    未同意时连钥匙串都不碰、请求一个都不发 —— 不靠界面隐藏。闸门缺省是**关**（失败关闭）：
//    谁都没调 `setUsageConsentGate` 就等于没同意。闸门由 quotaStore 接到 `prefs.quotaApiConsent`。
//    同意从哪来：新安装在首启选择页问；老用户升级时按旧行为迁移为已同意（设置里可撤回），见 shared/firstRunChoice.ts。
//    2026-11-26（首启 A 期 F8）：新装首启确认后还多一道「扣住」（prefs.quotaReleased=false）——同意了也等用户点「额度」才读；
//    系统框被拒 / 没理 → 扣回去（不再每轮重弹），见 shared/firstRunChoice.ts 的 quotaMayRead 与 securityExit.ts。
import { execFile } from 'child_process'
import { classifySecurityExit } from './securityExit.ts'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'

/** keychain 里那条凭证的 service 名。Claude Code 自己写的，别改。 */
const KEYCHAIN_SERVICE = 'Claude Code-credentials'

/** 单次请求的上限。额度是个瞥一眼的东西，卡住不如没有。 */
const TIMEOUT_MS = 8000

/** 撞到 401 之后歇多久再试。token 过期只能等 CLI 刷新，
 *  在那之前每轮对话都去撞一次纯属浪费。 */
const AUTH_BACKOFF_MS = 10 * 60_000

let authBlockedUntil = 0

/** 钥匙串锁着、当时不许弹框（securityExit 的 `locked`）之后歇多久。只在内存里，不写盘、不改放行状态。 */
const LOCKED_BACKOFF_MS = 10 * 60_000
let keychainLockedUntil = 0

/** `security` 等系统授权框的时限。**120 秒**（以前 5 秒：框还没看清就被杀掉，等于替用户点了拒绝）。
 *  超时被杀 = 用户没理，按拒绝处理（见 securityExit.ts）。 */
export const SECURITY_TIMEOUT_MS = 120_000
let securityTimeoutMs = SECURITY_TIMEOUT_MS

/** 读钥匙串用的可执行文件。正式包恒为 `/usr/bin/security`；只有 quotaStore 在「未打包且 EAS_VERIFY=1」时
 *  按 `EAS_VERIFY_SECURITY_BIN` 换成验收用的假 security（验收绝不跑真的那个）。只认绝对路径。 */
let securityBin = '/usr/bin/security'
export function setSecurityBin(bin: string): void {
  if (typeof bin === 'string' && path.isAbsolute(bin)) securityBin = bin
}
/** 验收用：缩短等系统框的时限（模拟「120 秒没理」）。同样只由 quotaStore 在未打包 + EAS_VERIFY=1 时调；只认 1~120000 的整数 */
export function setSecurityTimeoutMs(ms: number): void {
  if (Number.isInteger(ms) && ms > 0 && ms <= SECURITY_TIMEOUT_MS) securityTimeoutMs = ms
}
/** 单测读当前生效的可执行文件路径 */
export function securityBinForTest(): string {
  return securityBin
}

/** 系统框被拒 / 没理：quotaStore 登记 → prefs.holdQuota()（扣回「已同意，还没读取」） */
let keychainDenied: (() => void) | null = null
export function onKeychainDenied(fn: () => void): void {
  keychainDenied = fn
}

/** 同意闸。**缺省返回 false** —— 没接线就等于没同意（失败关闭）。 */
let consentGate: () => boolean = () => false
export function setUsageConsentGate(fn: () => boolean): void {
  consentGate = fn
}

/** 撤回同意时调：清掉本模块里与这把令牌有关的全部内存状态。
 *  （令牌本身从不缓存 —— 纪律 1 —— 这里清的是 401 退避；下次重新同意时从干净状态开始。） */
export function resetUsageState(): void {
  authBlockedUntil = 0
  keychainLockedUntil = 0
}

/** 只在验收实例（EAS_VERIFY=1 且未打包）往 stdout 打一行动作名，给 verify-first-run-consent 证明「未同意时没读钥匙串、没发请求」。
 *  **只有动作名**，令牌、响应、账号一概不打（纪律 1）。开关由 quotaStore 在「未打包 + EAS_VERIFY=1」时打开（同 setSecurityBin），
 *  本文件不读环境变量（零 electron，判不了打包）：正式包里一行都不出。 */
let traceOn = false
export function setUsageTrace(on: boolean): void {
  traceOn = on === true
}
function trace(step: 'gate-closed' | 'keychain-read' | 'request'): void {
  if (traceOn) console.log(`[quota-api] ${step}`)
}

/** 测试注入点：真实实现是 keychain + 全局 fetch。 */
export interface UsageDeps {
  /** `now` 是这次拉取的时刻（锁着时的退避从它起算） */
  readToken: (now?: number) => Promise<string | null>
  fetch: typeof fetch
  readAccountUuid: () => string | null
}

export interface UsageFetch {
  /** 原始响应，交给 shared/quota.ts 的 claudeQuotaFromUsageApi 解析 */
  data: unknown
  /** 这份数据属于哪个账号。取不到就是 null —— 那就别做账号比对，
   *  宁可不比，也不能拿 null 去跟真 uuid 比然后误判成「换账号了」。 */
  accountUuid: string | null
}

/** 从 macOS keychain 取 OAuth access token。**返回值绝不能进日志。**
 *  失败按退出码分三路（securityExit.ts）：没有 → 当没有；拒绝 / 没理 → 通知 quotaStore 扣住；锁着 → 内存退避。 */
function readToken(now: number = Date.now()): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      securityBin,
      ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-w'],
      { timeout: securityTimeoutMs },
      (err, stdout) => {
        const kind = classifySecurityExit(err as { code?: number | string | null; killed?: boolean } | null)
        if (kind === 'denied') keychainDenied?.()
        else if (kind === 'locked') keychainLockedUntil = now + LOCKED_BACKOFF_MS
        if (kind !== 'ok') return resolve(null)
        try {
          const j = JSON.parse(stdout) as { claudeAiOauth?: { accessToken?: string } }
          const t = j.claudeAiOauth?.accessToken
          resolve(typeof t === 'string' && t.length > 0 ? t : null)
        } catch {
          resolve(null)
        }
      }
    )
  })
}

/** 当前登录的是哪个账号。取不到返回 null（见 UsageFetch.accountUuid 的注释）。
 *
 *  这个文件 175KB 量级，一轮对话读一次可以接受；但**别放进热路径**。 */
function readAccountUuid(): string | null {
  try {
    const raw = fs.readFileSync(path.join(applicationHome(), '.claude.json'), 'utf8')
    const j = JSON.parse(raw) as { oauthAccount?: { accountUuid?: string } }
    const id = j.oauthAccount?.accountUuid
    return typeof id === 'string' && id ? id : null
  } catch {
    return null
  }
}

/** 拉一次额度。任何一步不顺就返回 null —— 调用方照旧走事件流那条。 */
export async function fetchUsage(
  now: number = Date.now(),
  depsIn: Partial<UsageDeps> = {}
): Promise<UsageFetch | null> {
  // 同意闸：**第一行**，先于读钥匙串（纪律 5）。闸由 quotaStore 接成 quotaMayRead：同意了且没被扣住
  if (!consentGate()) return trace('gate-closed'), null
  if (now < authBlockedUntil || now < keychainLockedUntil) return null
  const deps: UsageDeps = { readToken, fetch: (...a) => fetch(...a), readAccountUuid, ...depsIn }
  trace('keychain-read')
  const token = await deps.readToken(now)
  if (!token) return null
  // 读钥匙串是异步的（security 子进程），这期间用户可能刚撤回同意 —— 发请求前再判一次
  if (!consentGate()) return null
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS)
  try {
    trace('request')
    const res = await deps.fetch(USAGE_URL, {
      headers: {
        Authorization: `Bearer ${token}`,
        'anthropic-beta': 'oauth-2025-04-20',
        // 不伪装成别的东西，就说明自己是谁在问
        'User-Agent': 'Eas-Term (quota-bar)'
      },
      signal: ctl.signal
    })
    if (res.status === 401 || res.status === 403) {
      authBlockedUntil = now + AUTH_BACKOFF_MS
      return null
    }
    if (!res.ok) return null
    const data = await res.json()
    // 撤回发生在请求途中：结果丢掉，不让它进快照
    if (!consentGate()) return null
    return { data, accountUuid: deps.readAccountUuid() }
  } catch {
    // 断网、代理拦截、超时、响应不是 JSON —— 都不值得惊动用户
    return null
  } finally {
    clearTimeout(timer)
  }
}
