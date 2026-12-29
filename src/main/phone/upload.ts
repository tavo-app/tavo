// 手机上传附件的分块接收（2026-10-27，docs/superpowers/specs/2026-10-27-phone-attach-and-copy-design.md）。
// 手机服务单个请求体 ≤ 1MB，所以照片 / 文件按 PHONE_UPLOAD.chunkBytes 一块一块传：第一块开上传、之后按 offset 顺序续，
// 块直接追加进系统临时目录里的文件（不攒在内存）。收齐后交给暂存区（stage：同电脑拖文件进输入框那一套，按路径走，
// 凭证目录 / 私钥 / .env 一类名字 / 大小全过一遍），临时文件删掉。
// **临时目录不能放在应用数据目录下**：暂存区把整个应用数据目录当拒收区（app-data），放那儿会被全部拒掉。
// 手机是不可信客户端：上传按「对话的暂存 key」隔离（别的对话拿不到、续不了、删不掉这个 uploadId），名字先洗干净再落盘。
// 纯 node（fs / path / crypto），stage 由调用方注入，node --test 直接跑。
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { PHONE_UPLOAD, composeAttachmentPayload, sanitizeFileName, type Attachment, type AttachmentKind } from '../../shared/attachments.ts'
import type { StageResult } from '../../shared/attachmentsIpc.ts'

export interface UploadDeps {
  /** 放半截上传的目录（系统临时目录下的一个子目录） */
  tmpRoot: string
  /** 收齐的文件交给暂存区：key = 对话的暂存 key，file = 临时文件的绝对路径 */
  stage: (key: string, file: string) => Promise<StageResult>
  /** 这个对话暂存区里已有多少字节（attachments service.keyBytes）；有它就在第一块时卡 PHONE_UPLOAD.maxKeyBytes */
  keyBytes?: (key: string) => Promise<number>
  now?: () => number
  newId?: () => string
}
export interface UploadReply { code: number; body: unknown }

interface Pending { key: string; name: string; size: number; received: number; dir: string; file: string; at: number }

/** 手机看得到的附件形状：不给路径（路径只在电脑上用来拼发给 AI 的原文） */
export function phoneAttachment(a: Attachment): { id: string; name: string; size: number; kind: string; warn?: string } {
  return { id: a.id, name: a.name, size: a.size, kind: a.kind, ...(a.warn ? { warn: a.warn } : {}) }
}

/** 手机发一条带附件的消息：发给 AI 的原文用电脑同一个拼法（composeAttachmentPayload：路径加引号、斜杠命令留在最前，所见即所发）；
 *  显示信息带名字 / 种类 / 大小；**只有图片多带暂存路径**（2026-12-23：两端对话里都要看得见发的那张图；手机仍拿不到路径，只拿编号，见 userImages.ts），别的文件不带。
 *  `known`：这个会话里对方报的命令名（带空格 / 带斜杠的要靠它认）。图片也放进 files：queue.released 里的 images 是给电脑草稿缩略图用的，主进程这边没有缩略图 url */
