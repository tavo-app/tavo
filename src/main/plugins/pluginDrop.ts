// 插件面板「外部文件拖入」`eas.drop`（2026-10-12，导演台 P-C）：清单规则解析 + 主进程复制。
//
// 为什么要宿主：面板在 sandbox iframe 里，浏览器给它的 File 没有真实路径；插件的规矩是只收「项目内」的文件。
// 所以由宿主渲染层取真实路径（webUtils.getPathForFile）→ 这里复制进 `<项目根>/<rule.dest>/` →
// 只把**项目内相对路径**通知面板（`eas/drop`）。**面板永远拿不到真实路径**。
//
// 铁律（03b「外部文件拖入」）：
// · 复制不是移动，原文件不动；不覆盖（O_EXCL），重名加序号 `name-2.ext`；
// · 源：realpath → 必须是普通文件 → 按 realpath 的文件名判扩展名（软链名字叫 .mp4、指向别的文件 → 不收）→
//   以 O_NOFOLLOW|O_NONBLOCK 打开 realpath，fstat 的 dev/ino/size 必须与检查时一致（防检查后被换）；
// · 目标目录逐段走：每段已存在就 realpath 必须仍在项目根内，不存在才 mkdir（不用 recursive —— 那会顺着
//   中间的软链在项目外建目录）；
// · 先写隐藏的 .<名>.part-<随机>，写完 link 到最终名（不覆盖）再删 .part；任何失败 / 取消都删 .part，强退残留下次拖入时清；
// · 凭证 / 私钥 / 证书容器 / 应用数据目录拒收（复用对话附件的 refuseReason）；
// · 数量 ≤20、单文件 ≤ 规则上限（规则上限本身 ≤8GB）、总量 ≤16GB、剩余空间 ≥ 总量×1.1+1GB。
//
// 纯函数为主、零 electron（单测直接跑真实临时目录）；磁盘余量由调用方注入（验收可模拟磁盘不足）。
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { DROP_MAX_FILES, DROP_MAX_TOTAL_BYTES } from '../../shared/pluginProtocol.ts'
import { refuseReason } from '../attachments/credentials.ts'
import type { Platform } from '../fileAccess/fsReadGuard.ts'

const GiB = 1024 ** 3
export const DROP_LIMITS = {
  rules: 8,
  extPerRule: 16,
  ruleBytes: 8 * GiB,
  files: DROP_MAX_FILES,
  totalBytes: DROP_MAX_TOTAL_BYTES,
  destLength: 200,
  nameLength: 120,
  /** 一批路径数组的硬上限（超过 files 就整批拒；这个只防渲染层塞超大数组） */
  pathsInput: 200
} as const

export type DropRule = { ext: string[]; dest: string; maxBytes: number }
/** 清单 `drop` 的告警：pluginManifest 换成词典文案 */
export type DropRuleWarning = { code: 'remote' | 'not-array' | 'too-many-rules' | 'bad-rule' | 'bad-ext' | 'bad-dest' | 'bad-max'; index?: number }

const rec = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/
const EXT_RE = /^[a-z0-9]{1,8}$/

/** 规则的目标目录：项目内相对路径。不许绝对路径 / 盘符 / 反斜杠 / 空段 / `.` `..` / 点开头的段（.git 之类）/ 控制字符 */
export function validDest(dest: unknown): dest is string {
  if (typeof dest !== 'string' || !dest || dest.length > DROP_LIMITS.destLength) return false
  if (CONTROL_RE.test(dest) || dest.includes('\\') || dest.startsWith('/') || /^[a-zA-Z]:/.test(dest) || dest.includes(':')) return false
  return dest.split('/').every((seg) => seg.length > 0 && !seg.startsWith('.') && seg.trim() === seg)
}

