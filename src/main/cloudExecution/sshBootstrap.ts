import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isLoginUser, type SetupDownReason } from '../../shared/cloudMachineSetup.ts'
import { directArgs, ensurePublicKey, hostKeyArgs, hostToken, shQuote } from './sshDirect.ts'


export type LoginAuth =
  /** 应用自己的钥匙（「贴一行」之后） */
  | { kind: 'app'; user: string }
  /** 用户电脑上本来就有的钥匙：照他自己的 ~/.ssh/config 走；alias 是那个配置里 HostName 等于这个 IP 的别名 */
  | { kind: 'own'; user?: string; alias?: string }
  | { kind: 'password'; user: string; password: string }
export interface BootstrapRun {
  host: string; port: number; auth: LoginAuth
  /** 以 root 执行的脚本；不给 = 只看看能不能登录、有没有管理员权限 */
  script?: string
  /** 非 root 用户的 sudo 密码（免密 sudo 用不上） */
  sudoPassword?: string
  timeoutMs: number; signal?: AbortSignal
  onLine?(line: string): void
}
export type BootstrapOutcome =
  | { kind: 'exit'; code: number }
  /** 登录上了，但拿不到管理员权限 */
  | { kind: 'sudo' }
  | { kind: 'auth'; passwordAllowed: boolean }
  /** 服务器说「请用 ubuntu 登录」 */
  | { kind: 'wrong-user'; user: string }
  | { kind: 'expired' } | { kind: 'hostkey' } | { kind: 'blocked' }
  | { kind: 'down'; reason: SetupDownReason }
  /** 登录之后断了 / 超时 / 被取消 */
  | { kind: 'lost' } | { kind: 'timeout' } | { kind: 'aborted' }

const LOGIN = 'eas-step:login'
/** 拿到管理员权限、脚本也收全了，马上开始执行 */
const ROOT = 'eas-step:root'
const END = '# eas-script-end'
const NO_SUDO = 77
const CUT_OFF = 78

/** 远端固定包装，内容不含任何变量。第一行标准输入永远是密码（没有就是空行），由 `read` 自己吃掉，绝不会被当成脚本执行。 */
const ROOT_CMD = `t=$(mktemp) || exit 1; trap 'rm -f "$t"' EXIT; cat > "$t"; [ "$(tail -n 1 "$t")" = "${END}" ] || exit ${CUT_OFF}; echo ${ROOT}; sh "$t" </dev/null; exit $?`
export const INSTALL_CMD = `sh -c ${shQuote(`exec 2>&1; export LC_ALL=C; IFS= read -r p; echo ${LOGIN}
if [ "$(id -u)" = 0 ]; then exec sh -c ${shQuote(ROOT_CMD)}; fi
if sudo -n true 2>/dev/null; then exec sudo -n sh -c ${shQuote(ROOT_CMD)}; fi
printf "%s\\n" "$p" | sudo -k -S -p "" true || exit ${NO_SUDO}
{ printf "%s\\n" "$p"; cat; } | sudo -k -S -p "" sh -c ${shQuote(ROOT_CMD)}`)}`
/** 只看：能不能登录、是不是 root、有没有免密 sudo、是 Linux 还是 Mac。什么都不改。 */
export const CHECK_CMD = `sh -c ${shQuote(`echo ${LOGIN}; echo "eas-user:$(id -un)"; echo "eas-os:$(uname -s)"; if [ "$(id -u)" = 0 ] || sudo -n true 2>/dev/null; then exit 0; fi; exit ${NO_SUDO}`)}`

const COMMON = ['-T', '-o', 'StrictHostKeyChecking=yes', '-o', 'ClearAllForwardings=yes', '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no',
  '-o', 'RemoteCommand=none', '-o', 'RequestTTY=no', '-o', 'PermitLocalCommand=no', '-o', 'AddKeysToAgent=no', '-o', 'SendEnv=-*',
  '-o', 'ControlMaster=no', '-o', 'ControlPath=none', '-o', 'LogLevel=ERROR', '-o', 'ConnectTimeout=10', '-o', 'ConnectionAttempts=1',
  '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=8']

