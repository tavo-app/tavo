// 知识库工具里「在主进程执行」的那一组（和 schedule_* 同一套路：身份只认租约解析出的 ctx，不认参数）。
// 不 import electron：读连接表的函数由调用方注入（mcpBridge 传 paths.ts 的 readBases），node --test 能直接加载。
// 旧的 wiki_query / wiki_inbox 等仍在渲染层执行（wiki_query 的返回由本文件的 composeWikiQuery 组装，IPC 在 wiki/index.ts）。
// 读通道铁律：任何返回都不含库的绝对路径；条目一律写成「库名:相对路径」；只读 .md/.markdown；realpath 后必须仍在库根内；读工具绝不写盘。
import fs from 'node:fs'
import path from 'node:path'

import { overviewLocation, type WikiBase } from '../../shared/wikiBases.ts'
import { assignSlugs, INDEX_DIR, listNotes, mechanicalSummary, nodeIndexIO, readManifest, writeManifest, type IndexIO } from './indexer.ts'
import { guardIndexIo } from './indexIoGuard.ts'
import { insideReal, MD_EXT, realHasDotSegment } from './noteReal.ts'
import { parseNote } from './obsidianScan.ts'
import { decide, type PolicyFs } from './policy.ts'
import { nodePolicyFs } from './policyFs.ts'
import { taxonomyState } from './taxonomy.ts'
import { isMd, isRawDir } from './walk.ts'

export interface WikiToolCtx {
  agentSessionId?: string
  teamRole?: string
  project?: string
}

export interface WikiToolResult {
  content: { type: 'text'; text: string }[]
  isError?: boolean
}

export interface WikiToolDeps {
  readBases(): WikiBase[]
  /** 盘上读能力；缺省走真实文件系统（测试可注入） */
  io?: IndexIO
  /** wiki_write 的判定用文件系统；缺省走真实文件系统 */
  policyFs?: PolicyFs
  /** wiki_write 的原子替换用的 rename；仅供测试注入失败 */
  rename?: (from: string, to: string) => void
  /** 仅供测试：create 的硬链接步骤 */
  link?: (from: string, to: string) => void
  /** 补全任务是否正在跑（跑着就不读改写 manifest） */
  isFillRunning?(baseId: string): boolean
  /** 改连接表里的库（写后把 indexState 置 stale） */
  updateBase?(id: string, patch: Partial<Omit<WikiBase, 'id'>>): unknown
  /** 这个会话按角色边界能不能改文件（session.ts 的 agentSessionWritable：caps.write !== false）。
   *  wiki_write 在主进程执行，CLI 的写开关管不到它，只能靠这里补；**没注入 = 不能写**（失败关闭）。 */
  sessionWritable?(agentSessionId: string): boolean
  /** 读通道的额外拦截（手机用：命中凭证 / 私钥内容的笔记不给）；传真实路径，返回 true = 拒绝。不注入 = 不额外拦 */
  refuse?(realPath: string): boolean
}

/** 在主进程分发的 wiki 工具名（后续任务往里加）。mcpBridge 的 workbench 模块与老 /invoke 入口都按它判断 */
export const MAIN_WIKI_TOOLS: ReadonlySet<string> = new Set(['wiki_list', 'wiki_open', 'wiki_read', 'wiki_write'])

const fail = (msg: string): WikiToolResult => ({ isError: true, content: [{ type: 'text', text: msg }] })