/** 清单 `drop` → 规则。坏规则各自丢弃并记告警，不让清单整份失败（同 permissions 的「能修的修」）。远程插件一律不给。 */
export function parseDropRules(raw: unknown, remote: boolean): { rules: DropRule[]; warnings: DropRuleWarning[] } {
  const warnings: DropRuleWarning[] = []
  if (raw === undefined) return { rules: [], warnings }
  if (remote) return { rules: [], warnings: [{ code: 'remote' }] }
  if (!Array.isArray(raw)) return { rules: [], warnings: [{ code: 'not-array' }] }
  if (raw.length > DROP_LIMITS.rules) warnings.push({ code: 'too-many-rules' })
  const rules: DropRule[] = []
  raw.slice(0, DROP_LIMITS.rules).forEach((item, index) => {
    const r = rec(item)
    if (!r || !Array.isArray(r.ext)) { warnings.push({ code: 'bad-rule', index }); return }
    const ext: string[] = []
    let badExt = false
    for (const e of r.ext.slice(0, DROP_LIMITS.extPerRule)) {
      if (typeof e === 'string' && EXT_RE.test(e)) { if (!ext.includes(e)) ext.push(e) } else badExt = true
    }
    if (badExt || r.ext.length > DROP_LIMITS.extPerRule) warnings.push({ code: 'bad-ext', index })
    if (!validDest(r.dest)) { warnings.push({ code: 'bad-dest', index }); return }
    const max = r.maxBytes
    if (typeof max !== 'number' || !Number.isSafeInteger(max) || max <= 0 || max > DROP_LIMITS.ruleBytes) { warnings.push({ code: 'bad-max', index }); return }
    if (!ext.length) { warnings.push({ code: 'bad-rule', index }); return }
    rules.push({ ext, dest: r.dest, maxBytes: max })
  })
  return { rules, warnings }
}

/** 文件名的扩展名（小写、不带点）；没有扩展名或只有前导点（`.bashrc`）→ '' */
export function extOf(name: string): string {
  const base = name.replace(/^\.+/, '')
  const i = base.lastIndexOf('.')
  return i > 0 ? base.slice(i + 1).toLowerCase() : ''
}

/** 扩展名命中的第一条规则 */
export function ruleFor(rules: readonly DropRule[], ext: string): DropRule | undefined {
  return ext ? rules.find((r) => r.ext.includes(ext)) : undefined
}

/** 落地文件名：去控制字符 / 路径分隔符 / 冒号 / 前导点与空白，限长（保住扩展名）。清不出东西 → null */
export function safeFileName(name: string): string | null {
  // eslint-disable-next-line no-control-regex
  let s = name.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '').replace(/[/\\:]/g, '_').replace(/^[\s.]+/, '').trim()
  if (!s) return null
  // 按码点截断（不能按 UTF-16 下标切：表情 / 生僻字会被切成落单的代理对，写盘时变成乱码或报错）
  const cps = Array.from(s)
  if (cps.length > DROP_LIMITS.nameLength) {
    const ext = extOf(s)
    const keep = ext ? '.' + ext : ''
    s = cps.slice(0, DROP_LIMITS.nameLength - Array.from(keep).length).join('').replace(/[\s.]+$/, '') + keep
  }
  return s || null
}

/** 重名序号：`a.mp4`,2 → `a-2.mp4`；`a`,3 → `a-3` */
export function numberedName(name: string, n: number): string {
  if (n <= 1) return name
  const ext = extOf(name)
  if (!ext) return `${name}-${n}`
  const stem = name.slice(0, name.length - ext.length - 1)
  return `${stem}-${n}.${name.slice(name.length - ext.length)}`
}

/** 剩余空间够不够：≥ 总量×1.1 + 1GB */
export function diskEnough(free: number, total: number): boolean {
  return free >= total * 1.1 + GiB
}

export type DropCode =
  | 'too-many' // 一次超过 20 个
  | 'total-too-large' // 总量超过 16GB
  | 'ext' // 扩展名不在任何规则里
  | 'too-large' // 超过该规则的单文件上限
  | 'not-file' // 不是普通文件（目录 / 设备 / 管道 …）
  | 'not-allowed' // 凭证 / 私钥 / 证书容器 / 应用数据目录（同对话附件的拒收判定）
  | 'unreadable' // 不存在 / 没权限读
  | 'disk-full' // 剩余空间不够
  | 'dest-invalid' // 目标目录不在项目内 / 有软链段 / 建不出来
  | 'changed' // 检查之后源文件被换 / 改了
  | 'copy-failed' // 复制中途出错
  | 'cancelled'

