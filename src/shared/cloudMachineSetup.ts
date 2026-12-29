// 「填 IP 就能用」（2026-12-21）：添加机器新链路两端共用的类型与纯函数。零依赖，渲染层与主进程都能引。
// 状态机在主进程（main/cloudExecution/machineSetup.ts），界面只照着 SetupView 画；视图里永远没有密码。

export const DEFAULT_ACCOUNT = 'eas-runner'
/** 那台机器上放项目的总文件夹；每个项目的文件夹建在它下面 */
export function defaultWorkRoot(account: string, mac = false): string { return `${homeOf(account, mac)}/tavo-work` }
export function defaultRunnerPath(account: string, mac = false): string { return `${homeOf(account, mac)}/tavo-runner/runner.py` }
const homeOf = (account: string, mac: boolean): string => `${mac ? '/Users' : '/home'}/${account.trim() || DEFAULT_ACCOUNT}`
/** 装在 Mac 上的那些（2026-12-22）：家目录在 /Users 下，Linux 上不会有 */
export const isMacPath = (runnerPath: string): boolean => runnerPath.startsWith('/Users/')
/** 登录之前猜对面是不是 Mac：Debian / Ubuntu 的 SSH 会带上发行版后缀，Mac 自报的只有光秃秃的版本号；再加上在局域网里。
 *  只用来决定先怎么问（用户名 / 哪些话），登录之后以 `uname` 为准。 */
export const looksLikeMac = (banner: string, host: string): boolean => /^SSH-2\.0-OpenSSH_\d+\.\d+\s*$/.test(banner) && isPrivateIp(host)

/** 直连的机器：没有 SSH 别名，地址就是 IPv4，用应用自己的钥匙登录专用账号（sshDirect.ts） */
export interface SshDirect { user: string; port: number }
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/
export const isIpv4 = (v: unknown): v is string => typeof v === 'string' && IPV4.test(v)
const isPort = (v: unknown): v is number => Number.isInteger(v) && Number(v) >= 1 && Number(v) <= 65535
/** 登录服务器用的用户名（root / ubuntu / ec2-user…）：以字母或下划线开头，进 argv 前一定过这里 */
export const isLoginUser = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z_][a-zA-Z0-9_.-]{0,31}$/.test(v)

/** undefined = 不是直连（走别名）；null = 有这个字段但不合格 */
export function parseSshDirect(alias: unknown, raw: unknown): SshDirect | undefined | null {
  if (raw === undefined) return undefined
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const { user, port } = raw as Record<string, unknown>
  return isIpv4(alias) && isLoginUser(user) && isPort(port) ? { user, port } : null
}
/** 「连的是不是同一个地方」：别名机器只看别名，直连机器连用户与端口一起看 */
export function sshTarget(t: { alias: string; direct?: SshDirect }): string {
  return t.direct ? `${t.direct.user}@${t.alias}:${t.direct.port}` : t.alias
}

export interface ServerAddress { host: string; port: number; user?: string }
/** 用户往「IP」里填的东西。除了光 IP，也认从控制台 / 教程里连带复制来的样子：
 *  `203.0.113.24:2222`、`root@203.0.113.24`、`ssh -p 2222 root@203.0.113.24`、`ssh root@203.0.113.24 -p 2222`、全角句号与冒号。认不出回 null。 */
export function parseServerAddress(text: string): ServerAddress | null {
  let s = text.replace(/[。．]/g, '.').replace(/：/g, ':').replace(/^\s*ssh\s+/i, ' ').trim()
  let port = 22
  const flag = /(?:^|\s)-p\s*(\d{1,5})(?=\s|$)/.exec(s)
  if (flag) { port = Number(flag[1]); s = (s.slice(0, flag.index) + ' ' + s.slice(flag.index + flag[0].length)).trim() }
  const m = /^(?:([^\s@]+)@)?([\d.]+)(?::(\d{1,5}))?$/.exec(s)
  if (!m || !isIpv4(m[2])) return null
  if (m[3]) { if (flag) return null; port = Number(m[3]) }
  if (!isPort(port) || (m[1] !== undefined && !isLoginUser(m[1]))) return null
  // 0.x / 组播 / 广播：不是一台服务器的地址
  const first = Number(m[2].split('.')[0])
  if (first === 0 || first >= 224) return null
  return { host: m[2].split('.').map(Number).join('.'), port, ...(m[1] ? { user: m[1] } : {}) }
}
/** 上面那个的反向：填回输入框的样子（22 端口不写，用户名有才写） */
export function serverAddressText(a: { host: string; port: number; user?: string }): string {
  return !a.host ? '' : `${a.user ? a.user + '@' : ''}${a.host}${a.port === 22 ? '' : ':' + a.port}`
}
/** 从外网连不到的地址：内网、本机、链路本地、运营商级 NAT */
export function isPrivateIp(host: string): boolean {
  const [a, b] = host.split('.').map(Number)
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)
}

