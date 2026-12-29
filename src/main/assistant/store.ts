// 助理记忆存储（设计 4.1–4.3）：目录、预算、闸门、索引、读写、归档 / 遗忘。
//
// 边界（改这里要同步 docs/architecture/03b「助理目录边界」）：
//   · **只有这个模块写助理目录**；路径一律由 `entryDir/…` 拼，类型与 slug / 候选 id 先验过，库外路径拼不出来。
//   · 时间戳（created / modified / last_used / reads）**全由宿主盖**：调用方传什么都不认。
//   · 模型的通道只有 addCandidate、readEntry、recall、requestForget（→ 待审）。addCandidate 按 D14A「无感记忆」：
//     过了闸门直接成为条目（每天有上限）；读过外部内容、像敏感信息的进待审。
//     采纳待审（approve）、归档、彻底忘记（含「撤销刚记下的」）、编辑、置顶都是**用户动作**（经记忆页 / 对话里的小标记），模型工具面够不到。
//   · 全部改动磁盘内容的动作各留一条 `memory:` 提交；读取只盖戳不提交（免得每读一次就一条提交）。
// 零 electron：时间、id、git 全部注入；文件系统用 node:fs，单测在临时目录里跑真文件。

import fs from 'node:fs'
import path from 'node:path'
import {
  DAY,
  MEMORY_BUDGET,
  MEMORY_TYPES,
  dayStamp,
  isValidSlug,
  reads30,
  retentionScore,
  tierOf,
  type MemoryEntry,
  type MemoryTier,
  type MemoryType
} from '../../shared/assistantMemory.ts'
import { assistantWorkspaceNote } from './contract.ts'
import { parseEntry, serializeEntry } from './format.ts'
import { screenCandidate, type GateRefuseCode } from './gate.ts'
import type { MemoryScope } from './scopes.ts'

export interface CandidateInput { type: MemoryType; title: string; body: string }
export interface CandidateRow {
  id: string
  kind: 'note' | 'forget'
  type: MemoryType
  title: string
  body: string
  source: string
  external: boolean
  at: number
  /** 进待审的原因（只有 pending 里有）。preference 是 D14A 之前留下的老候选；uncited = 项目 Bot 记的没带出处；conflict = 和已有条目（或还在待审的候选）说法不一样 */
  reason?: PendingReason | 'preference' | 'forget'
  /** kind:'forget' 时要忘记的条目 */
  slug?: string
  /** 出处（tools.ts 校验过）；用户保留时原样带进条目 */
  cites?: string[]
  /** reason:'conflict' 时和它冲突的那条已有条目 */
  conflictsWith?: string
}
export type PendingReason = 'external' | 'sensitive' | 'uncited' | 'conflict' | 'legacy' | 'delivery'
/** 旧版 Bot 经验迁移写进来的来源：不占模型「每天 50 条」的预算（裁定 R15，memoryMigrate.ts） */
export const MIGRATION_SOURCE = 'bot-memory-migration'
export type AddResult = { ok: true; route: 'saved'; slug: string } | { ok: true; route: 'pending'; id: string; reason: PendingReason; conflictsWith?: string } | Refused
/** explicit：用户明确说了「记住」（只放行敏感内容，放行不了外部来源，见 gate.ts）。
 *  scope：这份库属于谁（项目 Bot 的库要求 cites，见 addCandidate）；cites：tools.ts 校验过的出处，没有就是空数组 */
export interface WriteCtx { source: string; external: boolean; explicit?: boolean; scope: MemoryScope; cites: string[]
  /** 旧版 Bot 经验迁移：不论有无冲突 / 出处，一律进待审（原因 legacy），不算外部内容 */
  legacy?: boolean
  /** 项目 Bot 在成员交付触发的那一轮里记的：本来会直接生效的改进待审（原因 delivery，裁定 R12） */
  delivery?: boolean }
export type StoreErrorCode = GateRefuseCode | 'daily-full' | 'pending-full' | 'not-found' | 'invalid'
export type Refused = { ok: false; code: StoreErrorCode; message: string }
const refuse = (code: StoreErrorCode, message: string): Refused => ({ ok: false, code, message })

