import { ATTACH_LIMITS, composeAttachmentPayload, isSafeAttachKey, type AttachmentKind, type SentFile } from './attachments.ts'

export interface BotSendExtra {
  /** 正文 + 末尾的引用展开段（chips.ts 的 expandChips）；没有引用就不带 */
  body?: string
  /** 图片的绝对路径 */
  images?: string[]
  /** 图片以外的文件 */
  files?: SentFile[]
}

export const BOT_BODY_MAX = 262144
const KINDS: readonly AttachmentKind[] = ['image', 'pdf', 'text', 'office', 'archive', 'media', 'other']
const NAME_MAX = 255
const PATH_MAX = 4096

/** 这段对话的附件暂存目录名。渲染层放文件、主进程起会话（Claude 的 --add-dir、图片内联）必须是同一个，所以只在这里拼 */
export function botAttachKey(conversationId: string): string {
  const key = 'bot-' + conversationId
  return isSafeAttachKey(key) ? key : ''
}

// 引号和控制字符会把「"路径" 正文」的拼法拆坏（composeAttachmentPayload / splitAttachmentPayload）
const badPath = (p: unknown): boolean => typeof p !== 'string' || p.length > PATH_MAX || !/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(p) || /[\u0000-\u001f\u007f]/.test(p)

/** 渲染层给的，不可信。没带 = {}；形状不对 = null（整句拒掉，别悄悄丢附件再发） */
export function parseBotSendExtra(raw: unknown, text: string): BotSendExtra | null {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) return null
  const { body, images, files } = raw as Record<string, unknown>
  const out: BotSendExtra = {}
  if (body !== undefined) {
    // 展开只许在原话后面接东西：账上记的和模型看到的不能是两句话
    if (typeof body !== 'string' || body.length > BOT_BODY_MAX || !body.startsWith(text)) return null
    if (body !== text) out.body = body
  }
  if (images !== undefined) {
    if (!Array.isArray(images) || images.some(badPath)) return null
    if (images.length) out.images = [...images] as string[]
  }
  if (files !== undefined) {
    if (!Array.isArray(files)) return null
    const rows: SentFile[] = []
    for (const f of files) {
      if (!f || typeof f !== 'object') return null
      const { name, path, size, kind, srcPath, staged } = f as Record<string, unknown>
      if (typeof name !== 'string' || !name || name.length > NAME_MAX || badPath(path) || typeof size !== 'number' || !Number.isFinite(size) || size < 0 || !KINDS.includes(kind as AttachmentKind)) return null
      if (srcPath !== undefined && badPath(srcPath)) return null
      rows.push({ name, path: path as string, size, kind: kind as AttachmentKind, ...(srcPath ? { srcPath: srcPath as string } : {}), ...(staged === true ? { staged: true } : {}) })
    }
    if (rows.length) out.files = rows
  }
  if ((out.images?.length ?? 0) + (out.files?.length ?? 0) > ATTACH_LIMITS.maxFiles) return null
  return out
}

/** 写给模型的那份：路径在前、话在后（和普通对话同一个拼法） */
export function botPayload(words: string, x: BotSendExtra): string {
  return composeAttachmentPayload(words, [...(x.images ?? []).map((path) => ({ path })), ...(x.files ?? [])])
}

/** 气泡里显示的那份 */
export const botShown = (text: string, x: BotSendExtra): { text: string; images: string[]; files: SentFile[] } => ({ text: x.body ?? text, images: x.images ?? [], files: x.files ?? [] })
