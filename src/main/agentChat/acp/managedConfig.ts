// 受管配置（ACP 通用化 P2f 任务 3；P2g 任务 6 加一组多份与 owned）：把声明的 `managedConfig` 合并写进 agent 的隔离目录，写完读回核对；任何一步拿不准就抛错、这次不起。
// 这是 Kimi / Qwen「什么都先问」规矩真正生效的地方 —— 静默写不进去，agent 就静默不再问了。
//   · json：原文件不存在 / 只有空白 = 空对象（先去掉开头的 BOM）；读不出严格 JSON / 顶层不是普通对象 → unreadable，不写（不去保留注释，宁可不动看不懂的文件）；
//     body 按键深合并（只合并普通对象，数组与标量由 body 整个覆盖）。读回按语义：解析文件，body 的每个叶子都要在同一路径上深度相等
//     （json 不许写 `mustContain` —— 声明校验拦，toml 才用它）
//   · toml-block：块里的表名归 TAVO 所有（隔离目录里只有我们和 agent 自己写）。每次先把块外所有定义这些表的东西清掉（表头 / `[[…]]` 连同
//     它的行、顶层 `permission = …` 与 `permission.x = …`、别的表下的 `permission.x = …`；引号写法也认），再把 `# >>> TAVO managed` … `# <<< TAVO managed`
//     之间整块换成 body，没有就追加到末尾。agent 登录后重存配置会丢注释，清理让这种情形自己收回来；只会让它更严（我们的块只有问 / 拒）。
//     只有块的标记没配对 / 有两个起点 / 终点孤立，或 body 里含标记 → conflict；
//     块外定义了声明 `forbidOutside` 里的键路径（Kimi：`hooks`、`default_permission_mode`、`workspace.require_trust`）→ conflict，文件不动（读回时同样 → not-read-back）
//   · 路径：目标必须在目录之内、父目录的真实路径也在目录真实路径之内、目标不是符号链接也不是普通文件以外的东西（否则 unsafe-path）；
//     临时文件名带随机后缀、`wx` 创建、0600，再 rename
//   · owned（P2g 任务 6）：整份归 TAVO，每次都整份重写（同一套路径判法、临时文件 + rename、0600），原来是别的内容照覆盖、记一行日志（只记路径）；
//     读回逐字节比 body，差一个字节（BOM、结尾换行）→ not-read-back。写或改名失败先清掉临时文件再抛
//   · 读回：再读一次，json 语义核对；toml 要块在、mustContain 每行在块里、块外没有归我们的表
//   · 一组（P2g）：按声明顺序逐份写、逐份读回；一份不成就抛（`file` = 那一份），后面的不写，前面写好的留着（下次起进程照样重写）
// 只经注入的文件函数碰盘（测试给临时目录；真的见 `acp/profiles.ts`）。同步：`AcpLaunchProfile.prepare` 就是同步的。
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import type { AcpManagedFile } from '../../../shared/acpAgentDecl.ts'
import { tm } from '../../../shared/i18n/current.ts'
import { parseTomlLine, TOML_SEP, TomlSubsetError, validateTomlSubset } from '../../../shared/acpTomlSubset.ts'

/** 一份受管文件（声明的 `managedConfig` 可以是一份或一组，P2g；格式 json / toml-block / owned） */
export type ManagedConfigSpec = AcpManagedFile
export type ManagedConfigReason = 'unreadable' | 'conflict' | 'not-read-back' | 'unsafe-path'

/** 注入的文件能力。readFile 文件不存在回 null，别的错抛出 */
export interface ManagedFs {
  readFile(file: string): string | null
  /** 独占创建（`wx`）：文件已存在就抛 */
  writeFile(file: string, text: string, mode: number): void
  rename(from: string, to: string): void
  mkdir(dir: string): void
  /** lstat 的结论：不存在 / 普通文件 / 符号链接 / 别的 */
  kind(file: string): 'none' | 'file' | 'symlink' | 'other'
  realpath(p: string): string
  /** 删一份（不在也不抛）：临时文件写坏 / 改名失败时清掉 */
  remove(file: string): void
  /** 记一行日志（只记路径、不记内容）；没给 = 不记 */
  log?(m: string): void
}

/** message 固定成 `managed-config:<原因码>`：会话层只拿得到 message，启动声明的 prepareFailed 据此认出它 */
export class ManagedConfigError extends Error {
  readonly reason: ManagedConfigReason
  /** 出事的那份文件（`writeManagedConfig` 抛出前补上）：说人话时告诉用户去看哪份 */
  file?: string
  constructor(reason: ManagedConfigReason) {
    super(`${MANAGED_PREFIX}${reason}`)
    this.name = 'ManagedConfigError'
    this.reason = reason
  }
}

