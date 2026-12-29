// 手机读文本文件的「分页」：按字节偏移读一段，永远不整份读进内存。
// 为什么：旧的 file 动作 readFileSync 整份文件再截 2MB —— 一个 1GB 的日志会先整份读进主进程；
// 而且 2MB 之后的内容手机永远看不到。分页让手机「点开 → 看第一页 → 往下滑再取下一页」，
// 闲着时没有任何文件内容在流动，点开才读。
//
// 纯模块（只用 node:fs），node --test 直接跑；路径边界（画板里真实存在的节点 + fsGuard）由调用方先判，这里不管。
import fs from 'node:fs'

const KB = 1024
const MB = 1024 * KB
/** 一页默认读多少字节。手机上是等宽 Text，一页太大滑起来会卡 */
export const PHONE_CHUNK_BYTES = 256 * KB
/** 一次请求最多读多少字节（客户端传更大的会被夹到这个值） */
export const PHONE_CHUNK_MAX = 1 * MB

export type ChunkResult =
  | {
      ok: true
      /** 这一页的文字（UTF-8，不会把一个汉字切成两半） */
      text: string
      /** 这一页实际从哪个字节开始（传进来的偏移落在一个字符中间时，会往后挪到下一个字符开头） */
      offset: number
      /** 下一页从哪开始；手机原样回传即可 */
      nextOffset: number
      /** 文件现在的总字节数（读的当下的值；别人在写的话页与页之间可能变） */
      size: number
      /** 这一页之后没有内容了 */
      eof: boolean
    }
  | { ok: false; reason: 'range' | 'binary' | 'not-file' | 'read-failed' }

/** UTF-8 续字节：10xxxxxx */
const isCont = (b: number): boolean => (b & 0xc0) === 0x80
/** maxLimit：这一次允许的单页上限。默认是分页的 1MB；旧 file 动作要读到 2MB 文本上限，自己传 */
export function readChunk(file: string, offset: unknown, limit?: unknown, maxLimit: number = PHONE_CHUNK_MAX): ChunkResult {
  const off = offset === undefined ? 0 : offset
  if (typeof off !== 'number' || !Number.isInteger(off) || off < 0) return { ok: false, reason: 'range' }
  const want = typeof limit === 'number' && Number.isInteger(limit) && limit > 0 ? Math.min(limit, maxLimit) : Math.min(PHONE_CHUNK_BYTES, maxLimit)

  let fd: number | null = null
  try {
    fd = fs.openSync(file, 'r')
    const st = fs.fstatSync(fd)
    if (!st.isFile()) return { ok: false, reason: 'not-file' }
    const size = st.size
    if (off > size) return { ok: false, reason: 'range' }
    if (off === size) return { ok: true, text: '', offset: off, nextOffset: off, size, eof: true }

    // 多读 8 字节：偏移落在字符中间时最多往后挪 3 字节，页尾判断「最后一个字符是否完整」要看页尾之后的字节
    const buf = Buffer.alloc(Math.min(want + 8, size - off))
    const n = fs.readSync(fd, buf, 0, buf.length, off)
    let start = 0
    // 偏移落在字符中间（手机没用我们给的 nextOffset 自己算的）：挪到下一个字符开头
    while (start < n && start < 3 && isCont(buf[start])) start++
    // 这一页的字节上限，不能超过实际读到的
    let end = Math.min(start + want, n)
    // 页尾落在字符中间（页尾之后那个字节是续字节）：退到该字符的起始字节，整个字符留给下一页。
    // 读到文件尾（end === n 且没有更多内容）不回退：末尾残字符当 �，回退会让最后一页永远翻不完。
    if (end < n) {
      while (end > start && isCont(buf[end])) end--
      // 页宽比一个字符还窄（或整页都是续字节的畸形数据）：退不回去了，改成「向前把这个字符整个吃下」，
      // 最多 4 字节。保证每页都有进展、且合法字符不被切开；畸形数据则每页前进 4 字节，不会卡死在原地
      if (end === start) {
        end = start + 1
        while (end < n && end - start < 4 && isCont(buf[end])) end++
      }
    }
    const slice = buf.subarray(start, end)
    // 二进制文件拒掉：文本里不会有 NUL。只看这一页，不扫整份
    if (slice.includes(0)) return { ok: false, reason: 'binary' }
    const consumedTo = off + end
    return { ok: true, text: slice.toString('utf8'), offset: off + start, nextOffset: consumedTo, size, eof: consumedTo >= size }
  } catch {
    return { ok: false, reason: 'read-failed' }
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd) } catch { /* 已关 */ }
    }
  }
}