export async function callWikiToolFromBridge(name: string, args: unknown, ctx: WikiToolCtx, deps: WikiToolDeps): Promise<WikiToolResult> {
  // 没有租约身份 = 不是 TAVO 管理的会话（参数里带的身份一律不认）
  if (!ctx.agentSessionId) return fail('知识库工具只在 TAVO 管理的 AI 对话里可用') // i18n-allow: 回给 AI 的工具结果
  switch (name) {
    case 'wiki_list': {
      const bases = deps.readBases()
      // 只给名字和属性，不给路径：AI 要读写库内容一律走按库名的工具，不自己拼路径
      const rows = bases.map((b) => ({ name: b.name, kind: b.kind, perm: b.perm, strict: b.strict, description: b.description, indexState: b.indexState }))
      const body = rows.length ? { bases: rows } : { bases: rows, hint: '用户还没连接知识库，不用主动建议' } // i18n-allow: 回给 AI 的工具结果
      return { content: [{ type: 'text', text: JSON.stringify(body, null, 2) }] }
    }
    case 'wiki_open':
      return wikiOpen(args, deps)
    case 'wiki_read':
      return wikiRead(args, deps)
    case 'wiki_write': {
      // 角色边界：定时任务「只看」、团队角色「不许改文件」、严格只读退化的会话都是 caps.write=false，
      // CLI 那侧摘掉了写工具，但本工具在主进程里落盘，不补这一道就成了绕过口
      let writable = false
      try { writable = deps.sessionWritable?.(ctx.agentSessionId) === true } catch { /* 失败关闭 */ }
      if (!writable) return fail('这个对话按当前角色只能看、不能改文件，wiki_write 不可用；需要改笔记请告诉用户') // i18n-allow: 回给 AI 的工具结果
      return wikiWrite(args, deps)
    }
    default:
      return fail(`未知的知识库工具：${name}`) // i18n-allow: 回给 AI 的工具结果
  }
}

// ───────────── 读通道：wiki_open / wiki_read ─────────────

const asObj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {})
const ok = (body: unknown): WikiToolResult => ({ content: [{ type: 'text', text: JSON.stringify(body, null, 1) }] })

/** 按库名（或 id）找库；不给库名 = 默认本地库（第一个 local）。找不到返回回给 AI 的话（只有库名，没有路径） */
function pickBase(bases: WikiBase[], name: unknown): WikiBase | string {
  if (name === undefined || name === null || name === '') {
    return bases.find((b) => b.kind === 'local') ?? '没有默认的本地知识库，请先调 wiki_list 看有哪些库，再用 base 参数指定库名' // i18n-allow: 回给 AI 的工具结果
  }
  const hit = bases.find((b) => b.name === name || b.id === name)
  return hit ?? '没有叫这个名字的知识库，请先调 wiki_list 看库名' // i18n-allow: 回给 AI 的工具结果
}

/** 把模型给的相对路径拆成安全的片段；任何越界写法（绝对路径、.. 、隐藏目录、NUL、盘符、UNC）返回 null */
function safeSegments(input: string, baseName: string): string[] | null {
  let p = input.trim()
  if (p.startsWith(baseName + ':')) p = p.slice(baseName.length + 1) // 兼容 wiki_open 给的 ref 写法
  if (p.includes('\0')) return null
  if (p.startsWith('/') || p.startsWith('\\') || /^[a-zA-Z]:/.test(p)) return null
  const segs = p.split(/[\\/]+/).filter((x) => x !== '' && x !== '.')
  for (const sg of segs) if (sg === '..' || sg.startsWith('.')) return null
  return segs
}

// 「真实路径算不算笔记」的判据与索引遍历 / 补全读正文共用（noteReal.ts）

const READ_MAX_CHARS = 200_000
/** 一篇笔记最多读这么多字节（超出截断）；wiki_open 只为摘要读一小段，超过硬上限的直接不列摘要 */
const READ_MAX_BYTES = 512 * 1024
const OPEN_HEAD_BYTES = 64 * 1024
const OPEN_HARD_MAX = 8 * 1024 * 1024

