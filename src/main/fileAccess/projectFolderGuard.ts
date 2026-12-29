// 登记项目前拦目录（首启 C 期任务 7，设计稿 4.5 B5 的安全部分；护栏 03b「登记项目前拦目录」）。
//
// 一个文件夹登记成项目 = fsGuard 把它整片当写边界、AI 会话以它为工作目录。所以家目录、userData、
// ~/Eas-Term 与 ~/TAVO、~/.claude 这类位置一旦被登记，等于把写权限放给了一整片（或放给了密钥 / 应用数据）。
// 这里只判「能不能当项目」，四个接口（projects:addViaDialog / pickForFrame / relocate / renameFolder）
// 与起步项目（projects:ensureStarter）共用这一个判据，各写各的迟早对不上。
//
// 规矩：
//   · candidate 必须已经 realResolve（fsGuard.ts）——软链指向 ~/.ssh 要按 ~/.ssh 判；
//   · 比较一律走 fsReadGuard.within：macOS firmlink（/System/Volumes/Data/Users/a = /Users/a）规整 ＋ darwin / win32 大小写折叠；
//   · 判定顺序即规范：wide → private → inside → wiki，先命中先返回；
//   · 只判新登记 / 改路径的那一刻，存量不追溯（已登记的项目照常用）；
//   · 零 electron、零 fs：ctx 由 projects.ts 的 folderGuardCtx() 每次现算后注入，单测直接 import。
import path from 'node:path'
import { sensitiveDirs, sensitiveLocation, within, type Platform } from './fsReadGuard.ts'

export type FolderBlockReason = 'wide' | 'private' | 'inside' | 'wiki'

export interface FolderGuardCtx {
  platform: NodeJS.Platform
  /** app.getPath('home')、os.userInfo().homedir 与 wideRoots.hostHomes()（含 Lab 隔离的 applicationHome），各自 realpath */
  homes: string[]
  userData: string
  /** 家目录下的产品文件夹，**两个名字都在**：~/Eas-Term 与 ~/TAVO（productHome.PRODUCT_HOME_DIR_NAMES，各自 realpath）。
   *  只放当前在用的那一个不行（2026-11-30 第二轮审查 S-6）：新用户退回 0.4.149 再升回来，当前目录会切到 ~/Eas-Term，~/TAVO/assistant 就没人挡了 */
  appHomes: string[]
  /** wideRoots.toolDirsOf：每个 home 的 ~/.claude ~/.codex ~/.eas ~/.omp */
  toolDirs: string[]
  /** realpath 过的临时目录根（wideRoots.tempRootsOf：tmpdir ＋ /tmp /private/tmp /var/tmp /private/var/tmp，darwin 再加 /private/var/folders） */
  tempRoots: string[]
  /** win32：%USERPROFILE%\AppData（realpath）；其余 null */
  winAppData: string | null
  /** 已登记项目根（realpath） */
  projectRoots: string[]
  /** 只读知识库根（realpath） */
  readOnlyBases: string[]
}

export type FolderVerdict = { ok: true } | { ok: false; reason: FolderBlockReason }

// 名单只许加、不许删。/opt（发版前修复 T2 / S4）：Apple 芯片上的 Homebrew 在 /opt/homebrew、MacPorts 在 /opt/local，
// 登记成项目等于把整片包管理器目录放成 AI 的写边界（/usr/local 早就在 /usr 下面拦着）。
// Linux 同理加 /opt（第三方软件）、/snap（snap 包挂载）、/srv（服务数据，归系统服务所有）：和 /var /root /run 一样是整片系统位置，
// 桌面用户的项目不该放在这里；/lib* 多是指向 /usr/lib 的软链，realpath 后已经落在 /usr 里，不另列。
const SYSTEM_DARWIN = ['/System', '/Library', '/Applications', '/usr', '/bin', '/sbin', '/private/etc', '/etc', '/cores', '/dev', '/opt']
const SYSTEM_LINUX = ['/usr', '/etc', '/bin', '/sbin', '/boot', '/proc', '/sys', '/dev', '/var', '/root', '/run', '/opt', '/snap', '/srv']
const SYSTEM_WIN32 = ['Windows', 'Program Files', 'Program Files (x86)', 'ProgramData']

