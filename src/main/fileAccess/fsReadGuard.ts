// fs:readDir / fs:openPath 的守卫（2026-10-11，渲染层爆炸半径收口 A）。
//
// 为什么不直接套 fsGuard：fsGuard 管的是「写」，根只有项目根 + 知识库根，而这两条通道的
// 合法调用方本来就会碰到根外面的路径 —— 全仓 grep 过：
//   readDir  ← 文件树（项目根 / 知识库根 / **skill 目录**，后者在 ~/.claude/skills 下）、
//              图片查看器（被打开图片所在目录，图片可能来自终端链接 → 任意位置）、
//              画布插入菜单、对话输入框 @ 候选、快照查找（项目根下）。
//   openPath ← 终端里 Cmd+点击的路径（终端打印出来的任何位置）、文件树「用默认应用打开」。
// 用 fsGuard 的根当白名单会直接弄坏图片查看器、skill 面板和终端链接；而放宽 fsGuard 的根
// 是 01-系统上下文 的红线（会把 fs:* 的所有写操作一起放宽）。所以这里是两条**更窄、各管一件事**
// 的规则，不碰 fsGuard：
//
//   readDir  —— 拒绝列「凭证 / 浏览器资料 / 钥匙串」这类目录（攻击者拿到目录列表就知道私钥文件叫什么）。
//   openPath —— 拒绝**把可执行物交给系统启动**（.app / .command / .sh / .exe / .lnk …，以及 unix 上
//              无扩展名带执行位的文件）。shell.openPath 的真实风险不是「看到了什么」，而是
//              「渲染层先用 fs:writeTextFile 在项目里写一个 x.command，再 openPath 它」= 任意代码执行。
//              挡下来的改为在访达中显示，让用户自己决定要不要运行。
//
// 零 electron、零 fs：路径解析与 stat 由调用方注入，单测直接 import。
import path from 'node:path'

export type Platform = NodeJS.Platform

/** 相对用户主目录的敏感目录（用 / 分隔，比较时按平台规范化）。只列目录 —— readDir 只读目录。 */
const SENSITIVE_COMMON = ['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.azure', '.config/gcloud', '.password-store', '.appstoreconnect', '.config/gh', '.config/rclone']

/** 相对用户主目录的敏感**文件**（内容读取通道 fs:readTextFile / readImageFile / readBinary 用；目录规则对它们同样生效）。
 *  都是「里面直接就是凭证」的文件：包管理器令牌、git 凭据、各 AI CLI 的登录令牌。 */
const SENSITIVE_FILES = ['.netrc', '.npmrc', '.pypirc', '.git-credentials', '.codex/auth.json', '.claude/.credentials.json', '.config/gh/hosts.yml', '.config/rclone/rclone.conf']
const SENSITIVE_DARWIN = [
  'Library/Keychains',
  'Library/Cookies',
  'Library/Safari',
  'Library/Mail',
  'Library/Messages',
  'Library/Containers/com.apple.Safari',
  'Library/Application Support/Google/Chrome',
  'Library/Application Support/Chromium',
  'Library/Application Support/BraveSoftware',
  'Library/Application Support/Microsoft Edge',
  'Library/Application Support/Arc',
  'Library/Application Support/Firefox'
]
const SENSITIVE_WIN32 = [
  'AppData/Roaming/Microsoft/Credentials',
  'AppData/Local/Microsoft/Credentials',
  'AppData/Roaming/Microsoft/Protect',
  'AppData/Local/Google/Chrome/User Data',
  'AppData/Local/Microsoft/Edge/User Data',
  'AppData/Local/BraveSoftware',
  'AppData/Roaming/Mozilla/Firefox'
]
const SENSITIVE_LINUX = ['.mozilla', '.config/google-chrome', '.config/chromium', '.config/BraveSoftware', '.config/microsoft-edge', '.local/share/keyrings']
/** 与 home 无关的绝对位置 */
const SENSITIVE_ABSOLUTE_DARWIN = ['/Library/Keychains']

function sensitiveRelatives(platform: Platform): string[] {
  if (platform === 'darwin') return [...SENSITIVE_COMMON, ...SENSITIVE_DARWIN]
  if (platform === 'win32') return [...SENSITIVE_COMMON, ...SENSITIVE_WIN32]
  return [...SENSITIVE_COMMON, ...SENSITIVE_LINUX]
}

function pathApi(platform: Platform): typeof path.posix {
  return platform === 'win32' ? path.win32 : path.posix
}

/** macOS（默认 APFS）与 Windows 文件名大小写不敏感：`~/.SSH` 就是 `~/.ssh`，比较前统一小写。 */
function fold(p: string, platform: Platform): string {
  return platform === 'darwin' || platform === 'win32' ? p.toLowerCase() : p
}

/** macOS：`/System/Volumes/Data/Users/a` 与 `/Users/a` 是同一处（firmlink，**不是符号链接**，realpath 不会把它们统一）。
 *  不规整的话，用 Data 卷前缀写法就能绕过所有按主目录前缀判的名单（`~/.ssh/id_rsa` 照样读得到）；实测 `realpathSync.native` 两种写法都原样返回 */
function canon(p: string, platform: Platform): string {
  return platform === 'darwin' ? p.replace(/^\/System\/Volumes\/Data(?=\/|$)/i, '') || '/' : p
}

/** child 是不是在 parent 之下（含它自己）：先规整 firmlink、再按平台折叠大小写。凭证名单与 denyRoots 共用这一个比较 */
export function within(child: string, parent: string, platform: Platform): boolean {
  const api = pathApi(platform)
  const c = fold(canon(api.normalize(child), platform), platform)
  const p = fold(canon(api.normalize(parent), platform), platform).replace(/[\\/]+$/, '')
  return c === p || c.startsWith(p + api.sep)
}