export const MANAGED_PREFIX = 'managed-config:'

const WHY: Readonly<Record<ManagedConfigReason, Parameters<typeof tm>[0]>> = {
  unreadable: 'errCore.acp.managedUnreadable',
  conflict: 'errCore.acp.managedConflict',
  'not-read-back': 'errCore.acp.managedNotReadBack',
  'unsafe-path': 'errCore.acp.managedUnsafePath'
}

/** 受管配置失败说人话（终审裁定 13，「失败要说人话」）：哪一类 + 一句原因 + 去看哪份文件。`message` 不是 `managed-config:` 开头 → null（交别的说法）。
 *  `when`：起对话（这次没有启动）/ 开登录终端（登录终端没有打开）。认不出的原因码照旧带原码 */
export function managedConfigText(agent: string, message: string, file: string, when: 'start' | 'login'): string | null {
  if (!message.startsWith(MANAGED_PREFIX)) return null
  const code = message.slice(MANAGED_PREFIX.length)
  // 拿不到出事的那份文件、声明里也没有：别把空串塞进句子，用不含路径的说法
  if (!file) file = tm('errCore.acp.managedFileUnknown')
  const key = Object.hasOwn(WHY, code) ? WHY[code as ManagedConfigReason] : undefined
  const why = key ? tm(key, { file }) : tm('errCore.acp.managedUnknown', { reason: code, file })
  return tm(when === 'start' ? 'errCore.acp.managedConfigFailed' : 'errCore.acp.managedConfigLoginFailed', { agent, why })
}
export const TOML_START = '# >>> TAVO managed'
export const TOML_END = '# <<< TAVO managed'

type Plain = Record<string, unknown>
const isPlain = (v: unknown): v is Plain => typeof v === 'object' && v !== null && !Array.isArray(v)

function deepMerge(base: Plain, over: Plain): Plain {
  const out: Plain = { ...base }
  for (const [k, v] of Object.entries(over)) {
    if (k === '__proto__') continue
    const cur = out[k]
    out[k] = isPlain(cur) && isPlain(v) ? deepMerge(cur, v) : v
  }
  return out
}

function parseObject(text: string): Plain {
  const t = text.replace(/^\uFEFF/, '')
  if (!t.trim()) return {}
  let v: unknown
  try {
    v = JSON.parse(t)
  } catch {
    throw new ManagedConfigError('unreadable')
  }
  if (!isPlain(v)) throw new ManagedConfigError('unreadable')
  return v
}

/** expected 的每个叶子在 actual 同一路径上深度相等（对象递归，数组 / 标量整个比） */
function covers(actual: unknown, expected: unknown): boolean {
  if (!isPlain(expected)) return isDeepStrictEqual(actual, expected)
  return isPlain(actual) && Object.entries(expected).every(([k, v]) => k !== '__proto__' && Object.hasOwn(actual, k) && covers(actual[k], v))
}

// ── 严格的逐行 TOML 子集 ──
// 判据挪到了 `shared/acpTomlSubset.ts`（P2g 任务 1：声明校验也要用它验 owned 的 .toml body），这里原样用；
// 那边不合子集抛 TomlSubsetError，`writeManagedConfig` 在边界上换成 conflict（和挪之前同一个原因码）。
const SEP = TOML_SEP
const parseLine = parseTomlLine
const validateToml = validateTomlSubset
const headerName = (line: string): string | null => {
  const p = parseLine(line)
  return p.kind === 'header' ? p.name : null
}

/** 结束标记之后、下一个表头之前有没有键值行：真 TOML 里它们属于块里最后一张表，会把我们的规矩改掉。不替用户删（不知道是谁的意思），交 conflict */
function keysAfterEnd(lines: readonly string[], end: number): boolean {
  for (let j = end + 1; j < lines.length; j++) {
    const p = parseLine(lines[j])
    if (p.kind === 'header') return false
    if (p.kind === 'key') return true
  }
  return false
}

/** 块外有没有碰 `forbid` 里的键路径（裁定 13：块外能放松我们规矩的设置，如 Kimi 的 `hooks`、顶层 `default_permission_mode`、`workspace.require_trust`）。
 *  按 TOML 的完整路径认：表头 / `[[…]]` / 键（含点号键、引号键）的完整路径等于它或在它下面 → 碰了；
 *  键的完整路径是它的前缀（`workspace = { require_trust = false }` 这类内联表、或别的值）→ 看不进去，也算碰了。块里的行只跟着更新当前表，不判 */
