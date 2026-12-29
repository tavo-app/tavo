// src/renderer/src/features/agentChat/retry.ts —— 从 MessageList.tsx 搬出来的纯函数，加了 extras
import type { SentFile } from '../../../../shared/attachments.ts'
import type { SentRef } from '../../../../shared/sentRef.ts'
import type { Turn } from './reduce.ts'

export type RetryExtras = { images: { path: string; url: string }[]; files: SentFile[]; refs?: SentRef[] }

/** 失败那一轮之前最近的一条提问；找不到（比如那句话已被裁出内存）就不给「重试」。
 *  带着那条消息的图片和文件一起交出去——调用方用 composeAttachmentPayload 重新拼；只有附件没有正文也给重试 */
export function retryFor(turns: readonly Turn[], index: number, onRetry: (text: string, extras?: RetryExtras) => void): (() => void) | undefined {
  for (let j = index - 1; j >= 0; j--) {
    const t = turns[j]
    if (t.role !== 'user') continue
    const images = t.images ?? []
    const files = t.files ?? []
    if (!t.text.trim() && !images.length && !files.length) return undefined
    return () => onRetry(t.text, images.length || files.length || t.refs?.length ? { images, files, ...(t.refs?.length ? { refs: t.refs } : {}) } : undefined)
  }
  return undefined
}
