// 知识库机械索引骨架与 manifest 增量。**零 electron**：所有盘上读写都走注入的 IndexIO，
// 生产用 nodeIndexIO，测试用真实临时目录 + 同一个实现（或包一层注入故障）。
//
// 产物（spec §4.3）：
//   <库>/.eas-index/index.md            总索引（obsidian 库用；local 库的总索引仍是库根 index.md，缺才生成）
//   <库>/.eas-index/folders/<slug>.md   每个文件夹一份，每篇一行
//   <库>/.eas-index/manifest.json       每篇的 mtime / size / hash / 摘要来源
// 全部是可再生数据；所有写入都是「同目录临时文件 + rename」，崩溃时旧文件完整保留。
import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'

import type { WikiBase } from '../../shared/wikiBases.ts'
import { parseNote } from './obsidianScan.ts'
import { isNoteDirReal, isNoteReal } from './noteReal.ts'
import { isMd, isRawDir } from './walk.ts'

export interface IndexDirent {
  name: string
  isFile: boolean
  isDirectory: boolean
  isSymbolicLink: boolean
}

export interface IndexStat {
  mtimeMs: number
  size: number
  isFile: boolean
  isDirectory: boolean
}

/** 索引器需要的全部盘上能力（最小集）。stat 跟随符号链接。 */
export interface IndexIO {
  readFile(p: string): Promise<Buffer>
  /** 原子写：同目录临时文件 + rename，失败要清掉临时文件 */
  writeFileAtomic(p: string, data: string): Promise<void>
  readdir(p: string): Promise<IndexDirent[]>
  stat(p: string): Promise<IndexStat>
  realpath(p: string): Promise<string>
  mkdir(p: string): Promise<void>
  rm(p: string): Promise<void>
}