function touchesForbidden(lines: readonly string[], block: { start: number; end: number } | null, forbid: readonly string[]): boolean {
  if (!forbid.length) return false
  const paths = forbid.map((k) => k.split('.').join(SEP))
  const hit = (full: string, isKey: boolean): boolean =>
    paths.some((p) => full === p || full.startsWith(p + SEP) || (isKey && p.startsWith(full + SEP)))
  let base: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const p = parseLine(lines[i])
    const outside = !block || i < block.start || i > block.end
    if (p.kind === 'header') {
      base = p.segs
      if (outside && hit(p.name, false)) return true
    } else if (p.kind === 'key' && outside && hit([...base, ...p.segs].join(SEP), true)) return true
  }
  return false
}

/** 块里的表名 */
const ownedNames = (bodyLines: readonly string[]): string[] => bodyLines.map(headerName).filter((n): n is string => n !== null)

/** 清掉块外所有定义归我们的表的东西，回剩下的行（调用前整份已验过子集） */
function reclaim(lines: readonly string[], owned: readonly string[]): string[] {
  if (!owned.length) return [...lines]
  const hit = (name: string): boolean => owned.some((n) => name === n || name.startsWith(n + SEP))
  const out: string[] = []
  let ctx: 'top' | 'owned' | 'other' = 'top'
  for (const line of lines) {
    const p = parseLine(line)
    if (p.kind === 'header') {
      ctx = hit(p.name) ? 'owned' : 'other'
      if (ctx === 'other') out.push(line)
    } else if (ctx === 'owned') continue
    else if (p.kind === 'key' && (ctx === 'top' ? hit(p.path) : owned.some((n) => p.path.startsWith(n + SEP)))) continue
    else out.push(line)
  }
  return out
}

/** 找块的行范围；没有 = null；起点没配对 / 两个起点 / 终点孤立 → conflict */
function findBlock(lines: readonly string[]): { start: number; end: number } | null {
  const starts: number[] = []
  const ends: number[] = []
  lines.forEach((l, i) => {
    const t = l.trim()
    if (t === TOML_START) starts.push(i)
    else if (t === TOML_END) ends.push(i)
  })
  if (!starts.length && !ends.length) return null
  if (starts.length !== 1 || ends.length !== 1 || ends[0] < starts[0]) throw new ManagedConfigError('conflict')
  return { start: starts[0], end: ends[0] }
}

function tomlText(existing: string, body: string, forbid: readonly string[]): string {
  const bodyLines = body.replace(/\r\n/g, '\n').split('\n')
  if (bodyLines.some((l) => l.trim() === TOML_START || l.trim() === TOML_END)) throw new ManagedConfigError('conflict')
  while (bodyLines.length && bodyLines[bodyLines.length - 1].trim() === '') bodyLines.pop()
  validateToml(bodyLines, true)
  const owned = ownedNames(bodyLines)
  const block = [TOML_START, ...bodyLines, TOML_END]
  const lines = existing.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n')
  validateToml(lines, false)
  const at = findBlock(lines)
  if (at && keysAfterEnd(lines, at.end)) throw new ManagedConfigError('conflict')
  // 块外有能放松规矩的设置：不知道是谁的意思，不替人删，整份不动
  if (touchesForbidden(lines, at, forbid)) throw new ManagedConfigError('conflict')
  let out: string[]
  if (at) out = [...reclaim(lines.slice(0, at.start), owned), ...block, ...reclaim(lines.slice(at.end + 1), owned)]
  else {
    const rest = reclaim(lines, owned)
    while (rest.length && rest[rest.length - 1].trim() === '') rest.pop()
    out = [...rest, ...(rest.length ? [''] : []), ...block, '']
  }
  validateToml(out, true)
  return out.join('\n')
}

