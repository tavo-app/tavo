// TAVO harness 的契约层：只**解析与记录**上游说了什么，不决定会话行为。
//
// 为什么需要它：我们有一批抄死上游内部契约的东西（`--tools` 名单、设置键、事件形状）。
// 上游删掉一个工具名时，`--tools` 会让**每一次 `session/new` 失败**，而用户看到的是
// provider 侧的报错 —— 2026-09-02 与 2026-11-05 两次都是同一个型：登录明明成功，
// 一发消息就 401/握手失败。所以这里把「二进制点名的未知名」解析出来，
// 交给 transport 做一次**只做减法**的自愈重试。
//
// 第二件事是**证据**：启动时（后台、不阻塞）跑三条只读命令，把版本与两处计数落盘。
// 它不阻断任何会话 —— 探不到就记探不到，让人在「用户说坏了」时有一份真实记录可看。
//
// 零 electron import：与 `modelProbe.ts` / `transport.ts` 一样要能在 `node --test` 下裸跑。

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import type { HostPaths } from '../../../shared/agentChat.ts'
import { OMP_PINNED_VERSION, ompBaseEnv, ompBinPathOrNull, parseOmpVersion } from './paths.ts'
import type { OmpRunner } from './modelProbe.ts'

/** 上游文案（`packages/coding-agent/src/cli/args.ts` 的 `validateToolNames`）：
 *  · `Unknown tool(s) in --tools: <missing>. Built-in tools: <全部内建>.`
 *  · `Built-in tool(s) unavailable in this session: <missing>.`
 *  ⚠️ `Built-in tools:` 后面是**允许清单**，不是被拒清单 —— 所以必须按句子取，
 *  不能把整段 message 里的工具名都当未知名（那样会把好工具删掉）。 */
const REJECT_PATTERNS: readonly RegExp[] = [
  /unknown tools? in --tools:\s*([^.\n]+)/i,
  /unavailable in this session:\s*([^.\n]+)/i
]

const TOOL_NAME = /^[a-z0-9_]+$/

/** 从一段错误文本里取出被上游拒绝的工具名。取不到 → `[]`（**不猜**）。
 *  `--tools` 只收内建工具的 snake_case 名，别的形状一律丢掉。 */
export function parseToolRejects(message: string): string[] {
  const out: string[] = []
  for (const re of REJECT_PATTERNS) {
    const m = re.exec(message)
    if (!m) continue
    for (const raw of m[1].split(/[,\s]+/)) {
      const name = raw.trim()
      if (TOOL_NAME.test(name) && !out.includes(name)) out.push(name)
    }
  }
  return out
}

// ── 契约报告 ────────────────────────────────────────────────────────────────

export interface OmpContractReport {
  /** `omp --version` 解析出的版本；读不到为 null */
  version: string | null
  /** 探针运行时**应用钉死的**版本。报告会跨 app 升级留在 userData 里，
   *  换了包之后这份报告就作废了 —— 用它判断「这份报告还是这一版 app 写的吗」。 */
  pinned: string
  /** `omp models ls --json`：空清单是**确切答案**（一个厂商都没连），不是失败 */
  models: { ok: boolean; count: number }
  /** `omp auth-broker list --json` */
  providers: { ok: boolean; count: number }
  checkedAt: number
}

type Deps = { run?: OmpRunner; binPath?: (host: HostPaths) => string | null; now?: () => number }

const defaultRun: OmpRunner = (bin, args, opts, cb) => {
  execFile(bin, args, opts, (err, stdout) => cb(err, String(stdout ?? '')))
}

const CLI_TIMEOUT_MS = 12_000
const MAX_BUFFER = 8 * 1024 * 1024

/** 跑一条短命命令；任何失败（起不来 / 超时 / 非零退出 / 抛异常）都折算成 null。 */
function outputOrNull(bin: string, args: string[], env: Record<string, string>, run: OmpRunner): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      run(bin, args, { env, timeout: CLI_TIMEOUT_MS, maxBuffer: MAX_BUFFER }, (err, stdout) => resolve(err ? null : stdout))
    } catch {
      resolve(null)
    }
  })
}

function countModels(stdout: string | null): { ok: boolean; count: number } {
  if (stdout === null) return { ok: false, count: 0 }
  try {
    const j = JSON.parse(stdout) as { models?: unknown }
    return Array.isArray(j?.models) ? { ok: true, count: j.models.length } : { ok: false, count: 0 }
  } catch {
    return { ok: false, count: 0 }
  }
}