export async function wikiRead(args: unknown, deps: WikiToolDeps): Promise<WikiToolResult> {
  const a = asObj(args)
  const io = deps.io ?? nodeIndexIO
  const b = pickBase(deps.readBases(), a.base)
  if (typeof b === 'string') return fail(b)
  const retry = `请用 wiki_open 列出文件夹，再从中选一篇的路径（只能读库内的 .md / .markdown 笔记）` // i18n-allow: 回给 AI 的工具结果
  const segs = typeof a.path === 'string' ? safeSegments(a.path, b.name) : null
  if (!segs || !segs.length || !MD_EXT.test(segs[segs.length - 1])) return fail(`无法读取这个路径。${retry}`) // i18n-allow: 回给 AI 的工具结果
  try {
    const rootReal = await io.realpath(b.path)
    const real = await io.realpath(path.join(rootReal, ...segs))
    // 符号链接绕出库根、或链到非笔记文件都不行
    if (!insideReal(rootReal, real) || !MD_EXT.test(real) || realHasDotSegment(rootReal, real)) return fail(`无法读取这个路径。${retry}`) // i18n-allow: 回给 AI 的工具结果
    const st = await io.stat(real)
    if (!st.isFile) return fail(`无法读取这个路径。${retry}`) // i18n-allow: 回给 AI 的工具结果
    if (deps.refuse?.(real)) return fail(`无法读取这个路径。${retry}`) // i18n-allow: 回给 AI 的工具结果
    if (st.size > OPEN_HARD_MAX) return fail('这篇笔记太大（超过 8MB），不通过 wiki_read 读取') // i18n-allow: 回给 AI 的工具结果
    // 大文件只取前 512KB，不整篇读进内存；按字节截断可能切坏最后一个汉字，替换字符无害
    const buf = await io.readFile(real)
    const cut = st.size > READ_MAX_BYTES || buf.length > READ_MAX_BYTES
    const text = (cut ? buf.subarray(0, READ_MAX_BYTES) : buf).toString('utf8')
    const truncated = cut || text.length > READ_MAX_CHARS
    return ok({ ref: `${b.name}:${segs.join('/')}`, content: truncated ? text.slice(0, READ_MAX_CHARS) : text, ...(truncated ? { truncated: true } : {}) })
  } catch {
    // 不回显系统错误：它带绝对路径
    return fail(`读不到这篇笔记，路径可能不存在。${retry}`) // i18n-allow: 回给 AI 的工具结果
  }
}

// ───────────── 写通道：wiki_write ─────────────
// 铁律：判定只此一处（policy.decide），之后只对 decide 返回的 resolved 动手，绝不再碰入参路径；
// 返回不含绝对路径；只写 .md/.markdown 笔记；.eas-index 不可寻址（路径段不许以 . 开头，decide 对库内 .eas-index 的 write 也拒）。
// 写法：create 先写完整临时文件再 linkSync（EEXIST 不覆盖；不支持硬链接时回退 O_EXCL|O_NOFOLLOW 直写），已存在即失败、绝不覆盖，写到一半出错就删掉半成品；
//       replace/append 写同目录临时文件再 rename（原子；失败清理临时文件、旧内容不动）。
// 残余：decide 与落盘之间有 TOCTOU 窗口（policy.ts 头部已写明），create 靠 O_EXCL|O_NOFOLLOW 收窄，replace 的 rename 不跟随目标链接。

const WRITE_MAX_BYTES = 1024 * 1024
const WRITE_READ_MAX = 8 * 1024 * 1024
const WRITE_MODES = new Set(['create', 'replace', 'append'])

/** 行数（末尾换行不算一行；空串 0 行） */
function linesOf(text: string): string[] {
  if (text === '') return []
  const ls = text.split('\n')
  if (ls[ls.length - 1] === '') ls.pop()
  return ls
}

/** 按行多重集合比较：新内容里多出来的行 = added，旧内容里没了的行 = removed */
export function lineChange(before: string, after: string): { added: number; removed: number } {
  // 行尾 \r\n 与 \n 视为同一行：纯换行风格转换不算全文改动
  const count = new Map<string, number>()
  for (const l of linesOf(before.replace(/\r\n/g, '\n'))) count.set(l, (count.get(l) ?? 0) + 1)
  let added = 0
  for (const l of linesOf(after.replace(/\r\n/g, '\n'))) {
    const n = count.get(l) ?? 0
    if (n > 0) count.set(l, n - 1)
    else added++
  }
  let removed = 0
  for (const n of count.values()) removed += n
  return { added, removed }
}