function readBack(text: string, spec: ManagedConfigSpec): void {
  if (spec.format === 'json') {
    let actual: unknown
    let want: unknown
    try {
      actual = JSON.parse(text.replace(/^\uFEFF/, ''))
      want = JSON.parse(spec.body)
    } catch {
      throw new ManagedConfigError('not-read-back')
    }
    if (!covers(actual, want)) throw new ManagedConfigError('not-read-back')
    return
  }
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  let at: { start: number; end: number } | null
  try {
    validateToml(lines, true)
    at = findBlock(lines)
  } catch {
    throw new ManagedConfigError('not-read-back')
  }
  if (!at || keysAfterEnd(lines, at.end)) throw new ManagedConfigError('not-read-back')
  const inside = lines.slice(at.start + 1, at.end)
  const have = new Set(inside.map((l) => l.trim()))
  for (const need of spec.mustContain ?? []) {
    for (const line of need.replace(/\r\n/g, '\n').split('\n')) if (line.trim() && !have.has(line.trim())) throw new ManagedConfigError('not-read-back')
  }
  const outside = [...lines.slice(0, at.start), ...lines.slice(at.end + 1)]
  if (reclaim(outside, ownedNames(inside)).length !== outside.length) throw new ManagedConfigError('not-read-back')
  if (touchesForbidden(lines, at, spec.forbidOutside ?? [])) throw new ManagedConfigError('not-read-back')
}

/** 把 spec（一份或一组，P2g）按顺序逐份写进 `dir`（第一个隔离变量指的目录，`home-ok` 下是隔离出来的 HOME）下的 spec.file，每份写完就读回核对。
 *  失败抛 ManagedConfigError（`file` = 出事的那份），不吞；后面的不再写，前面已写好的留着（下次起进程照样重写） */
export function writeManagedConfig(fsx: ManagedFs, dir: string, specs: ManagedConfigSpec | readonly ManagedConfigSpec[]): void {
  const list: readonly ManagedConfigSpec[] = Array.isArray(specs) ? specs : [specs as ManagedConfigSpec]
  for (const spec of list) writeOne(fsx, dir, spec)
}

function writeOne(fsx: ManagedFs, dir: string, spec: ManagedConfigSpec): void {
  const root = path.resolve(dir)
  const target = path.resolve(root, spec.file)
  try {
    writeAt(fsx, root, target, spec)
  } catch (raw) {
    // TOML 子集判据在 shared 里抛 TomlSubsetError：换回挪过去之前的原因码
    const e = raw instanceof TomlSubsetError ? new ManagedConfigError('conflict') : raw
    if (e instanceof ManagedConfigError && e.file === undefined) e.file = target
    throw e
  }
}

function writeAt(fsx: ManagedFs, root: string, target: string, spec: ManagedConfigSpec): void {
  const rel = path.relative(root, target)
  // 声明校验已拦 .. 与绝对路径，这里再兜一次
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new ManagedConfigError('unsafe-path')
  const parent = path.dirname(target)
  // 隔离目录本身不许是软链（修复第 1 轮）：上一轮的 agent 自己就能把 `<数据目录>/home` 换成指向 ~ 的链，那样 realpath 全落在真实家目录、下面的 within 全过
  const rootKind = fsx.kind(root)
  if (rootKind === 'symlink' || rootKind === 'file') throw new ManagedConfigError('unsafe-path')
  // 先在已存在的最深一层上核对真实位置，再建目录：不能在隔离目录外面建出任何东西
  fsx.mkdir(root)
  if (fsx.kind(root) === 'symlink') throw new ManagedConfigError('unsafe-path')
  const realRoot = fsx.realpath(root)
  // 真实位置必须正是「上一级的真实位置 + 这一段」：上一级（数据目录）里的链接已经由起进程前的隔离目录检查拦掉
  if (realRoot !== path.join(fsx.realpath(path.dirname(root)), path.basename(root))) throw new ManagedConfigError('unsafe-path')
  const within = (p: string): boolean => {
    const r = path.relative(realRoot, fsx.realpath(p))
    return !(r.startsWith('..') || path.isAbsolute(r))
  }
  let deepest = parent
  while (fsx.kind(deepest) === 'none' && deepest !== root) deepest = path.dirname(deepest)
  if (!within(deepest)) throw new ManagedConfigError('unsafe-path')
  fsx.mkdir(parent)
  if (!within(parent)) throw new ManagedConfigError('unsafe-path')
  const kind = fsx.kind(target)
  if (kind === 'symlink' || kind === 'other') throw new ManagedConfigError('unsafe-path')

  const existing = kind === 'none' ? null : fsx.readFile(target)
  if (spec.format === 'owned') {
    // 整份归我们（P2g）：每次都整份重写（顺带把权限收回 0600），原来是别的内容只记一行、不记内容；读回差一个字节就不开
    if (existing !== null && existing !== spec.body) fsx.log?.(`[acp] 受管配置 ${target} 原有内容和 TAVO 要写的不同，已整份覆盖`) // i18n-allow: 主进程日志
    replaceFile(fsx, target, spec.body, within)
    if (fsx.kind(target) !== 'file' || fsx.readFile(target) !== spec.body) throw new ManagedConfigError('not-read-back')
    return
  }
  let next: string
  if (spec.format === 'json') {
    const base = existing === null ? {} : parseObject(existing)
    let over: Plain
    try {
      over = parseObject(spec.body)
    } catch {
      throw new ManagedConfigError('unreadable')
    }
    next = `${JSON.stringify(deepMerge(base, over), null, 2)}\n`
  } else {
    next = tomlText(existing ?? '', spec.body, spec.forbidOutside ?? [])
  }
  if (next !== existing) replaceFile(fsx, target, next, within)
  const back = fsx.readFile(target)
  if (back === null) throw new ManagedConfigError('not-read-back')
  readBack(back, spec)
}