export const nodeIndexIO: IndexIO = {
  readFile: (p) => fsp.readFile(p),
  async writeFileAtomic(p, data) {
    const tmp = `${p}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
    try {
      await fsp.writeFile(tmp, data, 'utf8')
      await fsp.rename(tmp, p)
    } catch (e) {
      await fsp.rm(tmp, { force: true }).catch(() => {})
      throw e
    }
  },
  async readdir(p) {
    const ents = await fsp.readdir(p, { withFileTypes: true })
    return ents.map((d) => ({ name: d.name, isFile: d.isFile(), isDirectory: d.isDirectory(), isSymbolicLink: d.isSymbolicLink() }))
  },
  async stat(p) {
    const s = await fsp.stat(p)
    return { mtimeMs: s.mtimeMs, size: s.size, isFile: s.isFile(), isDirectory: s.isDirectory() }
  },
  realpath: (p) => fsp.realpath(p),
  async mkdir(p) {
    await fsp.mkdir(p, { recursive: true })
  },
  rm: (p) => fsp.rm(p, { recursive: true, force: true })
}

/** 'none' = 没有可用摘要，等 AI 补写（机械摘取不到文字时不冒充 mechanical） */
export type SummarySource = 'frontmatter' | 'mechanical' | 'ai' | 'none'

export interface ManifestNote {
  mtime: number
  size: number
  /** 文件字节的 sha256 十六进制 */
  hash: string
  summarySource: SummarySource
  summary: string
  /** 行内 #标签 + front-matter tags。未变化的笔记复用本行、不重读文件时用它渲染文件夹索引。
   *  可选：旧 manifest 没有它，那一行下一次会被重读一次补上（版本号仍是 1，向后兼容）。 */
  tags?: string[]
  /** true = 内容变了、原来的 AI 摘要已作废，等 AI 重写（增量补全用）。AI 写完后去掉该字段。 */
  stale?: true
}

export interface FolderEntry {
  summary: string
  source: 'mechanical' | 'ai'
  /** true = 写下简介之后，这个文件夹里有笔记新增 / 变化 / 删除，简介该重写。AI 写完后去掉该字段。可选，旧 manifest 没有 = 不过期。 */
  stale?: true
}

export interface Manifest {
  version: 1
  /** key = 相对库根的路径（统一用 /） */
  notes: Record<string, ManifestNote>
  /** key = 相对库根的文件夹路径（统一用 /），库根本身是 '.' */
  folders: Record<string, FolderEntry>
}

export interface SkeletonStats {
  notes: number
  folders: number
  /** 因符号链接指到库外而跳过的文件 / 目录数 */
  skipped: number
}

export const INDEX_DIR = '.eas-index'
export const emptyManifest = (): Manifest => ({ version: 1, notes: {}, folders: {} })

const SUMMARY_MAX = 120
const WALK_BUDGET = 20000 // 与 walkNotes 同一个上限

// ---------- 遍历 ----------

interface ListedFile {
  rel: string
  mtime: number
  size: number
}

const insideRoot = (rootReal: string, real: string): boolean =>
  real === rootReal || real.startsWith(rootReal.endsWith(path.sep) ? rootReal : rootReal + path.sep)

/** 遍历规则与 walkNotes 一致（隐藏目录 / 原始素材目录 / 根的 CLAUDE.md、AGENTS.md 不算），
 *  另外在这里处理符号链接：realpath 落在库外的一律跳过并计数。 */
export async function listNotes(root: string, io: IndexIO): Promise<{ files: ListedFile[]; skipped: number }> {
  const rootReal = await io.realpath(root).catch(() => root)
  const files: ListedFile[] = []
  const seenDirs = new Set<string>([rootReal])
  let skipped = 0
  let budget = WALK_BUDGET

  async function walk(rel: string): Promise<void> {
    let ents: IndexDirent[]
    try {
      ents = await io.readdir(rel ? path.join(root, rel) : root)
    } catch {
      return
    }
    ents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const d of ents) {
      if (budget-- <= 0) return
      if (d.name.startsWith('.') || d.name === 'node_modules') continue
      const r = rel ? `${rel}/${d.name}` : d.name
      const full = path.join(root, r)
      let isDir = d.isDirectory
      let isFile = d.isFile
      if (d.isSymbolicLink) {
        try {
          const real = await io.realpath(full)
          if (!insideRoot(rootReal, real)) {
            skipped++
            continue
          }
          const st = await io.stat(full)
          isDir = st.isDirectory
          isFile = st.isFile
          // 真实目标必须也是「笔记」：链到隐藏目录（.obsidian/plugins/*/data.json 可能存 token）或非 md 文件的一律跳过
          // （与 wiki_read 同一条判据，noteReal.ts；否则内容会进 manifest 摘要、被发给补全的模型）
          if (isDir ? !isNoteDirReal(rootReal, real) : !isNoteReal(rootReal, real)) {
            skipped++
            continue
          }
          if (isDir) {
            if (seenDirs.has(real)) continue // 库内环形链接，别绕圈
            seenDirs.add(real)
          }
        } catch {
          continue // 断链
        }
      }
      if (isDir) {
        if (isRawDir(root, r)) continue
        await walk(r)
      } else if (isFile && isMd(d.name)) {
        if (rel === '' && (d.name === 'CLAUDE.md' || d.name === 'AGENTS.md')) continue
        try {
          const st = await io.stat(full)
          files.push({ rel: r, mtime: st.mtimeMs, size: st.size })
        } catch {
          /* 读不到就当不存在 */
        }
      }
    }
  }
  await walk('')
  return { files, skipped }
}

// ---------- 摘要 ----------

const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/

function clip(s: string): string {
  const cps = Array.from(s)
  return cps.length > SUMMARY_MAX ? cps.slice(0, SUMMARY_MAX).join('') + '…' : s
}

function unquote(s: string): string {
  const m = /^(["'])(.*)\1$/.exec(s)
  return m ? m[2] : s
}

/** 机械摘取：去掉 front-matter、标题、代码，取第一段正文，约 120 字。取不到返回 ''。 */
export function mechanicalSummary(text: string): string {
  const body = text.replace(FM_RE, '')
  // 围栏代码块整段去掉（与 stripCode 同一思路，这里只需要「别把代码当摘要」）
  const lines = body.split('\n')
  let fence: string | null = null
  const para: string[] = []
  for (const raw of lines) {
    const line = raw.replace(/\r$/, '')
    const f = /^\s*(`{3,}|~{3,})/.exec(line)
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null
      continue
    }
    if (f) {
      fence = f[1]
      if (para.length) break
      continue
    }
    const t = line.trim()
    if (!t) {
      if (para.length) break
      continue
    }
    if (/^#{1,6}\s/.test(t) || /^(-{3,}|\*{3,}|_{3,})$/.test(t) || /^<!--.*-->$/.test(t) || /^!\[\[.*\]\]$/.test(t) || /^!\[.*\]\(.*\)$/.test(t)) {
      if (para.length) break
      continue
    }
    para.push(t)
  }
  const flat = para
    .join(' ')
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2')
    .replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return flat ? clip(flat) : ''
}

