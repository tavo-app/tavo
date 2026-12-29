// 房主侧任务账本：<spaceId>.tasks.jsonl，紧挨房间文件。追加写、回放、坏行容忍。
// 每行 = 一次变更后的「整条任务快照」{ v:1, rev, task }；回放时同一任务 id 取最后一条（所以轮转崩在中间也不丢不重，D83）。
// 注意：roomStore.listRoomSpaceIds 只认 `<id>.json`，`.tasks.jsonl` / `.tasks.archive.jsonl` 不匹配、不会被当成房间。
// 契约：
// - 写失败必须**抛出**：调用方（roomHost）据此返回 store-error，且**不更新内存**（与卡片「只记日志」不同，任务是留痕，不能内存比盘面新）；
// - 读不出来返回 'unreadable'，调用方据此只读、绝不覆盖（D8）。
import fs from 'node:fs'
import path from 'node:path'

import { TASK_LIMITS, isTerminal, sanitizeTask, type Task } from '../../shared/roomTasks.ts'
import { SPACE_FILE_RE } from './roomStore.ts'

const need = (spaceId: string): void => {
  if (typeof spaceId !== 'string' || !SPACE_FILE_RE.test(spaceId)) throw new Error('bad-space-id')
}
export const tasksFileOf = (dir: string, spaceId: string): string => { need(spaceId); return path.join(dir, `${spaceId}.tasks.jsonl`) }
export const archiveFileOf = (dir: string, spaceId: string): string => { need(spaceId); return path.join(dir, `${spaceId}.tasks.archive.jsonl`) }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** 与 sanitizeTask 的 rev 上限一致（2^31）：超限当坏行，免得一行乱写的大 rev 把房间水位顶飞 */
const REV_MAX = 2 ** 31

export interface Replay { rev: number; tasks: Task[]; bad: number; good: number }

/** 回放一段账本文本：按行解析，坏行计数跳过；同 id 取最后一条（保持首次出现的顺序） */
export function replay(text: string): Replay {
  const byId = new Map<string, Task>()
  let rev = 0, bad = 0, good = 0
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line === '') continue
    let j: unknown
    try { j = JSON.parse(line) } catch { bad++; continue }
    if (!isObj(j) || j.v !== 1 || typeof j.rev !== 'number' || !Number.isSafeInteger(j.rev) || j.rev < 0 || j.rev > REV_MAX) { bad++; continue }
    if (j.task === undefined) { good++; rev = Math.max(rev, j.rev); continue } // 纯水位行
    const t = sanitizeTask(j.task)
    if (!t) { bad++; continue }
    good++
    rev = Math.max(rev, j.rev, t.rev)
    byId.set(t.id, t) // Map 保持首次插入顺序，覆盖不改顺序
  }
  return { rev, tasks: [...byId.values()], bad, good }
}

export function loadTasks(dir: string, spaceId: string): { rev: number; tasks: Task[]; bad: number } | null | 'unreadable' {
  const file = tasksFileOf(dir, spaceId)
  let text: string
  try { text = fs.readFileSync(file, 'utf8') } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'unreadable'
  }
  const r = replay(text)
  // 非空却一行好的都没有 = 整个文件是坏的，别把它当成空账本去覆盖
  // 例外：整个文件没有任何换行 = 第一次追加就崩在半行上（行是一次写入、以换行结尾的），当空账本，下次追加会先补换行
  if (text.trim() !== '' && r.good === 0) return text.includes('\n') ? 'unreadable' : { rev: 0, tasks: [], bad: r.bad }
  return { rev: r.rev, tasks: r.tasks, bad: r.bad }
}

const lineOf = (rev: number, t: Task): string => JSON.stringify({ v: 1, rev, task: t }) + '\n'

/** 上一次写到一半崩溃：文件不以换行结尾时，新行前面要先补一个，否则两行会粘在一起 */
function endsWithNewline(file: string): boolean {
  let fd: number | null = null
  try {
    fd = fs.openSync(file, 'r')
    const size = fs.fstatSync(fd).size
    if (size === 0) return true
    const b = Buffer.alloc(1)
    fs.readSync(fd, b, 0, 1, size - 1)
    return b[0] === 0x0a
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return true
    throw e
  } finally { if (fd !== null) fs.closeSync(fd) }
}

/** 追加一次变更涉及的所有任务（一次写）。失败抛出 */
export function appendTasks(dir: string, spaceId: string, rev: number, tasks: readonly Task[]): void {
  const file = tasksFileOf(dir, spaceId)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const prefix = endsWithNewline(file) ? '' : '\n'
  fs.appendFileSync(file, prefix + tasks.map((t) => lineOf(rev, t)).join(''), { mode: 0o600 })
}

// ── 轮转与归档（D83） ──
// 持久性取舍：不做 fsync——进程崩溃安全，断电不保证（任务账本可接受，换来每次提交不卡磁盘）。
// 顺序：① 先把要归档的任务追加进 archive；② 再把「水位行 + 剩余任务最新快照」写临时文件并 rename 换掉主文件。
// 崩在 ①② 之间：任务同时在主文件与 archive 里，回放 / 读取都按 id 去重，不丢不重。任何 fs 失败抛出，rename 之前主文件原样。

/** 轮转后仍超限（全是在途 / 未满 90 天）的文件：记下轮转后大小，文件没再长一截之前不重复整读。进程内记忆，重启后第一次会读一遍 */
const settled = new Map<string, number>()

