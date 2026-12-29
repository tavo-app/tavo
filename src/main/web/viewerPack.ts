// 查看器包（`viewer-<id>-<version>.pack`）的格式——**唯一一份**（文件预览适配器 Task 2，裁定 P18）。
// 写包端（scripts/build-viewer-deps.mjs，经 scripts/lib/viewerPack.mjs 转发）、读包端（主进程 easview 的 lib 路由，Task 4）、
// 测试都从这里引，别在别处再写一份魔数 / 头布局 / 名字规则（两份必然漂移）。零 electron，好让 node 脚本直接 import。
//
// 布局：'EVP1'（4 字节）+ 头长（uint32 LE）+ UTF-8 JSON 头 `{"v":1,"files":{"<名>":[offset,length]}}` + 数据区。
//   - 头里的 offset 相对**数据区开头**；条目按名字（UTF-16 码元序）排序，数据区按同一顺序首尾相接。
//   - 读端（readPackIndex / openPack）把 offset 换算成相对**整份文件开头**。
//   - 名字是普通的相对 POSIX 路径（PACK_NAME_RE：不许 `..` / `.` 段、开头的点、反斜杠、空段、`?`），不许重复。
// 同一组条目无论传入顺序如何，写出来逐字节相同（可复现构建靠这一点）。
import fs from 'node:fs'

export const PACK_MAGIC = 'EVP1'
export const PACK_NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]*(\/[A-Za-z0-9_][A-Za-z0-9_.-]*)*$/
/** 魔数 4 字节 + 头长 uint32 LE 4 字节。 */
export const PACK_PREFIX_BYTES = 8
/** 头（JSON 目录）的长度上限。实际几 KB；防坏文件让读端一次分配几个 G。 */
export const PACK_HEADER_MAX = 1 << 20
export const PACK_FORMAT_VERSION = 1

/** offset 相对整份文件开头。 */
export type PackEntry = { offset: number; length: number }
export type PackHandle = { names(): string[]; read(name: string): Promise<Buffer | null> }

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export function assertPackName(name: unknown): asserts name is string {
  if (typeof name !== 'string' || !PACK_NAME_RE.test(name)) throw new Error(`包内条目名不合法：${JSON.stringify(name)}`)
}

export function writePack(entries: { name: string; bytes: Uint8Array }[]): Buffer {
  const seen = new Set<string>()
  for (const e of entries) {
    assertPackName(e.name)
    if (!(e.bytes instanceof Uint8Array)) throw new Error(`包内条目 ${e.name} 的内容不是字节`)
    if (seen.has(e.name)) throw new Error(`包内条目重复：${e.name}`)
    seen.add(e.name)
  }
  const sorted = [...entries].sort((a, b) => byName(a.name, b.name))
  // 目录手写而不用 JSON.stringify(对象)：纯数字的名字会被对象键序挪到最前，「按名字排序」就不成立了
  let offset = 0
  const parts: string[] = []
  for (const e of sorted) {
    parts.push(`${JSON.stringify(e.name)}:[${offset},${e.bytes.length}]`)
    offset += e.bytes.length
  }
  const header = Buffer.from(`{"v":${PACK_FORMAT_VERSION},"files":{${parts.join(',')}}}`, 'utf8')
  const prefix = Buffer.alloc(PACK_PREFIX_BYTES)
  prefix.write(PACK_MAGIC, 0, 'latin1')
  prefix.writeUInt32LE(header.length, 4)
  return Buffer.concat([prefix, header, ...sorted.map((e) => e.bytes)])
}

/** 校验前 8 字节，回头长。fileSize 是整份文件的字节数。 */
function headerLengthOf(prefix: Buffer, fileSize: number): number {
  if (prefix.length < PACK_PREFIX_BYTES || prefix.subarray(0, 4).toString('latin1') !== PACK_MAGIC)
    throw new Error('不是查看器包（magic 不对或文件太短）')
  const len = prefix.readUInt32LE(4)
  if (len === 0 || len > PACK_HEADER_MAX || PACK_PREFIX_BYTES + len > fileSize)
    throw new Error(`包头长度 ${len} 超出范围（文件 ${fileSize} 字节，头上限 ${PACK_HEADER_MAX}）`)
  return len
}

const isPlainObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const isCount = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0

