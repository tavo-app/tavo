import { composeAttachmentPayload, toSentFile, type SentFile } from '../../../../shared/attachments.ts'
import type { AttachmentItem } from './useAttachments'

/** 空会话态的第一条消息：payload 是发给 CLI 的，text / images / files 是给界面（对话流气泡）用的，used 是这次真正带出去的条目。
 *  override 是程序性发送（空态卡片上的「接上上次的对话」那种），不带输入框里的附件；
 *  失败卡片的「重试」同样走 override，并用 extras 把上一次发出去的图片 / 文件带回来（只有元数据，不是 used——它们的暂存副本早已标记过「已发」） */
/** aiText：发给 AI 的原文与界面显示的不同时传（/协作 改写，团队面板 P1b）；payload 用它，text（显示）仍是 body */
export function startupAttachmentMessage(body: string, items: readonly AttachmentItem[], override?: string, extras?: { images: { path: string; url: string }[]; files: SentFile[] }, aiText?: string) {
  const text = override !== undefined ? override.trim() : body
  const used = override !== undefined ? [] : [...items]
  const images = override !== undefined ? (extras?.images ?? []) : used.filter((a) => a.kind === 'image').map((a) => ({ path: a.path, url: a.thumb ?? '' }))
  const files = override !== undefined ? (extras?.files ?? []) : used.filter((a) => a.kind !== 'image').map(toSentFile)
  return {
    payload: composeAttachmentPayload(override === undefined && aiText !== undefined ? aiText : text, override !== undefined ? [...images, ...files] : used),
    text,
    used,
    images,
    files
  }
}
