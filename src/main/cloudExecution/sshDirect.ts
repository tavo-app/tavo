import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { CloudError } from '../../shared/cloudExecution.ts'
import { parseSshDirect, type SshDirect } from '../../shared/cloudMachineSetup.ts'

/** 填 IP 添加的机器怎么连（2026-12-21）。应用自己的一把钥匙 + 自己的 known_hosts，放在 userData/cloud-ssh/：
 *  · 直连一律 `-F /dev/null`：用户 ~/.ssh/config 里的通配段（ProxyCommand、别的钥匙…）不掺进来；
 *  · `IdentitiesOnly` + `IdentityAgent=none`：不会把用户 agent 里别的钥匙挨个递给这台服务器；
 *  · 只写自己这个目录，用户的 ~/.ssh 一个字节不动。
 *  RPC（transport.ts）、推代码（provisionPush.ts）、取回分支（taskPull.ts）与首次安装（sshBootstrap.ts）共用这一份参数。 */
let dir: string | undefined
export function setCloudSshDir(value: string): void { dir = value }
export function sshFiles(): { dir: string; key: string; knownHosts: string } {
  if (!dir) throw new CloudError('configuration')
  return { dir, key: path.join(dir, 'id_ed25519'), knownHosts: path.join(dir, 'known_hosts') }
}

