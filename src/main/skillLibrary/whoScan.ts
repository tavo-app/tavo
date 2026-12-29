// 从本机对话记录里找「谁在什么时候用了哪个 skill」（2026-12-21）。**只在扫描线程里跑**（whoScanWorker.ts）：
// 全部记录可能有十几个 G，放主进程会整个卡住。零 electron，node 直接测。
//
// 快在两处：① 上次扫过之后没动过的文件整个跳过；② 近期还在写的文件从上次读到的位置接着读。
// 先在原始字节里找标记，命中的那一行才解析 JSON。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import type { SkillWhoChats } from '../../shared/skillUsage.ts'
import { historySummary } from '../../shared/historyCatalog.ts'
import { detectSkillUses } from './usage.ts'
import type { FileMark, WhoHit } from './whoIndex.ts'

export interface WhoSource { cli: string; dir: string }
export interface WhoScanInput { sources: WhoSource[]; since: number; files: Record<string, FileMark>; skillRoots: string[]; home: string }
export interface WhoScanResult { hits: WhoHit[]; files: Record<string, FileMark>; startedAt: number; failed: number }

const CHUNK = 4 * 1024 * 1024
/** 单行超过这个就不要了（真实的工具调用行远小于它），免得一行坏数据把内存撑爆 */
const MAX_LINE = 32 * 1024 * 1024
const HEAD_MAX = 1024 * 1024
/** mtime 与「扫描开始时刻」之间留一点余量：文件系统时间精度不一，宁可多看一眼 */
const SLACK = 2000

interface Head { sid: string; cwd: string; sub: boolean }
interface Call { id: string; name: string; detail: string }
/** 一家的记录长什么样。接新的 AI：在 FORMATS 加一条，再到 whoRuntime 的 sources() 写上目录 */
interface LogFormat {
  /** 先在原始字节里找它，命中的行才解析 */
  mark: Buffer
  /** 会话编号和目录写在文件开头的，从开头那几行里认；每行都自带的不写 */
  head?: (d: any) => Head | null
  /** 每行自带会话信息的，从这一行取 */
  line?: (d: any) => Head
  calls: (d: any) => Call[]
}
const text = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v ?? ''))
const contentCalls = (d: any, type: string, argKey: string): Call[] =>
  d?.message?.role === 'assistant' && Array.isArray(d.message.content)
    ? d.message.content.filter((c: any) => c?.type === type).map((c: any) => ({ id: String(c.id ?? ''), name: String(c.name ?? ''), detail: text(c[argKey]) }))
    : []

const FORMATS: Record<string, LogFormat> = {
  claude: {
    mark: Buffer.from('"name":"Skill"'),
    line: (d) => ({ sid: String(d.sessionId ?? ''), cwd: String(d.cwd ?? ''), sub: d.isSidechain === true }),
    calls: (d) => contentCalls(d, 'tool_use', 'input')
  },
  codex: {
    mark: Buffer.from('SKILL.md'),
    head: (d) => {
      if (d?.type !== 'session_meta' || typeof d.payload?.id !== 'string') return null
      const sub = d.payload.source?.subagent
      const parent = sub?.thread_spawn?.parent_thread_id
      // 子 agent 记在派它的那条对话名下：用户认得的是那条对话
      return { sid: typeof parent === 'string' ? parent : d.payload.id, cwd: String(d.payload.cwd ?? ''), sub: !!sub }
    },
    calls: (d) => {
      const p = d?.payload
      if (d?.type !== 'response_item' || !/^(function_call|custom_tool_call|local_shell_call)$/.test(p?.type)) return []
      return [{ id: String(p.call_id ?? p.id ?? ''), name: String(p.name ?? ''), detail: text(p.arguments ?? p.input ?? p.action) }]
    }
  },
  omp: {
    mark: Buffer.from('SKILL.md'),
    head: (d) => (d?.type === 'session' && typeof d.id === 'string' ? { sid: d.id, cwd: String(d.cwd ?? ''), sub: false } : null),
    calls: (d) => contentCalls(d, 'toolCall', 'arguments')
  }
}

/** 扫描进度的键：记录文件路径的哈希。路径里带项目目录名，不进盘 */
export const fileKey = (file: string): string => createHash('sha256').update(file).digest('hex').slice(0, 20)

function* jsonlFiles(dir: string, depth = 0): Generator<string> {
  let list: fs.Dirent[]
  try { list = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const e of list) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) { if (depth < 6) yield* jsonlFiles(p, depth + 1) } // 符号链接不跟：不会绕圈，也不会出了这棵树
    else if (e.isFile() && e.name.endsWith('.jsonl')) yield p
  }
}