export type DropFileResult =
  | { name: string; ok: true; path: string; bytes: number }
  | { name: string; ok: false; code: DropCode }

export type DropProgress = { done: number; total: number; bytes: number; totalBytes: number; current: string }

export type DropOpts = {
  paths: readonly unknown[]
  rules: readonly DropRule[]
  /** 项目根（调用方已用 guardDir / resolveProjectRoot 校验过） */
  root: string
  /** 凭证拒收的上下文（同对话附件 attachments/credentials.refuseReason）：主目录、平台、应用数据目录 */
  refuse?: { homes: readonly string[]; platform: Platform; denyRoots?: readonly string[] }
  signal?: AbortSignal
  onProgress?: (p: DropProgress) => void
  /** 目录所在卷的剩余字节；默认 statfsSync（验收可注入模拟磁盘不足） */
  freeBytes?: (dir: string) => number
  chunkBytes?: number
  /** 进度节流（毫秒），默认 150 */
  progressEveryMs?: number
  /** 只给验收：每块之间停一下，好看到进度 / 点到取消（宿主仅在 EAS_VERIFY=1 时传） */
  chunkDelayMs?: number
  /** 遗留 .part 多旧才清（毫秒），默认 1 小时——新的可能是另一个面板正在写 */
  stalePartMs?: number
}

export function statfsFree(dir: string): number {
  const s = fs.statfsSync(dir)
  return Number(s.bavail) * Number(s.bsize)
}

const inside = (root: string, p: string): boolean => p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep)

/** 逐段走 `<root>/<dest>`：已存在的段必须是**真目录**（不是软链——哪怕指向项目内，realpath 后的相对部分可能是 .git 这类点开头目录），
 *  realpath 一直在 root 内。create=false 只检查不建，返回已存在的最深一级（给磁盘余量查询用）与是否完整存在。 */
function walkDest(rootReal: string, dest: string, create: boolean): { dir: string; complete: boolean } | null {
  if (!validDest(dest)) return null
  let cur = rootReal
  for (const seg of dest.split('/')) {
    const next = path.join(cur, seg)
    let st: fs.Stats | null = null
    try { st = fs.lstatSync(next) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return null }
    if (st && (st.isSymbolicLink() || !st.isDirectory())) return null
    if (!st) {
      if (!create) return { dir: cur, complete: false }
      try { fs.mkdirSync(next) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') return null }
      try { if (fs.lstatSync(next).isSymbolicLink()) return null } catch { return null }
    }
    let real: string
    try { real = fs.realpathSync(next) } catch { return null }
    if (!inside(rootReal, real)) return null
    cur = real
  }
  return { dir: cur, complete: true }
}

/** 确保 `<root>/<dest>` 存在且合规。返回真实目录或 null */
export function ensureDestDir(rootReal: string, dest: string): string | null {
  return walkDest(rootReal, dest, true)?.dir ?? null
}

// ── 一次性登记（主进程只接受最近一次真实 drop 带来的路径）──────────────────────
// preload（隔离世界）在 window 捕获阶段看到 isTrusted 的 drop，就把那次 dataTransfer 的真实路径登记给主进程；
// plugin:panelDrop 只收这个集合的子集，用一次就作废、30 秒过期。页面脚本伪造不了 isTrusted，也就喂不进路径。
export function createDropRegistry(ttlMs = 30_000): {
  register: (senderId: number, paths: readonly string[], now: number) => void
  consume: (senderId: number, paths: readonly string[], now: number) => boolean
} {
  const latest = new Map<number, { set: Set<string>; at: number }>()
  return {
    register(senderId, paths, now) {
      latest.set(senderId, { set: new Set(paths.filter((p) => typeof p === 'string' && !!p).slice(0, DROP_LIMITS.pathsInput)), at: now })
    },
    consume(senderId, paths, now) {
      const r = latest.get(senderId)
      if (!r || now - r.at > ttlMs || !paths.length) return false
      if (!paths.every((p) => r.set.has(p))) return false
      latest.delete(senderId)
      return true
    }
  }
}

export type PanelDropRefusal = 'no-panel' | 'no-drop' | 'no-project' | 'busy' | 'not-registered'
/** plugin:panelDrop 的闸门（纯判断，pluginHost 注入实际值） */
/** `webContentsId` 可能是 null（手机上的面板没有渲染进程）：那种面板**永远**过不了这道闸 ——
 *  外部文件拖入是电脑上的动作，手机那侧根本没有宿主窗口能收 drop。 */
export function panelDropGate(o: { panel: { webContentsId: number | null; stale?: boolean } | undefined; senderId: number; rules: readonly DropRule[]; remote: boolean; rootOk: boolean; busy: boolean }): { ok: true } | { ok: false; code: PanelDropRefusal } {
  if (!o.panel || o.panel.stale || o.panel.webContentsId !== o.senderId) return { ok: false, code: 'no-panel' }
  if (o.remote || !o.rules.length) return { ok: false, code: 'no-drop' }
  if (!o.rootOk) return { ok: false, code: 'no-project' }
  if (o.busy) return { ok: false, code: 'busy' }
  return { ok: true }
}

type Planned = { index: number; name: string; landName: string; real: string; rule: DropRule; size: number; dev: number; ino: number; dir?: string }

const OPEN_SRC = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0)
const PART_RE = /^\..+\.part-[0-9a-f]{12}$/

