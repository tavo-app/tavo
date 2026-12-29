import {isolatedApplicationHome} from './appHome.ts'
import { spawn } from 'child_process'
import os from 'os'
import path from 'path'

/**
 * 用户级 CLI 的常见安装位置。**唯一一份候选清单。**
 *
 * 顺序即优先级：`~/.local/bin` 放第一是因为它是 Claude Code / Codex 原生
 * 安装器的落点，也是「升级之后突然找不到」这类事故的高发地。
 *
 * 纯函数（home / platform / env 都从参数进）是为了能单测 —— 主进程里
 * `app.getPath('home')` 不跟随 `$HOME`，测试里没法伪造。
 */
export function userBinDirs(
  home: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv
): string[] {
  // **按目标平台选 path 实现，而不是跟着当前进程走** —— 否则 mac 上跑
  // Windows 分支会拼出 `C:\Users\me\AppData\Roaming/npm` 这种混血路径，
  // 生产行为没错但测不了，等于这条分支永远没人验。
  const P = platform === 'win32' ? path.win32 : path.posix
  const j = (...seg: string[]): string => P.join(home, ...seg)
  if (platform === 'win32') {
    const appData = env.APPDATA || j('AppData', 'Roaming')
    const localAppData = env.LOCALAPPDATA || j('AppData', 'Local')
    return [
      j('.local', 'bin'),
      P.join(appData, 'npm'),
      P.join(localAppData, 'Microsoft', 'WindowsApps'),
      'C:\\Program Files\\nodejs'
    ]
  }
  return [
    j('.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    j('.claude', 'local'), // `claude migrate-installer` 的落点，2.x 之前的用户还留着
    j('.bun', 'bin'),
    j('.npm-global', 'bin'),
    j('.volta', 'bin'),
    '/usr/bin'
  ]
}

/**
 * 拼探测用的 PATH：写死候选 → 登录 shell 的 PATH → 进程自带的，去重去空。
 *
 * **空段必须丢掉** —— POSIX 下 PATH 里的空项等于「当前目录」，
 * 而探测是拿用户的 cwd 跑的，等于给了任意目录下同名脚本一次执行机会。
 */
export function buildProbePath(
  dirs: string[],
  loginPath: string | null,
  basePath: string,
  delim: string = path.delimiter,
  /** 最后才接的目录（随包的 CLI）：用户自己装的 / 托管更新的版本一律优先，随包的只在「什么都没装」时兜底 */
  tail: string[] = []
): string {
  const seen = new Set<string>()
  const out: string[] = []
  const push = (d: string): void => {
    if (!d || seen.has(d)) return
    seen.add(d)
    out.push(d)
  }
  for (const d of dirs) push(d)
  for (const d of (loginPath ?? '').split(delim)) push(d)
  for (const d of (basePath ?? '').split(delim)) push(d)
  for (const d of tail) push(d)
  return out.join(delim)
}

/** 包住登录 shell 输出的标记。rc 文件会打 banner / 补全提示 / p10k 的转义序列，
 *  不加标记就会把那些噪声当成 PATH。 */
const MARK = '__EAS_PATH__'

/** 从登录 shell 的整段输出里取出 PATH。取不到返回 null（宁可退回候选目录）。 */
export function parseLoginPath(out: string): string | null {
  const m = out.match(new RegExp(`${MARK}([\\s\\S]*?)${MARK}`))
  const v = m?.[1]?.trim()
  return v ? v : null
}

const HOME = os.homedir()

export const PROBE_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  ...(isolatedApplicationHome() ? { HOME: isolatedApplicationHome() } : {}),
  PATH: buildProbePath(
    userBinDirs(HOME, process.platform, process.env),
    null,
    process.env.PATH ?? ''
  )
}

let applied = false

