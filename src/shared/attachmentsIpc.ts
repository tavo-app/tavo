// src/shared/attachmentsIpc.ts
// attachments:* 这个 IPC 域的入参 / 返回类型。preload 与主进程共用同一份（和 StartOpts / ChatEvent 一样的理由）。
// 只有类型，零运行时代码。
import type { Attachment, AttachmentOrigin } from './attachments.ts'

export type StageErrorCode =
  | 'credential-dir' | 'credential-file' | 'private-key' | 'app-data'
  | 'bad-key' | 'bad-request' | 'not-found' | 'is-dir' | 'not-file' | 'too-big' | 'empty' | 'no-space' | 'io'

export type StageItem = { path: string } | { name: string; bytes: Uint8Array }

export interface StageRequest {
  /** 暂存 key：对话是画布节点 id（`nodeRef.split('|')[1] || leafId`），终端是 `term-<leafId>` */
  key: string
  /** 会话的真实 cwd（worktree 会话的 cwd 不是项目根）：在它里面的文件原地引用，不拷 */
  cwd: string
  origin: AttachmentOrigin
  items: StageItem[]
}

/** 粘贴带源数据：把别的对话里**已经登记过的**附件（暂存副本）或普通文件带进这个对话。path 是那条消息 / 草稿里的路径，srcPath 是当初的原路径 */
export interface AdoptItem { path: string; srcPath?: string }
export interface AdoptRequest { key: string; cwd: string; items: AdoptItem[] }

export type StageResult = { ok: true; attachment: Attachment } | { ok: false; code: StageErrorCode; name: string }
export interface StageResponse { results: StageResult[] }
