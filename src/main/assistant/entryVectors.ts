// 记忆条目的向量侧表（统一记忆第二期）：`<store 根>/.vectors.json`，不进记忆的 git（store.ts 的 .gitignore）。
// 零 electron；embedder 由接线处给（scopes.ts ← service.ts 的 appEmbedder()），测试给假的。
//
// · 每条按 `sha256(title + '\n' + body)` 缓存：内容没变不重算；侧表的模型名和当前不同 → 整张作废重算。
// · 写入 / 改正文 / 恢复 → upsert（store.ts 的 onEntryChange 通知）；归档 / 彻底忘记 → remove。
// · 旧条目（第一期写的、没向量）由 sync(全部条目) 在后台补：一批 ≤ 8 条、批间歇一下；embedder 没就绪就停着，下次 sync 再续。
// · 侧表读不出 / 结构不对 → 当空表，之后按条目重建；任何一步出错都不抛给调用方（向量只是召回的一路，坏了退回关键词）。
// · 前缀（`passage: ` / `query: `）只在 embedder 的 worker 里加，这里送原文。
// · e5 的余弦分数挤在一起（相关 ≈0.87、无关 ≈0.81）：search 只给相对排序，不设绝对阈值，由融合（RRF）按名次用。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { embedQuery, type Embedder } from '../memoryEmbed/embedder.ts'

export const ENTRY_VECTORS_FILE = '.vectors.json'
/** 与召回库同一个模型名（mnemopi/runtime.ts 的 EMBED_MODEL_NAME）；改模型时两处一起改 */
export const ENTRY_VECTORS_MODEL = 'multilingual-e5-small-int8'
export const DEFAULT_ENTRY_QUERY_TIMEOUT_MS = 300
const BATCH = 8
const GAP_MS = 25

export interface VectorEntry { slug: string; title: string; body: string }
export interface EntryVectors {
  upsert(entry: VectorEntry): Promise<void>
  remove(slug: string): Promise<void>
  /** 按语义找最近的条目（相对排序，分数只用来排名次）。query 可以是这一轮已经算好的查询向量（embedQuery，一轮只算一次）。
   *  embedder 没就绪 / 超时 → 空。only：只给这几条打分（每轮注入时向量路只确认别的路找到的，见 turnMemory.ts）；给了空数组 → 空 */
  search(query: string | Float32Array, k: number, only?: readonly string[]): Promise<{ slug: string; score: number }[]>
  /** 侧表要不要再对一遍全部条目：还没完整 sync 过，或之后有条 upsert 没算成。embedder 没随包 / 已失败 → false（对了也白对） */
  needsSync(): boolean
  /** 以这份完整条目列表为准：多出来的去掉、缺的 / 变了的后台补算。全补齐了 → true；embedder 没就绪先停着 → false（调用方下次再 sync） */
  sync(entries: readonly VectorEntry[]): Promise<boolean>
}

type Item = { hash: string; v: Float32Array }
type FileShape = { version: 1; model: string; items: Record<string, { hash: string; v: string }> }

export const entryHash = (title: string, body: string): string => createHash('sha256').update(`${title}\n${body}`).digest('hex')
const textOf = (e: VectorEntry): string => `${e.title}\n${e.body}`

const encode = (v: Float32Array): string => Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64')
function decode(s: unknown): Float32Array | null {
  if (typeof s !== 'string' || !s) return null
  const b = Buffer.from(s, 'base64')
  if (!b.length || b.length % 4) return null
  const out = new Float32Array(b.length / 4)
  new Uint8Array(out.buffer).set(b)
  return out
}

function load(file: string): Map<string, Item> {
  const map = new Map<string, Item>()
  let raw: FileShape
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return map }
  if (!raw || raw.version !== 1 || raw.model !== ENTRY_VECTORS_MODEL || !raw.items || typeof raw.items !== 'object') return map
  let dims = -1
  for (const [slug, it] of Object.entries(raw.items)) {
    const v = decode(it?.v)
    if (!v || typeof it.hash !== 'string' || (dims >= 0 && v.length !== dims)) return new Map() // 结构不对：整张当坏表重建
    dims = v.length
    map.set(slug, { hash: it.hash, v })
  }
  return map
}

const NOOP: EntryVectors = { upsert: async () => {}, remove: async () => {}, search: async () => [], sync: async () => true, needsSync: () => false }