async function readHead(real: string): Promise<Uint8Array | null> {
  let fh: fsp.FileHandle | null = null
  try {
    fh = await fsp.open(real, OPEN_SRC)
    const buf = Buffer.alloc(64 * 1024)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    return buf.subarray(0, bytesRead)
  } catch { return null } finally { await fh?.close().catch(() => {}) }
}

/** 清掉目标目录里被强退留下的旧 .part（只认本模块的命名、只删普通文件、只删足够旧的） */
function sweepParts(dir: string, olderThanMs: number, now: number): void {
  let names: string[] = []
  try { names = fs.readdirSync(dir) } catch { return }
  for (const n of names) {
    if (!PART_RE.test(n)) continue
    const f = path.join(dir, n)
    try { const st = fs.lstatSync(f); if (st.isFile() && now - st.mtimeMs > olderThanMs) fs.unlinkSync(f) } catch { /* 并发删了 */ }
  }
}

/** 复制一批。结果顺序 = 入参顺序；`name` 是用户拖入的文件名，面板只会看到 `path`（项目内相对路径）。 */
export async function runDrop(opts: DropOpts): Promise<{ results: DropFileResult[]; cancelled: boolean }> {
  const { rules, signal } = opts
  const paths = opts.paths.slice(0, DROP_LIMITS.pathsInput)
  const results: DropFileResult[] = paths.map((p) => ({ name: displayName(p), ok: false, code: 'unreadable' as DropCode }))
  const fail = (i: number, code: DropCode): void => { results[i] = { name: results[i].name, ok: false, code } }
  if (opts.paths.length > DROP_LIMITS.files) { paths.forEach((_, i) => fail(i, 'too-many')); return { results, cancelled: false } }
  let rootReal: string
  try { rootReal = fs.realpathSync(opts.root) } catch { paths.forEach((_, i) => fail(i, 'dest-invalid')); return { results, cancelled: false } }

  // 1. 逐个检查源
  const planned: Planned[] = []
  for (let i = 0; i < paths.length; i++) {
    const p = paths[i]
    if (typeof p !== 'string' || !p || !path.isAbsolute(p) || CONTROL_RE.test(p)) { fail(i, 'unreadable'); continue }
    let real: string, st: fs.Stats
    try { real = await fsp.realpath(p); st = await fsp.lstat(real) } catch { fail(i, 'unreadable'); continue }
    if (!st.isFile()) { fail(i, 'not-file'); continue }
    // 凭证拒收先于扩展名：被拒的文件不该因为「格式不支持」这种无害原因被带过
    if (opts.refuse && refuseReason(real, null, opts.refuse)) { fail(i, 'not-allowed'); continue }
    const landName = safeFileName(path.basename(real))
    if (!landName) { fail(i, 'ext'); continue }
    const rule = ruleFor(rules, extOf(path.basename(real)))
    if (!rule) { fail(i, 'ext'); continue }
    if (st.size > rule.maxBytes) { fail(i, 'too-large'); continue }
    if (opts.refuse) {
      const head = await readHead(real)
      if (!head) { fail(i, 'unreadable'); continue }
      if (refuseReason(real, head, opts.refuse)) { fail(i, 'not-allowed'); continue }
    }
    planned.push({ index: i, name: results[i].name, landName, real, rule, size: st.size, dev: st.dev, ino: st.ino })
  }
  const totalBytes = planned.reduce((s, x) => s + x.size, 0)
  if (totalBytes > DROP_LIMITS.totalBytes) { for (const x of planned) fail(x.index, 'total-too-large'); return { results, cancelled: false } }

  // 2. 先只检查目标目录（不建），并按卷（dev）汇总查磁盘余量——余量不够就一个目录都不建
  const probes = new Map<string, { dir: string; complete: boolean } | null>()
  for (const x of planned) if (!probes.has(x.rule.dest)) probes.set(x.rule.dest, walkDest(rootReal, x.rule.dest, false))
  const free = opts.freeBytes ?? statfsFree
  const byDev = new Map<number, { dir: string; bytes: number; items: Planned[] }>()
  for (const x of planned) {
    const pr = probes.get(x.rule.dest)
    if (!pr) { fail(x.index, 'dest-invalid'); continue }
    let dev = -1
    try { dev = fs.statSync(pr.dir).dev } catch { /* 下面按 -1 一组 */ }
    const g = byDev.get(dev) ?? { dir: pr.dir, bytes: 0, items: [] }
    g.bytes += x.size; g.items.push(x); byDev.set(dev, g)
  }
  const ready: Planned[] = []
  for (const g of byDev.values()) {
    let ok = false
    try { ok = diskEnough(free(g.dir), g.bytes) } catch { ok = false }
    if (!ok) for (const x of g.items) fail(x.index, 'disk-full')
    else ready.push(...g.items)
  }
  ready.sort((a, b) => a.index - b.index)

  // 3. 建目标目录（逐段，防软链逃逸），顺手清掉被强退留下的旧 .part
  const dirs = new Map<string, string | null>()
  const go: Planned[] = []
  for (const x of ready) {
    if (!dirs.has(x.rule.dest)) {
      const d = ensureDestDir(rootReal, x.rule.dest)
      dirs.set(x.rule.dest, d)
      if (d) sweepParts(d, opts.stalePartMs ?? 3600_000, Date.now())
    }
    const d = dirs.get(x.rule.dest)
    if (d) { x.dir = d; go.push(x) } else fail(x.index, 'dest-invalid')
  }

  // 4. 逐个复制
  const total = go.length, sum = go.reduce((s, x) => s + x.size, 0)
  let done = 0, bytes = 0, lastAt = 0
  const every = opts.progressEveryMs ?? 150
  const report = (current: string, force: boolean): void => {
    const now = Date.now()
    if (!force && now - lastAt < every) return
    lastAt = now
    opts.onProgress?.({ done, total, bytes, totalBytes: sum, current })
  }
  let cancelled = false
  for (const x of go) {
    if (signal?.aborted) { cancelled = true; fail(x.index, 'cancelled'); continue }
    report(x.name, true)
    const r = await copyOne(x, opts.chunkBytes ?? 4 * 1024 * 1024, signal, (n) => { bytes += n; report(x.name, false) }, opts.chunkDelayMs ?? 0)
    if (r.ok) {
      results[x.index] = { name: x.name, ok: true, path: x.rule.dest + '/' + r.name, bytes: x.size }
    } else {
      if (r.code === 'cancelled') cancelled = true
      fail(x.index, r.code)
    }
    done++
  }
  report('', true)
  return { results, cancelled }
}