/** 家里 / 办公室局域网里的机器（不算本机转发出来的 127.0.0.1）：没有安全组、控制台这些东西 */
export const isLanIp = (host: string): boolean => isPrivateIp(host) && !host.startsWith('127.')

export type SetupStage = 'idle' | 'connecting' | 'login' | 'paste' | 'installing' | 'done' | 'down' | 'changed' | 'unsupported' | 'failed'
/** 安装进度的五步：登录 / 检查系统 / 建账号 / 装环境 / 试跑 */
export const SETUP_STEPS = ['login', 'system', 'account', 'runtime', 'test'] as const
export type SetupStep = (typeof SETUP_STEPS)[number]
/** none = 钥匙能登录且有管理员权限；password = 要服务器密码；sudo = 钥匙能登录，但装东西要这个用户的密码 */
export type SetupNeeds = 'none' | 'password' | 'sudo'
export type SetupLoginError = 'password' | 'sudo' | 'expired' | 'blocked' | 'input'
export type SetupDownReason = 'timeout' | 'refused' | 'unreachable' | 'not-ssh' | 'local' | 'platform'
/** account = 都装好了，但服务器不让那个专用账号登录（多半是 sshd 的 AllowUsers） */
export type SetupFailReason = 'script' | 'lost' | 'timeout' | 'test' | 'account' | 'save' | SetupMacFail
/** Mac 上缺 Apple 命令行工具、也没能自动装上 / 装了 Xcode 但没同意许可 */
export type SetupMacFail = 'tools' | 'license'
export type SetupAdviceError = 'none' | 'notInstalled' | 'notLoggedIn' | 'timeout' | 'other'
export type SetupAdvice =
  | { state: 'running' }
  /** command 是主进程存着的那条的副本，只给人看；批准时只回传 id */
  | { state: 'ready'; id: string; explain: string; command?: string }
  | { state: 'error'; code: SetupAdviceError }
  | { state: 'declined' }

export interface SetupView {
  stage: SetupStage
  host: string
  port: number
  /** 用户填的那个地址（带他写的用户名）：重试、回到填 IP 时照这个来 */
  address: string
  /** 重装 / 换 IP 时：正在改的那台机器 */
  machineId?: string
  /** login */
  needs: SetupNeeds
  user: string
  passwordAllowed: boolean
  /** needs = none 时：是刚贴的那一行起作用，不是电脑上原有的钥匙 */
  keyPasted?: boolean
  fingerprint?: string
  /** 对面是 Mac：登录前是猜的（looksLikeMac），登录后以它自己报的为准 */
  mac?: boolean
  /** needs = none 时：密码已经收下，只是对面和预想的不是一种系统，要做的事不一样，重新给用户同意一次 */
  recheck?: boolean
  /** 这把指纹以前就认识（自己记过，或用户的 ~/.ssh/known_hosts 里有） */
  knownHost: boolean
  busy: boolean
  loginError?: SetupLoginError
  /** paste */
  line?: string
  /** 等了一阵还没登上：多半是没贴成，或者这台服务器不许 root 登录 */
  pasteSlow?: boolean
  /** installing / failed */
  step: SetupStep
  /** installing：正在跑用户批准的那条命令 */
  fixing?: boolean
  downReason?: SetupDownReason
  /** unsupported */
  os?: string
  /** failed */
  failReason?: SetupFailReason
  log?: string
  advice?: SetupAdvice
  /** done */
  name?: string
  /** root 里那行临时公钥没删掉 */
  keyLeft?: boolean
  /** 这台 Mac 设了自动睡眠，睡着就连不上 */
  sleeps?: boolean
  /** 以前用过的项目，在这台（重装过的）服务器上没能把文件夹补建齐 */
  reposLeft?: boolean
}
export const IDLE_SETUP: SetupView = { stage: 'idle', host: '', port: 22, address: '', needs: 'password', user: 'root', passwordAllowed: true, knownHost: false, busy: false, step: 'login' }

export type SetupAction =
  /** trust = 用户确认服务器重装过，忘掉以前记的指纹 */
  | { type: 'connect'; address: string; machineId?: string; trust?: boolean }
  | { type: 'login'; user: string; password: string }
  | { type: 'install' }
  | { type: 'paste' }
  /** 从「贴一行」退回填密码 */
  | { type: 'use-password' }
  | { type: 'retry' }
  | { type: 'ask'; cli?: string }
  | { type: 'approve'; id: string }
  | { type: 'decline' }
  /** 回到填 IP：没在装的都算取消，密码立即清掉 */
  | { type: 'reset' }
  /** 界面正摆着这个向导（没人看着时才发系统通知） */
  | { type: 'attend'; on: boolean }