export function createEntryVectors(opts: { root: string; embedder: Embedder | null; queryTimeoutMs?: number }): EntryVectors {
  const { embedder } = opts
  if (!embedder) return NOOP
  const file = path.join(opts.root, ENTRY_VECTORS_FILE)
  const queryTimeoutMs = opts.queryTimeoutMs ?? DEFAULT_ENTRY_QUERY_TIMEOUT_MS
  const items = load(file)
  /** 上一趟完整 sync 之后有没有缺口（upsert 算不成） */
  let gap = true
  /** 模型还在加载时已经试过一趟 sync（没就绪的 embed 会顺手 warm）：加载完之前不再试——不然每轮 entryVectorsFor 都把全部条目列一遍 */
  let triedWhileLoading = false
  // 所有改侧表的动作排成一条：并发的 upsert / remove / sync 按先后落盘，不互相覆盖
  let chain: Promise<void> = Promise.resolve()
  const serial = (fn: () => Promise<void>): Promise<void> => {
    const next = chain.then(fn).catch((e) => { console.warn('[memory] 条目向量侧表出错（不影响关键词召回）：', e instanceof Error ? e.message : e) })
    chain = next
    return next
  }
  const save = (): void => {
    const out: FileShape = { version: 1, model: ENTRY_VECTORS_MODEL, items: {} }
    for (const [slug, it] of items) out.items[slug] = { hash: it.hash, v: encode(it.v) }
    fs.mkdirSync(path.dirname(file), { recursive: true })
    // 临时文件名也以 .vectors.json 开头：.gitignore 的 `.vectors.json*` 盖得住（记忆 git 是 add -A，崩在半路也不会把向量提交进历史）
    const tmp = `${file}.${process.pid}.tmp`
    try {
      fs.writeFileSync(tmp, JSON.stringify(out))
      fs.renameSync(tmp, file)
    } finally {
      try { fs.rmSync(tmp, { force: true }) } catch { /* 改名成功后本来就没了 */ }
    }
  }
  /** 算一批；算不出（没就绪 / 超时 / 条数不对）→ false，调用方停下 */
  const embedBatch = async (batch: readonly VectorEntry[]): Promise<boolean> => {
    const vs = await embedder.embed(batch.map(textOf), 'passage')
    if (!vs || vs.length !== batch.length) return false
    batch.forEach((e, i) => items.set(e.slug, { hash: entryHash(e.title, e.body), v: vs[i] }))
    return true
  }

  return {
    upsert: (e) => serial(async () => {
      if (items.get(e.slug)?.hash === entryHash(e.title, e.body)) return
      if (await embedBatch([e])) { save(); return }
      gap = true // 下次 entryVectorsFor 会再 sync 一趟补上
      if (items.delete(e.slug)) save() // 内容变了却算不出：旧向量不能留着冒充新内容，等 sync 补
    }),
    remove: (slug) => serial(async () => {
      if (items.delete(slug)) save()
    }),
    sync: async (entries) => {
      let complete = false
      await serial(async () => {
        const want = new Map(entries.map((e) => [e.slug, e]))
        let changed = false
        for (const slug of [...items.keys()]) if (!want.has(slug)) { items.delete(slug); changed = true }
        const todo = [...want.values()].filter((e) => items.get(e.slug)?.hash !== entryHash(e.title, e.body))
        for (let i = 0; i < todo.length; i += BATCH) {
          if (i) await new Promise((r) => setTimeout(r, GAP_MS))
          if (!(await embedBatch(todo.slice(i, i + BATCH)))) { if (embedder.state() === 'loading') triedWhileLoading = true; if (changed) save(); return }
          save()
          changed = false
        }
        if (changed) save()
        complete = true
        gap = false
        triedWhileLoading = false
      })
      return complete
    },
    needsSync: () => {
      const st = embedder.state()
      return gap && st !== 'absent' && st !== 'failed' && !(st === 'loading' && triedWhileLoading)
    },
    async search(query, k, only) {
      if (!items.size || k <= 0 || (only && !only.length)) return []
      const q = typeof query === 'string' ? await embedQuery(embedder, query, queryTimeoutMs) : query
      if (!q?.length) return []
      const out: { slug: string; score: number }[] = []
      const pool: Iterable<[string, Item]> = only ? [...new Set(only)].flatMap((slug): [string, Item][] => { const it = items.get(slug); return it ? [[slug, it]] : [] }) : items
      for (const [slug, it] of pool) {
        if (it.v.length !== q.length) continue
        let dot = 0, na = 0, nb = 0
        for (let i = 0; i < q.length; i++) { dot += q[i] * it.v[i]; na += q[i] * q[i]; nb += it.v[i] * it.v[i] }
        out.push({ slug, score: na && nb ? dot / Math.sqrt(na * nb) : 0 })
      }
      out.sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug))
      return out.slice(0, k)
    }
  }
}
