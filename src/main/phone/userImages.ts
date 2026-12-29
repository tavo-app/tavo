// 用户自己发的附图给手机看（2026-12-23）：以前手机只知道「这一轮有几张」。手机拿到的是由路径算出的 id，路径不出电脑；
// 取图时在这段对话的用户轮里按 id 找回登记过的那条路径，找不到就没有——手机拿不到这段对话之外的任何文件。
import { createHash } from 'node:crypto'
import type { SentFile } from '../../shared/attachments.ts'
import type { Turn } from '../../shared/chatReduce.ts'

export const USER_IMAGE_ID = /^[a-f0-9]{32}$/
/** 按路径算、不按轮次号：同一轮在存档里和在跑时编号会变（d… / l…），跟着变的话手机缓存的图全作废 */
export const userImageId = (path: string): string => createHash('sha256').update('user-image\0' + path).digest('hex').slice(0, 32)

const isImage = (f: SentFile): boolean => f?.kind === 'image'
/** 附件里哪几个是图（手机、灵动岛发的图记在 files 里）：次序同 files，不是图或没有路径的给空串 */
export const fileImageIds = (files: readonly SentFile[]): string[] => files.map((f) => (isImage(f) && f.path ? userImageId(f.path) : ''))

export function findUserImage(turns: readonly Turn[], id: string): string | undefined {
  if (!USER_IMAGE_ID.test(id)) return undefined
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]
    if (t?.role !== 'user') continue
    for (const f of [...(Array.isArray(t.images) ? t.images : []), ...(Array.isArray(t.files) ? t.files.filter(isImage) : [])])
      if (typeof f?.path === 'string' && f.path && userImageId(f.path) === id) return f.path
  }
  return undefined
}
