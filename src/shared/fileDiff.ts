// 工具卡片里「代码写入」的红绿 diff：把编辑类工具的入参（detail 的 JSON）转成行级 diff。
// 纯函数、零 import，单测钉住。**只读已有数据，不碰磁盘、不联网。**
//
// 三家 CLI 各自给什么（2026-10-12 核对）：
// - Claude Code：detail 是 tool_use 的 input——Edit {file_path, old_string, new_string}、
//   MultiEdit {file_path, edits[]}、Write {file_path, content}。
// - Codex（app-server）：detail 是 file_change item，changes[] 每项 {path, kind, diff}
//   （codex_app_server_protocol 的 FileUpdateChange，diff 是字符串；update 为 unified diff，add / delete 为整份内容）。
// - omp：ACP 的 rawInput。字段名没有真实夹具可对，这里只做**宽松识别**（path/file_path、
//   old_string/oldText、new_string/newText、content），认不出就不出 diff，卡片保持原样。
//
// 口径：认不出就返回空数组，绝不猜；一个文件的行数超过上限就截断并标出来（别把对话撑爆）。

export type DiffLineType = 'add' | 'del' | 'ctx'
export interface DiffLine { t: DiffLineType; text: string; /** 新文件里的行号（add / ctx 才有；Codex 的 unified diff 才带，Edit 片段不知道行号） */ no?: number }
export type FileOp = 'add' | 'update' | 'delete'
export interface FileChange {
  path: string
  op: FileOp
  added: number
  removed: number
  lines: DiffLine[]
  /** 因为太长被截掉的行数（0 = 没截） */
  hidden: number
  /** 整份重写已有文件：lines 是新内容，旧内容没有留下记录（shared/execChanges.ts 判） */
  whole?: boolean
}

/** 单个文件最多展示多少行 diff */
export const MAX_DIFF_LINES = 200
/** 片段对比的 LCS 规模上限（n×m）；超过就退化成「去掉公共头尾后整段删 / 整段加」，避免卡顿 */
const LCS_LIMIT = 4_000_000
const CONTEXT = 2