export interface StoreDeps {
  root: string
  now(): number
  newId(): string
  git: {
    commit(message: string): void
    /** 把这些相对路径从 git 历史里彻底抹掉（「彻底忘记」）。不可恢复，只由用户显式动作触发 */
    purge(relPaths: string[]): void
  }
  /** 条目的内容变了（新建 / 改了标题正文 / 从归档恢复 → upsert）或不再生效（归档 / 彻底忘记 → remove）。
   *  向量侧表（entryVectors.ts）靠它跟上；置顶、盖读取戳这类不动内容的不通知。抛错只记日志、不影响写入 */
  onEntryChange?(change: { kind: 'upsert'; entry: MemoryEntry } | { kind: 'remove'; slug: string }): void
}

export interface RecallHit { slug: string; type: MemoryType; title: string; snippet: string; tier: MemoryTier }
export interface IndexInfo { lines: number; bytes: number; included: number; excluded: number }

const CAND_ID_RE = /^c-[a-z0-9]{1,24}$/
const PENDING_CAP = 100

export interface MemoryStore {
  init(): void
  /** 模型记一条（memory_note）：过闸直接生效 → `saved`（带条目 slug，撤销 = forget(slug,'purge')）；
   *  外部来源 / 敏感 / 项目 Bot 没带出处 / 和已有条目冲突 → `pending`（带候选 id 与原因） */
  addCandidate(c: CandidateInput, ctx: WriteCtx): AddResult
  /** 同类型、标题词重合（中文二字组 + 英文 ≥3 字母词的 Jaccard）≥ 0.6、正文不同的已有条目 → 它的 slug；待审里的笔记候选 → 候选 id；没有 → null */
  findConflict(c: CandidateInput): string | null
  addUserEntry(c: CandidateInput): { ok: true; entry: MemoryEntry } | Refused
  listInbox(): CandidateRow[]
  listPending(): CandidateRow[]
  /** 用户点「保留」/「同意忘记」。`patch` = 记忆页上「改一下再保留」：改过的标题 / 正文先过和「编辑」同一道闸门，不过就原样留着候选 */
  approve(id: string, patch?: { title: string; body: string }): { ok: true; entry: MemoryEntry | null; forgot?: string } | Refused
  discard(id: string): { ok: true } | Refused
  readEntry(slug: string): MemoryEntry | null
  recall(query: string, limit?: number): RecallHit[]
  listEntries(): { entry: MemoryEntry; tier: MemoryTier; inIndex: boolean }[]
  listArchived(): MemoryEntry[]
  forget(slug: string, mode: 'archive' | 'purge'): { ok: true } | Refused
  requestForget(slug: string, reason: string, ctx: WriteCtx): { ok: true; id: string } | Refused
  pin(slug: string, pinned: boolean): { ok: true } | Refused
  /** 出处失效（每轮注入前核对到引用的文件没了，turnMemory.ts）：头里盖 `stale: true`，以后不再注入。已经是 stale 的不重复提交。宿主动作，模型够不到 */
  markStale(slug: string): { ok: true } | Refused
  /** 把归档里的条目搬回来（用户在记忆页点「恢复」）。同时清掉 superseded 状态之外的一切不动 */
  restore(slug: string): { ok: true } | Refused
  update(slug: string, patch: { title: string; body: string }): { ok: true; entry: MemoryEntry } | Refused
  indexInfo(): IndexInfo
  /** 读 INDEX.md 原文（给三家 CLI 拼进系统提示用）。不存在返回空串 */
  readIndex(): string
  /** 每轮注入用（turnMemory.ts）：条目只读一次盘，列表 / 索引归属 / 召回都在这份快照上算 */
  snapshot(): StoreSnapshot
  /** 每轮注入真正拼进块的条目：盖「最近使用」与 30 天读取日期（与 readEntry 同一口径），不提交。认不出的 slug 忽略。宿主动作，模型够不到 */
  markUsed(slugs: readonly string[]): void
}
export interface StoreSnapshot {
  entries: { entry: MemoryEntry; tier: MemoryTier; inIndex: boolean }[]
  recall(query: string, limit?: number): RecallHit[]
}

/** 关键词召回不认的英文虚词（小而固定；只作用于查询里的纯英文词） */
const EN_STOP_WORDS: ReadonlySet<string> = new Set(('a an the of to in on at for by with from into onto over under about as and or but nor so if than then ' +
  'is are was were be been being am do does did done doing have has had having can could will would should shall may might must ' +
  'i me my mine we us our ours you your yours he him his she her hers it its they them their theirs this that these those ' +
  'what which who whom whose when where why how not no yes there here just also very any some all each up out off please let lets ' +
  // 缩写被撇号切开后剩下的半截（we're → re、don't → don），按子串比会命中 report / have 这类词
  're ve ll don didn doesn isn aren wasn weren won wouldn couldn shouldn hasn haven hadn mustn needn cant dont im ive').split(' '))