/** 解析 JSON 头，回按名字排好序、offset 已换算成相对整份文件的目录。 */
function directoryOf(header: Buffer, fileSize: number): Map<string, PackEntry> {
  let doc: unknown
  try {
    doc = JSON.parse(header.toString('utf8'))
  } catch {
    throw new Error('包头不是合法 JSON')
  }
  if (!isPlainObject(doc) || doc.v !== PACK_FORMAT_VERSION || !isPlainObject(doc.files)) throw new Error('包头不是 v1 目录')
  const dataStart = PACK_PREFIX_BYTES + header.length
  const out: [string, PackEntry][] = []
  for (const [name, v] of Object.entries(doc.files)) {
    assertPackName(name)
    if (!Array.isArray(v) || v.length !== 2 || !isCount(v[0]) || !isCount(v[1])) throw new Error(`条目 ${name} 的位置不是 [offset, length]`)
    const offset = dataStart + v[0]
    if (offset + v[1] > fileSize) throw new Error(`条目 ${name} 越过数据区`)
    out.push([name, { offset, length: v[1] }])
  }
  out.sort((a, b) => byName(a[0], b[0]))
  // JSON.parse 遇到重复的键只留最后一个、不报错：按写包端唯一的写法（writePack）重拼一遍，与原文不同就拒——
  // 名字重复、没按名字排序、多余空白或字段都算。包本来有 SHA 钉着，这是第二道：同一个名字两份内容，读端不挑。
  const canon = `{"v":${PACK_FORMAT_VERSION},"files":{${out.map(([n, e]) => `${JSON.stringify(n)}:[${e.offset - dataStart},${e.length}]`).join(',')}}}`
  if (canon !== header.toString('utf8')) throw new Error('包头不是规范目录（条目名重复、没按名字排序或带了多余内容）')
  return new Map(out)
}

export function readPackIndex(buf: Buffer): Map<string, PackEntry> {
  const len = headerLengthOf(buf.subarray(0, PACK_PREFIX_BYTES), buf.length)
  return directoryOf(buf.subarray(PACK_PREFIX_BYTES, PACK_PREFIX_BYTES + len), buf.length)
}

export function packSlice(buf: Buffer, idx: Map<string, PackEntry>, name: string): Buffer | null {
  const e = idx.get(name)
  return e ? buf.subarray(e.offset, e.offset + e.length) : null
}

// ── 读整份文件之外的读法：只读头建目录（按 路径 + mtimeMs + size 缓存），read 只读那一段 ──

const cache = new Map<string, { mtimeMs: number; size: number; index: Map<string, PackEntry> }>()
let parses = 0
/** 测试用：到目前为止真正解析了几次目录（缓存命中不算）。 */
export const packIndexParses = (): number => parses

const isGone = (e: unknown): boolean => {
  const code = (e as NodeJS.ErrnoException | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/** 从 position 起读满 length 字节；文件变短读不满 → null。 */
async function readFully(fh: fs.promises.FileHandle, length: number, position: number): Promise<Buffer | null> {
  const out = Buffer.alloc(length)
  let got = 0
  while (got < length) {
    const { bytesRead } = await fh.read(out, got, length - got, position + got)
    if (bytesRead === 0) return null
    got += bytesRead
  }
  return out
}

async function indexFromFile(file: string, size: number): Promise<Map<string, PackEntry>> {
  const fh = await fs.promises.open(file, 'r')
  try {
    const prefix = (await readFully(fh, PACK_PREFIX_BYTES, 0)) ?? Buffer.alloc(0)
    const len = headerLengthOf(prefix, size)
    const header = await readFully(fh, len, PACK_PREFIX_BYTES)
    if (!header) throw new Error('包头读不全')
    return directoryOf(header, size)
  } finally {
    await fh.close()
  }
}

/**
 * 打开一份包：文件不存在（或不是普通文件）→ null；格式不对 → 抛（调用方按 404 处理）。
 * 目录按 (路径, mtimeMs, size) 缓存；read 只读那一段，读之前核对文件还是解析时那份（不是 → null，不给错位的字节）。
 */
export async function openPack(file: string): Promise<PackHandle | null> {
  let st: fs.Stats
  try {
    st = await fs.promises.stat(file)
  } catch (e) {
    if (isGone(e)) return null
    throw e
  }
  if (!st.isFile()) return null
  let hit = cache.get(file)
  if (!hit || hit.mtimeMs !== st.mtimeMs || hit.size !== st.size) {
    cache.delete(file)
    const index = await indexFromFile(file, st.size)
    parses++
    hit = { mtimeMs: st.mtimeMs, size: st.size, index }
    cache.set(file, hit)
  }
  const { index, mtimeMs, size } = hit
  return {
    names: () => [...index.keys()],
    async read(name) {
      const e = index.get(name)
      if (!e) return null
      let fh: fs.promises.FileHandle
      try {
        fh = await fs.promises.open(file, 'r')
      } catch (err) {
        if (isGone(err)) return null
        throw err
      }
      try {
        const now = await fh.stat()
        if (now.size !== size || now.mtimeMs !== mtimeMs) return null
        return await readFully(fh, e.length, e.offset)
      } finally {
        await fh.close()
      }
    },
  }
}