// ---------- slug ----------

const SEG_SAFE = /[\p{L}\p{N}_ .\-]/u

/** 单段目录名转义：'%' 与分隔符 '+' 以及文件名不安全字符一律百分号编码 */
function escSeg(seg: string): string {
  let out = ''
  for (const ch of seg) {
    if (SEG_SAFE.test(ch)) out += ch
    else
      out += Array.from(Buffer.from(ch, 'utf8'))
        .map((b) => '%' + b.toString(16).toUpperCase().padStart(2, '0'))
        .join('')
  }
  return out.replace(/^\./, '%2E').replace(/ $/, '%20')
}

/** 文件夹 → 文件名（不含 .md）。'+' 连接各层；根用 '%root'（真实目录名里的 '%' 必带两位十六进制，不会撞）。
 *  a/b 与 a-b 与 a+b 互不相同；过长时截断并带哈希。大小写碰撞由 assignSlugs 处理。 */
export function slugForFolder(rel: string): string {
  if (rel === '' || rel === '.') return '%root'
  const s = rel.split('/').map(escSeg).join('+')
  if (Buffer.byteLength(s) <= 150) return s
  const h = crypto.createHash('sha1').update(rel).digest('hex').slice(0, 8)
  return Array.from(s).slice(0, 40).join('') + '~' + h
}

/** 给一组文件夹分配 slug；大小写不敏感的文件系统上 A 与 a 会撞，撞了的后来者加 ~2、~3…（按文件夹路径排序，结果稳定） */
export function assignSlugs(folders: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  const taken = new Set<string>()
  for (const f of [...folders].sort()) {
    const base = slugForFolder(f)
    let s = base
    for (let n = 2; taken.has(s.toLowerCase()); n++) s = `${base}~${n}`
    taken.add(s.toLowerCase())
    out[f] = s
  }
  return out
}

// ---------- 渲染（纯函数） ----------

export interface FolderRow {
  title: string
  summary: string
  tags: string[]
  mtime: number
}

const cell = (s: string): string => s.replace(/[\r\n]+/g, ' ').replace(/｜/g, '|').trim()
const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

/** 一个文件夹的索引：标题｜摘要｜#标签｜修改日期，一篇一行，按标题排 */
export function renderFolderIndex(folder: string, folderSummary: string, rows: readonly FolderRow[]): string {
  const out = [`# ${folder === '' || folder === '.' ? '.' : folder}`]
  if (folderSummary) out.push('', `> ${cell(folderSummary)}`)
  out.push('')
  const sorted = [...rows].sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0))
  for (const r of sorted) {
    out.push(`- ${cell(r.title)}｜${cell(r.summary)}｜${r.tags.map((t) => '#' + t).join(' ')}｜${day(r.mtime)}`)
  }
  return out.join('\n') + '\n'
}

export interface OverviewEntry {
  folder: string
  slug: string
  notes: number
  summary: string
}