export function createMemoryStore(deps: StoreDeps): MemoryStore {
  const { root } = deps
  const mem = path.join(root, 'memory')
  const dir = {
    entries: path.join(mem, 'entries'),
    inbox: path.join(mem, 'inbox'),
    pending: path.join(mem, 'pending'),
    archive: path.join(mem, 'archive'),
    journal: path.join(root, 'journal')
  }
  const indexFile = path.join(mem, 'INDEX.md')
  const iso = (): string => new Date(deps.now()).toISOString()
  const commit = (msg: string): void => deps.git.commit(`memory: ${msg}`)
  const notify = (change: Parameters<NonNullable<StoreDeps['onEntryChange']>>[0]): void => {
    try { deps.onEntryChange?.(change) } catch (e) { console.warn('[memory] 条目变更通知出错：', e instanceof Error ? e.message : e) }
  }

  const write = (file: string, text: string): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, text)
    fs.renameSync(tmp, file)
  }
  const isType = (t: unknown): t is MemoryType => typeof t === 'string' && (MEMORY_TYPES as readonly string[]).includes(t)
  const entryFile = (base: string, type: MemoryType, slug: string): string => path.join(base, type, `${slug}.md`)

  /** 在 entries/ 里按 slug 找文件（slug 全局唯一）。非法 slug 直接没有 */
  function locate(base: string, slug: string): { type: MemoryType; file: string } | null {
    if (!isValidSlug(slug)) return null
    for (const type of MEMORY_TYPES) {
      const file = entryFile(base, type, slug)
      if (fs.existsSync(file)) return { type, file }
    }
    return null
  }
  function load(base: string, slug: string): MemoryEntry | null {
    const at = locate(base, slug)
    if (!at) return null
    const e = parseEntry(slug, fs.readFileSync(at.file, 'utf8'))
    return e && e.type === at.type ? e : null
  }
  function loadAll(base: string): MemoryEntry[] {
    const out: MemoryEntry[] = []
    for (const type of MEMORY_TYPES) {
      let names: string[] = []
      try { names = fs.readdirSync(path.join(base, type)) } catch { continue }
      for (const n of names) {
        if (!n.endsWith('.md')) continue
        const slug = n.slice(0, -3)
        const e = isValidSlug(slug) ? parseEntry(slug, fs.readFileSync(path.join(base, type, n), 'utf8')) : null
        if (e && e.type === type) out.push(e)
      }
    }
    return out
  }
  const saveEntry = (e: MemoryEntry): void => write(entryFile(dir.entries, e.type, e.slug), serializeEntry(e))

  // ── 索引 ──
  function computeIndex(all: MemoryEntry[] = loadAll(dir.entries)): { text: string; included: Set<string>; excluded: number } {
    const now = deps.now()
    const eligible = all.filter((e) => {
      if (e.status !== 'active' || e.type === 'episodic') return false
      if (e.pinned || e.type === 'user' || e.type === 'feedback') return true
      return reads30(e, now) >= 3
    })
    eligible.sort((a, b) => retentionScore(b, now) - retentionScore(a, now) || a.slug.localeCompare(b.slug))
    const header = '# 助理记忆索引（宿主生成，勿手改；要看某条全文调 memory_read，按关键词找调 memory_recall）'
    const lines = [header]
    let bytes = Buffer.byteLength(header) + 1
    const included = new Set<string>()
    for (const e of eligible) {
      const title = Array.from(e.title).slice(0, MEMORY_BUDGET.titleChars).join('')
      const line = `- [${e.type}] ${title} → ${e.slug}`
      const add = Buffer.byteLength(line) + 1
      if (lines.length + 1 > MEMORY_BUDGET.indexLines || bytes + add > MEMORY_BUDGET.indexBytes) continue
      lines.push(line)
      bytes += add
      included.add(e.slug)
    }
    return { text: lines.join('\n') + '\n', included, excluded: eligible.length - included.size }
  }
  const rebuildIndex = (): void => write(indexFile, computeIndex().text)

  // ── 候选 ──
  // 每条候选一个文件（收件箱 inbox/<日期>/<id>.json、待审 pending/<id>.json）而不是 jsonl：
  // 「彻底忘记」要把条目的来源候选从 git 历史里单独抹掉，jsonl 里混着别的候选，没法只抹一条。
  const relOf = (file: string): string => path.relative(root, file).split(path.sep).join('/')
  const readRow = (file: string): CandidateRow | null => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')) as CandidateRow } catch { return null }
  }
  const dayDir = (day: string): string => path.join(dir.inbox, day)
  function listInbox(): CandidateRow[] {
    let days: string[] = []
    try { days = fs.readdirSync(dir.inbox).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort() } catch { return [] }
    const out: CandidateRow[] = []
    for (const d of days) {
      let files: string[] = []
      try { files = fs.readdirSync(dayDir(d)).filter((f) => f.endsWith('.json')).sort() } catch { continue }
      for (const f of files) { const r = readRow(path.join(dayDir(d), f)); if (r) out.push(r) }
    }
    return out
  }
  function listPending(): CandidateRow[] {
    let files: string[] = []
    try { files = fs.readdirSync(dir.pending).filter((f) => f.endsWith('.json')).sort() } catch { return [] }
    const out: CandidateRow[] = []
    for (const f of files) { const r = readRow(path.join(dir.pending, f)); if (r) out.push(r) }
    return out
  }
  const newCandId = (): string => `c-${deps.newId().replace(/[^a-z0-9]/g, '').slice(0, 24) || 'x'}`

  /** 今天模型直接记下的条数（用户在记忆页手写的不算）：D14A 之后「每天 50 条」的预算记在这里，不再按收件箱文件数 */
  function savedToday(): number {
    const today = dayStamp(deps.now())
    return loadAll(dir.entries).filter((e) => e.source !== 'user' && e.source !== MIGRATION_SOURCE && e.created.slice(0, 10) === today).length
  }

  /** 冲突判定用的标题词：中文连续段拆成二字组，英文 / 数字取 ≥3 个字母的词（小写） */
  function titleTokens(t: string): Set<string> {
    const out = new Set<string>()
    for (const run of t.match(/\p{Script=Han}+/gu) ?? []) {
      const cs = Array.from(run)
      for (let i = 0; i + 1 < cs.length; i++) out.add(cs[i] + cs[i + 1])
    }
    for (const w of t.toLowerCase().match(/[a-z]{3,}/g) ?? []) out.add(w)
    return out
  }
  const CONFLICT_JACCARD = 0.6
  /** 已有条目之外也比对待审里的笔记候选（返回候选 id）：同一件事先进了待审、紧接着又来一条不一样的说法，也交给用户定。
   *  候选只是重述了一条已有条目（同类型、标题像、正文一样）→ 只按条目判（行为同前：和条目一致就不算冲突） */
  function findConflict(c: CandidateInput): string | null {
    const mine = titleTokens(String(c.title ?? ''))
    if (!mine.size) return null
    const body = String(c.body ?? '').trim()
    const scoreOf = (title: string): number => {
      const theirs = titleTokens(title)
      let both = 0
      for (const t of mine) if (theirs.has(t)) both++
      return both / (mine.size + theirs.size - both)
    }
    let best: { key: string; score: number } | null = null
    let restates = false
    for (const e of loadAll(dir.entries)) {
      if (e.status !== 'active' || e.type !== c.type) continue
      const score = scoreOf(e.title)
      if (score < CONFLICT_JACCARD) continue
      if (e.body.trim() === body) { restates = true; continue }
      if (!best || score > best.score) best = { key: e.slug, score }
    }
    if (restates) return best?.key ?? null
    for (const p of listPending()) {
      if (p.kind !== 'note' || p.type !== c.type || String(p.body ?? '').trim() === body) continue
      const score = scoreOf(String(p.title ?? ''))
      if (score >= CONFLICT_JACCARD && (!best || score > best.score)) best = { key: p.id, score }
    }
    return best?.key ?? null
  }

  function addCandidate(c: CandidateInput, ctx: WriteCtx): AddResult {
    const g = screenCandidate(c, { external: ctx.external, explicit: ctx.explicit === true })
    if (!g.ok) return refuse(g.code, g.message)
    // 只挑这三个字段：调用方多塞的 created / status / pinned 之类一律不落盘
    const title = String(c.title).trim(), body = String(c.body).trim()
    const cites = Array.isArray(ctx.cites) ? ctx.cites.slice(0, 5) : []
    // 闸门放行的，项目 Bot 的库再过两道：要出处；和已有条目说法不一样的交给用户定。助理的库两道都不过，行为不变
    // （助理记忆页也没有这两种原因的说法；要给助理也拦冲突，先在 MemoryPage 的 reasonOf 与词典里加上 conflict）
    let reason: PendingReason | null = g.route === 'pending' ? g.reason : null
    let conflictsWith: string | null = null
    const bot = ctx.scope?.kind === 'bot'
    if (!reason && ctx.legacy) reason = 'legacy'
    if (!reason && bot && !cites.length) reason = 'uncited'
    if (!reason && bot && (conflictsWith = findConflict({ type: c.type, title, body }))) reason = 'conflict'
    if (!reason && bot && ctx.delivery) reason = 'delivery'
    if (!reason) {
      if (ctx.source !== MIGRATION_SOURCE && savedToday() >= MEMORY_BUDGET.inboxPerDay) {
        return refuse('daily-full', `今天已经记了 ${MEMORY_BUDGET.inboxPerDay} 条，先不要再记了，明天再继续；真重要的请用户在记忆页里自己加。`) // i18n-allow: 回给 AI 的错误
      }
      const e = createEntry({ type: c.type, title, body, source: ctx.source, external: false, origin: null, cites })
      rebuildIndex()
      commit(`记住 ${e.slug}`)
      return { ok: true, route: 'saved', slug: e.slug }
    }
    if (listPending().length >= PENDING_CAP) return refuse('pending-full', `待审条目已经攒了 ${PENDING_CAP} 条，请先让用户处理掉一些再记。`) // i18n-allow: 回给 AI 的错误
    const id = newCandId()
    const row: CandidateRow = {
      id, kind: 'note', type: c.type, title, body, source: ctx.source, external: ctx.external, at: deps.now(), reason,
      ...(cites.length ? { cites } : {}), ...(conflictsWith ? { conflictsWith } : {})
    }
    write(path.join(dir.pending, `${id}.json`), JSON.stringify(row, null, 2) + '\n')
    commit(`待审候选 ${id}（${reason}）`)
    return { ok: true, route: 'pending', id, reason, ...(conflictsWith ? { conflictsWith } : {}) }
  }

  function newSlug(): string {
    const day = dayStamp(deps.now()).replace(/-/g, '')
    const tail = deps.newId().replace(/[^a-z0-9]/g, '').slice(0, 12) || 'x'
    let slug = `${day}-${tail}`
    for (let i = 2; locate(dir.entries, slug) || locate(dir.archive, slug); i++) slug = `${day}-${tail}-${i}`
    return slug
  }
  function createEntry(c: { type: MemoryType; title: string; body: string; source: string; external: boolean; origin: string | null; cites?: string[] }): MemoryEntry {
    const now = iso()
    const e: MemoryEntry = {
      slug: newSlug(), type: c.type, scope: 'global', title: c.title, body: c.body, source: c.source, external: c.external,
      created: now, modified: now, lastUsed: null, status: 'active', supersededBy: null, pinned: false, reads: [], origin: c.origin,
      ...(c.cites?.length ? { cites: c.cites } : {})
    }
    saveEntry(e)
    notify({ kind: 'upsert', entry: e })
    return e
  }

  function addUserEntry(c: CandidateInput): { ok: true; entry: MemoryEntry } | Refused {
    const g = screenCandidate(c, { external: false })
    if (!g.ok) return refuse(g.code, g.message)
    const e = createEntry({ type: c.type, title: String(c.title).trim(), body: String(c.body).trim(), source: 'user', external: false, origin: null })
    rebuildIndex()
    commit(`用户新增 ${e.slug}`)
    return { ok: true, entry: e }
  }

  /** 候选文件在哪：待审目录，或收件箱里的某一天；id 不合法 / 找不到 → null */
  function candidateFile(id: string): string | null {
    if (!CAND_ID_RE.test(id)) return null
    const pf = path.join(dir.pending, `${id}.json`)
    if (fs.existsSync(pf)) return pf
    let days: string[] = []
    try { days = fs.readdirSync(dir.inbox).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) } catch { return null }
    for (const d of days) {
      const file = path.join(dayDir(d), `${id}.json`)
      if (fs.existsSync(file)) return file
    }
    return null
  }

  function removeCandidate(id: string): { row: CandidateRow; rel: string } | null {
    const file = candidateFile(id)
    if (!file) return null
    const row = readRow(file)
    fs.rmSync(file)
    if (path.dirname(file) !== dir.pending) { try { fs.rmdirSync(path.dirname(file)) } catch { /* 当天还有别的候选 */ } }
    return row ? { row, rel: relOf(file) } : null
  }

  function forget(slug: string, mode: 'archive' | 'purge'): { ok: true } | Refused {
    const live = locate(dir.entries, slug)
    const arch = locate(dir.archive, slug)
    const at = live ?? arch
    if (!at) return refuse('not-found', `没有这条记忆：${String(slug).slice(0, 40)}`) // i18n-allow: 回给 AI 的错误
    if (mode === 'archive') {
      if (!live) return refuse('invalid', '这条已经在归档里了。') // i18n-allow: 回给 AI 的错误
      const dest = entryFile(dir.archive, live.type, slug)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.renameSync(live.file, dest)
      notify({ kind: 'remove', slug })
      rebuildIndex()
      commit(`归档 ${slug}`)
      return { ok: true }
    }
    // 要抹掉的路径：条目在 entries/ 与 archive/ 里的两个位置，加上它的来源候选文件（里面也有同样的正文）
    const origin = (load(dir.entries, slug) ?? load(dir.archive, slug))?.origin ?? null
    const paths = new Set<string>()
    for (const t of MEMORY_TYPES) { paths.add(relOf(entryFile(dir.entries, t, slug))); paths.add(relOf(entryFile(dir.archive, t, slug))) }
    if (origin) paths.add(origin)
    fs.rmSync(at.file)
    notify({ kind: 'remove', slug })
    rebuildIndex()
    deps.git.purge([...paths])
    commit(`彻底忘记 ${slug}`)
    return { ok: true }
  }

  function approve(id: string, patch?: { title: string; body: string }): { ok: true; entry: MemoryEntry | null; forgot?: string } | Refused {
    // 改一下再保留：先查后删——改过的内容不过闸门（密钥 / 超长 / 空），候选原样留着，用户还能再改或丢掉
    if (patch) {
      const file = candidateFile(id)
      const row = file ? readRow(file) : null
      if (!row) return refuse('not-found', `没有这条候选：${String(id).slice(0, 40)}`) // i18n-allow: 回给界面的错误
      if (row.kind === 'forget') return refuse('type', '忘记请求只能同意或不同意，不能改。') // i18n-allow: 回给界面的错误
      const g = screenCandidate({ type: row.type, title: patch.title, body: patch.body }, { external: false })
      if (!g.ok) return refuse(g.code, g.message)
    }
    const removed = removeCandidate(id)
    if (!removed) return refuse('not-found', `没有这条候选：${String(id).slice(0, 40)}`) // i18n-allow: 回给 AI 的错误
    const { row, rel } = removed
    if (row.kind === 'forget' && row.slug) {
      const r = forget(row.slug, 'archive')
      return r.ok ? { ok: true, entry: null, forgot: row.slug } : r
    }
    const title = patch ? String(patch.title).trim() : row.title
    const body = patch ? String(patch.body).trim() : row.body
    const e = createEntry({ type: row.type, title, body, source: row.source, external: row.external, origin: rel, cites: Array.isArray(row.cites) ? row.cites.filter((x) => typeof x === 'string').slice(0, 5) : [] })
    rebuildIndex()
    commit(`采纳 ${id} → ${e.slug}`)
    return { ok: true, entry: e }
  }

  function discard(id: string): { ok: true } | Refused {
    if (!removeCandidate(id)) return refuse('not-found', `没有这条候选：${String(id).slice(0, 40)}`) // i18n-allow: 回给 AI 的错误
    commit(`丢掉候选 ${id}`)
    return { ok: true }
  }

  /** 读取记账：最近使用 + 近 30 天读取日期（readEntry 与每轮注入的 markUsed 同一口径） */
  function stampRead(e: MemoryEntry): void {
    const now = deps.now()
    const from = dayStamp(now - 30 * DAY)
    e.reads = [...e.reads.filter((d) => d >= from), dayStamp(now)].slice(-60)
    e.lastUsed = iso()
    saveEntry(e)
  }
  function readEntry(slug: string): MemoryEntry | null {
    const e = load(dir.entries, slug)
    if (!e) return null
    stampRead(e)
    return e
  }
  function markUsed(slugs: readonly string[]): void {
    for (const slug of new Set(slugs)) {
      try { const e = load(dir.entries, slug); if (e) stampRead(e) } catch { /* 记不上账不影响这一轮 */ }
    }
  }

  const TERM_SPLIT = /[\s,，。.;；:：、/\\|()（）[\]{}"'“”‘’?!]+/
  function termsOf(q: string): string[] {
    const out = new Set<string>()
    for (const raw of q.toLowerCase().split(TERM_SPLIT)) {
      if (!raw) continue
      // 英文虚词不算词（统一记忆第二期 Task 7）：关键词是按子串比的，we / in / to 会命中几乎每一条英文条目（in ⊂ installs）。
      // 只滤纯英文字母的词；单个字母也不算。中文照旧
      if (/^[a-z]+$/.test(raw) && (raw.length < 2 || EN_STOP_WORDS.has(raw))) continue
      if (/[一-鿿]/.test(raw) && Array.from(raw).length > 2) {
        const cs = Array.from(raw)
        for (let i = 0; i + 1 < cs.length; i++) out.add(cs[i] + cs[i + 1])
      } else out.add(raw)
    }
    return [...out]
  }
  /** all / idx 由调用方给（snapshot 复用同一次读盘）；不给就现读 */
  function recallIn(all: MemoryEntry[], idx: Set<string>, query: string, limit: number): RecallHit[] {
    const terms = termsOf(String(query ?? ''))
    if (!terms.length) return []
    const now = deps.now()
    const scored: { e: MemoryEntry; hits: number }[] = []
    for (const e of all) {
      if (e.status !== 'active') continue
      const title = e.title.toLowerCase(), body = e.body.toLowerCase(), slug = e.slug
      let hits = 0
      for (const t of terms) {
        if (title.includes(t)) hits += 3
        if (body.includes(t)) hits += 1
        if (slug.includes(t)) hits += 1
      }
      if (hits > 0) scored.push({ e, hits })
    }
    scored.sort((a, b) => b.hits - a.hits || retentionScore(b.e, now) - retentionScore(a.e, now))
    return scored.slice(0, Math.max(1, Math.min(limit, 20))).map(({ e }) => ({
      slug: e.slug, type: e.type, title: e.title, snippet: Array.from(e.body).slice(0, 120).join(''), tier: tierOf(e, idx.has(e.slug))
    }))
  }
  function recall(query: string, limit = 5): RecallHit[] {
    if (!termsOf(String(query ?? '')).length) return []
    const all = loadAll(dir.entries)
    return recallIn(all, computeIndex(all).included, query, limit)
  }

  function snapshot(): StoreSnapshot {
    const all = loadAll(dir.entries)
    const idx = computeIndex(all).included
    return {
      entries: all.map((entry) => ({ entry, inIndex: idx.has(entry.slug), tier: tierOf(entry, idx.has(entry.slug)) })),
      recall: (query, limit = 5) => recallIn(all, idx, query, limit)
    }
  }
  function listEntries(): { entry: MemoryEntry; tier: MemoryTier; inIndex: boolean }[] {
    return snapshot().entries
  }

  function requestForget(slug: string, reason: string, ctx: WriteCtx): { ok: true; id: string } | Refused {
    const e = load(dir.entries, slug)
    if (!e) return refuse('not-found', `没有这条记忆：${String(slug).slice(0, 40)}。先用 memory_recall 找到正确的 slug。`) // i18n-allow: 回给 AI 的错误
    if (listPending().length >= PENDING_CAP) return refuse('pending-full', `待审条目已经攒了 ${PENDING_CAP} 条，请先让用户处理掉一些。`) // i18n-allow: 回给 AI 的错误
    const id = newCandId()
    const row: CandidateRow = {
      id, kind: 'forget', type: e.type, title: e.slug, body: String(reason ?? '').slice(0, 300), source: ctx.source, external: ctx.external,
      at: deps.now(), reason: 'forget', slug: e.slug
    }
    write(path.join(dir.pending, `${id}.json`), JSON.stringify(row, null, 2) + '\n')
    commit(`请求忘记 ${slug}（待用户确认）`)
    return { ok: true, id }
  }

  function pin(slug: string, pinned: boolean): { ok: true } | Refused {
    const e = load(dir.entries, slug)
    if (!e) return refuse('not-found', `没有这条记忆：${String(slug).slice(0, 40)}`) // i18n-allow: 回给 AI 的错误
    e.pinned = pinned
    delete e.stale // 用户动过这条（置顶 / 取消）= 看过了，出处失效的标记清掉（裁定 R13）
    e.modified = iso()
    saveEntry(e)
    rebuildIndex()
    commit(`${pinned ? '置顶' : '取消置顶'} ${slug}`)
    return { ok: true }
  }

  function markStale(slug: string): { ok: true } | Refused {
    const e = load(dir.entries, slug)
    if (!e) return refuse('not-found', `没有这条记忆：${String(slug).slice(0, 40)}`) // i18n-allow: 回给 AI 的错误
    if (e.stale) return { ok: true }
    e.stale = true
    saveEntry(e)
    commit(`出处失效 ${slug}`)
    return { ok: true }
  }

  function restore(slug: string): { ok: true } | Refused {
    const arch = locate(dir.archive, slug)
    if (!arch) return refuse('not-found', `归档里没有这条记忆：${String(slug).slice(0, 40)}`) // i18n-allow: 回给 AI 的错误
    const dest = entryFile(dir.entries, arch.type, slug)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.renameSync(arch.file, dest)
    const back = load(dir.entries, slug)
    if (back?.stale) { delete back.stale; saveEntry(back) } // 恢复 = 用户要它回来，出处失效的标记一并清掉（裁定 R13）
    if (back) notify({ kind: 'upsert', entry: back })
    rebuildIndex()
    commit(`恢复 ${slug}`)
    return { ok: true }
  }

  function update(slug: string, patch: { title: string; body: string }): { ok: true; entry: MemoryEntry } | Refused {
    const e = load(dir.entries, slug)
    if (!e) return refuse('not-found', `没有这条记忆：${String(slug).slice(0, 40)}`) // i18n-allow: 回给 AI 的错误
    // 原样保存（记忆页「仍然有效」）：内容没变，只清 stale，不重新过闸——explicit 当时放行的条目按现在的闸可能过不了，复核不该被拒
    if (String(patch.title ?? '').trim() === e.title && String(patch.body ?? '').trim() === e.body) {
      if (!e.stale) return { ok: true, entry: e }
      delete e.stale
      saveEntry(e)
      commit(`复核仍然有效 ${slug}`)
      return { ok: true, entry: e }
    }
    const g = screenCandidate({ type: e.type, title: patch.title, body: patch.body }, { external: false })
    if (!g.ok) return refuse(g.code, g.message)
    e.title = String(patch.title).trim()
    e.body = String(patch.body).trim()
    delete e.stale // 改过 = 用户复核过（裁定 R13）
    e.modified = iso()
    saveEntry(e)
    notify({ kind: 'upsert', entry: e })
    rebuildIndex()
    commit(`编辑 ${slug}`)
    return { ok: true, entry: e }
  }

  function init(): void {
    const fresh = !fs.existsSync(indexFile)
    for (const d of Object.values(dir)) fs.mkdirSync(d, { recursive: true })
    // 助理的产出文件（files/，见 files.ts）与定时任务的汇报副本（定时任务/，见 scheduleReports.ts）不是记忆，不进记忆的 git；条目向量侧表 .vectors.json 及其写入时的临时文件（`.vectors.json*`，entryVectors.ts）是派生数据，也不进；`.eas/` 是老版本放在助理目录里的召回库（现在在应用数据目录，见 recallPath.ts），也不进 git：老库也补上这几行（缺哪行补哪行，只补一次）
    const ignoreFile = path.join(root, '.gitignore')
    if (!fresh && fs.existsSync(ignoreFile)) {
      const cur = fs.readFileSync(ignoreFile, 'utf8')
      const missing = ['files/', '定时任务/', '.eas/', '.vectors.json*'].filter((l) => !cur.split('\n').includes(l))
      if (missing.length) write(ignoreFile, (cur.endsWith('\n') || !cur ? cur : cur + '\n') + missing.join('\n') + '\n')
    }
    if (fresh) {
      // INDEX.md 是派生文件（每次改动重建），里面有全部条目的标题：不进 git，「彻底忘记」才抹得干净
      write(ignoreFile, 'memory/INDEX.md\nfiles/\n定时任务/\n.eas/\n.vectors.json*\n')
      // 助理自己的工作约定（Claude 读 CLAUDE.md、Codex 读 AGENTS.md）：规则在这里，不在记忆里
      for (const f of ['AGENTS.md', 'CLAUDE.md']) if (!fs.existsSync(path.join(root, f))) write(path.join(root, f), assistantWorkspaceNote())
      rebuildIndex()
      commit('初始化助理记忆库')
    }
  }

  return {
    init, addCandidate, findConflict, addUserEntry, listInbox, listPending, approve, discard, readEntry, recall, listEntries, snapshot, markUsed,
    listArchived: () => loadAll(dir.archive), forget, requestForget, pin, markStale, restore, update,
    indexInfo(): IndexInfo {
      const c = computeIndex()
      const lines = c.text.split('\n').filter(Boolean).length
      return { lines, bytes: Buffer.byteLength(c.text), included: c.included.size, excluded: c.excluded }
    },
    readIndex(): string {
      try { return fs.readFileSync(indexFile, 'utf8') } catch { return '' }
    }
  }
}
