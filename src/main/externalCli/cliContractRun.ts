import { cliInvocation, cliInvocationEnv } from './cliInvocation.ts'
// 契约自检的副作用那一半：跑 --help / --version、读写指纹、决定要不要出声。
// 判定逻辑全在 cliContract.ts（纯函数、可测），这里只负责「去撞」和「记住撞的结果」。
//
// **自检本身必须是廉价且无副作用的**：只跑 --help 和 --version。
// 绝不能跑会启动交互会话的子命令 —— agent.ts 那条注释记着教训
// （曾误用 `claude config list` 启动了真实会话）。
//
// ── 子命令那一层为什么是安全的（2026-11-17）────────────────────────────
// codex 真正依赖的东西（`resume` / `--json` / `--sandbox` / `--skip-git-repo-check`）
// 全在 `codex exec --help` 里，顶层 help 看不到，所以探针必须能下到子命令那一层。
// 这不违反上面那条红线，靠的是**机制而不是自觉**：`--help` 由 probeHelp() 自己追加，
// 调用方只能给子命令名、给不出一条不带 --help 的命令。clap / commander 遇到 --help
// 一律立即打印并退出，不会执行子命令本身（`codex exec --help` 已实测只打印帮助）。
// 要加新探针就只加 sub，永远别在这里拼完整命令行。
import { app } from 'electron'
import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import { promisify } from 'util'

import { PROBE_ENV } from '../probeEnv'
import { contractsFor } from './cliContractDefs.ts'
import { guardedHandle } from '../ipcGuard'
import {
  verdictOf,
  shouldWarn,
  mergeRecord,
  versionNumberOf,
  fallbackDecision,
  shouldReprobe,
  featuresOf,
  featureSupported,
  type CliContract,
  type ContractRecord,
  type HelpTexts,
  type Verdict
} from './cliContract'

const pExecFile = promisify(execFile)
function probeCli(bin: string, args: string[], timeout: number) {
  const launch = cliInvocation(bin, bin, args)
  return pExecFile(launch.command, launch.args, { timeout, env: cliInvocationEnv(PROBE_ENV, launch) })
}



const home = (): string => app.getPath('home')

/** 两个 CLI 的契约。定义本体在 cliContractDefs.ts（那份不 import electron，CI 哨兵读同一份）。 */
export function contracts(): CliContract[] {
  return contractsFor(home())
}

const storeFile = (): string => path.join(app.getPath('userData'), 'cli-contracts.json')

function loadRecords(): Record<string, ContractRecord> {
  try {
    const v = JSON.parse(fs.readFileSync(storeFile(), 'utf8')) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, ContractRecord>) : {}
  } catch {
    return {}
  }
}

function saveRecords(r: Record<string, ContractRecord>): void {
  try {
    fs.writeFileSync(storeFile(), JSON.stringify(r, null, 2))
  } catch (e) {
    console.error('[cliContract] 指纹写入失败（下次自检会当成初次见面）', e)
  }
}

/**
 * 跑一份 help。**`--help` 在这里追加，调用方只能给子命令名** —— 见文件头「子命令那一层为什么是安全的」。
 * 这是机制保证：给不出一条不带 `--help` 收尾的命令，也就不可能拉起交互会话。
 */
async function probeHelp(bin: string, sub: string[]): Promise<string | null> {
  try {
    const r = await probeCli(bin, [...sub, '--help'], 8000)
    return r.stdout + r.stderr // 有些 CLI 把 help 写 stderr
  } catch (e) {
    // 跑不起来分两种：命令不存在（没装）vs 跑了但退非零（装了、help 可能仍在 stderr）
    const out = String((e as { stdout?: string; stderr?: string }).stdout ?? '') +
      String((e as { stderr?: string }).stderr ?? '')
    return out.trim() ? out : null
  }
}

/** 这个契约要跑哪几份 help：顶层 + 探针里出现过的子命令（去重、保持声明顺序）。
 *  从探针推导而不是另立字段 —— 省掉「声明了却没人探 / 探了却没声明」这类对不上的可能。 */
function helpSourcesOf(c: CliContract): string[][] {
  const seen = new Set<string>([''])
  const out: string[][] = [[]]
  for (const p of c.help) {
    const sub = p.sub ?? []
    const k = sub.join(' ')
    if (!k || seen.has(k)) continue
    seen.add(k)
    out.push(sub)
  }
  return out
}

async function probe(c: CliContract): Promise<{ help: HelpTexts; version: string }> {
  const help: HelpTexts = {}
  for (const sub of helpSourcesOf(c)) {
    help[sub.join(' ')] = await probeHelp(c.bin, sub)
    // 顶层就跑不起来 = 没装，别再花时间跑子命令（每条都有 8 秒上限）
    if (sub.length === 0 && help[''] === null) break
  }
  let version = ''
  try {
    const r = await probeCli(c.bin, ['--version'], 5000)
    version = (r.stdout || r.stderr).trim().split('\n')[0] ?? ''
  } catch {
    version = ''
  }
  return { help, version }
}

/**
 * 这个 CLI 在磁盘上还留着哪些版本（给回退挑候选用）。
 *
 * **只读、不建软链、不动用户的任何东西** —— 版本目录是安装器维护的，
 * 我们路过看一眼而已。目录名必须本身是版本号（抠不出来的跳过：那不是安装器放的），
 * 并且对应的可执行文件要真的在。
 */