/** 总索引：每个文件夹一行：路径｜篇数｜简介｜索引文件位置。linkPrefix 是相对总索引所在位置到 folders/ 的前缀 */
export function renderOverview(entries: readonly OverviewEntry[], linkPrefix: string): string {
  const out = ['# Index', '']
  const sorted = [...entries].sort((a, b) => (a.folder < b.folder ? -1 : a.folder > b.folder ? 1 : 0))
  for (const e of sorted) {
    out.push(`- ${e.folder === '' || e.folder === '.' ? '.' : e.folder}｜${e.notes}｜${cell(e.summary)}｜${linkPrefix}${e.slug}.md`)
  }
  return out.join('\n') + '\n'
}

// ---------- manifest ----------

export async function readManifest(root: string, io: IndexIO): Promise<Manifest | null> {
  try {
    const j = JSON.parse((await io.readFile(path.join(root, INDEX_DIR, 'manifest.json'))).toString('utf8'))
    if (!j || j.version !== 1 || typeof j.notes !== 'object' || j.notes === null) return null
    return { version: 1, notes: j.notes, folders: j.folders && typeof j.folders === 'object' ? j.folders : {} }
  } catch {
    return null
  }
}

export async function writeManifest(root: string, manifest: Manifest, io: IndexIO): Promise<void> {
  const dir = path.join(root, INDEX_DIR)
  await io.mkdir(dir)
  const sortKeys = <T>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  const body = { version: 1, notes: sortKeys(manifest.notes), folders: sortKeys(manifest.folders) }
  await io.writeFileAtomic(path.join(dir, 'manifest.json'), JSON.stringify(body, null, 1) + '\n')
}

const sha256 = (b: Buffer): string => crypto.createHash('sha256').update(b).digest('hex')

/** 与 manifest 比对：先看 mtime+size，不一致才算 hash（hash 相同视为没变，只是被 touch 过）。未变的文件不读。 */
export async function diffAgainstManifest(
  root: string,
  manifest: Manifest,
  io: IndexIO
): Promise<{ added: string[]; changed: string[]; removed: string[] }> {
  const { files } = await listNotes(root, io)
  const added: string[] = []
  const changed: string[] = []
  const seen = new Set<string>()
  for (const f of files) {
    seen.add(f.rel)
    const prev = manifest.notes[f.rel]
    if (!prev) {
      added.push(f.rel)
      continue
    }
    if (prev.mtime === f.mtime && prev.size === f.size) continue
    try {
      if (sha256(await io.readFile(path.join(root, f.rel))) !== prev.hash) changed.push(f.rel)
    } catch {
      changed.push(f.rel)
    }
  }
  const removed = Object.keys(manifest.notes).filter((r) => !seen.has(r))
  return { added, changed, removed }
}

// ---------- 骨架 ----------

const parentOf = (rel: string): string => {
  const i = rel.lastIndexOf('/')
  return i < 0 ? '' : rel.slice(0, i)
}

/** 读一篇笔记：失败重试一次（spec §5），仍失败返回 null */
async function readTwice(p: string, io: IndexIO): Promise<Buffer | null> {
  for (let i = 0; i < 2; i++) {
    try {
      return await io.readFile(p)
    } catch {
      /* 重试一次 */
    }
  }
  return null
}

/** 全量重建骨架索引。保留 manifest 里「内容没变的 AI 摘要」与文件夹简介，其余按优先级重算：
 *  front-matter summary > 首段机械摘取 > 留空（'none'，等 AI 补写）。
 *  mtime+size 都没变且旧行带 tags 的笔记**不重读**，整行沿用（与 diffAgainstManifest 的「未变」判据一致）；
 *  读失败重试一次，仍失败就沿用旧行（没有旧行才丢弃），不让一次 IO 抖动抹掉 AI 摘要。
 *  同时标记增量：内容变了而丢掉 AI 摘要的笔记 stale；有笔记新增 / 变化 / 删除的文件夹（已有简介的）stale。 */
