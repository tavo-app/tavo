// 随消息落盘的一条引用（2026-11-24）：正文里的原样写法 + 它是什么。不存内容。
// 图片 / 长文本 / 辞典不在这里——它们在消息末尾的展开段里有名字和内容（shared/refBlock.ts）。纯函数，零依赖。
export type SentRefKind = 'file' | 'folder' | 'skill' | 'plugin' | 'app' | 'browser' | 'image'
export interface SentRef {
  kind: SentRefKind
  id: string
  label: string
  raw: string
  /** 文件 / 文件夹 / 图片：发送时解析好的绝对路径（气泡点开、跨项目复制用） */
  path?: string
  pluginName?: string
}
export const SENT_REFS_MAX = 20
const KINDS: ReadonlySet<string> = new Set<SentRefKind>(['file', 'folder', 'skill', 'plugin', 'app', 'browser', 'image'])
export const isSentRefKind = (k: unknown): k is SentRefKind => typeof k === 'string' && KINDS.has(k)

/** 落盘 / 读盘的白名单：形状不对的丢（磁盘数据不可信） */
export function cleanSentRefs(raw: unknown): SentRef[] {
  if (!Array.isArray(raw)) return []
  const out: SentRef[] = []
  for (const r of raw.slice(0, SENT_REFS_MAX)) {
    if (!r || typeof r !== 'object') continue
    const { kind, id, label, raw: text, path, pluginName } = r as Record<string, unknown>
    if (!isSentRefKind(kind) || typeof id !== 'string' || typeof label !== 'string' || typeof text !== 'string' || !text || text.length > 4096) continue
    out.push({ kind, id, label, raw: text, ...(typeof path === 'string' ? { path } : {}), ...(typeof pluginName === 'string' ? { pluginName } : {}) })
  }
  return out
}