/** 纯函数，好单测：密码不会出现在这里。 */
export function bootstrapArguments(run: Pick<BootstrapRun, 'host' | 'port' | 'auth' | 'script'>): string[] {
  const { host, port, auth } = run
  const command = run.script === undefined ? CHECK_CMD : INSTALL_CMD
  if (auth.kind === 'own') {
    // 用户自己的配置照用（哪把钥匙、哪个用户名），但地址、端口和认哪份指纹由我们定：界面上给他看的就是这一把。
    return [...COMMON, '-o', 'BatchMode=yes', ...hostKeyArgs(), '-o', `HostKeyAlias=${hostToken(host, port)}`, '-o', `HostName=${host}`, '-o', `Port=${port}`,
      ...(auth.user ? ['-o', `User=${auth.user}`] : []), '--', auth.alias ?? host, command]
  }
  if (auth.kind === 'app') return [...directArgs(host, { user: auth.user, port }), ...COMMON, '-o', 'BatchMode=yes', '--', host, command]
  return ['-F', '/dev/null', ...COMMON, ...hostKeyArgs(), '-o', `User=${auth.user}`, '-o', `Port=${port}`, '-o', 'IdentityAgent=none', '-o', 'IdentitiesOnly=yes',
    '-o', 'PubkeyAuthentication=no', '-o', 'PreferredAuthentications=password,keyboard-interactive', '-o', 'NumberOfPasswordPrompts=1', '--', host, command]
}

/** ssh 自己那份 stderr（远端的已并进 stdout）→ 该给用户看哪一屏。loggedIn = 见过登录标记；root = 脚本已经开始执行（之后的退出码都是脚本自己的）。 */
export function classifySsh(o: { code: number | null; stderr: string; stdout: string; loggedIn: boolean; root?: boolean }): BootstrapOutcome {
  if (o.loggedIn) {
    if (o.code === null || o.code === 255) return { kind: 'lost' }
    if (o.root) return { kind: 'exit', code: o.code }
    if (o.code === NO_SUDO) return { kind: 'sudo' }
    return o.code === CUT_OFF ? { kind: 'lost' } : { kind: 'exit', code: o.code }
  }
  const text = o.stderr + '\n' + o.stdout
  const login = /please login as the user ["'“]?([a-zA-Z0-9_.-]+)["'”]? rather than/i.exec(text)
  if (login && isLoginUser(login[1])) return { kind: 'wrong-user', user: login[1] }
  if (/password (?:has )?expired|password change required|required to change your password/i.test(text)) return { kind: 'expired' }
  if (/host key verification failed|remote host identification has changed|no .*host key is known/i.test(text)) return { kind: 'hostkey' }
  const denied = /permission denied(?:, please try again\.)?(?: \(([^)]*)\))?/i.exec(o.stderr)
  if (denied || /too many authentication failures|no supported authentication methods/i.test(o.stderr)) {
    const methods = [...o.stderr.matchAll(/permission denied \(([^)]*)\)/gi)].pop()?.[1]
    return { kind: 'auth', passwordAllowed: methods === undefined || /password|keyboard-interactive/.test(methods) }
  }
  if (/connection refused/i.test(o.stderr)) return { kind: 'down', reason: 'refused' }
  if (/timed out/i.test(o.stderr)) return { kind: 'down', reason: 'timeout' }
  if (/no route to host|network is (?:unreachable|down)|host is down|could not resolve/i.test(o.stderr)) return { kind: 'down', reason: 'unreachable' }
  if (/banner exchange|kex_exchange_identification|connection (?:closed|reset)|broken pipe/i.test(o.stderr)) return { kind: 'blocked' }
  if (/unable to negotiate/i.test(o.stderr)) return { kind: 'down', reason: 'not-ssh' }
  // 登录上了、但那边没跑我们的命令（受限 shell 等）：当成登录不行，让用户换个用户名
  return { kind: 'auth', passwordAllowed: true }
}

