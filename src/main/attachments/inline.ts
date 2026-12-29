// src/main/attachments/inline.ts
// Claude 的 stdin 用户消息：content 可以是字符串，也可以是块数组（实测 4/14/15：base64 的 image 块、纯图片消息、图片＋文字都行）。
// P0 只把**本对话自己的暂存子目录 <root>/<key> 里**的图片展开成 image 块：
//  · 不是整个暂存根——team_send / 手机消息也会走 writeStdin，按暂存根展开就能让它们读到别的对话的副本；
//  · 校验的和读的是**同一条真实路径**：native realpath 取真实路径，只读这个，O_NOFOLLOW 打开、fstat 确认普通文件
//    （JS 版 realpath 会先按字面化简 `..` 再解链接，和内核对不上，`link/../x` 能骗过前缀比对）；
//  · 总量有上限（INLINE_LIMITS：≤5 张、合计 ≤8MB、单边 ≤8000 像素；每一轮还会带着历史里的图片块重发，请求体有上限）；
//    超限 / 头坏了 / 认不出的格式，退回路径，由 Claude 自己的 Read 工具去读（它会缩放）。
// **正文原样保留（路径还在）**：模型看得见图，同时知道文件在哪——「把这张截图存进 docs/img」这类要对文件动手的请求才做得了。
// 一个都没展开就原样返回字符串（常见路径的线格式与今天逐字相同）。
import fs from 'node:fs'
import {
  INLINE_IMAGE_MAX_BYTES,
  INLINE_LIMITS,
  imageSize,
  inlineImageType,
  splitAttachmentPayload,
  type InlineImageType
} from '../../shared/attachments.ts'
import { realInside } from './guard.ts'

export type UserBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: InlineImageType; data: string } }

/** 一段会话（主进程里的一个 live 记录）到目前为止已经内联过多少图片：Claude 每一轮都会带着历史里的图片块重发，
 *  请求体与 20 张门槛都按**整段会话累计**算（INLINE_LIMITS.sessionMax*）。传进来的对象会被**就地累加**；不传 = 不做会话级限制（单测用） */
export interface InlineSpent {
  images: number
  bytes: number
}

export function buildUserContent(message: string, keyDir: string | null, spent?: InlineSpent): string | UserBlock[] {
  if (!keyDir) return message
  const { command, paths } = splitAttachmentPayload(message)
  if (paths.length === 0) return message
  const images: UserBlock[] = []
  // 这一条消息能用的额度 = min(单条上限, 整段会话还剩多少)
  const maxImages = Math.min(INLINE_LIMITS.maxImages, spent ? INLINE_LIMITS.sessionMaxImages - spent.images : Infinity)
  let budget: number = Math.min(INLINE_LIMITS.maxTotalBytes, spent ? INLINE_LIMITS.sessionMaxBytes - spent.bytes : Infinity)
  let used = 0
  for (const p of paths) {
    if (images.length >= maxImages) break
    const got = tryImageBlock(p, keyDir, budget)
    if (!got) continue
    images.push(got.block)
    budget -= got.bytes
    used += got.bytes
  }
  if (images.length === 0) return message
  if (spent) {
    spent.images += images.length
    spent.bytes += used
  }
  const text: UserBlock = { type: 'text', text: message }
  // 斜杠命令要求整条消息以 `/` 开头：文字块放最前；否则图片在前，模型先看到图再读要求
  return command ? [text, ...images] : [...images, text]
}

/** 这样写给 Claude 的一句，它会不会当斜杠命令。照它自己的判断（2026-12-11 实测 2.1.337）：字符串看开头，一组块只看**最后一块** */
export function cliReadsAsSlash(content: string | readonly { type: string; text?: string }[]): boolean {
  const last = typeof content === 'string' ? { type: 'text', text: content } : content.at(-1)
  return last?.type === 'text' && !!last.text?.trim().startsWith('/')
}

function tryImageBlock(p: string, keyDir: string, budget: number): { block: UserBlock; bytes: number } | null {
  const real = realInside(keyDir, p)
  if (!real) return null
  let fd: number | null = null
  try {
    fd = fs.openSync(real, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0))
    const st = fs.fstatSync(fd)
    if (!st.isFile() || st.size === 0 || st.size > INLINE_IMAGE_MAX_BYTES || st.size > budget) return null
    const bytes = Buffer.alloc(st.size)
    if (fs.readSync(fd, bytes, 0, st.size, 0) !== st.size) return null
    const type = inlineImageType(real, bytes.subarray(0, 16))
    if (!type) return null
    const dim = imageSize(bytes)
    if (!dim || dim.w > INLINE_LIMITS.maxDimension || dim.h > INLINE_LIMITS.maxDimension) return null
    return { block: { type: 'image', source: { type: 'base64', media_type: type, data: bytes.toString('base64') } }, bytes: st.size }
  } catch {
    return null
  } finally {
    if (fd !== null) fs.closeSync(fd)
  }
}
