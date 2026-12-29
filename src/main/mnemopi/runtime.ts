import fs from 'node:fs'
import path from 'node:path'
import { redactSecrets } from '../assistant/gate.ts'
import { isSensitivePath } from '../assistant/filePaths.ts'
import { installBunCompat } from './nodeSqliteCompat.mjs'
import { embedQuery, type Embedder } from '../memoryEmbed/embedder.ts'

declare const __EAS_MNEMOPI_BUNDLED__: boolean
export interface MemoryWriteInput {
  content: string
  path?: string
  source?: string | null
  importance?: number
  timestamp?: string | Date | null
  metadata?: Record<string, unknown> | null
}

export interface MemoryRecallRow { id: string; content: string; score?: number; fts_score?: number; vec_score?: number; [key: string]: unknown }
interface RawMemory {
  remember(input: MemoryWriteInput & { scope: string }): string
  recall(query: string, topK: number, options: Record<string, unknown>): Promise<MemoryRecallRow[]>
  close(): void
  /** Mnemopi 的库连接（公开只读字段）；只用来按时间倒序读最近几条，写入一律走 remember */
  readonly conn?: { prepare(sql: string): { all(...params: unknown[]): unknown[]; run(...params: unknown[]): unknown } }
  /** BeamMemory 的运行配置（普通可变对象）；只用来放宽工作记忆的保留期，见 retainLonger。caches.queryCache：补算写入向量后作废（同 Mnemopi 自己的 runEmbedding） */
  readonly beam?: { config?: { workingMemoryTtlHours?: number; workingMemoryLimit?: number }; caches?: { queryCache?: { invalidate?(): void } } }
}
interface RawMemoryConstructor { new(options: Record<string, unknown>): RawMemory }

/** 召回的时间窗：`YYYY-MM-DD`（给了带时刻的 ISO 只取日期），含首尾两天。Mnemopi 的 from_date / to_date */
export interface RecallRange { from?: string; to?: string }

/** 向量路的一行：按余弦相似度的**相对名次**（rank 从 1 起）。score 只用来排序——e5 的分数挤在 0.8–0.9，别拿它当阈值 */
/** recallVector 的选项：时间窗 + 只给哪几行打分 */
export interface VectorRecallOptions extends RecallRange { ids?: readonly string[] }
/** IN (…) 一次最多带几个参数（SQLite 默认上限 32766，留足余量） */
const IN_CHUNK = 500

export interface VectorRecallRow { id: string; content: string; timestamp?: string; source?: string | null; importance?: number; metadata_json?: string | null; score: number; rank: number }

export interface AssistantMemory {
  retain(input: MemoryWriteInput): Promise<string | null>
  /** 关键词召回（Mnemopi FTS ＋ 重要性 / 时间）。**永远不带查询向量**：第一期的行为与相关性闸门不变——
   *  Mnemopi 给了查询向量就会把最近的向量行无条件塞进候选，唯一的闸是为别的模型调的绝对阈值（dense < 0.65），
   *  e5 的余弦挤在 0.8 以上、什么都挡不住。向量这一路走 recallVector，交给融合（RRF）按名次用 */
  recall(query: string, topK?: number, options?: RecallRange): Promise<MemoryRecallRow[]>
  /** 向量召回：查询句（自己算向量，单独超时）或调用方这一轮已经算好的查询向量（embedQuery，一轮只算一次）。
   *  只给相对名次、不设阈值；没 embedder / 没就绪 / 超时 / 库里还没向量 → 空。
   *  options.ids：只给这几行打分（`WHERE memory_id IN (…)`，分块查）——每轮注入时向量路只确认别的路找到的（turnMemory.ts），
   *  不扫整库（node:sqlite 是同步的，整库几千行 JSON.parse 会卡主线程，外面的超时打断不了）。给了空数组 → 空 */
  recallVector(query: string | Float32Array, topK: number, options?: VectorRecallOptions): Promise<VectorRecallRow[]>
  /** 最近记下的几条（按时间倒序，只读；记忆页「最近经历」用）。读不了返回空 */
  recent(limit: number): MemoryRecallRow[]
  /** 时间路（统一记忆第二期）：时刻落在 [since, until)（ISO 时刻，调用方按本地日历换好）里的经历，按重要性、再按新近排。只读，读不了 / 时刻不对返回空 */
  episodesBetween(since: string, until: string, limit: number): MemoryRecallRow[]
  /** 文件路径路的候选：metadata.paths 里有以这些相对路径 / 裸文件名结尾的项（按新近排）。只是粗筛（LIKE），精确比对在 turnMemory.ts */
  episodesWithPaths(needles: readonly string[], limit: number): MemoryRecallRow[]
  /** 后台补算（及写入后 Mnemopi 自己排的向量）都停下来时 resolve：补完了，或 embedder 没就绪先停着。测试 / 诊断用 */
  whenVectorsIdle(): Promise<void>
  close(): void
}

