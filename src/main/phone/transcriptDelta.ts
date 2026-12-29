import { splitsPair } from '../../shared/textCut.ts'

/** 这 40 条（data）的指纹：条数 + FNV-1a 32 位。按 UTF-16 码元算（同 JS 字符串） */
export function revOf(data: readonly unknown[]): string {
  const s = JSON.stringify(data)
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return data.length.toString(36) + '-' + h.toString(36)
}

/** 半句尾巴最多比对多少个字（UTF-16 码元）。手机只需带最后这么多 */
export const PTAIL_MAX = 32

export interface FullTranscript {
  data: unknown[]
  partial: string
  [k: string]: unknown
}

/** 按手机带来的 rev / plen / ptail 把完整回包缩成增量。不改入参 */
export function deltaBody(full: FullTranscript, args: { rev?: unknown; plen?: unknown; ptail?: unknown }): Record<string, unknown> {
  const rev = revOf(full.data)
  if (typeof args.rev !== 'string' || args.rev !== rev) return { ...full, rev }
  const { data: _data, partial, ...rest } = full
  const out: Record<string, unknown> = { ...rest, rev, same: true }
  const plen = args.plen, ptail = args.ptail
  const ok = typeof plen === 'number' && Number.isInteger(plen) && plen >= 0 && plen <= partial.length &&
    typeof ptail === 'string' && ptail.length <= PTAIL_MAX && ptail.length <= plen &&
    // 长度正好落在一对代理项中间：新增那截会以半个表情开头，iOS 整份回包都解不开（终审 F4）→ 发整句
    !splitsPair(partial, plen) &&
    partial.slice(plen - ptail.length, plen) === ptail
  if (ok) out.partialAppend = partial.slice(plen as number)
  else out.partial = partial
  return out
}
