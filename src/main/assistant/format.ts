// 记忆条目的文件格式：一段 `---` 包起来的单行 key: value 头 + 正文。零依赖（不引 YAML 库）。
//
// 安全点：头里每个值都是单行，写入前把换行压成空格 —— 否则标题里塞一个 `\nstatus: superseded` 就能伪造头字段。
// 解析时头的结束线是**第一条**单独的 `---`；头里不可能出现这一行（值都已单行化），所以正文里再有 `---` 也不会被误判。

import { MEMORY_TYPES, isValidSlug, type MemoryEntry, type MemoryStatus, type MemoryType } from '../../shared/assistantMemory.ts'

const oneLine = (s: string): string => s.replace(/[\r\n]+/g, ' ').trim()

export function serializeEntry(e: MemoryEntry): string {
  const head = [
    `type: ${e.type}`,
    `scope: ${oneLine(e.scope)}`,
    `title: ${oneLine(e.title)}`,
    `source: ${oneLine(e.source)}`,
    `external: ${e.external ? 'true' : 'false'}`,
    `created: ${e.created}`,
    `modified: ${e.modified}`,
    `last_used: ${e.lastUsed ?? ''}`,
    `status: ${e.status}`,
    `superseded_by: ${e.supersededBy ?? ''}`,
    `pinned: ${e.pinned ? 'true' : 'false'}`,
    `reads: ${e.reads.join(',')}`,
    `origin: ${e.origin ? oneLine(e.origin) : ''}`,
    // 统一记忆第一期新加的两行只在有值时写：老条目的文件一个字节都不变。cites 用 JSON 数组（单行，路径里的逗号 / 空格不会拆错）
    ...(e.cites?.length ? [`cites: ${JSON.stringify(e.cites.map(oneLine))}`] : []),
    ...(e.stale ? ['stale: true'] : [])
  ]
  return `---\n${head.join('\n')}\n---\n${e.body}\n`
}

/** 头里的 cites：JSON 字符串数组；坏了 / 不是数组就当没有（别人手改坏的文件不能拖垮面板） */
function citesOf(raw: string | undefined): { cites?: string[] } {
  if (!raw) return {}
  try {
    const v = JSON.parse(raw) as unknown
    const list = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : []
    return list.length ? { cites: list.slice(0, 5) } : {}
  } catch { return {} }
}

const STATUSES: readonly MemoryStatus[] = ['active', 'superseded']

/** 解析失败（坏文件 / 不认识的类型或状态 / 非法 slug）一律返回 null，不抛错：读到别人手改坏的文件不能拖垮整个面板 */
export function parseEntry(slug: string, text: string): MemoryEntry | null {
  if (!isValidSlug(slug)) return null
  const lines = text.split('\n')
  if (lines[0] !== '---') return null
  const end = lines.indexOf('---', 1)
  if (end < 0) return null
  const kv = new Map<string, string>()
  for (const line of lines.slice(1, end)) {
    const i = line.indexOf(':')
    if (i <= 0) continue
    kv.set(line.slice(0, i).trim(), line.slice(i + 1).trim())
  }
  const type = kv.get('type') as MemoryType | undefined
  const status = kv.get('status') as MemoryStatus | undefined
  if (!type || !MEMORY_TYPES.includes(type)) return null
  if (!status || !STATUSES.includes(status)) return null
  let body = lines.slice(end + 1).join('\n')
  if (body.endsWith('\n')) body = body.slice(0, -1)
  const reads = (kv.get('reads') ?? '').split(',').map((s) => s.trim()).filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s))
  return {
    slug,
    type,
    scope: kv.get('scope') || 'global',
    title: kv.get('title') ?? '',
    body,
    source: kv.get('source') ?? '',
    external: kv.get('external') === 'true',
    created: kv.get('created') ?? '',
    modified: kv.get('modified') ?? '',
    lastUsed: kv.get('last_used') || null,
    status,
    supersededBy: kv.get('superseded_by') || null,
    pinned: kv.get('pinned') === 'true',
    reads,
    origin: kv.get('origin') || null,
    ...citesOf(kv.get('cites')),
    ...(kv.get('stale') === 'true' ? { stale: true as const } : {})
  }
}
