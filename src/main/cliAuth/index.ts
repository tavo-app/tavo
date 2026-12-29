// CLI 的登录状态查询与登录流程驱动。
//
// ── 为什么要有这一层 ────────────────────────────────────────────────
// 分发出去之后，「没装」和「没登录」是新用户最常撞的两堵墙，而 app 原来
// 对它们**一个字都没说**：未登录时 CLI 能正常启动（thread.started / turn.started
// 都发了），一发消息就撞 401、反复重试、进程死掉，界面只报
// 「CLI 进程退出（code N）」—— 用户看到的是「我一打字它就崩了」。
// 2026-08-30 用真实的空配置目录复现确认过。
//
// ── 一条不能碰的约束 ────────────────────────────────────────────────
// **登录预检绝不能塞进 `agentChat:start`。** 那个 handler 的同步性是承重的
// （见 preload/index.ts 里 2026-08-17 评审那段：它在 return 之前就同步走完
// deliverMessage → handleEvent → wc.send，探针实测同步推的 30 条只到 1 条）。
// 加一个 await 会把那条路径变成异步，事件时序全变。
// **所以预检在渲染层做** —— 调 start 之前先问一次这里。
//
// ── 不跳浏览器 ──────────────────────────────────────────────────────
// 用户明确要求「不要直接跳网页，给一个点我去登录的按钮，右键能复制链接」。
// 两边的做法不同（2026-08-29 实测）：
// · codex 有 `--device-auth`：**它自己就不开浏览器**，给链接 + 一次性码
// · claude 会自己弹浏览器 —— 用一个 no-op 的 `open` 垫在 PATH 最前面拦住它，
//   它同时还要求把授权码**粘回 stdin**，所以界面上要多一个输入框
import { tm } from '../../shared/i18n/current.ts'
import { guardedHandle } from '../ipcGuard'
import { BrowserWindow } from 'electron'
import { registerOwnedCliProcess } from './ownedProcess.ts'
import { spawn, type ChildProcess } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'

import { PROBE_ENV } from '../probeEnv'
import { alog, logPath, tail } from './log'
import { createSlot } from './slot'
import { createStatusCache } from './statusCache.ts'
import { accountEnvFor } from '../accounts/service.ts'
import {
  CLAUDE_AUTH_STATUS_ARGS,
  looksSucceeded,
  parseLoginOutput,
  parseStatus,
  type AuthStatus,
  type CliId,
  type LoginPrompt
} from './parse'

/** 查状态的超时。CLI 冷启在慢机器上要几秒，给足；但也不能无限 ——
 *  卡住的话界面会一直停在「正在检查」。 */
const STATUS_TIMEOUT_MS = 12_000

export interface CliAuthState {
  cli: CliId
  /** 查的是哪个账号（不带 = 默认账号） */
  accountId?: string
  /** 命令在不在。**和「登没登录」是两件事** —— 没装时谈登录没有意义 */
  installed: boolean
  /** null = **读不到**（不是「没登录」）。两者界面上说的话完全不同 */
  status: AuthStatus | null
  /** 读不到时的原因，给日志和界面用 */
  error?: string
}

/** 登录流程的实时状态，推给界面 */
export interface LoginState {
  cli: CliId
  /** 在登哪个账号（多账号）；默认账号 / 旧调用不带 */
  accountId?: string
  phase: 'starting' | 'waiting' | 'submitting' | 'done' | 'failed' | 'canceled'
  prompt?: LoginPrompt
  error?: string
}

const STATUS_ARGS: Record<CliId, string[]> = {
  claude: [...CLAUDE_AUTH_STATUS_ARGS],
  codex: ['login', 'status']
}