// 随 Eas-Term 一起装的 CLI 所在目录（目前只有 Codex，见 codexBundle.ts）。
// **默认排在 PATH 最后**（用户自己装的优先）；只有启动时发现「PATH 上排第一的那份 codex 跑不起来」，
// 才提到托管版本之后、用户目录之前（`front`，见 codexFallback.ts）。
let bundledCliPaths: string[] = []
let bundledFront = false
export function getBundledCliPaths(): string[] { return [...bundledCliPaths] }
export function isBundledCliFront(): boolean { return bundledFront }
/** 随包目录在 PATH 里的位置：托管目录之后接 head，或排到 tail */
function bundledPlacement(): { head: string[]; tail: string[] } {
  return bundledFront ? { head: bundledCliPaths, tail: [] } : { head: [], tail: bundledCliPaths }
}
export function setBundledCliPaths(dirs: string[], front = false): void {
  const old = new Set(bundledCliPaths)
  bundledCliPaths = [...dirs]
  bundledFront = front
  const { head, tail } = bundledPlacement()
  // 先把旧的随包目录从现有 PATH 里摘掉，再按新位置放回去（buildProbePath 按首次出现去重，所以不摘的话「提前」会生效、「退回」不会）
  const base = (PROBE_ENV.PATH ?? '').split(path.delimiter).filter((d) => !old.has(d) && !bundledCliPaths.includes(d)).join(path.delimiter)
  PROBE_ENV.PATH = buildProbePath([...managedCliPaths, ...head], null, base, path.delimiter, tail)
}

// 本次应用启动选定的托管版本。后台下载不能调用此函数或改变这些路径。
let managedCliPaths: string[] = []
export function getManagedCliPaths(): string[] { return [...managedCliPaths] }
let managedClaudeEntryTags = new Map<string,string>()
export function getManagedClaudeEntryTag(canonicalBinary:string):string|undefined { return managedClaudeEntryTags.get(canonicalBinary) }
export function setManagedCliPaths(dirs: string[], bootPins?: ReadonlyMap<string,string>): void {
  // Copy only active entries, after boot() persisted successfully. Download and rollback
  // cannot repin a running app; an unpinned install remains usable outside this diagnostic.
  managedClaudeEntryTags = new Map([...bootPins ?? []].filter(([bin])=>dirs.includes(path.dirname(bin))))
  managedCliPaths = [...dirs]
  const { head, tail } = bundledPlacement()
  PROBE_ENV.PATH = buildProbePath([...managedCliPaths, ...head], null, PROBE_ENV.PATH ?? '', path.delimiter, tail)
  // Eas-Term 自己管理更新时间；不让 Claude 的后台更新绕过重启生效语义。
  PROBE_ENV.DISABLE_AUTOUPDATER = '1'
}

/**
 * 问登录 shell 要一次真实的 `$PATH`，合并进 `PROBE_ENV`。
 *
 * **就地改 `PROBE_ENV.PATH`，不返回新对象** —— 各处是
 * `import { PROBE_ENV }` 之后直接当 env 用的，换对象它们看不见。
 *
 * `-lic`：`-l` 读 `.zprofile`/`.zlogin`，`-i` 才读 `.zshrc` ——
 * 而绝大多数人的 PATH 恰恰写在 `.zshrc` 里。代价是会吃到交互式 rc 的输出，
 * 所以用 `MARK` 把 PATH 夹出来。
 *
 * 失败一律沉默：拿不到就继续用写死候选，**绝不能让探测这条路整个挂掉**。
 */
export function applyLoginShellPath(timeoutMs = 4000): Promise<boolean> {
  if (process.platform === 'win32' || applied) return Promise.resolve(false)
  applied = true
  return new Promise((resolve) => {
    let out = ''
    let done = false
    const finish = (ok: boolean): void => {
      if (done) return
      done = true
      resolve(ok)
    }
    let proc: ReturnType<typeof spawn>
    try {
      proc = spawn(process.env.SHELL || '/bin/zsh', ['-lic', `printf '${MARK}%s${MARK}' "$PATH"`], {
        stdio: ['ignore', 'pipe', 'ignore'],
        env: process.env
      })
    } catch {
      finish(false)
      return
    }
    const timer = setTimeout(() => {
      proc.kill()
      finish(false)
    }, timeoutMs)
    proc.stdout?.on('data', (d: Buffer) => (out += d.toString()))
    proc.on('error', () => {
      clearTimeout(timer)
      finish(false)
    })
    proc.on('close', () => {
      clearTimeout(timer)
      const login = parseLoginPath(out)
      if (!login) return finish(false)
      const { head, tail } = bundledPlacement()
      PROBE_ENV.PATH = buildProbePath(
        [...managedCliPaths, ...head, ...userBinDirs(HOME, process.platform, process.env)],
        login,
        process.env.PATH ?? '',
        path.delimiter,
        tail
      )
      finish(true)
    })
  })
}