/** 召回库向量的模型名：Mnemopi 给每行向量盖这个名字，名字变了的行在补算里重算（见 backfill） */
export const EMBED_MODEL_NAME = 'multilingual-e5-small-int8'
/** 查询向量的单独上限：超时这一次就退回关键词（每轮注入整体 800ms 预算，向量路不能拖垮别的路） */
export const DEFAULT_QUERY_VECTOR_TIMEOUT_MS = 300
/** 补算：一批几条、批与批之间歇多久、embedder 没就绪时多久再看一眼。批小 + 一次一批，查询（在 embedder 里优先）最多等一小批 */
const BACKFILL_BATCH = 8
const BACKFILL_GAP_MS = 25
const BACKFILL_RETRY_MS = 30_000

function dateOnly(v: string | undefined): string | null {
  const m = typeof v === 'string' ? /^(\d{4}-\d{2}-\d{2})/.exec(v.trim()) : null
  return m ? m[1] : null
}

function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length || !a.length) return -Infinity
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  return na && nb ? dot / Math.sqrt(na * nb) : -Infinity
}

/** 所有写入都过同一道敏感路径 / Token 闸门；返回 null 表示明确不收录 */
export function prepareMemoryInput(input: MemoryWriteInput): MemoryWriteInput | null {
  const sourcePath = typeof input.path === 'string' ? input.path : undefined
  if (sourcePath && isSensitivePath(sourcePath)) return null
  const content = redactSecrets(input.content).trim()
  if (!content) return null
  const { path: _path, ...rest } = input
  return { ...rest, content, source: input.source ?? sourcePath ?? null }
}

/** 工作记忆保留期 / 上限。Mnemopi 每次写入都会删掉没 consolidate 过、超过 workingMemoryTtlHours（默认 24 小时）
 *  或超出 workingMemoryLimit（默认 1000 条）的工作记忆（pi-mnemopi/src/core/beam/store.ts trimWorkingMemory，默认值在 core/beam/index.ts DEFAULT_CONFIG）。
 *  我们不跑 sleep() / consolidate（llm:false），召回库里的经历与对话摘要就只活一天。Mnemopi 门面不把 config 转给 BeamMemory，只能建好后改 */
export const WORKING_MEMORY_TTL_HOURS = 24 * 180
export const WORKING_MEMORY_LIMIT = 5000
function retainLonger(raw: RawMemory): void {
  try {
    const config = raw.beam?.config
    if (!config || typeof config !== 'object') { console.warn('[mnemopi] 找不到 beam.config，工作记忆仍按默认 24 小时清理'); return }
    config.workingMemoryTtlHours = WORKING_MEMORY_TTL_HOURS
    config.workingMemoryLimit = WORKING_MEMORY_LIMIT
  } catch (e) { console.warn('[mnemopi] 放宽工作记忆保留期失败：', e instanceof Error ? e.message : e) }
}

let loaderRegistered = false

/** Electron / Node 共用同一实例。**向量只来自调用方给的 embedder**（随包 e5，见 memoryEmbed/）：
 *  没给 / `embedding:false` → 显式 FTS-only（第一期行为）；Mnemopi 自带的 fastembed 永远不开（它会在运行时联网下载模型）。
 *  有 embedder 时：入库文本由 Mnemopi 写入后在后台经 provider 算（kind = passage）；`recall` 仍是纯关键词（显式 queryEmbedding:null），
 *  向量另走 `recallVector`（kind = query，单独超时 queryTimeoutMs，只给相对名次）。
 *  前缀（`query: ` / `passage: `）只在 embedder 的 worker 里加，这里送原文。
 *  第一期写的库（没向量）与模型名变过的行：开库后后台补算（backfill），补算期间召回照常。
 *  `dbPath` 由调用方给（生产走 `assistant/recallPath.ts`，在应用数据目录里，不进项目）；
 *  建库前先把所在目录建成 0700，建好后文件收成 0600。 */