const LOGIN_ARGS: Record<CliId, string[]> = {
  claude: ['auth', 'login', '--claudeai'],
  // ── codex 为什么**不用** `--device-auth`（2026-08-30 改的，用户实测撞到）──
  //
  // 一开始选它是因为「它自己不开浏览器」，正合「不要直接跳网页」的要求。
  // 但它有一个**默认关着的前置条件**：OpenAI 的授权页会直接拒绝，并说
  //   「在 ChatGPT 安全设置中为 Codex 启用设备代码授权，然后重新运行
  //     "codex login --device-auth" 指令」
  // 分发出去的话，绝大多数人点到这一步就断了 —— 还得先去 ChatGPT 网站翻设置。
  //
  // 普通 `codex login` 没有这个前置条件，而且**照样把网址打出来**：
  //   Starting local login server on http://localhost:1455.
  //   If your browser did not open, navigate to this URL to authenticate:
  //   https://auth.openai.com/oauth/authorize?...
  // 自动弹浏览器那一下由我们的 no-op `open` shim 挡掉（实测有效）。
  //
  // 它的回调打到 **localhost:1455**，所以浏览器必须在这台电脑上 ——
  // 对桌面 app 来说本来就是这样，界面上也点明了。
  // `--device-auth` 是给远程 / 无头机器用的（codex 自己的输出里就这么写），
  // 我们是同机 GUI，本来就不该选它。
  codex: ['login']
}

/**
 * 一个只吞 URL 的假 `open`，垫在 PATH 最前面。
 *
 * **不复用 pty.ts 那个 shim** —— 那个把 URL 转进画板内嵌浏览器，
 * 而登录这条路要的是「什么都别做，URL 我自己从 stdout 拿」。
 * 两个目的不同，共用会让改一处影响另一处。
 */
function noopOpenDir(): string | null {
  if (process.platform === 'win32') return null
  try {
    const dir = path.join(os.tmpdir(), 'eas-login-shim')
    fs.mkdirSync(dir, { recursive: true })
    const f = path.join(dir, 'open')
    fs.writeFileSync(f, '#!/bin/sh\n# Eas-Term：登录流程里屏蔽自动开浏览器，URL 由界面呈现\nexit 0\n', { mode: 0o755 })
    fs.chmodSync(f, 0o755)
    return dir
  } catch (e) {
    alog('建 no-op open shim 失败（浏览器可能会自己弹）：' + String(e))
    return null
  }
}

function loginEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const dir = noopOpenDir()
  const env = { ...PROBE_ENV, ...extra }
  if (dir) env.PATH = `${dir}:${env.PATH ?? ''}`
  // BROWSER 是跨平台的老约定，顺手也设上 —— 不是所有 CLI 都走 `open`
  env.BROWSER = dir ? path.join(dir, 'open') : env.BROWSER
  return env
}

/** 状态探测合并 + 10 秒短缓存（见 statusCache.ts 文件头）。只缓存「读到了」的结果：
 *  没装、读不到、超时都不缓存。登录结束（endLogin）与装完核实（install.ts 走 fresh）当场作废，
 *  用户点「重新检测」由渲染层传 fresh。 */
const statusCache = createStatusCache<string, CliAuthState>({
  ttlMs: 10_000,
  keep: (s) => s.installed && s.status !== null && !s.error
})

/** 查一个 CLI 的安装与登录状态。**读不到和没登录要分开** */
const cacheKey = (cli: CliId, accountId?: string): string => `${cli}|${accountId || 'default'}`

export function checkAuth(cli: CliId, opts: { fresh?: boolean; accountId?: string } = {}): Promise<CliAuthState> {
  // 不认识的 CLI 不进缓存，原样交给探测（它自己报错）
  if (!Object.prototype.hasOwnProperty.call(STATUS_ARGS, cli)) return probeAuth(cli)
  // 每个账号各自一份缓存：换账号后不能读到上一个账号的「已登录」
  return statusCache.get(cacheKey(cli, opts.accountId), () => probeAuth(cli, opts.accountId), opts)
}

/** 在一个**还没登记的**目录里查状态（添加账号时验证「换目录确实换了账号」用）。不进缓存、不查登记表，env 由调用方给 */
export function checkAuthInEnv(cli: CliId, env: NodeJS.ProcessEnv): Promise<CliAuthState> {
  return probeAuth(cli, undefined, env)
}