function displayName(p: unknown): string {
  if (typeof p !== 'string') return '?'
  return safeFileName(p.split(/[/\\]/).pop() ?? '') ?? '?'
}

const dropErr = (code: DropCode): Error => Object.assign(new Error(code), { dropCode: code })

/** 把写完的 .part 以「不存在才建」的方式挂到最终名上：link（目标存在就失败，不像 rename 会覆盖）；
 *  文件系统不支持硬链接（exFAT / FAT / 部分网络盘）退回 COPYFILE_EXCL。返回落地名 */
async function commitPart(part: string, dir: string, name: string): Promise<string> {
  for (let n = 1; n <= 999; n++) {
    const finalName = numberedName(name, n)
    const target = path.join(dir, finalName)
    try {
      await fsp.link(part, target)
      return finalName
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (code === 'EEXIST') continue
      if (code !== 'ENOTSUP' && code !== 'EXDEV' && code !== 'EPERM' && code !== 'ENOSYS') throw dropErr('copy-failed')
      try {
        await fsp.copyFile(part, target, fs.constants.COPYFILE_EXCL)
        return finalName
      } catch (e2) {
        if ((e2 as NodeJS.ErrnoException).code === 'EEXIST') continue
        throw dropErr('copy-failed')
      }
    }
  }
  throw dropErr('copy-failed')
}

