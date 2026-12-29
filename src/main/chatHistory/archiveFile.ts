// 对话存档按「每一轮在文件里的位置」读写（2026-12-22）。零 electron，只管字节与位置，规则在 agentHistoryArchive.ts。
//
// 为什么：聊久了的档有 80 多 MB，98% 是旧轮次里工具的入参和输出。原来每次存盘都整份解析成对象、再整份转成文字，
// 两份常驻两三百 MB，转写时冲到近 1GB（存档线程和主进程是同一个进程，内存算在一起）。
// 现在只记每一轮从第几个字节到第几个字节：没变的按字节搬过去，变了的才重写；要看最后几轮就只留最后几轮。**文件格式一个字不变。**
import fs from 'node:fs'
import path from 'node:path'
import { dropTemporary } from './agentHistoryStorage.ts'

export interface Span { start: number; end: number }
export interface ScannedArchive {
  /** 是哪一版文件（stampOf） */
  stamp: string
  /** 除 turns 以外的全部字段 */
  head: Record<string, unknown>
  /** 档里有没有 turns 数组（没有的是坏档或别的东西） */
  hasTurns: boolean
}

const CHUNK = 1 << 20
const QUOTE = 0x22, BACKSLASH = 0x5c, OPEN = 0x7b, CLOSE = 0x7d, OPEN_LIST = 0x5b, CLOSE_LIST = 0x5d, COMMA = 0x2c, COLON = 0x3a

/** 每次写盘都是「新文件改名过来」，inode 必变，不只靠 mtime */
export const stampOf = (st: fs.Stats): string => st.ino + ':' + st.size + ':' + st.mtimeMs

/**
 * 从头到尾走一遍，每一轮单独解析、交给 `visit`，看完就放。读不了 / 不是合法的 JSON 对象 → 抛（与整份 JSON.parse 同样严格：
 * 坏档必须被认出来，不能当成好的拿去覆盖）。`chunk` 只给测试调小用。
 */