/** 同目录临时文件（随机后缀、`wx`、0600）再 rename。写或改名失败 → 清掉临时文件再抛（`wx` 撞名的那份不是我们建的，不删）。
 *  改名之后再核一次（修复第 1 轮）：上一级仍在隔离目录里、目标仍是普通文件，不然抛 unsafe-path；只有「上一级仍在里面、目标是链接」时删链接本身，上一级已出去就什么都不删。
 *  同一系统用户的进程在两次核对之间换掉目录的竞态仍防不住（03b 写明） */
function replaceFile(fsx: ManagedFs, target: string, text: string, within: (p: string) => boolean): void {
  const tmp = `${target}.tavo-${randomBytes(6).toString('hex')}.tmp`
  try {
    fsx.writeFile(tmp, text, 0o600)
    fsx.rename(tmp, target)
  } catch (e) {
    if ((e as NodeJS.ErrnoException | null)?.code !== 'EEXIST') {
      try {
        fsx.remove(tmp)
      } catch {
        // 清不掉也照样把原来的错抛出去
      }
    }
    throw e
  }
  // 上一级已经出了隔离目录（两次核对之间被换成指向外面的链）：只抛、什么都不删——顺着链删会删掉用户外面的同名文件
  let parentOk = false
  try {
    parentOk = within(path.dirname(target))
  } catch {
    parentOk = false
  }
  if (!parentOk) throw new ManagedConfigError('unsafe-path')
  let k: ReturnType<ManagedFs['kind']>
  try {
    k = fsx.kind(target)
  } catch {
    throw new ManagedConfigError('unsafe-path')
  }
  // 不见了（`none`）不在这里判：后面的读回报 not-read-back
  if (k === 'file' || k === 'none') return
  // 上一级仍在目录里、目标被换成链接：只删链接本身（lstat 层面的删除不跟随）；别的（目录等）不动
  if (k === 'symlink') {
    try {
      fsx.remove(target)
    } catch {
      // 删不掉也照样不开
    }
  }
  throw new ManagedConfigError('unsafe-path')
}

/** 起进程前核对一个隔离目录（修复第 1 轮，`genericProfile.ts` 的 prepare / 登录终端在建目录前后各调一次）：从数据目录起到它，路上已存在的每一级
 *  （含数据目录自己）都不许是软链或普通文件；它已存在时真实路径必须正是「数据目录的真实路径 + 相对段」。不然抛 unsafe-path（`file` = 那个隔离目录）。
 *  上一轮的 agent 能把 `<数据目录>/home` 换成指向 ~ 的链：不拦的话子进程的 HOME 与受管配置都落到真实家目录 */
export function checkIsolationDir(fsx: Pick<ManagedFs, 'kind' | 'realpath'>, dataDir: string, dir: string): void {
  const base = path.resolve(dataDir)
  const target = path.resolve(dir)
  const fail = (): never => {
    const e = new ManagedConfigError('unsafe-path')
    e.file = target
    throw e
  }
  const rel = path.relative(base, target)
  if (rel.startsWith('..') || path.isAbsolute(rel)) fail()
  try {
    const steps = [base, ...rel.split(path.sep).filter(Boolean).map((_, i, segs) => path.join(base, ...segs.slice(0, i + 1)))]
    for (const p of steps) {
      const k = fsx.kind(p)
      if (k === 'symlink' || k === 'file') fail()
    }
    if (fsx.kind(target) !== 'none' && fsx.realpath(target) !== path.join(fsx.realpath(base), rel)) fail()
  } catch (e) {
    if (e instanceof ManagedConfigError) throw e
    fail()
  }
}
