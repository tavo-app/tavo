// 手机看视频（HTTP Range 流式）的纯逻辑：Range 解析、MIME、走隧道时的体积策略。零 electron / 零网络，node --test 直接跑。
// 为什么不走现有的 file 动作：那条是把整份文件 base64 塞进一条 JSON，视频动辄几十 MB 到几 GB，主进程内存先爆，手机也要等整份下完才能播。
import fs from 'node:fs'
import path from 'node:path'

const VIDEO_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  ogv: 'video/ogg'
}
/** 只认视频扩展名，其余返回 null（调用方拒绝，不当成任意文件下载口） */
const AUDIO_MIME: Record<string, string> = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg' }
/** 视频或声音；其余 null */
export const mediaMimeOf = (file: string): string | null => videoMimeOf(file) ?? AUDIO_MIME[path.extname(file).slice(1).toLowerCase()] ?? null
export function videoMimeOf(file: string): string | null {
  return VIDEO_MIME[path.extname(file).slice(1).toLowerCase()] ?? null
}

export const isPdf = (file: string): boolean => path.extname(file).toLowerCase() === '.pdf'
/** 文件头是不是 PDF：规范允许前面有垃圾字节，阅读器都在前 1024 字节里找 */
export function looksPdf(file: string): boolean {
  let fd: number | undefined
  try {
    fd = fs.openSync(file, 'r')
    const b = Buffer.alloc(1024)
    return b.subarray(0, fs.readSync(fd, b, 0, 1024, 0)).includes('%PDF-')
  } catch { return false } finally { if (fd !== undefined) fs.closeSync(fd) }
}

export type RangeResult =
  | { kind: 'full' }
  | { kind: 'partial'; start: number; end: number }
  | { kind: 'invalid' }

/** 解析 `Range: bytes=...`。只支持单段（播放器拖进度、续传都是单段）；
 *  多段 / 不认识的单位按 RFC 9110 当没带（回整份 200），语法对但越界回 invalid（416）。
 *  end 取闭区间（含）。size = 文件总字节数 */
export function parseRange(header: string | undefined, size: number): RangeResult {
  if (header === undefined || header === '') return { kind: 'full' }
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m) return { kind: 'full' } // 多段（含逗号）/ 别的单位：忽略 Range
  const [, a, b] = m
  if (a === '' && b === '') return { kind: 'invalid' }
  if (size === 0) return { kind: 'invalid' }
  if (a === '') {
    // 后缀：最后 n 字节
    const n = Number(b)
    if (!Number.isSafeInteger(n) || n <= 0) return { kind: 'invalid' }
    return { kind: 'partial', start: Math.max(0, size - n), end: size - 1 }
  }
  const start = Number(a)
  if (!Number.isSafeInteger(start) || start >= size) return { kind: 'invalid' }
  if (b === '') return { kind: 'partial', start, end: size - 1 }
  const end = Number(b)
  if (!Number.isSafeInteger(end) || end < start) return { kind: 'invalid' }
  return { kind: 'partial', start, end: Math.min(end, size - 1) }
}

/** 走隧道时这个文件让不让播：超过上限直接拒（带上限，让手机能写具体原因）；局域网不限 */
export function tunnelVerdict(via: 'lan' | 'tunnel', size: number, limit: number): { ok: true } | { ok: false; limit: number; size: number } {
  if (via !== 'tunnel') return { ok: true }
  return size > limit ? { ok: false, limit, size } : { ok: true }
}