function probeAuth(cli: CliId, accountId?: string, envOverride?: NodeJS.ProcessEnv): Promise<CliAuthState> {
  return new Promise((resolve) => {
    const args = STATUS_ARGS[cli]
    const acc: ReturnType<typeof accountEnvFor> = envOverride ? { ok: true, env: envOverride as Record<string, string> } : accountEnvFor(cli, accountId)
    if (!acc.ok) {
      resolve({ cli, accountId, installed: true, status: null, error: tm('errCore.accounts.unknown') })
      return
    }
    alog(`查状态：${cli} ${args.join(' ')}${accountId && accountId !== 'default' ? `（账号 ${accountId}）` : ''}`)
    let out = ''
    let done = false
    const finish = (s: CliAuthState): void => {
      if (done) return
      done = true
      alog(
        `状态结果：${cli} installed=${s.installed} ` +
          `loggedIn=${s.status ? s.status.loggedIn : '读不到'}` +
          (s.error ? ` error=${s.error}` : '')
      )
      resolve(accountId ? { ...s, accountId } : s)
    }
    let proc: ChildProcess
    try {
      proc = spawn(cli, args, { env: { ...PROBE_ENV, ...acc.env }, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (e) {
      finish({ cli, installed: false, status: null, error: String(e) })
      return
    }
    const timer = setTimeout(() => {
      proc.kill()
      finish({ cli, installed: true, status: null, error: tm('errCore.cliAuth.statusTimeout') })
    }, STATUS_TIMEOUT_MS)
    proc.stdout?.on('data', (d: Buffer) => (out += d.toString()))
    // **stderr 也收**：有些版本把状态打到 stderr，只收 stdout 会读到空
    proc.stderr?.on('data', (d: Buffer) => (out += d.toString()))
    proc.on('error', (e) => {
      clearTimeout(timer)
      // ENOENT = 命令不在，这是「没装」，不是「没登录」
      const enoent = (e as NodeJS.ErrnoException).code === 'ENOENT'
      finish({ cli, installed: !enoent, status: null, error: enoent ? tm('errCore.cliAuth.cmdNotFound') : String(e) })
    })
    proc.on('close', () => {
      clearTimeout(timer)
      // **不看退出码** —— codex 未登录时也返回 0（见 parse.ts 顶部实测记录）
      finish({ cli, installed: true, status: parseStatus(cli, out) })
    })
  })
}

// ── 登录流程 ──────────────────────────────────────────────────────
//
// **同时只允许一个，而且旧进程的回调必须哑掉。** 后半句是靠 slot.guard 结构性
// 保证的，不是靠每处记得写一行判断 —— 理由和那条 428ms 的真实事故见 slot.ts。
interface LoginLive {
  cli: CliId
  accountId?: string
  proc: ChildProcess
  sofar: string
  state: LoginState
}
const loginSlot = createSlot<LoginLive>()

function pushLogin(): void {
  const live = loginSlot.any()
  if (!live) return
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('cliAuth:login', live.state)
  }
}

function endLogin(phase: LoginState['phase'], error?: string): void {
  const live = loginSlot.any()
  if (!live) return
  alog(`登录结束：${live.cli} → ${phase}${error ? '（' + error + '）' : ''}`)
  // 不管成没成：登录前缓存的「没登录」不能再给出去
  statusCache.invalidate(cacheKey(live.cli, live.accountId))
  live.state = { ...live.state, phase, error }
  pushLogin()
  loginSlot.clear()
}

let loginGeneration = 0
/** owner：发起登录的窗口。传了就把进程登记进运行中心（可见、可停、一次确认）；
 *  没传（内部调用/测试）只跑登录本身。 */
export function startLogin(cli: CliId, owner?: { windowId: number }, accountId?: string): { ok: boolean; error?: string } {
  const acc = accountEnvFor(cli, accountId)
  if (!acc.ok) return { ok: false, error: tm('errCore.accounts.unknown') }
  // **同一个 CLI 再点一次登录 = 重来一遍，不是错误。**
  // 界面上「重试」的实现是先 cancel 再 start，中间隔着两次 IPC 往返；
  // 靠消息顺序保证「cancel 一定先到」太脆 —— 一旦顺序颠倒，用户看到的是
  // 「已经有一个登录流程在跑」，而屏幕上明明什么都没有，只能重启软件。
  // 这里自己收掉旧的，让重试永远有效。
  const running = loginSlot.any()
  if (running && running.cli === cli && (running.accountId || 'default') === (accountId || 'default')) {
    alog(`重新发起登录：${cli}（先收掉上一个）`)
    cancelLogin()
  }
  const other = loginSlot.any()
  if (other) return { ok: false, error: tm('errCore.cliAuth.loginBusy', { cli: other.cli }) }
  const args = LOGIN_ARGS[cli]
  alog(`开始登录：${cli} ${args.join(' ')}${accountId && accountId !== 'default' ? `（账号 ${accountId}）` : ''}`)
  let proc: ChildProcess
  try {
    proc = spawn(cli, args, { env: loginEnv(acc.env), stdio: ['pipe', 'pipe', 'pipe'] })
  } catch (e) {
    alog('登录进程起不来：' + String(e))
    return { ok: false, error: String(e) }
  }
  const aid = accountId && accountId !== 'default' ? accountId : undefined
  loginSlot.claim(proc, { cli, accountId: aid, proc, sofar: '', state: { cli, accountId: aid, phase: 'starting' } })
  // 运行中心登记（2026-09-13 缺口 4）。id 带代次：重试是先 cancel 再 start，旧进程的 close
  // 晚到 400 多毫秒，同名会撞「duplicate owned session」。stop 走既有 cancelLogin，不另起杀法。
  if (owner) registerOwnedCliProcess({ id: `cli-login:${cli}:${++loginGeneration}`, name: tm('errCore.cliAuth.loginTaskName', { cli }), windowId: owner.windowId, proc, stop: () => { if (loginSlot.any()?.proc === proc) cancelLogin() } })
  // **每个回调都包 guard(proc, …)。** 包了之后，「这条回调属于哪个进程」
  // 由闭包捕获的 proc 决定，旧进程的回调一律拿不到 live ——
  // 漏写的唯一方式是不包，而不包就拿不到 live，写不出能跑的代码。
  const onData = loginSlot.guard(proc, (live, d: Buffer) => {
    live.sofar += d.toString()
    const prompt = parseLoginOutput(cli, live.sofar)
    // **只在真的多出东西时才推** —— CLI 会持续刷新那几行，
    // 每个 chunk 都推一次会让界面上的按钮反复重建
    const changed =
      prompt.url !== live.state.prompt?.url ||
      prompt.code !== live.state.prompt?.code ||
      prompt.needsCode !== live.state.prompt?.needsCode
    if (changed) {
      live.state = { cli, accountId: live.accountId, phase: 'waiting', prompt }
      alog(`登录提示更新：${cli} url=${prompt.url ? '有' : '无'} code=${prompt.code ? '有' : '无'} 需要粘码=${!!prompt.needsCode}`)
      pushLogin()
    }
    if (looksSucceeded(cli, live.sofar)) alog(`登录看起来成了：${cli}（仍以 status 复核为准）`)
  })
  proc.stdout?.on('data', onData)
  proc.stderr?.on('data', onData)
  proc.on('error', loginSlot.guard(proc, (_l, e: Error) => endLogin('failed', String(e))))
  proc.on(
    'close',
    // **这里错得最狠**：kill 之后 close 是异步到的（实测晚 428ms），
    // 那时新的登录早就起来了。不认身份的话，旧进程的死会把新流程标成
    // 「已结束」，界面立刻跑去查 status、查到没登录、报「登录流程结束了，
    // 但还是没登上」—— 而新进程其实正跑得好好的。
    loginSlot.guard(proc, (_l, code: number | null) => {
      // **不拿退出码当成功判据** —— 用户取消、超时都可能 0 退出。
      // 真正的判据是登录之后再查一次 status，那一步由渲染层做。
      alog(`登录进程退出：${cli} code=${String(code)}`)
      endLogin('done')
    })
  )
  pushLogin()
  return { ok: true }
}

/** 把授权码写回 CLI 的 stdin（claude 那条路要）。 */
export function submitCode(code: string): { ok: boolean; error?: string } {
  // 外部调用，不属于任何进程的回调 —— 用 any() 拿当前那个
  const live = loginSlot.any()
  if (!live) return { ok: false, error: tm('errCore.cliAuth.noLogin') }
  const t = code.trim()
  if (!t) return { ok: false, error: tm('errCore.cliAuth.codeEmpty') }
  alog(`回写授权码：${live.cli}（长度 ${t.length}）`) // **不记码本身**
  try {
    live.proc.stdin?.write(t + '\n')
    live.state = { ...live.state, phase: 'submitting' }
    pushLogin()
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}

export function cancelLogin(): void {
  const live = loginSlot.any()
  if (!live) return
  alog(`用户取消登录：${live.cli}`)
  try {
    live.proc.kill()
  } catch {
    /* 已经没了 */
  }
  endLogin('canceled')
}

const LOGOUT_ARGS: Record<CliId, string[]> = {
  claude: ['auth', 'logout'],
  codex: ['logout']
}
const LOGOUT_TIMEOUT_MS = 15_000

/**
 * 让 CLI 在这个账号目录里退出登录（多账号删除前先做，把它在钥匙串 / auth.json 里的登录清掉）。
 * **只对非默认账号开放**：默认账号的退出登录不在界面上提供。成功 = 进程 0 退出**且**随后的状态查询不再是已登录。
 */
export async function logoutAccount(cli: CliId, accountId: string): Promise<boolean> {
  if (!accountId || accountId === 'default') return false
  const acc = accountEnvFor(cli, accountId)
  if (!acc.ok || !Object.prototype.hasOwnProperty.call(LOGOUT_ARGS, cli)) return false
  const args = LOGOUT_ARGS[cli]
  alog(`退出登录：${cli} ${args.join(' ')}（账号 ${accountId}）`)
  const code = await new Promise<number | null>((resolve) => {
    let proc: ChildProcess
    try {
      proc = spawn(cli, args, { env: { ...PROBE_ENV, ...acc.env }, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (e) {
      alog('退出登录起不来：' + String(e))
      resolve(null)
      return
    }
    const timer = setTimeout(() => {
      try {
        proc.kill()
      } catch {
        /* 已经没了 */
      }
      resolve(null)
    }, LOGOUT_TIMEOUT_MS)
    proc.on('error', () => {
      clearTimeout(timer)
      resolve(null)
    })
    proc.on('close', (c) => {
      clearTimeout(timer)
      resolve(c)
    })
  })
  statusCache.invalidate(cacheKey(cli, accountId))
  if (code !== 0) {
    alog(`退出登录失败：${cli} code=${String(code)}`)
    return false
  }
  // 再核一次：退出命令说成了，状态也得不再是已登录（没登录过的目录退出登录也算成功）
  const after = await checkAuth(cli, { fresh: true, accountId })
  const still = after.status?.loggedIn === true
  if (still) alog(`退出登录后状态仍是已登录：${cli}（账号 ${accountId}）`)
  return !still
}

export function registerCliAuthHandlers(): void {
  guardedHandle('cliAuth:check', (_e, cli: CliId, fresh?: unknown, accountId?: unknown) =>
    checkAuth(cli, { fresh: fresh === true, accountId: typeof accountId === 'string' ? accountId : undefined }))
  guardedHandle('cliAuth:startLogin', (e, cli: CliId, accountId?: unknown) =>
    startLogin(cli, { windowId: e.sender.id }, typeof accountId === 'string' ? accountId : undefined))
  guardedHandle('cliAuth:submitCode', (_e, code: string) => submitCode(code))
  guardedHandle('cliAuth:cancelLogin', () => {
    cancelLogin()
    return { ok: true }
  })
  /** 界面上「把日志给我看」的入口 —— 排障时不用让用户去翻 userData */
  guardedHandle('cliAuth:log', () => ({ path: logPath(), lines: tail(200) }))
}