/** 从 offset 起逐块读，把含标记的整行交给 onLine；回最后一个完整行的末尾（没写完的半行留给下次） */
export function readMarkedLines(file: string, offset: number, mark: Buffer, onLine: (line: string) => void): number {
  const fd = fs.openSync(file, 'r')
  try {
    let carry: Buffer[] = [], carried = 0, dropping = false
    let pos = offset, done = offset
    const buf = Buffer.allocUnsafe(CHUNK)
    const emit = (block: Buffer): void => {
      let from = 0
      for (;;) {
        const hit = block.indexOf(mark, from)
        if (hit < 0) return
        const start = block.lastIndexOf(10, hit) + 1
        const nl = block.indexOf(10, hit)
        const end = nl < 0 ? block.length : nl
        onLine(block.toString('utf8', start, end))
        from = end + 1
      }
    }
    for (;;) {
      const n = fs.readSync(fd, buf, 0, CHUNK, pos)
      if (n <= 0) break
      const chunk = buf.subarray(0, n)
      const last = chunk.lastIndexOf(10)
      if (last < 0) {
        if (!dropping && carried + n <= MAX_LINE) { carry.push(Buffer.from(chunk)); carried += n } else { dropping = true; carry = []; carried = 0 }
      } else {
        const first = chunk.indexOf(10)
        if (dropping) dropping = false
        else emit(Buffer.concat([...carry, chunk.subarray(0, first)]))
        emit(chunk.subarray(first + 1, last + 1))
        carry = last + 1 < n ? [Buffer.from(chunk.subarray(last + 1))] : []
        carried = n - last - 1
        done = pos + last + 1
      }
      pos += n
    }
    return done
  } finally { fs.closeSync(fd) }
}

function readHead(file: string, parse: (d: any) => Head | null): Head | null {
  const fd = fs.openSync(file, 'r')
  let start: string
  try {
    const buf = Buffer.allocUnsafe(HEAD_MAX)
    start = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, HEAD_MAX, 0))
  } finally { fs.closeSync(fd) }
  for (const line of start.split('\n').slice(0, 5)) {
    try { const h = parse(JSON.parse(line)); if (h) return h } catch { /* 不是这一行 */ }
  }
  return null
}

const EDIT_TOOLS = /^(apply_patch|edit|write|multi_?edit)$/i

export function scanWho(input: WhoScanInput, now = Date.now()): WhoScanResult {
  const out: WhoScanResult = { hits: [], files: Object.create(null), startedAt: now, failed: 0 }
  const seen = new Set<string>() // 同一次调用可能在续接出来的另一份记录里又抄一遍
  for (const src of input.sources) for (const file of jsonlFiles(src.dir)) {
    const fmt = FORMATS[src.cli]
    if (!fmt) break
    try {
      const st = fs.statSync(file)
      const key = fileKey(file)
      const mark = input.files[key]
      if (mark && mark.offset <= st.size) {
        if (mark.offset === st.size) { out.files[key] = mark; continue }
      } else if (st.mtimeMs < input.since - SLACK) continue
      // 没有进度的文件从头读，但上次扫描之前的已经算过了，只收之后的；有进度的接着读，读到的都是新的
      const resume = !!mark && mark.offset <= st.size
      const head = fmt.head ? readHead(file, fmt.head) : null
      if (fmt.head && !head) { out.files[key] = { offset: 0, mtime: st.mtimeMs }; continue }
      const offset = readMarkedLines(file, resume ? mark.offset : 0, fmt.mark, (line) => {
        let d: any
        try { d = JSON.parse(line) } catch { return }
        const at = Date.parse(d?.timestamp)
        if (!Number.isFinite(at) || (!resume && at <= input.since)) return
        const from = head ?? fmt.line!(d)
        for (const c of fmt.calls(d)) {
          const callKey = src.cli + c.id
          if (c.id && seen.has(callKey)) continue
          const uses = detectSkillUses({ cli: src.cli, label: c.name, detail: c.detail, kind: EDIT_TOOLS.test(c.name) ? 'edit' : undefined }, input.skillRoots, input.home)
          if (uses.length && c.id) seen.add(callKey)
          for (const u of uses) {
            out.hits.push({ name: u.name, approx: u.approx, at, cli: src.cli, sid: from.sid, cwd: from.cwd, ...(from.sub ? { sub: true as const } : {}) })
          }
        }
      })
      out.files[key] = { offset, mtime: st.mtimeMs }
    } catch { out.failed++ }
  }
  return out
}

/** 会话编号 → 对话的第一句话与存档名。读应用自己的对话存档，每次显示时现查 */
export function lookupChats(historyDir: string, sids: ReadonlySet<string>): SkillWhoChats {
  const out: SkillWhoChats = Object.create(null)
  if (!sids.size) return out
  let names: string[]
  try { names = fs.readdirSync(historyDir).filter((n) => n.endsWith('.json')) } catch { return out }
  for (const n of names) {
    try {
      const s = historySummary(n.slice(0, -5), JSON.parse(fs.readFileSync(path.join(historyDir, n), 'utf8')))
      if (s.resumeId && sids.has(s.resumeId)) out[s.resumeId] = { title: s.preview.split('\n')[0], key: s.leafId }
    } catch { /* 坏一份不挡别的 */ }
  }
  return out
}