export async function buildSkeleton(root: string, opts: { kind: WikiBase['kind']; overview?: 'root' | 'index-dir' }, io: IndexIO): Promise<SkeletonStats> {
  const old = (await readManifest(root, io)) ?? emptyManifest()
  const { files, skipped } = await listNotes(root, io)

  const manifest = emptyManifest()
  const rowsByFolder = new Map<string, FolderRow[]>()
  rowsByFolder.set('', [])
  const touched = new Set<string>() // 有笔记新增 / 变化 / 删除的文件夹（'' = 根）
  const seen = new Set<string>()
  for (const f of files) {
    seen.add(f.rel)
    const prev = old.notes[f.rel]
    const folder = parentOf(f.rel)
    let row: ManifestNote
    if (prev && prev.mtime === f.mtime && prev.size === f.size && prev.hash && prev.tags) {
      row = prev // 没变：不读
    } else {
      const buf = await readTwice(path.join(root, f.rel), io)
      if (!buf) {
        if (!prev) continue // 没有旧行可退，只能丢
        row = prev
      } else {
        const text = buf.toString('utf8')
        const hash = sha256(buf)
        const parsed = parseNote(text)
        const same = !!prev && prev.hash === hash
        if (!same) touched.add(folder)
        const fmSummary = unquote(parsed.summary).replace(/\s+/g, ' ').trim()
        let summary = ''
        let source: SummarySource = 'none'
        if (fmSummary) {
          summary = clip(fmSummary)
          source = 'frontmatter'
        } else if (same && prev.summarySource === 'ai' && prev.summary) {
          summary = prev.summary
          source = 'ai'
        } else {
          const m = mechanicalSummary(text)
          if (m) {
            summary = m
            source = 'mechanical'
          }
        }
        row = { mtime: f.mtime, size: f.size, hash, summarySource: source, summary, tags: parsed.tags }
        // AI 摘要因内容变化作废（或此前就在等重写）→ 标 stale；front-matter / 仍有效的 ai 不标
        const wasAiOrStale = !!prev && (prev.summarySource === 'ai' || prev.stale === true)
        if (source !== 'frontmatter' && source !== 'ai' && prev && ((same && prev.stale) || (!same && wasAiOrStale))) row.stale = true
      }
    }
    manifest.notes[f.rel] = row
    // 每一层祖先文件夹都要有自己的条目
    for (let d = folder; ; d = parentOf(d)) {
      if (!rowsByFolder.has(d)) rowsByFolder.set(d, [])
      if (d === '') break
    }
    rowsByFolder.get(folder)!.push({
      title: path.basename(f.rel, path.extname(f.rel)),
      summary: row.summary,
      tags: row.tags ?? [],
      mtime: f.mtime
    })
  }
  for (const r of Object.keys(old.notes)) if (!seen.has(r)) touched.add(parentOf(r))

  const folderKeys = [...rowsByFolder.keys()]
  // 整个文件夹消失了（含只剩空夹被删的情形）：它的父夹也算受影响
  const nowKeys = new Set(folderKeys.map((f) => (f === '' ? '.' : f)))
  for (const k of Object.keys(old.folders)) if (k !== '.' && !nowKeys.has(k)) touched.add(parentOf(k))
  // 受影响夹的所有祖先（直到根）也受影响：祖先简介概括着下面的内容
  for (const d of [...touched]) for (let a = d; a !== ''; ) touched.add((a = parentOf(a)))
  const slugs = assignSlugs(folderKeys)
  const dir = path.join(root, INDEX_DIR)
  const foldersDir = path.join(dir, 'folders')
  await io.mkdir(foldersDir)

  const overview: OverviewEntry[] = []
  for (const f of folderKeys) {
    const key = f === '' ? '.' : f
    const keep = old.folders[key]
    manifest.folders[key] = keep ? { summary: keep.summary, source: keep.source } : { summary: '', source: 'mechanical' }
    if (keep && (keep.stale === true || (touched.has(f) && keep.summary))) manifest.folders[key].stale = true
    const rows = rowsByFolder.get(f)!
    await io.writeFileAtomic(path.join(foldersDir, slugs[f] + '.md'), renderFolderIndex(f, manifest.folders[key].summary, rows))
    overview.push({ folder: f, slug: slugs[f], notes: rows.length, summary: manifest.folders[key].summary })
  }

  // 清掉已不存在的文件夹索引（只动 .md；临时文件残骸不碰）
  try {
    const want = new Set(Object.values(slugs).map((s) => s + '.md'))
    for (const e of await io.readdir(foldersDir)) {
      if (e.isFile && e.name.endsWith('.md') && !want.has(e.name)) await io.rm(path.join(foldersDir, e.name))
    }
  } catch {
    /* 清理失败不影响索引可用 */
  }

  // 总索引放哪：obsidian 与「不能写库根」的本地库（只读）放 .eas-index/index.md；可写本地库默认放库根 index.md
  if (opts.kind === 'obsidian' || opts.overview === 'index-dir') {
    await io.writeFileAtomic(path.join(dir, 'index.md'), renderOverview(overview, 'folders/'))
  } else {
    // local 库：总索引是库根 index.md，用户已有的绝不覆盖
    const rootIndex = path.join(root, 'index.md')
    const exists = await io.stat(rootIndex).then(() => true, () => false)
    if (!exists) await io.writeFileAtomic(rootIndex, renderOverview(overview, INDEX_DIR + '/folders/'))
  }

  await writeManifest(root, manifest, io)
  return { notes: Object.keys(manifest.notes).length, folders: folderKeys.length, skipped }
}