function countProviders(stdout: string | null): { ok: boolean; count: number } {
  if (stdout === null) return { ok: false, count: 0 }
  try {
    const j = JSON.parse(stdout) as unknown
    return Array.isArray(j) ? { ok: true, count: j.length } : { ok: false, count: 0 }
  } catch {
    return { ok: false, count: 0 }
  }
}

/** 三条只读命令的体检结果。**永不抛**；没有二进制时全 false。
 *
 *  **不做 ACP 握手**（与 spec 的初稿不同，见 ledger ruling）：握手要自己起进程说 JSON-RPC，
 *  而这件事 `scripts/check-omp-bundle.mjs` 在打包前已经做过一遍，会话期真正被拒时也有
 *  `transport` 的自愈兜底。在运行期再实现一份 ACP 客户端，只为了一句「自检」，
 *  复杂度远大于它带来的信息。 */
export async function probeContract(host: HostPaths, deps: Deps = {}): Promise<OmpContractReport> {
  const checkedAt = (deps.now ?? Date.now)()
  const bin = (deps.binPath ?? ompBinPathOrNull)(host)
  if (!bin) return { version: null, pinned: OMP_PINNED_VERSION, models: { ok: false, count: 0 }, providers: { ok: false, count: 0 }, checkedAt }
  const env = ompBaseEnv(host)
  const run = deps.run ?? defaultRun
  const [v, m, p] = await Promise.all([
    outputOrNull(bin, ['--version'], env, run),
    outputOrNull(bin, ['models', 'ls', '--json'], env, run),
    outputOrNull(bin, ['auth-broker', 'list', '--json'], env, run)
  ])
  return {
    version: v === null ? null : parseOmpVersion(v),
    pinned: OMP_PINNED_VERSION,
    models: countModels(m),
    providers: countProviders(p),
    checkedAt
  }
}

/** `<userData>/omp/contract.json`。与 `tool-rejects.json` 同目录：都是 omp 的「我们这边的记录」。 */
function reportFile(userData: string): string {
  return path.join(userData, 'omp', 'contract.json')
}

/** 读回报告。**形状不对就当没有** —— 旧版本或手改过的文件不该拿垃圾版本号去误报版本不符。 */
export function readContractReport(userData: string): OmpContractReport | null {
  try {
    const raw = JSON.parse(fs.readFileSync(reportFile(userData), 'utf8')) as unknown
    const r = raw as Partial<OmpContractReport> | null
    if (!r || typeof r !== 'object') return null
    const cell = (v: unknown): boolean => !!v && typeof v === 'object' && typeof (v as { ok?: unknown }).ok === 'boolean' && typeof (v as { count?: unknown }).count === 'number'
    const version = r.version === null || typeof r.version === 'string' ? r.version : undefined
    // 没有 `pinned` = 旧版应用写的报告（2026-11-05 之前的格式）—— 当没有，别拿它的版本号判版本不符。
    if (version === undefined || typeof r.pinned !== 'string' || !cell(r.models) || !cell(r.providers) || typeof r.checkedAt !== 'number') return null
    return {
      version,
      pinned: r.pinned,
      models: { ok: r.models!.ok, count: r.models!.count },
      providers: { ok: r.providers!.ok, count: r.providers!.count },
      checkedAt: r.checkedAt
    }
  } catch {
    return null
  }
}

/** 原子写（0600）。**失败不抛** —— 报告只是证据，不能因为它让启动路径抛错。 */
export function writeContractReport(userData: string, report: OmpContractReport): void {
  const file = reportFile(userData)
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(report, null, 2), { mode: 0o600 })
    fs.renameSync(`${file}.tmp`, file)
  } catch {
    /* 见上 */
  }
}

/** 报告的新鲜期。一天一次足够：它是「用户说坏了」时的证据，不是实时监控。 */
export const CONTRACT_TTL_MS = 24 * 60 * 60 * 1000

/** 要不要跑一次探针。**只在没有报告或报告过期时** —— 每次启动都探一遍纯属浪费
 *  （一次三条子进程）。 */
export function shouldProbe(report: OmpContractReport | null, now: number): boolean {
  return !report || now - report.checkedAt >= CONTRACT_TTL_MS
}