async function copyOne(x: Planned, chunk: number, signal: AbortSignal | undefined, onBytes: (n: number) => void, delayMs: number): Promise<{ ok: true; name: string } | { ok: false; code: DropCode }> {
  let src: fsp.FileHandle | null = null
  let out: fsp.FileHandle | null = null
  // 先写隐藏的 .<名>.part-<随机>：崩溃 / 强退只会留下这种名字（下次拖入时清），不会留下看着像成品的半截文件
  const part = path.join(x.dir!, `.${x.landName}.part-${randomBytes(6).toString('hex')}`)
  let partMade = false
  try {
    try { src = await fsp.open(x.real, OPEN_SRC) } catch { return { ok: false, code: 'changed' } }
    const st = await src.stat()
    if (!st.isFile() || st.dev !== x.dev || st.ino !== x.ino || st.size !== x.size) return { ok: false, code: 'changed' }
    try { out = await fsp.open(part, 'wx', 0o644); partMade = true } catch { return { ok: false, code: 'copy-failed' } }
    const buf = Buffer.allocUnsafe(Math.max(1, Math.min(chunk, x.size || 1)))
    let copied = 0
    while (copied < x.size) {
      if (signal?.aborted) throw dropErr('cancelled')
      const { bytesRead } = await src.read(buf, 0, Math.min(buf.length, x.size - copied), copied)
      if (bytesRead === 0) break
      let off = 0
      while (off < bytesRead) { const { bytesWritten } = await out.write(buf, off, bytesRead - off); off += bytesWritten }
      copied += bytesRead
      onBytes(bytesRead)
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs))
    }
    if (copied !== x.size) throw dropErr('changed')
    await out.close(); out = null
    const after = await src.stat()
    if (after.size !== x.size || after.mtimeMs !== st.mtimeMs) throw dropErr('changed')
    if (signal?.aborted) throw dropErr('cancelled')
    const name = await commitPart(part, x.dir!, x.landName)
    return { ok: true, name }
  } catch (e) {
    return { ok: false, code: (e as { dropCode?: DropCode }).dropCode ?? 'copy-failed' }
  } finally {
    if (out) await out.close().catch(() => {})
    if (src) await src.close().catch(() => {})
    // .part 无论成败都删（成功时最终名是它的硬链接 / 副本）
    if (partMade) await fsp.unlink(part).catch(() => {})
  }
}