export function versionsOnDisk(c: CliContract): string[] {
  const v = c.versions
  if (!v) return []
  let names: string[]
  try {
    names = fs.readdirSync(v.root)
  } catch {
    return [] // 根目录不在 = 这台机器不是这种装法，没有候选，不是错误
  }
  return names.filter((n) => {
    if (versionNumberOf(n) !== n) return false
    const p = v.bin ? path.join(v.root, n, v.bin) : path.join(v.root, n)
    try {
      return fs.statSync(p).isFile()
    } catch {
      return false
    }
  })
}

/** 这个版本的可执行文件在哪（拿去当 spawn 的 command —— `cli-entry.mjs` 对绝对路径是放行的）。 */
export function versionBinPath(c: CliContract, version: string): string | null {
  const v = c.versions
  if (!v) return null
  return v.bin ? path.join(v.root, version, v.bin) : path.join(v.root, version)
}

/**
 * 起会话该用哪个可执行文件。**默认 null = 照常用 PATH 里那个。**
 *
 * 只有上次自检判定漂移、且有「验过能用又还在磁盘上」的版本时，才给出它的绝对路径
 * （`cli-entry.mjs` 的 `resolveCliInvocation` 对绝对路径是放行的，claude 与 codex 两条
 * 启动路都经过它）。这样用户不必知道发生了什么，也不用去重装或降级他自己的安装 ——
 * 他终端里的 `claude` 还是指向最新那个，只有 Eas-Term 起的进程用旧版。
 *
 * **不抛异常、不写任何东西**：读不到记录、扫不到目录，一律当作「没有可换的」。
 */
export function fallbackBinFor(id: string): { version: string; bin: string } | null {
  const c = contracts().find((x) => x.id === id)
  if (!c?.versions) return null
  const version = fallbackDecision(loadRecords()[id], versionsOnDisk(c))
  if (!version) return null
  const bin = versionBinPath(c, version)
  return bin ? { version, bin } : null
}

/**
 * 这个 CLI 认不认得某项可选能力（cliContractDefs 的 features）。**拿不准一律 false**：
 * 没自检过、上次漂移、正在用回退版本（回退版本的 help 没探过）、读不到记录都算不认得 —— 调用方据此不拼对应参数。
 */
export function cliFeatureSupported(id: string, name: string): boolean {
  try {
    if (fallbackBinFor(id)) return false
    return featureSupported(loadRecords()[id], name)
  } catch {
    return false
  }
}

/**
 * 起会话时顺手复查一遍契约（节流，见 `REPROBE_AFTER_MS`）。
 *
 * **不 await、不抛、不影响这次会话。** 这是背景维护：这次用的版本已经定了，
 * 复查的结论给**下一次**会话用 —— 用户在 app 运行期间升级了 CLI 时，靠它把结论跟上，
 * 而不是非等到重启 Eas-Term。代价是升级后的第一次会话仍按旧结论走，
 * 换来的是最高频操作一秒都没变慢。
 */
export function maybeReprobe(): void {
  try {
    if (!shouldReprobe(loadRecords(), Date.now())) return
    void checkContracts().catch(() => {}) // 自检失败不该惊动任何人
  } catch {
    // 连记录都读不了就算了，下次再说
  }
}

/**
 * 给界面看的回退状态：`{ claude: '2.1.261' }` 表示这家正在用回退版本；没回退的**不出现**。
 *
 * **只给版本号，不给技术细节。** 缺了哪几条探针、指纹是什么，对用户没有意义，
 * 那些留在日志与 CI 里给开发者看（同 crashReports.ts 的白名单精神）。
 */
export function fallbackStatus(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const c of contracts()) {
    const fb = fallbackBinFor(c.id)
    if (fb) out[c.id] = fb.version
  }
  return out
}

/** 只读、无参、无副作用，没有注册顺序依赖，放 whenReady 里哪儿都行。 */
export function registerCliContractHandlers(): void {
  guardedHandle('cliContract:status', () => fallbackStatus())
}

export interface ContractCheck {
  id: string
  verdict: Verdict
  /** 这次要不要打扰用户 */
  warn: boolean
  /** 我们写东西的那几个落点，现在还在不在 —— 写进去 ≠ 生效，落点没了就是白写 */
  paths: { what: string; path: string; exists: boolean }[]
}

/** 跑一遍自检。**不抛异常** —— 自检本身失败不该影响任何功能。 */
export async function checkContracts(): Promise<ContractCheck[]> {
  const prev = loadRecords()
  let next = prev
  const out: ContractCheck[] = []
  for (const c of contracts()) {
    const { help, version } = await probe(c)
    const verdict = verdictOf(c, help, version)
    const warn = shouldWarn(prev[c.id]?.fingerprint, verdict)
    next = mergeRecord(next, c.id, verdict, Date.now(), c.features ? featuresOf(c, help) : undefined)
    const paths: ContractCheck['paths'] = []
    const add = (what: string, p?: string): void => {
      if (p) paths.push({ what, path: p, exists: fs.existsSync(p) })
    }
    // 只在装了的时候查落点：没装的 CLI 落点当然不存在，报出来是噪音
    if (verdict.k !== 'absent') {
      add('配置', c.configFile)
      add('常驻指引', c.ruleFile)
      add('skill 目录', c.skillDir)
    }
    out.push({ id: c.id, verdict, warn, paths })
  }
  saveRecords(next)
  return out
}