/** 系统目录（绝对路径）。win32 按 candidate 所在的盘算（系统盘不一定是 C:），UNC 路径没有系统目录 */
function systemDirs(candidate: string, platform: Platform): string[] {
  if (platform === 'darwin') return SYSTEM_DARWIN
  if (platform === 'win32') {
    const drive = /^([a-z]:)/i.exec(path.win32.normalize(candidate))?.[1]
    return drive ? SYSTEM_WIN32.map((d) => `${drive}\\${d}`) : []
  }
  return SYSTEM_LINUX
}

/** 卷根 / 卷目录：`/`、darwin 的 `/Volumes` 与 `/Volumes/<x>`、linux 的 `/mnt` `/media` 与它们下面一层（挂载点）、`X:\`、`\\server\share` */
function isVolumeRoot(candidate: string, platform: Platform): boolean {
  if (platform === 'win32') {
    if (/^[a-z]:[\\/]*\.?$/i.test(candidate)) return true
    const n = path.win32.normalize(candidate)
    const trim = (s: string): string => s.replace(/[\\/]+$/, '')
    return trim(path.win32.parse(n).root) === trim(n)
  }
  // firmlink 写法 /System/Volumes/Data 就是 /（同 fsReadGuard 的 canon）；darwin 不区分大小写
  let k = path.posix.normalize(candidate).replace(/\/+$/, '')
  if (platform !== 'darwin') return k === '' || (platform === 'linux' && /^\/(mnt|media)(\/[^/]+)?$/.test(k))
  k = k.replace(/^\/System\/Volumes\/Data(?=\/|$)/i, '').toLowerCase()
  return k === '' || k === '/volumes' || /^\/volumes\/[^/]+$/.test(k)
}

/** a 是不是 b 自己或祖先 */
const covers = (a: string, b: string, p: Platform): boolean => within(b, a, p)
/** a 严格在 b 里面（不含 b 自己） */
const strictlyInside = (a: string, b: string, p: Platform): boolean => within(a, b, p) && !within(b, a, p)

/** Windows 长路径前缀：`\\?\C:\x` → `C:\x`，`\\?\UNC\srv\share` → `\\srv\share`（不剥的话盘符 / UNC 判定与大小写比较全对不上） */
const stripLongPrefix = (s: string): string => s.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '')

/** 路径里有一段叫这个名字（darwin / win32 不区分大小写） */
const hasSegment = (s: string, test: (seg: string) => boolean): boolean => s.split(/[\\/]+/).some(test)

/** candidate 规整后（. / .. / 末尾分隔符都去掉）的最后一段是不是 `.worktrees`。一律折叠大小写：只用来**预筛**，
 *  多放进来几个（linux 上的 `.Worktrees`）无妨，下面 within 照原样精确判；漏掉才会改变结论 */
const namedWorktrees = (candidate: string, api: typeof path.posix): boolean =>
  (api.normalize(candidate).split(/[\\/]+/).filter(Boolean).at(-1) ?? '').toLowerCase() === '.worktrees'

/** 给 ctx 装上「用到才算、算一次」的 projectRoots（发版前修复 T3 / D7）。以前 folderGuardCtx 每次都同步 realpath 全部已登记项目，
 *  其中一个在掉线的 SMB 上，选完目录那一下主进程就可能卡住；而这份名单只在 candidate 正好叫 .worktrees 时才用得上。
 *  判定结果与「先全部 realpath」逐字一致（projectFolderGuard.test.ts 钉着嵌套 / worktree / 软链三类） */