export function phoneSendParts(text: string, atts: readonly { path: string; name: string; size: number; kind: AttachmentKind }[], known: readonly string[] = []): {
  payload: string
  display: { text: string; images: string[]; files: { name: string; kind: string; size: number; path?: string }[] }
} {
  return {
    payload: composeAttachmentPayload(text, atts, { known }),
    display: { text, images: [], files: atts.map((a) => ({ name: a.name, kind: a.kind, size: a.size, ...(a.kind === 'image' ? { path: a.path } : {}) })) }
  }
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0
const B64 = /^[A-Za-z0-9+/]*={0,2}$/

export function createUploads(d: UploadDeps): {
  chunk: (key: string, args: Record<string, unknown>) => Promise<UploadReply>
  drop: (key: string, uploadId: string) => boolean
  sweep: () => void
} {
  const now = d.now ?? Date.now
  const newId = d.newId ?? randomUUID
  const pending = new Map<string, Pending>()
  const remove = (id: string): void => {
    const p = pending.get(id)
    pending.delete(id)
    if (p) fs.rmSync(p.dir, { recursive: true, force: true })
  }
  const sweep = (): void => { for (const [id, p] of pending) if (now() - p.at > PHONE_UPLOAD.idleMs) remove(id) }

  async function chunk(key: string, args: Record<string, unknown>): Promise<UploadReply> {
    sweep()
    const { name, size, offset, data } = args
    if (typeof name !== 'string' || !name.trim() || name.length > 1000 || !isInt(size) || size < 1 || !isInt(offset) || typeof data !== 'string')
      return { code: 400, body: { error: 'bad-args' } }
    if (size > PHONE_UPLOAD.maxFileBytes) return { code: 413, body: { error: 'too-big', limit: PHONE_UPLOAD.maxFileBytes } }
    // base64 解出来的长度先按字符数估，超过一块的上限就不解（别让一个大请求先吃内存）
    if (data.length > Math.ceil(PHONE_UPLOAD.chunkBytes / 3) * 4 + 4) return { code: 413, body: { error: 'chunk-too-big' } }
    if (!data || data.length % 4 !== 0 || !B64.test(data)) return { code: 400, body: { error: 'bad-data' } }
    const bytes = Buffer.from(data, 'base64')
    if (!bytes.length || bytes.length > PHONE_UPLOAD.chunkBytes) return { code: 413, body: { error: 'chunk-too-big' } }
    if (offset + bytes.length > size) return { code: 400, body: { error: 'past-end' } }

    let id = typeof args.uploadId === 'string' ? args.uploadId : ''
    let p: Pending | undefined
    if (!id) {
      if (offset !== 0) return { code: 400, body: { error: 'bad-offset', received: 0 } }
      let mine = 0
      for (const x of pending.values()) if (x.key === key) mine++
      if (mine >= PHONE_UPLOAD.maxFiles) return { code: 429, body: { error: 'too-many' } }
      // 每对话暂存总量（第二轮审查 H2）：已传完的 + 这个，超了就不开（传完的不再算「在传」，没有这道能一直塞）
      if (d.keyBytes) {
        let used = 0
        for (const x of pending.values()) if (x.key === key) used += x.size
        used += await d.keyBytes(key)
        if (used + size > PHONE_UPLOAD.maxKeyBytes) return { code: 507, body: { error: 'no-space' } }
      }
      // 临时目录：已经存在的话要是自己建的真目录（不是符号链接、属主是自己）——别的用户 / 进程预先摆一个链接就能把上传引到别处
      fs.mkdirSync(d.tmpRoot, { recursive: true, mode: 0o700 })
      const rs = fs.lstatSync(d.tmpRoot)
      if (rs.isSymbolicLink() || !rs.isDirectory() || (typeof process.getuid === 'function' && rs.uid !== process.getuid())) return { code: 500, body: { error: 'tmp-unsafe' } }
      id = newId()
      const dir = fs.mkdtempSync(path.join(d.tmpRoot, 'u-'))
      fs.chmodSync(dir, 0o700)
      p = { key, name: sanitizeFileName(name), size, received: 0, dir, file: '', at: now() }
      p.file = path.join(dir, p.name || 'file')
      fs.writeFileSync(p.file, '', { flag: 'wx', mode: 0o600 })
      pending.set(id, p)
    } else {
      p = pending.get(id)
      // 不是这段对话开的上传，当它不存在（不说「是别人的」）
      if (!p || p.key !== key) return { code: 404, body: { error: 'upload-gone' } }
      if (p.size !== size) return { code: 400, body: { error: 'bad-args' } }
      if (offset !== p.received) return { code: 409, body: { error: 'bad-offset', received: p.received } }
    }
    fs.appendFileSync(p.file, bytes)
    p.received += bytes.length
    p.at = now()
    if (p.received < p.size) return { code: 200, body: { uploadId: id, received: p.received } }

    // 收齐：交给暂存区，临时文件不管成没成都删。
    // 注意（第二轮审查 M5）：最后一块的回包丢了（断网）时，电脑这边已经暂存好、上传也删了——客户端再发同一块会拿到 404。
    // 两端现在都不自动重试，手动重传是从头开一个新上传（原来那份暂存副本没人引用，30 天后清掉）。以后加自动重试的话要先想清楚这一点
    // ↓
    try {
      const r = await d.stage(key, p.file)
      if (!r.ok) return { code: 422, body: { error: 'refused', reason: r.code } }
      return { code: 200, body: { uploadId: id, received: p.received, attachment: phoneAttachment(r.attachment) } }
    } catch {
      return { code: 500, body: { error: 'stage-failed' } }
    } finally {
      remove(id)
    }
  }

  return {
    chunk,
    drop: (key, uploadId) => {
      const p = pending.get(uploadId)
      if (!p || p.key !== key) return false
      remove(uploadId)
      return true
    },
    sweep
  }
}