function splitLines(s: string): string[] {
  if (!s) return []
  const lines = s.replace(/\r\n/g, '\n').split('\n')
  if (lines.length && lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** 行级 diff（Edit 的 old/new 片段）。公共头尾去掉后做 LCS；只保留变动行及其上下各 CONTEXT 行 */
export function lineDiff(oldText: string, newText: string): DiffLine[] {
  const a = splitLines(oldText)
  const b = splitLines(newText)
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const am = a.slice(head, a.length - tail)
  const bm = b.slice(head, b.length - tail)
  if (!am.length && !bm.length) return [] // 两边一样：没有变化，也就没有上下文
  const mid: DiffLine[] = []
  if (am.length * bm.length > LCS_LIMIT) {
    for (const x of am) mid.push({ t: 'del', text: x })
    for (const x of bm) mid.push({ t: 'add', text: x })
  } else {
    // 标准 LCS 表（行数小：编辑片段）
    const n = am.length, m = bm.length
    const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = am[i] === bm[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    let i = 0, j = 0
    while (i < n && j < m) {
      if (am[i] === bm[j]) { mid.push({ t: 'ctx', text: am[i] }); i++; j++ }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { mid.push({ t: 'del', text: am[i] }); i++ }
      else { mid.push({ t: 'add', text: bm[j] }); j++ }
    }
    while (i < n) mid.push({ t: 'del', text: am[i++] })
    while (j < m) mid.push({ t: 'add', text: bm[j++] })
  }
  const pre = a.slice(Math.max(0, head - CONTEXT), head).map((text): DiffLine => ({ t: 'ctx', text }))
  const post = tail ? a.slice(a.length - tail, a.length - tail + CONTEXT).map((text): DiffLine => ({ t: 'ctx', text })) : []
  return [...pre, ...mid, ...post]
}

function build(path: string, op: FileOp, lines: DiffLine[]): FileChange {
  let added = 0, removed = 0
  for (const l of lines) { if (l.t === 'add') added++; else if (l.t === 'del') removed++ }
  const shown = lines.length > MAX_DIFF_LINES ? lines.slice(0, MAX_DIFF_LINES) : lines
  return { path, op, added, removed, lines: shown, hidden: lines.length - shown.length }
}

const whole = (text: string, t: 'add' | 'del'): DiffLine[] => splitLines(text).map((x, i): DiffLine => (t === 'add' ? { t, text: x, no: i + 1 } : { t, text: x }))

/** 解析 unified diff 文本（Codex 的 update）。头部 `---` / `+++` / `diff --git` 忽略；`@@ -a,b +c,d @@` 用来给新文件行号计数 */
export function parseUnifiedDiff(diff: string): DiffLine[] | null {
  if (!/^@@ /m.test(diff)) return null
  const out: DiffLine[] = []
  let newNo = 0
  let inHunk = false
  for (const raw of diff.replace(/\r\n/g, '\n').split('\n')) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw)
    if (h) { newNo = Number(h[1]); inHunk = true; continue }
    if (!inHunk) continue
    if (raw.startsWith('+')) out.push({ t: 'add', text: raw.slice(1), no: newNo++ })
    else if (raw.startsWith('-')) out.push({ t: 'del', text: raw.slice(1) })
    else if (raw.startsWith(' ')) out.push({ t: 'ctx', text: raw.slice(1), no: newNo++ })
    // `\ No newline at end of file` 等其余行忽略
  }
  return out
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const rec = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined)

function editsOf(r: Record<string, unknown>): { o: string; n: string }[] {
  const out: { o: string; n: string }[] = []
  const o = str(r.old_string) ?? str(r.oldText) ?? str(r.old_str) ?? str(r.oldString)
  const n = str(r.new_string) ?? str(r.newText) ?? str(r.new_str) ?? str(r.newString)
  if (o !== undefined && n !== undefined) out.push({ o, n })
  if (Array.isArray(r.edits)) for (const e of r.edits) { const er = rec(e); if (er) out.push(...editsOf({ ...er, edits: undefined })) }
  return out
}

/** 事后对比（终端命令前后的 git 快照）：由两份文本直接生成一个文件的 diff。before / after 为 null = 那一侧不存在（新增 / 删除）。 */
export function changeFromTexts(path: string, before: string | null, after: string | null): FileChange {
  if (before === null) return build(path, 'add', whole(after ?? '', 'add'))
  if (after === null) return build(path, 'delete', whole(before, 'del'))
  return build(path, 'update', lineDiff(before, after))
}

const isFileChange = (v: unknown): v is FileChange => {
  const r = rec(v)
  return !!r && typeof r.path === 'string' && typeof r.added === 'number' && typeof r.removed === 'number' && Array.isArray(r.lines)
}

/** detail（工具入参 JSON / Codex item JSON）→ 每个被改文件一份 diff。认不出返回 []。 */
export function fileChangesOf(detail: string): FileChange[] {
  if (!detail || detail.length > 4_000_000 || detail[0] !== '{') return []
  let j: unknown
  try { j = JSON.parse(detail) } catch { return [] }
  const r = rec(j)
  if (!r) return []

  // 事后对比：主进程已算好的 FileChange[]（shellDiff.ts），原样取用
  if (Array.isArray(r.fileChanges)) return r.fileChanges.filter(isFileChange)

  // Codex：{type:'file_change', changes:[{path, kind, diff}]}
  if (Array.isArray(r.changes)) {
    const out: FileChange[] = []
    for (const c of r.changes) {
      const cr = rec(c)
      const path = str(cr?.path)
      if (!cr || !path) continue
      const kind = str(cr.kind)
      const diff = str(cr.diff) ?? ''
      const op: FileOp = kind === 'add' ? 'add' : kind === 'delete' ? 'delete' : 'update'
      const parsed = parseUnifiedDiff(diff)
      out.push(build(path, op, parsed ?? (op === 'delete' ? whole(diff, 'del') : whole(diff, 'add'))))
    }
    return out
  }

  // Claude / omp：单文件入参
  const path = str(r.file_path) ?? str(r.path) ?? str(r.filePath) ?? str(r.notebook_path)
  if (!path) return []
  const edits = editsOf(r)
  if (edits.length) {
    const lines: DiffLine[] = []
    edits.forEach((e, i) => { if (i > 0) lines.push({ t: 'ctx', text: '⋯' }); lines.push(...lineDiff(e.o, e.n)) })
    return [build(path, 'update', lines)]
  }
  const content = str(r.content) ?? str(r.file_text) ?? str(r.text)
  if (content !== undefined) return [build(path, 'add', whole(content, 'add'))]
  return []
}

/** 多个文件的合计，卡片收起时显示 `+N −M` */
export function totalsOf(changes: readonly FileChange[]): { added: number; removed: number } {
  let added = 0, removed = 0
  for (const c of changes) { added += c.added; removed += c.removed }
  return { added, removed }
}