export function shQuote(v: string): string { return "'" + v.replace(/'/g, "'\\''") + "'" }
/** ssh -o 的值按空白拆词、`%` 是占位符：userData 路径里有空格（Application Support），要引起来 */
const optPath = (p: string): string => '"' + p.replace(/%/g, '%%').replace(/(["\\])/g, '\\$1') + '"'

/** 只认应用自己的 known_hosts，且必须已经记过这台（StrictHostKeyChecking 由调用方固定为 yes） */
export function hostKeyArgs(): string[] {
  return ['-o', `UserKnownHostsFile=${optPath(sshFiles().knownHosts)}`, '-o', 'GlobalKnownHostsFile=/dev/null', '-o', 'UpdateHostKeys=no', '-o', 'CheckHostIP=no']
}
export function directArgs(_host: string, d: SshDirect): string[] {
  return ['-F', '/dev/null', '-o', `User=${d.user}`, '-o', `Port=${d.port}`, '-o', `IdentityFile=${optPath(sshFiles().key)}`,
    '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none', '-o', 'PreferredAuthentications=publickey', ...hostKeyArgs()]
}

const PUBLIC_KEY = /^ssh-ed25519 [A-Za-z0-9+/]{60,80}={0,2}$/
let making: Promise<string> | undefined
/** 这台电脑的 TAVO 公钥（`ssh-ed25519 AAAA…`，不带注释）；没有就现生成一把。私钥只在本机、0600。 */
export function ensurePublicKey(): Promise<string> {
  return making ??= makeKey().finally(() => { making = undefined })
}
async function makeKey(): Promise<string> {
  const f = sshFiles()
  fs.mkdirSync(f.dir, { recursive: true, mode: 0o700 })
  fs.chmodSync(f.dir, 0o700)
  const read = (): string | undefined => {
    try {
      const pub = fs.readFileSync(f.key + '.pub', 'utf8').trim().split(/\s+/).slice(0, 2).join(' ')
      return PUBLIC_KEY.test(pub) && fs.statSync(f.key).isFile() ? pub : undefined
    } catch { return undefined }
  }
  const have = read()
  if (have) return have
  // 私钥还在、只是公钥文件丢了 / 坏了：从私钥导出来，不换钥匙（换了已经装好的机器就全连不上了）
  if (fs.existsSync(f.key)) {
    const out = await tool('/usr/bin/ssh-keygen', ['-y', '-P', '', '-f', f.key])
    const pub = out.trim().split(/\s+/).slice(0, 2).join(' ')
    if (!PUBLIC_KEY.test(pub)) throw new CloudError('configuration')
    fs.writeFileSync(f.key + '.pub', pub + ' tavo\n', { mode: 0o600 })
    return pub
  }
  await tool('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'tavo', '-f', f.key])
  const made = read()
  if (!made) throw new CloudError('configuration')
  return made
}
function tool(bin: string, args: string[], timeout = 15_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { timeout, maxBuffer: 256 * 1024, env: { PATH: '/usr/bin:/bin', LANG: 'C' } }, (error, stdout) => { error ? reject(new CloudError('configuration')) : resolve(String(stdout)) })
    child.stdin?.end()
  })
}

export interface HostKey { type: string; blob: string }
const KEY_LINE = /^\S+\s+(ssh-ed25519|ecdsa-sha2-nistp(?:256|384|521)|ssh-rsa)\s+([A-Za-z0-9+/]+={0,3})(?:\s|$)/
export function parseHostKeys(text: string): HostKey[] {
  const out: HostKey[] = []
  for (const line of text.split('\n')) {
    if (line.startsWith('#') || line.startsWith('@')) continue
    const m = KEY_LINE.exec(line.trim())
    if (m && !out.some(k => k.type === m[1] && k.blob === m[2])) out.push({ type: m[1], blob: m[2] })
  }
  return out
}
/** 向那台机器要它的主机公钥（不登录、不发任何凭证）。连得上但不说 SSH → 空数组。 */
export async function scanHostKeys(host: string, port: number): Promise<HostKey[]> {
  try { return parseHostKeys(await tool('/usr/bin/ssh-keyscan', ['-T', '8', '-p', String(port), '-t', 'ed25519,ecdsa,rsa', host], 20_000)) } catch { return [] }
}
/** 同 `ssh-keygen -l`：SHA256 + 不带填充的 base64。优先 ed25519（云控制台一般也列它）。 */
export function fingerprint(keys: readonly HostKey[]): string | undefined {
  const k = keys.find(x => x.type === 'ssh-ed25519') ?? keys[0]
  return k && 'SHA256:' + createHash('sha256').update(Buffer.from(k.blob, 'base64')).digest('base64').replace(/=+$/, '')
}
export const hostToken = (host: string, port: number): string => port === 22 ? host : `[${host}]:${port}`
/** 某个 known_hosts 里这台机器的公钥（含被哈希过的条目，所以交给 ssh-keygen -F 找） */
export async function knownHostKeys(file: string, host: string, port: number): Promise<HostKey[]> {
  if (!fs.existsSync(file)) return []
  try { return parseHostKeys(await tool('/usr/bin/ssh-keygen', ['-F', hostToken(host, port), '-f', file])) } catch { return [] }
}
/** same = 同类型的都对得上；changed = 同类型的公钥换了，或者以前记过、这次却一种都对不上类型（中间人只要亮出没记过的那种就能装成「第一次连」）；new = 从没记过 */
export function compareHostKeys(known: readonly HostKey[], seen: readonly HostKey[]): 'same' | 'changed' | 'new' {
  const comparable = seen.filter(s => known.some(k => k.type === s.type))
  if (!comparable.length) return known.length ? 'changed' : 'new'
  return comparable.every(s => known.some(k => k.type === s.type && k.blob === s.blob)) ? 'same' : 'changed'
}
/** 把这台机器的公钥整份换成刚看到的（只动应用自己的 known_hosts） */
export function rememberHostKeys(host: string, port: number, keys: readonly HostKey[]): void {
  const f = sshFiles(), token = hostToken(host, port)
  fs.mkdirSync(f.dir, { recursive: true, mode: 0o700 })
  let old = ''
  try { old = fs.readFileSync(f.knownHosts, 'utf8') } catch { /* 第一台 */ }
  const kept = old.split('\n').filter(l => l.trim() && l.split(/\s+/)[0] !== token)
  const temp = f.knownHosts + '.tmp'
  fs.writeFileSync(temp, [...kept, ...keys.map(k => `${token} ${k.type} ${k.blob}`)].join('\n') + '\n', { mode: 0o600 })
  fs.renameSync(temp, f.knownHosts)
}

/** 哪些服务器的 root 里可能还留着「贴一行」的临时公钥（只有地址，没有秘密）。超过 30 天还连不上的不再惦记。 */
const ROOT_KEYS_MS = 30 * 24 * 3600_000
export const pendingRootKeys = {
  file: (): string => path.join(sshFiles().dir, 'root-keys.json'),
  read(): Array<{ host: string; port: number; at: number }> {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file(), 'utf8')) as unknown
      return !Array.isArray(raw) ? [] : raw.filter((e): e is { host: string; port: number; at: number } => !!e && typeof e === 'object' && parseSshDirect(e.host, { user: 'root', port: e.port }) != null
        && typeof e.at === 'number' && Date.now() - e.at < ROOT_KEYS_MS).slice(-50)
    } catch { return [] }
  },
  list(): Array<{ host: string; port: number }> { return this.read().map(({ host, port }) => ({ host, port })) },
  set(host: string, port: number, left: boolean): void {
    const rest = this.read().filter(e => e.host !== host || e.port !== port)
    if (!left && !fs.existsSync(this.file())) return
    fs.mkdirSync(sshFiles().dir, { recursive: true, mode: 0o700 })
    const temp = this.file() + '.tmp'
    fs.writeFileSync(temp, JSON.stringify(left ? [...rest, { host, port, at: Date.now() }] : rest), { mode: 0o600 })
    fs.renameSync(temp, this.file())
  },
}