export function withLazyProjectRoots<T extends object>(base: T, roots: () => string[]): T & { projectRoots: string[] } {
  let cached: string[] | null = null
  return Object.defineProperty({ ...base }, 'projectRoots', {
    enumerable: true,
    get: () => (cached ??= roots())
  }) as T & { projectRoots: string[] }
}

/** 这个文件夹能不能当项目。candidate 必须已 realResolve */
export function folderVerdict(rawCandidate: string, ctx: FolderGuardCtx): FolderVerdict {
  const p = ctx.platform
  const candidate = stripLongPrefix(rawCandidate)
  const api = p === 'win32' ? path.win32 : path.posix
  const sys = systemDirs(candidate, p)
  const inTemp = ctx.tempRoots.some((t) => t && strictlyInside(candidate, t, p))

  // wide：一整片
  const anchors = [...ctx.homes, ...ctx.appHomes, ctx.userData, ...ctx.toolDirs, ...ctx.tempRoots].filter(Boolean)
  if (anchors.some((a) => covers(candidate, a, p))) return { ok: false, reason: 'wide' }
  if (isVolumeRoot(candidate, p)) return { ok: false, reason: 'wide' }
  if (sys.some((s) => strictlyInside(s, candidate, p))) return { ok: false, reason: 'wide' }

  // private：密钥、应用数据、系统文件
  const privateRoots = [ctx.userData, ...ctx.toolDirs, ...ctx.appHomes.filter(Boolean).map((h) => api.join(h, 'assistant')), ctx.winAppData ?? ''].filter(Boolean)
  if (privateRoots.some((r) => within(candidate, r, p))) return { ok: false, reason: 'private' }
  if (sensitiveLocation(candidate, ctx.homes, p)) return { ok: false, reason: 'private' }
  if (sensitiveDirs(ctx.homes, p).some((s) => covers(candidate, s, p))) return { ok: false, reason: 'private' }
  // 临时目录根里面的子目录不按系统目录拦（linux 的 /var/tmp 在 /var 下面；验收脚本的项目都建在临时目录里）
  if (!inTemp && sys.some((s) => within(candidate, s, p))) return { ok: false, reason: 'private' }
  if (p === 'darwin') {
    for (const home of ctx.homes) {
      const lib = api.join(home, 'Library')
      if (!within(candidate, lib, p)) continue
      const cloud = ['Mobile Documents', 'CloudStorage'].some((d) => strictlyInside(candidate, api.join(lib, d), p))
      if (!cloud) return { ok: false, reason: 'private' }
    }
  }

  // inside：应用包里、任何 Git 数据目录里、已登记项目的 .worktrees 本身
  if (p === 'darwin' && hasSegment(candidate, (seg) => /\.app$/i.test(seg))) return { ok: false, reason: 'inside' }
  const ci = p === 'darwin' || p === 'win32'
  if (hasSegment(candidate, (seg) => (ci ? seg.toLowerCase() : seg) === '.git')) return { ok: false, reason: 'inside' }
  // 裁定 6（2026-11-27）：别的项目 .worktrees **里面**的子目录放行（用户常把 worktree 当项目开），只拦 .worktrees 本身。
  // 命中的前提是 candidate 规整后的末段就是 .worktrees：不是就一个已登记项目根都不碰（ctx.projectRoots 可能是用到才 realpath 的，
  // 见 withLazyProjectRoots；掉线的网络盘上的项目 realpath 会卡住主进程）
  if (namedWorktrees(candidate, api)) for (const root of ctx.projectRoots) {
    const wt = root && api.join(root, '.worktrees')
    if (wt && within(candidate, wt, p) && within(wt, candidate, p)) return { ok: false, reason: 'inside' }
  }

  // wiki：与只读知识库互相包含（同 wiki/basesIpcCore.overlapsExistingBase 的判法）
  if (ctx.readOnlyBases.some((b) => b && (within(candidate, b, p) || within(b, candidate, p)))) return { ok: false, reason: 'wiki' }

  return { ok: true }
}
