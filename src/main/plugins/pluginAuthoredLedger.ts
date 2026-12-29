// 自建（authored）插件的信任台账（零 electron）。
//
// 一条记录 = HMAC-SHA256(宿主密钥, 插件名 ‖ 整树哈希)，存在 userData 的一份 JSON 里；**插件目录里不放任何信任信息**——
// 目录里的东西（含收据）AI 自己的 Bash / Write 都能写，无密钥哈希谁都能算（安全评审 S1）。加载插件时重算整树哈希、拿台账验：
// 对得上 → authored 档（AI 会主动用它）；对不上 → 降回 local 档并提示「被改过」，用户重新确认安装才恢复。
// 密钥放同一个 userData 里（主进程接 Electron safeStorage 编码，用不了就明文 0600）；它挡的是「AI 在项目 / 插件目录里伪造信任」，
// 不是「同一用户账户下的恶意进程」——后者本来就什么都能做。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export interface LedgerIO { file: string; key: Buffer }
export interface KeyCodec { encode(raw: Buffer): Buffer; decode(stored: Buffer): Buffer }

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/
const HASH_RE = /^[a-f0-9]{64}$/
const VERSION = 1
type Entries = Record<string, { mac: string; at: string }>

const macOf = (key: Buffer, name: string, treeHash: string): string => crypto.createHmac('sha256', key).update(`${name}\0${treeHash}`).digest('hex')

function readEntries(file: string): Entries {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { version?: unknown; entries?: unknown }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.version !== VERSION) return Object.create(null)
    const e = raw.entries
    if (!e || typeof e !== 'object' || Array.isArray(e)) return Object.create(null)
    const out: Entries = Object.create(null)
    for (const [k, v] of Object.entries(e)) {
      if (NAME_RE.test(k) && v && typeof v === 'object' && typeof (v as { mac?: unknown }).mac === 'string') out[k] = { mac: (v as { mac: string }).mac, at: String((v as { at?: unknown }).at ?? '') }
    }
    return out
  } catch { return Object.create(null) }
}

function writeEntries(file: string, entries: Entries): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  fs.writeFileSync(tmp, JSON.stringify({ version: VERSION, entries }, null, 2) + '\n', { mode: 0o600 })
  fs.renameSync(tmp, file)
}

export function recordAuthored(io: LedgerIO, name: string, treeHash: string, now: () => Date = () => new Date()): void {
  if (!NAME_RE.test(name)) throw new Error('插件名不合法')
  if (!HASH_RE.test(treeHash)) throw new Error('整树哈希格式不对')
  const entries = readEntries(io.file)
  entries[name] = { mac: macOf(io.key, name, treeHash), at: now().toISOString() }
  writeEntries(io.file, entries)
}

/** none = 台账里没有（普通本地插件）；ok = 对得上；modified = 台账里有但对不上（被改过，或台账 / 密钥被换过）。 */
export function verifyAuthored(io: LedgerIO, name: string, treeHash: string): 'none' | 'ok' | 'modified' {
  if (!NAME_RE.test(name)) return 'none'
  const rec = readEntries(io.file)[name]
  if (!rec) return 'none'
  const want = Buffer.from(macOf(io.key, name, treeHash)), got = Buffer.from(rec.mac)
  return want.length === got.length && crypto.timingSafeEqual(want, got) ? 'ok' : 'modified'
}

/** 台账里有没有这个名字（**不需要密钥**）：加载插件列表走这条热路径时，没登记的插件（绝大多数）连密钥都不用取。 */
export function hasAuthoredRecord(file: string, name: string): boolean {
  return NAME_RE.test(name) && name in readEntries(file)
}

export function forgetAuthored(io: LedgerIO, name: string): void {
  if (!NAME_RE.test(name)) return
  const entries = readEntries(io.file)
  if (!(name in entries)) return
  delete entries[name]
  writeEntries(io.file, entries)
}

/** 取（没有就生成）32 字节密钥。落盘 0600；codec 给主进程接 safeStorage。文件坏了 / 解不开 → 换一把新的（旧台账随之全部失效，宁可不放行）。 */
export function loadOrCreateKey(file: string, codec?: KeyCodec): Buffer {
  try {
    const stored = fs.readFileSync(file)
    const raw = codec ? codec.decode(stored) : Buffer.from(stored.toString('utf8').trim(), 'hex')
    if (raw.length === 32) return raw
  } catch { /* 没有或坏了：下面重新生成 */ }
  const raw = crypto.randomBytes(32)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, codec ? codec.encode(raw) : raw.toString('hex'), { mode: 0o600 })
  return raw
}