/** 一次性把密码交给 ssh：命名管道只写一次，读走就删；同一次登录里再问第二遍时管道已经没了，ssh 只会拿到空答案。 */
export async function passwordChannel(password: string): Promise<{ env: Record<string, string>; close(): void }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tavo-ask-'))
  const ask = path.join(dir, 'ask'), pipe = ask + '.pipe'
  let closed = false
  let timer: NodeJS.Timeout | undefined
  const close = (): void => { closed = true; clearTimeout(timer); fs.rmSync(dir, { recursive: true, force: true }) }
  try {
    fs.chmodSync(dir, 0o700)
    await new Promise<void>((resolve, reject) => execFile('/usr/bin/mkfifo', ['-m', '600', pipe], { timeout: 5000 }, e => e ? reject(e) : resolve()))
    fs.writeFileSync(ask, '#!/bin/sh\nexec /bin/cat "$0.pipe"\n', { mode: 0o700 })
  } catch (e) { close(); throw e }
  const feed = (): void => {
    if (closed) return
    let fd: number
    // 没有读者时非阻塞打开会失败（ENXIO）：等 ssh 真来问
    try { fd = fs.openSync(pipe, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK) } catch { timer = setTimeout(feed, 40); return }
    try { fs.writeSync(fd, password + '\n') } catch { /* 读的人走了：ssh 会当作没答 */ } finally { fs.closeSync(fd); fs.rmSync(pipe, { force: true }) }
  }
  feed()
  return { env: { SSH_ASKPASS: ask, SSH_ASKPASS_REQUIRE: 'force', DISPLAY: ':0' }, close }
}

const MAX_LINE = 400
const MAX_LINES = 200
/** 控制符、ANSI、双向与零宽字符都不进日志：这些文本会显示给用户、也会（再脱敏一次后）给 AI 看 */
export function cleanLine(line: string): string {
  return line.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/^.*\r(?=.)/, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '').trimEnd().slice(0, MAX_LINE)
}
/** 安装输出：按行切、清洗、抹掉密码、只留最后 200 行。eas- 开头的标记行不进日志。 */
export class LineLog {
  private rest = ''
  private lines: string[] = []
  private readonly secret: string | undefined
  private readonly onLine: (line: string) => void
  constructor(secret: string | undefined, onLine: (line: string) => void) { this.secret = secret || undefined; this.onLine = onLine }
  push(text: string): void {
    this.rest += text
    const parts = this.rest.split('\n')
    this.rest = (parts.pop() ?? '').slice(-64 * 1024)
    for (const p of parts) this.add(p)
  }
  end(): void { if (this.rest) { const r = this.rest; this.rest = ''; this.add(r) } }
  private add(raw: string): void {
    // 进度标记先认出来再抹密码：密码正好是 login / step 这种词时，标记不能跟着变成 ***
    const mark = /^eas-(?:step:[a-z]+\s*$|fail:(?:system|tools):|note:[a-z]+\s*$|user:|os:)/.exec(raw)?.[0] ?? ''
    const rest = raw.slice(mark.length)
    const line = cleanLine(mark + (this.secret ? rest.split(this.secret).join('***') : rest))
    if (!line.trim()) return
    this.onLine(line)
    if (line.startsWith('eas-')) return
    this.lines.push(line)
    if (this.lines.length > MAX_LINES) this.lines.shift()
  }
  text(): string { return this.lines.join('\n') }
}