// ---------- 补全计划：报价 / 批次 / 上限（纯函数，Task 8 的 AI 补全用） ----------

/** 机械摘取短于这个字数就当「没摘要」，交给 AI 补（太短的摘要对检索没用）。取不到文字的是 'none'，本来就要补。 */
export const MECH_MIN_CHARS = 8
/** 估价公式（粗估，宁可偏大）：
 *  笔记 = NOTE_OVERHEAD_TOKENS + min(ceil(size / BYTES_PER_TOKEN), NOTE_READ_CAP_TOKENS)
 *    size 是文件字节数；中文 UTF-8 约 3 字节 1 字、1 字约 1 token，英文偏高估。补全任务最多读每篇前 NOTE_READ_CAP_TOKENS 的量，所以封顶。
 *  文件夹 = FOLDER_OVERHEAD_TOKENS + min(夹内笔记数, FOLDER_LIST_CAP) × FOLDER_LINE_TOKENS（喂的是该夹每篇一行的摘要列表） */
export const BYTES_PER_TOKEN = 3
export const NOTE_OVERHEAD_TOKENS = 150
export const NOTE_READ_CAP_TOKENS = 2000
export const FOLDER_OVERHEAD_TOKENS = 300
export const FOLDER_LINE_TOKENS = 40
export const FOLDER_LIST_CAP = 200

/** 超大库保护（spec §4.4 第 5 条）。 */
export const FILL_LIMITS = { maxNotes: 5000, maxTokens: 2_000_000 }

