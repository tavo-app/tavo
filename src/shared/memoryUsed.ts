// 这一轮注入了哪几条记忆（统一记忆第一期 Task 5）：宿主每轮把相关记忆拼进发给引擎的消息，同时把用了哪几条记在这一轮上，
// 界面据此能告诉用户「这次参考了这几条记忆」。via：置顶 / 按这句话匹配到的条目 / 召回库里的经历。
export type MemoryUsedVia = 'pinned' | 'match' | 'episode'
export interface EpisodeFacts { kind?: string; event?: string; role?: string; excerpt?: string; branch?: string }
/** 第二期四路召回里命中它的那几路（统一记忆第二期 Task 6）：关键词 / 语义向量 / 时间窗 / 文件路径。
 *  记**全部**命中的路（不是只记最强的一路），顺序固定为 keyword → vector → time → path。
 *  单独一个可选字段、不往 via 里加新值：via 仍只表示「哪一节」（置顶 / 相关条目 / 经历）——界面靠它决定按经历模板画、记账靠它跳过经历；
 *  第一期存的轮次没有 routes，照旧读得回；旧版本读到新存档只是忽略 routes（via 加新值的话旧版 sanitize 会把整条丢掉）。
 *  只有关键词一路命中时不写 routes（与第一期的结果逐字节一致） */
export type MemoryRoute = 'keyword' | 'vector' | 'time' | 'path'
export const MEMORY_ROUTES: readonly MemoryRoute[] = ['keyword', 'vector', 'time', 'path']
export type MemoryUsed = { slug: string; title: string; via: MemoryUsedVia; ep?: EpisodeFacts; routes?: MemoryRoute[] }
const EP_EVENTS = ['assign', 'deliver', 'accept', 'reject', 'user', 'doc', 'brief']
const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined)
/** metadata（或存档里读回来的 ep）→ 干净的 EpisodeFacts；一样都没有 → undefined（界面退回原文） */
export function episodeFactsOf(raw: unknown): EpisodeFacts | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const m = raw as Record<string, unknown>
  const out: EpisodeFacts = {}
  const kind = str(m.kind, 40), role = str(m.role, 60), excerpt = str(m.excerpt, 300), branch = str(m.branch, 120)
  if (kind) out.kind = kind
  if (typeof m.event === 'string' && EP_EVENTS.includes(m.event)) out.event = m.event
  if (role) out.role = role
  if (excerpt) out.excerpt = excerpt
  if (branch) out.branch = branch
  return out.event || out.excerpt ? out : undefined
}

const VIAS: readonly MemoryUsedVia[] = ['pinned', 'match', 'episode']
const MAX_USED = 16

/** 事件 / 存档里读回来的一份：形状不对的丢掉，最多留 16 条（一轮注入上限远小于此） */
export function sanitizeMemoryUsed(raw: unknown): MemoryUsed[] {
  if (!Array.isArray(raw)) return []
  const out: MemoryUsed[] = []
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue
    const r = x as Record<string, unknown>
    if (typeof r.slug !== 'string' || !r.slug || typeof r.title !== 'string' || !VIAS.includes(r.via as MemoryUsedVia)) continue
    const ep = r.via === 'episode' ? episodeFactsOf(r.ep) : undefined
    const routes = Array.isArray(r.routes) ? MEMORY_ROUTES.filter((x) => (r.routes as unknown[]).includes(x)) : []
    // 存档里的顺序按固定顺序重排（keyword → vector → time → path），未知值丢掉
    out.push({ slug: r.slug.slice(0, 120), title: r.title.slice(0, 120), via: r.via as MemoryUsedVia, ...(ep ? { ep } : {}), ...(routes.length ? { routes } : {}) })
    if (out.length >= MAX_USED) break
  }
  return out
}

/** 召回库里一条经历在「用到 N 条记忆」与记忆页「最近经历」里共用的 key：`episode:<metadata.memoryId 或行 id>`。
 *  两边（main/assistant/turnMemory.ts 写进 memoryUsed.slug、main/assistant/recall.ts episodeViews 给记忆页的 id）都走这里，点了才对得上 */
export function episodeSlug(memoryId: unknown, rowId: unknown): string {
  return `episode:${typeof memoryId === 'string' && memoryId ? memoryId : String(rowId)}`
}
export const isEpisodeSlug = (slug: string): boolean => slug.startsWith('episode:')