/** 命中敏感目录时返回命中的那条规则（绝对路径），否则 null。
 *  `realPath` 必须已经 realpath 过（软链指向 ~/.ssh 也要算），`homes` 传所有可能的主目录
 *  （os.homedir 与 Lab 隔离的 applicationHome 可能不同，两边都算）。 */
export function sensitiveLocation(realPath: string, homes: readonly string[], platform: Platform): string | null {
  for (const c of sensitiveDirs(homes, platform)) if (within(realPath, c, platform)) return c
  return null
}

/** 敏感目录的完整名单（绝对路径）。sensitiveLocation 判「在不在里面」；拦目录（projectFolderGuard）还要判「是不是装着它」，所以单独转出口 */
export function sensitiveDirs(homes: readonly string[], platform: Platform): string[] {
  const api = pathApi(platform)
  const candidates: string[] = []
  for (const home of new Set(homes.filter(Boolean))) {
    for (const rel of sensitiveRelatives(platform)) candidates.push(api.join(home, ...rel.split('/')))
  }
  if (platform === 'darwin') candidates.push(...SENSITIVE_ABSOLUTE_DARWIN)
  return candidates
}

/** 内容读取通道（fs:readTextFile / readImageFile / readBinary）的守卫：命中敏感目录（目录规则）或敏感文件（上面的清单）就返回命中的规则。
 *  同 sensitiveLocation：`realPath` 必须已 realpath（软链指向 ~/.ssh/id_rsa 也要算）。 */
export function sensitiveFileLocation(realPath: string, homes: readonly string[], platform: Platform): string | null {
  const dir = sensitiveLocation(realPath, homes, platform)
  if (dir) return dir
  const api = pathApi(platform)
  for (const home of new Set(homes.filter(Boolean))) {
    for (const rel of SENSITIVE_FILES) {
      const f = api.join(home, ...rel.split('/'))
      if (within(realPath, f, platform)) return f
    }
  }
  return null
}

/** 敏感**文件**的完整名单（绝对路径，按家目录拼好），与 `sensitiveDirs` 同形。`sensitiveFileLocation` 判「在不在里面」；
 *  宿主审批（`agentChat/acp/approvalPolicy.ts`）还要判「某个目录是不是装着它」（对 `~/.codex` 做 search 会带出 auth.json），所以单独转出口。
 *  只读同一份 `SENSITIVE_FILES`，不另立名单（`fsReadGuard.test.ts` 钉着两边一致） */
export function sensitiveFiles(homes: readonly string[], platform: Platform): string[] {
  const api = pathApi(platform)
  const out: string[] = []
  for (const home of new Set(homes.filter(Boolean))) {
    for (const rel of SENSITIVE_FILES) out.push(api.join(home, ...rel.split('/')))
  }
  return out
}

/** 交给系统打开就等于「运行」的类型。按平台分：.js 在 Windows 上由 WSH 直接执行，在 macOS 上只是文本。 */
const LAUNCH_EXT_UNIX = new Set([
  'app', 'command', 'tool', 'terminal', 'scpt', 'scptd', 'applescript', 'workflow', 'action', 'pkg', 'mpkg',
  'webloc', 'inetloc', 'fileloc', 'url', 'prefpane', 'kext', 'mobileconfig', 'osax', 'saver', 'qlgenerator',
  'shortcut', 'wflow', 'plugin', 'xpc', 'appex', 'systemextension', 'dext', 'desktop', 'appimage', 'run',
  'sh', 'bash', 'zsh', 'csh', 'tcsh', 'ksh', 'fish', 'py', 'pyw', 'pyc', 'pyz', 'rb', 'pl', 'jar'
])
const LAUNCH_EXT_WIN32 = new Set([
  'exe', 'com', 'bat', 'cmd', 'ps1', 'psm1', 'psd1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'ws', 'msc', 'msi',
  'msp', 'mst', 'scr', 'pif', 'hta', 'cpl', 'lnk', 'reg', 'inf', 'appref-ms', 'application', 'gadget', 'jnlp',
  'library-ms', 'settingcontent-ms', 'search-ms', 'searchconnector-ms', 'chm', 'sct', 'url', 'website', 'xbap',
  'py', 'pyw', 'pyz', 'jar', 'appx', 'msix', 'appxbundle', 'msixbundle', 'diagcab'
])

export interface OpenTargetInfo {
  isDir: boolean
  isFile: boolean
  /** stat 的 mode；只用执行位 */
  mode: number
}

/** 判断一个路径交给 shell.openPath 是否等于「启动程序」。是则返回 'launch'，否则 null。
 *  `names` 传要检查的所有名字（调用方传进来的原名 + realpath 后的真名 —— 一个叫 notes.txt 的软链
 *  可以指向 evil.command，两个都要看）。 */
export function launchKind(names: readonly string[], info: OpenTargetInfo, platform: Platform): 'launch' | null {
  const api = pathApi(platform)
  const exts = platform === 'win32' ? LAUNCH_EXT_WIN32 : LAUNCH_EXT_UNIX
  for (const n of names) {
    const ext = api.extname(n).slice(1).toLowerCase()
    if (ext && exts.has(ext)) return 'launch'
  }
  // unix：无扩展名 + 有执行位的普通文件，访达会直接丢给「终端」运行。
  // 只认「无扩展名」：exFAT U 盘、SMB 共享上每个文件都显示 0777，按执行位一刀切会把那里的
  // PDF、图片全部打不开。
  if (platform !== 'win32' && info.isFile && (info.mode & 0o111) !== 0) {
    if (names.some((n) => !api.extname(api.basename(n)))) return 'launch'
  }
  return null
}