export interface FillPlan {
  notesToFill: number
  foldersToFill: number
  estTokens: number
  /** 笔记批次数（文件夹简介在笔记补完后单独一轮，不计入） */
  batches: number
  overLimit?: boolean
  /** 代码而非文案，界面再翻译 */
  reason?: 'maxNotes' | 'maxTokens'
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** 这篇要不要 AI 补：stale（内容变了摘要作废）/ 没有摘要 / 机械摘要过短。front-matter 与有效 ai 摘要免费。 */
function noteNeedsFill(n: ManifestNote): boolean {
  if (n.stale) return true
  if (n.summarySource === 'frontmatter' || n.summarySource === 'ai') return !n.summary
  if (n.summarySource === 'mechanical') return Array.from(n.summary).length < MECH_MIN_CHARS
  return true
}

/** 待补的笔记（相对路径，字典序）。exclude = 本轮已试过的笔记相对路径，不再返回（防补全死循环：AI 没写出摘要的笔记仍是待补） */
export function pendingNotes(m: Manifest, exclude?: ReadonlySet<string>): string[] {
  return Object.keys(m.notes)
    .filter((r) => !exclude?.has(r) && noteNeedsFill(m.notes[r]))
    .sort(cmp)
}

/** 待补简介的文件夹（key 同 manifest.folders，根为 '.'；字典序）：夹内直接有笔记，且简介为空或已过期（stale）。没有直接笔记的纯容器夹不补（设计如此，永远没有简介）。
 *  excludeFolders = 本轮已试过的文件夹 key（与返回值同一套 key，根为 '.'），与笔记的 exclude 是两个独立集合，路径不会互相撞。 */
export function pendingFolders(m: Manifest, excludeFolders?: ReadonlySet<string>): string[] {
  const counts = folderNoteCounts(m)
  return Object.keys(counts)
    .filter((k) => {
      if (excludeFolders?.has(k)) return false
      const e = m.folders[k]
      return !e || !e.summary || e.stale === true
    })
    .sort(cmp)
}

/** 夹内直接笔记数，key 用 manifest 的文件夹 key（根 '.'） */
function folderNoteCounts(m: Manifest): Record<string, number> {
  const c: Record<string, number> = {}
  for (const r of Object.keys(m.notes)) {
    const k = parentOf(r) || '.'
    c[k] = (c[k] ?? 0) + 1
  }
  return c
}

/** 把待补笔记按文件夹聚合装批：一个文件夹整夹进同一批，装不下就换新批；
 *  只有单个文件夹自己就超过 n 时才拆——按字典序每 n 篇切一块，满块各占一批，余数块当普通小组继续装（确定性）。 */
function packBatches(m: Manifest, n: number, exclude?: ReadonlySet<string>): string[][] {
  const size = Math.max(1, Math.floor(n) || 1)
  const groups = new Map<string, string[]>()
  for (const r of pendingNotes(m, exclude)) {
    const k = parentOf(r)
    const g = groups.get(k)
    if (g) g.push(r)
    else groups.set(k, [r])
  }
  const batches: string[][] = []
  let cur: string[] = []
  const flush = (): void => {
    if (cur.length) batches.push(cur)
    cur = []
  }
  for (const k of [...groups.keys()].sort(cmp)) {
    let g = groups.get(k)!
    while (g.length > size) {
      flush()
      batches.push(g.slice(0, size))
      g = g.slice(size)
    }
    if (cur.length + g.length > size) flush()
    cur.push(...g)
  }
  flush()
  return batches
}

/** 下一批要补的笔记（相对路径）。每次从「当前仍待补」的集合重算，补完落盘后再调就是下一批；没有待补返回 []。
 *  exclude = 本轮已试过的笔记：调用方每批取到后把它们加进集合再调，补不出摘要的笔记就不会死循环。 */
export function nextBatch(m: Manifest, n: number, exclude?: ReadonlySet<string>): string[] {
  return packBatches(m, n, exclude)[0] ?? []
}

const noteTokens = (n: ManifestNote): number => NOTE_OVERHEAD_TOKENS + Math.min(Math.ceil(Math.max(0, n.size) / BYTES_PER_TOKEN), NOTE_READ_CAP_TOKENS)

/** 报价。opts.limits 仅供测试 / 调参覆盖，默认 FILL_LIMITS。 */
export function planFill(m: Manifest, opts: { batchNotes: number; limits?: { maxNotes: number; maxTokens: number }; exclude?: ReadonlySet<string>; excludeFolders?: ReadonlySet<string> }): FillPlan {
  const limits = opts.limits ?? FILL_LIMITS
  const notes = pendingNotes(m, opts.exclude)
  const folders = pendingFolders(m, opts.excludeFolders)
  const counts = folderNoteCounts(m)
  let est = 0
  for (const r of notes) est += noteTokens(m.notes[r])
  for (const k of folders) est += FOLDER_OVERHEAD_TOKENS + Math.min(counts[k] ?? 0, FOLDER_LIST_CAP) * FOLDER_LINE_TOKENS
  const plan: FillPlan = { notesToFill: notes.length, foldersToFill: folders.length, estTokens: est, batches: packBatches(m, opts.batchNotes, opts.exclude).length }
  if (notes.length > limits.maxNotes) {
    plan.overLimit = true
    plan.reason = 'maxNotes'
  } else if (est > limits.maxTokens) {
    plan.overLimit = true
    plan.reason = 'maxTokens'
  }
  return plan
}