export async function createAssistantMemory(options: { dbPath: string; embedding?: false; embedder?: Embedder | null; queryTimeoutMs?: number }): Promise<{ memory: AssistantMemory; degraded?: 'fts-only' }> {
  const bundled = typeof __EAS_MNEMOPI_BUNDLED__ !== 'undefined' && __EAS_MNEMOPI_BUNDLED__
  if (!bundled && !loaderRegistered) {
    const { register } = process.getBuiltinModule('node:module')
    register(new URL('./bunSqliteLoader.mjs', import.meta.url))
    loaderRegistered = true
  }
  // 必须先注册 bun:sqlite / bun 与包内 TS 加载钩子；静态 import 会在注册前加载 Mnemopi。
  installBunCompat()
  const imported = await import('@oh-my-pi/pi-mnemopi/core/memory') as { Mnemopi: RawMemoryConstructor }
  const dir = path.dirname(options.dbPath)
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 })
  await fs.promises.chmod(dir, 0o700).catch(() => { /* Windows 没有这套权限位 */ })
  const embedder = options.embedding === false ? null : options.embedder ?? null
  const queryTimeoutMs = options.queryTimeoutMs ?? DEFAULT_QUERY_VECTOR_TIMEOUT_MS
  // provider 只算入库文本：recall 一律显式 queryEmbedding:null，Mnemopi 不会再为查询调 provider。
  // embedder 给不出（null）→ 一行也不产，Mnemopi 那几行就没向量，留给补算
  const provider = embedder
    ? async function* (texts: readonly string[]): AsyncGenerator<number[][]> {
        const v = await embedder.embed([...texts], 'passage')
        yield v && v.length === texts.length ? v.map((x) => Array.from(x)) : []
      }
    : null
  const raw = new imported.Mnemopi({
    dbPath: options.dbPath,
    sessionId: 'assistant',
    ...(provider ? { embeddings: { model: EMBED_MODEL_NAME, provider } } : { noEmbeddings: true }),
    llm: false,
    // Mnemopi 自己的 reconcile 会一次排上整库（128 条一批、全部并发）去重算，补算由下面的 backfill 小批串行做
    reconcile: false
  })
  retainLonger(raw)
  const bf = embedder ? createBackfill(raw, embedder) : null
  for (const f of [options.dbPath, options.dbPath + '-wal', options.dbPath + '-shm']) await fs.promises.chmod(f, 0o600).catch(() => { /* 还没生成 / Windows */ })
  const memory: AssistantMemory = {
    async retain(input) {
      const prepared = prepareMemoryInput(input)
      if (!prepared) return null
      const id = raw.remember({ ...prepared, scope: 'per-project-tagged' })
      // 新写的这行 Mnemopi 自己在后台算向量；这里只记一笔「可能有缺」，下一次召回时补算再看一眼（不当场补，免得同一行算两遍）
      bf?.dirty()
      return id
    },
    async recall(query, topK = 6, range = {}) {
      const from_date = dateOnly(range.from)
      const to_date = dateOnly(range.to)
      bf?.kick()
      // 显式 null：不让 Mnemopi 自己算查询向量、也不让它把向量近邻无条件塞进候选（见接口注释）
      return raw.recall(query, topK, { scope: 'per-project-tagged', queryEmbedding: null, ...(from_date ? { from_date } : {}), ...(to_date ? { to_date } : {}) })
    },
    async recallVector(query, topK, range = {}) {
      if (!embedder || topK <= 0) return []
      const only = range.ids ? [...new Set(range.ids.filter((x) => typeof x === 'string' && x))] : null
      if (only && !only.length) return []
      bf?.kick()
      const q = typeof query === 'string' ? await embedQuery(embedder, query, queryTimeoutMs) : query
      if (!q?.length) return []
      const from = dateOnly(range.from)
      const to = dateOnly(range.to)
      type Row = { id: string; content: string; timestamp?: string; source?: string | null; importance?: number; metadata_json?: string | null; embedding_json: string }
      const rows: Row[] = []
      try {
        const chunks = only ? Array.from({ length: Math.ceil(only.length / IN_CHUNK) }, (_, i) => only.slice(i * IN_CHUNK, (i + 1) * IN_CHUNK)) : [null]
        for (const ids of chunks) {
          rows.push(...((raw.conn?.prepare(`
            SELECT wm.id, wm.content, wm.timestamp, wm.source, wm.importance, wm.metadata_json, me.embedding_json
            FROM memory_embeddings me JOIN working_memory wm ON me.memory_id = wm.id
            WHERE me.model = ? AND wm.superseded_by IS NULL AND (wm.valid_until IS NULL OR wm.valid_until > ?)
              AND (? IS NULL OR wm.timestamp >= ?) AND (? IS NULL OR wm.timestamp <= ?)${ids ? ` AND me.memory_id IN (${ids.map(() => '?').join(',')})` : ''}`)
            .all(EMBED_MODEL_NAME, new Date().toISOString(), from, from ? `${from}T00:00:00` : null, to, to ? `${to}T23:59:59` : null, ...(ids ?? [])) ?? []) as Row[]))
        }
      } catch { return [] }
      const scored: Omit<VectorRecallRow, 'rank'>[] = []
      for (const { embedding_json, ...r } of rows) {
        let v: number[]
        try { v = JSON.parse(embedding_json) } catch { continue }
        const score = Array.isArray(v) ? cosine(q, v) : -Infinity
        if (Number.isFinite(score)) scored.push({ ...r, score })
      }
      scored.sort((a, b) => b.score - a.score || String(b.timestamp ?? '').localeCompare(String(a.timestamp ?? '')) || a.id.localeCompare(b.id))
      return scored.slice(0, topK).map((r, i) => ({ ...r, rank: i + 1 }))
    },
    recent(limit) {
      const n = Math.max(1, Math.min(100, Math.floor(limit) || 1))
      try {
        const rows = raw.conn?.prepare(`
          SELECT id, content, source, timestamp, importance, metadata_json FROM working_memory
          WHERE superseded_by IS NULL AND (valid_until IS NULL OR valid_until > ?)
          ORDER BY timestamp DESC LIMIT ?`).all(new Date().toISOString(), n) ?? []
        return rows as MemoryRecallRow[]
      } catch { return [] }
    },
    episodesBetween(since, until, limit) {
      const n = Math.max(1, Math.min(100, Math.floor(limit) || 1))
      if (!Number.isFinite(Date.parse(since)) || !Number.isFinite(Date.parse(until))) return []
      const lo = new Date(since).toISOString(), hi = new Date(until).toISOString()
      try {
        const rows = raw.conn?.prepare(`
          SELECT id, content, source, timestamp, importance, metadata_json FROM working_memory
          WHERE superseded_by IS NULL AND (valid_until IS NULL OR valid_until > ?) AND timestamp >= ? AND timestamp < ?
          ORDER BY importance DESC, timestamp DESC LIMIT ?`).all(new Date().toISOString(), lo, hi, n) ?? []
        return rows as MemoryRecallRow[]
      } catch { return [] }
    },
    episodesWithPaths(needles, limit) {
      const n = Math.max(1, Math.min(100, Math.floor(limit) || 1))
      // JSON 里一项是 "src/a.ts"：以 `<needle>"` 结尾、前面是 `"` 或 `/`。% _ \ 按字面（ESCAPE）
      const likes = [...new Set(needles.filter((x) => typeof x === 'string' && x && !/["\u0000]/.test(x)))].slice(0, 20)
        .flatMap((x) => { const e = x.replace(/[\\%_]/g, (c) => `\\${c}`); return [`%"${e}"%`, `%/${e}"%`] })
      if (!likes.length) return []
      try {
        const rows = raw.conn?.prepare(`
          SELECT id, content, source, timestamp, importance, metadata_json FROM working_memory
          WHERE superseded_by IS NULL AND (valid_until IS NULL OR valid_until > ?) AND metadata_json LIKE '%"paths"%'
            AND (${likes.map(() => `metadata_json LIKE ? ESCAPE '\\'`).join(' OR ')})
          ORDER BY timestamp DESC LIMIT ?`).all(new Date().toISOString(), ...likes, n) ?? []
        return rows as MemoryRecallRow[]
      } catch { return [] }
    },
    async whenVectorsIdle() {
      await bf?.idle()
      await (raw as { flushExtractions?(): Promise<void> }).flushExtractions?.()
      await bf?.idle()
    },
    close() { bf?.stop(); raw.close() }
  }
  bf?.kick()
  return { memory, ...(embedder ? {} : { degraded: 'fts-only' as const }) }
}

/** 后台补算：没有当前模型名向量的行（第一期写的库 / 写入时 embedder 还没就绪 / 模型名变了），一次一批（≤ 8 条）、批间歇一下。
 *  embedder 没就绪（embed 返回 null）就停下，BACKFILL_RETRY_MS 后或下一次召回 / 写入时再续（kick）。补算期间召回照常（只是那几行没向量）。
 *  算不出向量的行（返回条数对不上）本次运行里跳过，不死循环 */
function createBackfill(raw: RawMemory, embedder: Embedder): { kick(): void; dirty(): void; idle(): Promise<void>; stop(): void } {
  let running: Promise<void> | null = null
  let stopped = false
  /** 上一趟扫到「一行不缺」之后没再写过：召回时不必再扫库 */
  let clean = false
  let retry: ReturnType<typeof setTimeout> | null = null
  const skip = new Set<string>()
  const missing = (): { id: string; content: string }[] => {
    const rows = (raw.conn?.prepare(`
      SELECT id, COALESCE(embed_text, content) AS content FROM working_memory
      WHERE superseded_by IS NULL AND (valid_until IS NULL OR valid_until > ?)
        AND id NOT IN (SELECT memory_id FROM memory_embeddings WHERE model = ?)
      ORDER BY timestamp DESC LIMIT ?`).all(new Date().toISOString(), EMBED_MODEL_NAME, BACKFILL_BATCH + skip.size) ?? []) as { id: string; content: string }[]
    return rows.filter((r) => !skip.has(r.id) && typeof r.content === 'string' && r.content.trim()).slice(0, BACKFILL_BATCH)
  }
  const loop = async (): Promise<void> => {
    for (;;) {
      if (stopped) return
      let batch: { id: string; content: string }[]
      try { batch = missing() } catch { return } // 库关了 / 表还没有：这次不补
      if (!batch.length) { clean = true; return }
      const vectors = await embedder.embed(batch.map((r) => r.content), 'passage')
      if (stopped) return
      if (!vectors) {
        // 没就绪 / 超时：先停着，过一会儿或下一次召回再续
        if (!retry && embedder.state() !== 'absent' && embedder.state() !== 'failed') {
          retry = setTimeout(() => { retry = null; kick() }, BACKFILL_RETRY_MS)
          retry.unref?.()
        }
        return
      }
      if (vectors.length !== batch.length) { for (const r of batch) skip.add(r.id); continue }
      try {
        const ins = raw.conn!.prepare('INSERT OR REPLACE INTO memory_embeddings(memory_id, embedding_json, model) VALUES (?, ?, ?)')
        batch.forEach((r, i) => ins.run(r.id, JSON.stringify(Array.from(vectors[i])), EMBED_MODEL_NAME))
        raw.beam?.caches?.queryCache?.invalidate?.()
      } catch { return }
      await new Promise((r) => setTimeout(r, BACKFILL_GAP_MS))
    }
  }
  const kick = (): void => {
    if (stopped || running || clean || embedder.state() === 'absent' || embedder.state() === 'failed') return
    running = loop().catch((e) => { console.warn('[mnemopi] 向量补算出错：', e instanceof Error ? e.message : e) }).finally(() => { running = null })
  }
  return {
    kick,
    dirty: () => { clean = false },
    idle: async () => { while (running) await running },
    stop() { stopped = true; if (retry) clearTimeout(retry); retry = null }
  }
}