/** 找一个不存在的 `<file>.bad-<now>[-n]`，绝不覆盖已有文件 */
function freeBadPath(file: string, now: number): string {
  const base = `${file}.bad-${now}`
  for (let n = 0; ; n++) {
    const p = n === 0 ? base : `${base}-${n}`
    if (!fs.existsSync(p)) return p
  }
}

/** 独占创建式复制：已存在就换序号重试 */
function copyAside(file: string, now: number): void {
  const base = `${file}.bad-${now}`
  for (let n = 0; ; n++) {
    try { fs.copyFileSync(file, n === 0 ? base : `${base}-${n}`, fs.constants.COPYFILE_EXCL); return } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
  }
}

/** 读 archive 全部任务（同 id 取最后一条；不存在 → []；坏行跳过） */
export function readArchive(dir: string, spaceId: string): Task[] {
  return readArchiveWithBad(dir, spaceId).tasks
}

/** 同 readArchive，另把坏行数透出（导出要告诉用户有几条没读出来） */
export function readArchiveWithBad(dir: string, spaceId: string): { tasks: Task[]; bad: number } {
  let text: string
  try { text = fs.readFileSync(archiveFileOf(dir, spaceId), 'utf8') } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { tasks: [], bad: 0 }
    throw e
  }
  const r = replay(text)
  return { tasks: r.tasks, bad: r.bad }
}

export function compactTasks(
  dir: string, spaceId: string, now: number, opts: { maxBytes?: number; afterMs?: number } = {}
): { rotated: false } | { rotated: true; archivedIds: string[]; tasks: Task[]; rev: number } | null | 'unreadable' {
  const maxBytes = opts.maxBytes ?? TASK_LIMITS.archiveBytes
  const afterMs = opts.afterMs ?? TASK_LIMITS.archiveAfterMs
  const file = tasksFileOf(dir, spaceId)
  let size: number
  try { size = fs.statSync(file).size } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'unreadable'
  }
  if (size <= maxBytes) return { rotated: false }
  const last = settled.get(file)
  if (last !== undefined && size < last + Math.max(1, Math.floor(maxBytes / 4))) return { rotated: false }
  const cur = loadTasks(dir, spaceId)
  if (cur === null || cur === 'unreadable') return cur
  // 重写会丢掉坏行（可能是新版本写的 v:2 行或可人工修复的截断行）：换主文件之前先原样留一份，绝不覆盖已有的 .bad-*
  if (cur.bad > 0) copyAside(file, now)

  const old = (t: Task): boolean => isTerminal(t.state) && t.endedAt !== undefined && now - t.endedAt > afterMs
  const toArchive = cur.tasks.filter(old)
  const keep = cur.tasks.filter((t) => !old(t))

  if (toArchive.length > 0) {
    const arch = archiveFileOf(dir, spaceId)
    const prefix = endsWithNewline(arch) ? '' : '\n'
    fs.appendFileSync(arch, prefix + toArchive.map((t) => lineOf(t.rev, t)).join(''), { mode: 0o600 })
  }
  const body = JSON.stringify({ v: 1, rev: cur.rev }) + '\n' + keep.map((t) => lineOf(t.rev, t)).join('')
  const tmp = `${file}.${process.pid}.tmp`
  try {
    fs.writeFileSync(tmp, body, { mode: 0o600 })
    fs.renameSync(tmp, file)
  } catch (e) {
    try { fs.unlinkSync(tmp) } catch { /* tmp 可能没建出来 */ }
    throw e
  }
  const after = Buffer.byteLength(body)
  if (after > maxBytes) settled.set(file, after); else settled.delete(file)
  return { rotated: true, archivedIds: toArchive.map((t) => t.id), tasks: keep, rev: cur.rev }
}

/** 读不出来的账本（及 archive）挪成 `….bad-<now>`（同名已存在则加 -1、-2… 序号，不覆盖）：不删，留着人工救。
 *  archive 无条件一起挪：主文件作废后重新开始，旧 archive 与新账本的 id 空间/水位对不上，留着会混淆 */
export function quarantineTasksFiles(dir: string, spaceId: string, now: number): void {
  for (const f of [tasksFileOf(dir, spaceId), archiveFileOf(dir, spaceId)]) {
    settled.delete(f)
    try { fs.renameSync(f, freeBadPath(f, now)) } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
  }
}

/** 房间被删除时账本一并删（任务账本唯一的删除时机）；不存在不报错 */
export function removeTasksFiles(dir: string, spaceId: string): void {
  for (const f of [tasksFileOf(dir, spaceId), archiveFileOf(dir, spaceId)]) {
    settled.delete(f)
    try { fs.unlinkSync(f) } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
  }
  // 轮转崩在临时文件上的遗留（只匹配本 space 的 `<space>.tasks.jsonl.<pid>.tmp`），以及本 space 被挪到一边的 `.bad-*` 副本（R5：房间删除时不留任务内容）
  const prefix = `${spaceId}.tasks.jsonl.`
  const archPrefix = `${spaceId}.tasks.archive.jsonl.bad-`
  let names: string[] = []
  try { names = fs.readdirSync(dir) } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
  for (const n of names) if ((n.startsWith(prefix) && (n.endsWith('.tmp') || n.startsWith(`${prefix}bad-`))) || n.startsWith(archPrefix)) {
    try { fs.unlinkSync(path.join(dir, n)) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
  }
}