/** 登录一次并（可选）以 root 跑一段脚本。不抛错：任何情况都归到一个 BootstrapOutcome。 */
export async function runBootstrap(run: BootstrapRun): Promise<{ outcome: BootstrapOutcome; log: string }> {
  const password = run.auth.kind === 'password' ? run.auth.password : undefined
  const secret = password ?? run.sudoPassword
  let loggedIn = false, root = false
  const log = new LineLog(secret, line => { if (line === LOGIN) loggedIn = true; else if (line === ROOT) root = true; run.onLine?.(line) })
  if (run.signal?.aborted) return { outcome: { kind: 'aborted' }, log: '' }
  let channel: Awaited<ReturnType<typeof passwordChannel>> | undefined
  try { if (password !== undefined) channel = await passwordChannel(password) } catch { return { outcome: { kind: 'down', reason: 'local' }, log: '' } }
  try {
    const args = bootstrapArguments(run)
    const outcome = await new Promise<BootstrapOutcome>(resolve => {
      const proc = spawn('/usr/bin/ssh', args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: {
        HOME: os.homedir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'C', ...channel?.env,
        ...(run.auth.kind === 'own' && process.env.SSH_AUTH_SOCK ? { SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK } : {}) } })
      let forced: BootstrapOutcome | undefined
      let stderr = '', plain = ''
      let kill: NodeJS.Timeout | undefined
      const stop = (why: BootstrapOutcome): void => {
        forced ??= why
        proc.kill('SIGTERM')
        kill ??= setTimeout(() => { if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL') }, 1000)
        kill.unref()
      }
      const abort = (): void => stop({ kind: 'aborted' })
      const timer = setTimeout(() => stop(loggedIn ? { kind: 'timeout' } : { kind: 'down', reason: 'timeout' }), run.timeoutMs)
      run.signal?.addEventListener('abort', abort, { once: true })
      proc.stdout.setEncoding('utf8').on('data', (d: string) => { if (plain.length < 4096) plain += d; log.push(d) })
      proc.stderr.setEncoding('utf8').on('data', (d: string) => { if (stderr.length < 16 * 1024) stderr += d })
      proc.stdin.on('error', () => { /* 没登录上就关了：由 close 归类 */ })
      proc.on('error', () => { forced ??= { kind: 'down', reason: 'local' } })
      proc.on('close', code => {
        clearTimeout(timer); clearTimeout(kill); run.signal?.removeEventListener('abort', abort)
        log.end()
        resolve(forced ?? classifySsh({ code, stderr, stdout: plain, loggedIn, root }))
      })
      proc.stdin.end(run.script === undefined ? '' : `${password ?? run.sudoPassword ?? ''}\n${run.script}\n${END}\n`)
    })
    return { outcome, log: log.text() }
  } finally { channel?.close() }
}

/** 用户 ~/.ssh/config 里 HostName 正好是这个 IP 的别名（只读、只看主文件、不带通配）。最多取一个：多试一个就多一次失败登录。 */
export function configAlias(text: string, host: string): string | undefined {
  let names: string[] = []
  for (const raw of text.split('\n')) {
    const m = /^\s*(host|match|hostname)(?:\s+|\s*=\s*)(.+?)\s*$/i.exec(raw)
    if (!m) continue
    const key = m[1].toLowerCase()
    if (key === 'match') names = []
    else if (key === 'host') names = m[2].split(/\s+/).filter(n => /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(n))
    else if (m[2].replace(/^"|"$/g, '') === host && names[0]) return names[0]
  }
  return undefined
}
export function ownAlias(host: string, home = os.homedir()): string | undefined {
  try { return configAlias(fs.readFileSync(path.join(home, '.ssh', 'config'), 'utf8').slice(0, 256 * 1024), host) } catch { return undefined }
}

/** 不知道密码时，让用户在云控制台的网页终端里贴的那一行：只放行这台电脑的公钥。装好后由 dropRootKeyScript 删掉。 */
export async function pasteLine(): Promise<string> { return pasteLineFor(await ensurePublicKey()) }
export function pasteLineFor(publicKey: string): string {
  return `$(command -v sudo) sh -c 'umask 077; mkdir -p /root/.ssh; printf "\\n%s\\n" "restrict ${publicKey} tavo-setup" >> /root/.ssh/authorized_keys; echo TAVO ok'`
}
/** 把上面那一行从 root 的 authorized_keys 里删掉；只删带 tavo-setup 标记且公钥对得上的行，别的行原样留着。 */
export function dropRootKeyScript(publicKey: string): string {
  return `set -u
f=/root/.ssh/authorized_keys
[ -f "$f" ] || exit 0
t=$(mktemp) || exit 1
grep -vF -- ${shQuote(`${publicKey} tavo-setup`)} "$f" > "$t"
[ $? -le 1 ] || { rm -f "$t"; exit 1; }
cat "$t" > "$f" && rm -f "$t"
! grep -qF -- ${shQuote(`${publicKey} tavo-setup`)} "$f"`
}