export function scanArchive(file: string, visit: (turn: unknown, at: Span) => void, chunk = CHUNK): ScannedArchive {
  const fd = fs.openSync(file, 'r')
  try {
    const stamp = stampOf(fs.fstatSync(fd))
    const buf = Buffer.allocUnsafe(chunk)
    const head: Buffer[] = []
    /** 跨块的那一轮，前面几块里的部分 */
    let piece: Buffer[] = []
    let depth = 0, inString = false, escaped = false
    let inTurns = false, hasTurns = false, count = 0, turnStart = 0
    // 只在最外层认 "turns" 这个键：text 是刚读完的字符串，紧跟冒号的才是键
    let text = '', isTurnsKey = false
    let base = 0

    const finish = (to: number, last: boolean): void => {
      const tail = buf.subarray(turnStart > base ? turnStart - base : 0, to)
      const raw = piece.length ? Buffer.concat([...piece, tail]).toString('utf8') : tail.toString('utf8')
      piece = []
      if (last && !count && !raw.trim()) return // 空数组
      visit(JSON.parse(raw), { start: turnStart, end: base + to })
      count++
    }

    for (let n = 0; (n = fs.readSync(fd, buf, 0, chunk, base)) > 0; base += n) {
      let from = 0, i = 0
      while (i < n) {
        if (inString) {
          const naming = !inTurns && depth === 1
          while (i < n) {
            const c = buf[i++]
            if (escaped) escaped = false
            else if (c === BACKSLASH) escaped = true
            else if (c === QUOTE) { inString = false; break }
            if (naming && text.length < 8) text += String.fromCharCode(c)
          }
          continue
        }
        const c = buf[i]
        if (c === QUOTE) { inString = true; text = ''; isTurnsKey = false; i++; continue }
        if (inTurns) {
          if (c === OPEN || c === OPEN_LIST) depth++
          else if (depth === 2 && (c === COMMA || c === CLOSE_LIST)) {
            finish(i, c === CLOSE_LIST)
            if (c === CLOSE_LIST) { inTurns = false; depth--; from = i }
            else turnStart = base + i + 1
          } else if (c === CLOSE || c === CLOSE_LIST) depth--
        } else if (c === COLON) isTurnsKey = depth === 1 && text === 'turns'
        else if (c === OPEN || c === OPEN_LIST) {
          depth++
          if (isTurnsKey && c === OPEN_LIST) {
            if (hasTurns) throw SyntaxError('turns 出现了两次')
            hasTurns = inTurns = true
            head.push(Buffer.from(buf.subarray(from, i + 1)))
            turnStart = base + i + 1
          }
          isTurnsKey = false
        } else if (c === CLOSE || c === CLOSE_LIST) { depth--; isTurnsKey = false }
        else if (c > 0x20) isTurnsKey = false
        i++
      }
      if (inTurns) piece.push(Buffer.from(buf.subarray(turnStart > base ? turnStart - base : 0, n)))
      else head.push(Buffer.from(buf.subarray(from, n)))
    }
    if (inTurns) throw SyntaxError('存档没写完')
    const value: unknown = JSON.parse(Buffer.concat(head).toString('utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw SyntaxError('存档不是对象')
    const rest = { ...(value as Record<string, unknown>) }
    if (hasTurns) delete rest.turns
    return { stamp, head: rest, hasTurns }
  } finally {
    fs.closeSync(fd)
  }
}

/** 旧档在这期间换了一版：手里的位置作废，调用方重来 */
export class ArchiveMoved extends Error {}

/** 没变的一轮（在旧档里的位置）或新内容的 JSON 原文。`edit`：搬之前要再过一遍，返回新的 JSON 原文 */
export type Piece = (Span & { edit?: (json: string) => string }) | { json: string }

/** 写出新的整份（落盘但不改名），返回每一轮在新文件里的位置。写到一半失败就把临时文件收走再抛 */
export function writeArchiveFile(temporary: string, head: Record<string, unknown>, pieces: readonly Piece[], old: { file: string; stamp: string } | null): { stamp: string; spans: Span[] } {
  fs.mkdirSync(path.dirname(temporary), { recursive: true })
  let to: number | undefined, from: number | undefined
  try {
    if (old && pieces.some((p) => 'start' in p)) {
      try { from = fs.openSync(old.file, 'r') } catch (e) { throw (e as NodeJS.ErrnoException).code === 'ENOENT' ? new ArchiveMoved() : e }
      if (stampOf(fs.fstatSync(from)) !== old.stamp) throw new ArchiveMoved()
    }
    to = fs.openSync(temporary, 'wx', 0o600)
    const out = to, src = from as number
    const buf = Buffer.allocUnsafe(CHUNK)
    let used = 0, at = 0
    const flush = (): void => { for (let done = 0; done < used;) done += fs.writeSync(out, buf, done, used - done); used = 0 }
    const put = (text: string): void => {
      const bytes = Buffer.from(text, 'utf8')
      at += bytes.length
      for (let i = 0; i < bytes.length;) {
        const n = bytes.copy(buf, used, i)
        used += n; i += n
        if (used === CHUNK) flush()
      }
    }
    const copy = (start: number, end: number): void => {
      at += end - start
      while (start < end) {
        const n = fs.readSync(src, buf, used, Math.min(CHUNK - used, end - start), start)
        if (!n) throw new ArchiveMoved()
        used += n; start += n
        if (used === CHUNK) flush()
      }
    }
    const read = (s: Span): string => {
      const bytes = Buffer.allocUnsafe(s.end - s.start)
      for (let done = 0; done < bytes.length;) { const n = fs.readSync(src, bytes, done, bytes.length - done, s.start + done); if (!n) throw new ArchiveMoved(); done += n }
      return bytes.toString('utf8')
    }
    const spans: Span[] = []
    const { turns: _turns, ...fields } = head // turns 必须排最后：下面靠它收尾
    const open = JSON.stringify({ ...fields, turns: [] })
    put(open.slice(0, -2))
    pieces.forEach((p, i) => {
      if (i) put(',')
      const start = at
      if ('json' in p) put(p.json)
      else if (p.edit) put(p.edit(read(p)))
      else copy(p.start, p.end)
      spans.push({ start, end: at })
    })
    put(']}')
    flush()
    fs.fsyncSync(out)
    const stamp = stampOf(fs.fstatSync(out))
    fs.closeSync(out)
    to = undefined
    return { stamp, spans }
  } catch (e) {
    if (to !== undefined) fs.closeSync(to)
    dropTemporary(temporary)
    throw e
  } finally {
    if (from !== undefined) fs.closeSync(from)
  }
}