async function wikiWrite(args: unknown, deps: WikiToolDeps): Promise<WikiToolResult> {
  const a = asObj(args)
  const bases = deps.readBases()
  const b = pickBase(bases, a.base)
  if (typeof b === 'string') return fail(b)
  const retry = '请用 wiki_open 确认文件夹，路径写成库内相对路径（只能写 .md / .markdown 笔记，不能写隐藏目录）' // i18n-allow: 回给 AI 的工具结果
  const mode = typeof a.mode === 'string' ? a.mode : ''
  if (!WRITE_MODES.has(mode)) return fail('mode 必须是 create、replace 或 append') // i18n-allow: 回给 AI 的工具结果
  if (typeof a.content !== 'string') return fail('content 必须是字符串') // i18n-allow: 回给 AI 的工具结果
  if (a.content.includes('\0')) return fail('content 不能含 NUL 字符') // i18n-allow: 回给 AI 的工具结果
  const segs = typeof a.path === 'string' ? safeSegments(a.path, b.name) : null
  if (!segs || !segs.length || !MD_EXT.test(segs[segs.length - 1])) return fail(`无法写入这个路径。${retry}`) // i18n-allow: 回给 AI 的工具结果
  const content = a.content
  if (Buffer.byteLength(content, 'utf8') > WRITE_MAX_BYTES) return fail('内容太大（超过 1MB），请拆成多篇笔记') // i18n-allow: 回给 AI 的工具结果
  const pfs = deps.policyFs ?? nodePolicyFs()
  const dec = decide(bases, path.join(b.path, ...segs), 'write', pfs)
  if (!dec.allow) return fail(dec.use)
  const target = dec.resolved
  // decide 允许的是「库内任何可写位置」；笔记通道再收紧：必须是库内普通 md，真实位置不能落进点开头目录（.git / .eas-index）
  let rootReal: string
  try { rootReal = fs.realpathSync.native(b.path) } catch { return fail(`无法写入这个路径。${retry}`) } // i18n-allow: 回给 AI 的工具结果
  const rel = path.relative(rootReal, target)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !MD_EXT.test(target) || rel.split(/[\\/]+/).some((x) => x.startsWith('.'))) return fail(`无法写入这个路径。${retry}`) // i18n-allow: 回给 AI 的工具结果
  const relSegs = rel.split(/[\\/]+/)
  if (b.kind === 'local') {
    // 配置坏了就别写：isRawName 会静默回落到内置目录名，等于认不出原件目录（同 index.ts 的 taxonomyBrokenError）
    if (taxonomyState(rootReal).kind === 'broken') return fail('这个知识库的分类配置读不出来，先不要写入；请让用户把库根的 .eas-wiki.json 改好') // i18n-allow: 回给 AI 的工具结果
    // 原件只读：收件箱 / 素材（内置、老库中文名、自定义 role:inbox|raw）里不写笔记。按解析后的真实路径逐级判，别名也拦
    for (let i = 1; i <= relSegs.length - 1; i++) {
      if (isRawDir(rootReal, relSegs.slice(0, i).join('/'))) return fail('这是原始素材 / 收件箱文件夹，里面的原件只读，不能写笔记；请换一个笔记文件夹') // i18n-allow: 回给 AI 的工具结果
    }
  }
  const key = relSegs.join('/')
  const ref = `${b.name}:${segs.join('/')}`
  const exists = '这个文件名已经有笔记了，不会覆盖；请换一个新名字再 create（或用 replace / append 明确修改它）' // i18n-allow: 回给 AI 的工具结果
  try {
    let oldBuf: Buffer = Buffer.alloc(0)
    let existed = false
    let origMode: number | null = null
    try {
      const st = fs.lstatSync(target)
      existed = true
      if (!st.isFile()) return fail(`无法写入这个路径。${retry}`) // i18n-allow: 回给 AI 的工具结果
      origMode = st.mode & 0o7777
      if (mode !== 'create') {
        if (st.size > WRITE_READ_MAX) return fail('这篇笔记太大（超过 8MB），不通过 wiki_write 修改') // i18n-allow: 回给 AI 的工具结果
        oldBuf = fs.readFileSync(target)
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
    if (mode === 'create' && existed) return fail(exists)
    // replace 会丢掉旧字节：旧内容不是合法 UTF-8（GBK 等）就拒绝，别悄悄毁掉；append 不重新编码旧字节，不受影响
    if (mode === 'replace' && oldBuf.length) {
      try { new TextDecoder('utf-8', { fatal: true }).decode(oldBuf) } catch {
        return fail('这篇笔记不是 UTF-8 编码，整篇替换会破坏原文，不通过 wiki_write 替换；可以用 append 追加') // i18n-allow: 回给 AI 的工具结果
      }
    }
    const add = Buffer.from(content, 'utf8')
    const sep = mode === 'append' && oldBuf.length && oldBuf[oldBuf.length - 1] !== 0x0a ? Buffer.from('\n') : Buffer.alloc(0)
    const nextBuf = mode === 'append' ? Buffer.concat([oldBuf, sep, add]) : add
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.eas-tmp`)
    try {
      fs.writeFileSync(tmp, nextBuf, { flag: 'wx', mode: origMode ?? 0o644 })
      if (origMode !== null) fs.chmodSync(tmp, origMode) // 保留原权限（umask 会削掉 writeFile 的 mode）
      if (mode === 'create') {
        // 原子且不覆盖：写完整的临时文件再硬链接到目标（目标已存在 → EEXIST；不跟随叶子软链）。目标位置要么没有、要么是完整内容
        try {
          ;(deps.link ?? fs.linkSync)(tmp, target)
        } catch (e) {
          const code = (e as NodeJS.ErrnoException).code
          if (code === 'EEXIST') return fail(exists)
          if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'ENOSYS' && code !== 'EXDEV' && code !== 'EOPNOTSUPP') throw e
          // 回退：文件系统不支持硬链接（部分网络盘 / FAT）→ O_EXCL|O_NOFOLLOW 直接写；这条路径不是原子的，中途出错会删半成品
          const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0)
          let fd: number
          try { fd = fs.openSync(target, flags, 0o644) } catch (e2) {
            if ((e2 as NodeJS.ErrnoException).code === 'EEXIST') return fail(exists)
            throw e2
          }
          try { fs.writeSync(fd, nextBuf) } catch (e3) { fs.closeSync(fd); fs.rmSync(target, { force: true }); throw e3 }
          fs.closeSync(fd)
        }
      } else {
        ;(deps.rename ?? fs.renameSync)(tmp, target)
      }
    } finally {
      fs.rmSync(tmp, { force: true })
    }
    await markIndexStale(b, key, rootReal, deps)
    return ok({ ref, changed: lineChange(oldBuf.toString('utf8'), nextBuf.toString('utf8')) })
  } catch {
    // 不回显系统错误：它带绝对路径
    return fail('写入失败，没有改动这篇笔记。请稍后重试，或换一个路径') // i18n-allow: 回给 AI 的工具结果
  }
}

/** 写完标「待重算」：1) manifest 里这篇（用解析后的真实相对路径作 key）和所在文件夹标 stale；
 *  补全任务正在跑时不读改写 manifest（会和它的写回竞争；它写回时按 hash 本来就会发现这篇变了）；
 *  2) 库状态 ready → stale（none/skeleton/filling/stale 不动，不降级正在跑的补全）。
 *  任何失败都不影响写入本身。 */
async function markIndexStale(b: WikiBase, key: string, root: string, deps: WikiToolDeps): Promise<void> {
  let running = false
  try { running = deps.isFillRunning?.(b.id) === true } catch { /* 当没在跑 */ }
  if (!running) {
    try {
      // 写 manifest 也过索引写闸（只读库的 .eas-index 若是软链进笔记目录，这里会被拒，什么都不写）
      const io = guardIndexIo(deps.io ?? nodeIndexIO, { readBases: deps.readBases, policyFs: deps.policyFs ?? nodePolicyFs(), caseInsensitive: process.platform === 'darwin' || process.platform === 'win32' })
      const m = await readManifest(root, io)
      if (m) {
        const row = m.notes[key]
        const dir = key.includes('/') ? key.slice(0, key.lastIndexOf('/')) : '.'
        const f = m.folders[dir]
        if (row || f) {
          if (row) row.stale = true
          if (f) f.stale = true
          await writeManifest(root, m, io)
        }
      }
    } catch { /* 索引只是缓存 */ }
  }
  try {
    if (b.indexState === 'ready') deps.updateBase?.(b.id, { indexState: 'stale' })
  } catch { /* 同上 */ }
}

const cellOf = (s: string): string => s.replace(/[\r\n]+/g, ' ').replace(/｜/g, '|').trim()
const stemOf = (name: string): string => name.replace(/\.[^.]+$/, '')

/** 读 .eas-index/folders/<slug>.md，取每行的 标题→标签；读不到返回 null */
async function folderTags(root: string, folderKey: string, allFolders: string[], io: IndexIO): Promise<Map<string, string[]> | null> {
  const slugs = assignSlugs(allFolders.map((f) => (f === '.' ? '' : f)))
  const slug = slugs[folderKey === '.' ? '' : folderKey]
  if (!slug) return null
  try {
    const text = (await io.readFile(path.join(root, INDEX_DIR, 'folders', slug + '.md'))).toString('utf8')
    const m = new Map<string, string[]>()
    for (const line of text.split('\n')) {
      if (!line.startsWith('- ')) continue
      const parts = line.slice(2).split('｜')
      if (parts.length < 4) continue
      const tags = parts[parts.length - 2].split(/\s+/).filter((x) => x.startsWith('#')).map((x) => x.slice(1))
      if (!m.has(parts[0])) m.set(parts[0], tags)
    }
    return m
  } catch {
    return null
  }
}

interface OpenRow { ref: string; title: string; summary: string; tags: string[] }

export async function wikiOpen(args: unknown, deps: WikiToolDeps): Promise<WikiToolResult> {
  const a = asObj(args)
  const io = deps.io ?? nodeIndexIO
  const b = pickBase(deps.readBases(), a.base)
  if (typeof b === 'string') return fail(b)
  const retry = '文件夹路径不对或不存在，请从 wiki_open 返回的 subfolders 里选（根目录传空字符串或 "."）' // i18n-allow: 回给 AI 的工具结果
  const folderArg = a.folder === undefined || a.folder === null ? '' : a.folder
  const segs = typeof folderArg === 'string' ? safeSegments(folderArg, b.name) : null
  if (!segs) return fail(retry)
  const rel = segs.join('/')
  try {
    const rootReal = await io.realpath(b.path)
    const dirReal = await io.realpath(path.join(rootReal, ...segs))
    if (!insideReal(rootReal, dirReal) || realHasDotSegment(rootReal, dirReal) || !(await io.stat(dirReal)).isDirectory) return fail(retry)
    const manifest = await readManifest(rootReal, io)
    const folderKey = rel === '' ? '.' : rel
    const tagsByTitle = manifest ? await folderTags(rootReal, folderKey, Object.keys(manifest.folders), io) : null

    const rows: OpenRow[] = []
    const subfolders: string[] = []
    const ents = (await io.readdir(dirReal)).sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0))
    for (const d of ents) {
      if (d.name.startsWith('.') || d.name === 'node_modules') continue
      const full = path.join(dirReal, d.name)
      let isDir = d.isDirectory
      let isFile = d.isFile
      if (d.isSymbolicLink) {
        try {
          const real = await io.realpath(full)
          if (!insideReal(rootReal, real) || realHasDotSegment(rootReal, real)) continue
          const st = await io.stat(full)
          isDir = st.isDirectory
          isFile = st.isFile
          // 软链指向的文件本身也必须是 markdown：leak.md -> .env 不能借链接名混进来
          if (isFile && !MD_EXT.test(real)) continue
        } catch { continue }
      }
      const childRel = rel ? `${rel}/${d.name}` : d.name
      if (isDir) {
        if (!isRawDir(rootReal, childRel)) subfolders.push(d.name)
        continue
      }
      if (!isFile || !isMd(d.name)) continue
      if (rel === '' && (d.name === 'CLAUDE.md' || d.name === 'AGENTS.md')) continue
      const title = stemOf(d.name)
      const ref = `${b.name}:${childRel}`
      const st = await io.stat(full).catch(() => null)
      const mn = manifest?.notes[childRel]
      const tagHit = tagsByTitle?.get(cellOf(title))
      if (st && mn && mn.mtime === st.mtimeMs && mn.size === st.size && tagHit) {
        rows.push({ ref, title, summary: mn.summary, tags: tagHit })
        continue
      }
      // 没建索引 / 这篇是新的或改过：当场读（只在内存里算，不写盘）
      try {
        if (st && st.size > OPEN_HARD_MAX) throw new Error('too big')
        const buf = await io.readFile(full)
        const text = (buf.length > OPEN_HEAD_BYTES ? buf.subarray(0, OPEN_HEAD_BYTES) : buf).toString('utf8')
        const parsed = parseNote(text)
        const fm = parsed.summary.replace(/^(["'])(.*)\1$/, '$2').replace(/\s+/g, ' ').trim()
        rows.push({ ref, title, summary: fm || mechanicalSummary(text), tags: parsed.tags })
      } catch {
        rows.push({ ref, title, summary: '', tags: [] })
      }
    }
    const MAX = 500
    const lines = rows.slice(0, MAX).map((r) => '  ' + JSON.stringify(r))
    const head = JSON.stringify({ base: b.name, folder: rel === '' ? '.' : rel, subfolders, total: rows.length, ...(rows.length > MAX ? { truncated: true } : {}) })
    // 一篇一行：头部字段 + notes 数组，整体仍是合法 JSON
    return { content: [{ type: 'text', text: head.slice(0, -1) + ',"notes":[' + (lines.length ? '\n' + lines.join(',\n') + '\n' : '') + ']}' }] }
  } catch {
    return fail(retry)
  }
}

// ───────────── wiki_query 的返回组装（IPC 在 wiki/index.ts，提示词在 renderer 的 mcpHandler） ─────────────

export interface WikiQueryInput {
  base: Pick<WikiBase, 'name'> & { path?: string }
  status: { configured: boolean; exists: boolean; looksEmpty: boolean; taxonomyState: 'none' | 'valid' | 'broken'; taxonomyError?: string }
  index: string
  dirs?: unknown
  library?: unknown
}

/** 与升级前逐字段一致，只把 `path` 换成 `base`（库名）。库不可用 / 分类配置坏掉的早返回保持原样，不带 base。 */
/**
 * 去掉文本里的路径（回给模型的文字都要过这一遍）。三步：
 * 1. 库根的精确替换（原样与 realpath 两种写法，如 /var 与 /private/var）→ 库名；
 * 2. 引号包着的绝对路径（Node 的 EACCES 就是 open '…'）整段抹到收尾引号，不管里面有没有空格；
 * 3. 没引号的绝对路径：先取到空白/标点为止，再看后面以单空格相隔的词——这个词自己带 / 或 \，
 *    或者往后 2 个词内出现带分隔符的词（"vibe coding/terminal"、"Program Files\App"、"my cool dir/x"），
 *    就认为目录名里有空格，继续吞；碰到不像路径的词就停（普通说明文字不被误吞）。
 */
export function scrubPaths(text: string, root: string | string[] | undefined, baseName: string): string {
  let t = text
  const roots = (Array.isArray(root) ? root : root ? [root] : []).filter(Boolean)
  for (const r of [...roots].sort((x, y) => y.length - x.length)) t = t.split(r).join(baseName)
  const P = '<路径>' // i18n-allow: 回给 AI 的工具结果
  const START = String.raw`(?<![\p{L}\p{N}_.-])(?:[A-Za-z]:[\\/]|\\\\|\/)`
  t = t.replace(new RegExp(String.raw`(['"\x60])${START}[^\n]*?\1`, 'gu'), (_m, q: string) => q + P + q)
  const re = new RegExp(START, 'gu')
  const stop = /[\s'"`,;)；，。）]/
  const hasSep = (w: string): boolean => /[\\/]/.test(w)
  let out = ''
  let last = 0
  for (let m = re.exec(t); m; m = re.exec(t)) {
    let end = m.index
    const word = (from: number): string => { let e = from; while (e < t.length && !stop.test(t[e])) e++; return t.slice(from, e) }
    end += word(end).length
    for (;;) {
      if (t[end] !== ' ') break
      const w = word(end + 1)
      if (!w) break
      let eat = hasSep(w)
      if (!eat) {
        let pos = end + 1 + w.length
        for (let k = 0; k < 2 && !eat && t[pos] === ' '; k++) {
          const w2 = word(pos + 1)
          if (!w2) break
          eat = hasSep(w2)
          pos += 1 + w2.length
        }
      }
      if (!eat) break
      end += 1 + w.length
    }
    out += t.slice(last, m.index) + P
    last = end
    re.lastIndex = end
  }
  return out + t.slice(last)
}

/** 库根的两种写法：原样 + realpath（/var 与 /private/var 这类） */
function rootForms(p: string | undefined): string[] {
  if (!p) return []
  let real = p
  try { real = fs.realpathSync(p) } catch { /* 目录没了就只用原样 */ }
  return real === p ? [p] : [p, real]
}

export function composeWikiQuery(inp: WikiQueryInput): Record<string, unknown> {
  const st = inp.status
  if (!st.configured || !st.exists || st.looksEmpty) return { configured: st.configured, exists: st.exists, looksEmpty: st.looksEmpty }
  if (st.taxonomyState === 'broken') return { configured: true, exists: true, looksEmpty: false, taxonomyBroken: true, taxonomyError: st.taxonomyError === undefined ? undefined : scrubPaths(st.taxonomyError, rootForms(inp.base.path), inp.base.name) }
  return {
    configured: true,
    exists: true,
    looksEmpty: false,
    base: inp.base.name,
    index: inp.index,
    ...(inp.dirs !== undefined ? { dirs: inp.dirs } : {}),
    ...(inp.library ? { library: inp.library } : {})
  }
}

/** 没建索引的 Obsidian 库：现扫出的文件夹清单（只在内存里，不落盘）。每行 文件夹｜篇数｜（简介留空） */
export function liveOverview(rels: readonly string[]): string {
  const counts = new Map<string, number>()
  for (const r of rels) {
    const i = r.lastIndexOf('/')
    const f = i < 0 ? '.' : r.slice(0, i)
    counts.set(f, (counts.get(f) ?? 0) + 1)
  }
  const out = ['# Index', '']
  for (const f of [...counts.keys()].sort()) out.push(`- ${f}｜${counts.get(f)}｜`)
  return out.join('\n') + '\n'
}

/** wiki_query 用的索引文本。local：库根 index.md（缺就是空，不替用户生成）；obsidian：.eas-index/index.md，没有则现扫概览。全程只读。 */
export async function readQueryIndex(base: Pick<WikiBase, 'kind' | 'perm' | 'path'>, io: IndexIO = nodeIndexIO): Promise<string> {
  const read = async (p: string): Promise<string | null> => io.readFile(p).then((b) => b.toString('utf8'), () => null)
  // 总览位置与重建 / 补全同一个判定（overviewLocation）：可写本地库 → 库根 index.md（缺了就空，行为不变）
  if (overviewLocation(base) === 'root') return (await read(path.join(base.path, 'index.md'))) ?? ''
  const hit = await read(path.join(base.path, INDEX_DIR, 'index.md'))
  if (hit !== null) return hit
  // 只读本地库还没建 .eas-index：它可能是从「可改」切过来的，库根 index.md 还在就先用它
  if (base.kind === 'local') { const legacy = await read(path.join(base.path, 'index.md')); if (legacy !== null) return legacy }
  return liveOverview((await listNotes(base.path, io)).files.map((f) => f.rel))
}
