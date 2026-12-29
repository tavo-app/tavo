// 「这一轮的产出物」的纯逻辑（2026-10-22 从 renderer/features/agentChat/turnOutputs.ts 挪来：归约器 chatReduce.ts 要用 addOutput，
// 主进程按会话跑同一份归约器给手机看）。事件总线留在渲染层 turnOutputs.ts（那边转出这里的全部导出）。
// 只依赖 shared 里的纯函数，node --test 可直接跑。
import type { RulesSyncNote } from './rulesSync.ts'
import type { OutputKind, TurnOutput } from './turnOutput.ts'
import { IMAGE_EXTS, VIDEO_EXTS, AUDIO_EXTS, MODEL_3D_EXTS } from './mediaExts.ts'
import { isReplyTurn } from './replyTurns.ts'
import { execChanges } from './execChanges.ts'
import { commandOf, commandWrites } from './execAction.ts'
import type { FileChange } from './fileDiff.ts'

export type { OutputKind, TurnOutput }

export const OUTPUT_CAP = 30
/** 一轮里「新生成的文件」（Turn.created）的上限 */
export const CREATED_CAP = 200
const HTML_EXTS = new Set(['html', 'htm'])
const MD_EXTS = new Set(['md', 'markdown', 'mdx'])
const extOf = (p: string): string => (p.split(/[\\/]/).pop() ?? '').split('.').pop()?.toLowerCase() ?? ''

export function outputKindOf(path: string): OutputKind {
  const e = extOf(path)
  if (IMAGE_EXTS.has(e)) return 'image'
  if (VIDEO_EXTS.has(e)) return 'video'
  if (AUDIO_EXTS.has(e)) return 'audio'
  if (MODEL_3D_EXTS.has(e)) return 'model'
  if (HTML_EXTS.has(e)) return 'html'
  if (MD_EXTS.has(e)) return 'md'
  return 'file'
}
// 「能不能预览」不在这里判（2026-12-01 起只问 shared/filePreview.ts 的 previewOf）；这里只做产出物分类

export function makeOutput(path: string, ids: { frameId?: string; nodeId?: string }, now: number = Date.now()): TurnOutput {
  return { path, title: path.split(/[\\/]/).pop() ?? path, kind: outputKindOf(path), ...(ids.frameId ? { frameId: ids.frameId } : {}), ...(ids.nodeId ? { nodeId: ids.nodeId } : {}), at: now }
}

/** 「放进画板」的产物才进会话底部的文件入口：节点是这次新建的（reused=false）且拿到了节点 id。
 *  复用画板上已有的节点（用户自己开的、前几轮放过的）不算新增 → 返回 null。过程中返回的图片（工具结果、预览、截图）、
 *  助理保存的文件、团队交付路径都不走这里，它们留在消息流里。 */
export function makeCanvasOutput(path: string, ids: { frameId?: string; nodeId?: string; reused?: boolean }, now: number = Date.now()): TurnOutput | null {
  if (ids.reused || !ids.nodeId) return null
  return makeOutput(path, ids, now)
}

/** 同一个文件再次被放进来（AI 复用已有预览）只刷新节点与时间，不重复列；超上限丢最旧的 */
export function addOutput(list: readonly TurnOutput[] | undefined, o: TurnOutput, cap = OUTPUT_CAP): TurnOutput[] {
  const rest = (list ?? []).filter((x) => x.path !== o.path)
  return [...rest, o].slice(-cap)
}

/** 相对项目根的显示路径；不在项目里就给文件名 */
export function displayPath(abs: string, projectRoot?: string): string {
  if (projectRoot) {
    const root = projectRoot.replace(/[\\/]+$/, '')
    if (abs === root) return abs
    if (abs.startsWith(root + '/') || abs.startsWith(root + '\\')) return abs.slice(root.length + 1)
  }
  return abs.split(/[\\/]/).pop() ?? abs
}

/** 按种类统计，给图标 tooltip 用（"2 张图片 · 1 个网页"由界面拼词典） */
export function countByKind(list: readonly TurnOutput[]): Partial<Record<OutputKind, number>> {
  const out: Partial<Record<OutputKind, number>> = {}
  for (const o of list) out[o.kind] = (out[o.kind] ?? 0) + 1
  return out
}

export function outputsForRun(turns: readonly RunTurn[], index: number): TurnOutput[] | undefined {
  const start = runStart(turns, index)
  if (start < 0) return undefined
  const merged = mergeRun(turns, start, index, 'outputs')
  return merged.length ? merged : undefined
}
type RunTurn = { role: string; outputs?: readonly TurnOutput[]; modified?: readonly TurnOutput[]; created?: readonly TurnOutput[]; execs?: readonly object[]; compact?: unknown; team?: unknown; failure?: unknown }
/** 这一轮是一次回复的最后一轮 → 那次回复从哪一轮开始；不是 → -1。
 *  一次回复 = 连续几条**普通的**助手回答（replyTurns.ts）。压缩线 / 团队消息卡 / 失败卡的 role 也是 assistant，但界面不给它们画文件链接：
 *  只按 role 认的话，回复后面紧跟失败卡或团队卡时，链接挂到卡片身上、整行消失（2026-11-26 实测）。它们同时把前后隔成两次回复。 */
function runStart(turns: readonly RunTurn[], index: number): number {
  const t = turns[index], next = turns[index + 1]
  if (!t || !isReplyTurn(t) || (next && isReplyTurn(next))) return -1
  let start = index
  while (start > 0 && isReplyTurn(turns[start - 1])) start--
  return start
}
function mergeRun(turns: readonly RunTurn[], start: number, end: number, key: 'outputs' | 'modified' | 'created'): TurnOutput[] {
  let merged: TurnOutput[] = []
  for (let i = start; i <= end; i++) for (const o of turns[i][key] ?? []) merged = addOutput(merged, o, CREATED_CAP)
  return merged
}

const SHEET_EXTS = ['xls', 'xlsx', 'csv', 'tsv']
/** 给人看的文件类型。新增和修改用同一份；其余（代码、配置、压缩包…）不单独列名字 */
export const READING_EXTS: ReadonlySet<string> = new Set([...IMAGE_EXTS, ...VIDEO_EXTS, ...AUDIO_EXTS, ...MODEL_3D_EXTS, ...HTML_EXTS, ...MD_EXTS, 'pdf', 'doc', 'docx', 'ppt', 'pptx', ...SHEET_EXTS])
export const isForReading = (path: string): boolean => READING_EXTS.has(extOf(path)) && /\.[^\\/]+$/.test(path)

/** 过程文件：测试数据、临时目录、AI 的记忆与日志，不管什么类型 */
const PROCESS_DIR = /^(__fixtures__|fixtures?|__snapshots__|snapshots?|__golden__|golden|test-?data|test-?results|playwright-report|coverage|tmp|temp|scratch(pad)?|logs?|\.cache|\.claude|\.codex|\.eas|memory|memories)$/i
/** 验收目录里只有图片 / 视频 / 表格算过程；网页和文档多半就是给人看的验收报告 */
const EVIDENCE_DIR = /^(verification|verify|evidence|screenshots?|(key-)?shots?|截图|验收)$/i // i18n-allow: 认目录名
const EVIDENCE_NAME = /截图|验收|(^|[-_. ])(screenshots?|verify|debug)([-_. \d]|$)/i // i18n-allow: 认文件名
const LOG_NAME = /(^|[-_.])log\.(md|csv|html?)$|^MEMORY\.md$/i
const TEMP_ROOT = /^(\/private)?\/(tmp|var\/folders)\//
/** 验收截图、测试数据、AI 的记忆文件：收进「过程文件」，不平铺。目录按相对工作目录看（工作目录自己在 /tmp 里不算） */
export function isProcessFile(path: string, cwd = ''): boolean {
  const rel = displayPath(path, cwd), inCwd = !!cwd && rel !== path && path.startsWith(cwd.replace(/[\\/]+$/, ''))
  if (!inCwd && TEMP_ROOT.test(path)) return true
  const dirs = (inCwd ? rel : path).split(/[\\/]/), name = dirs.pop() ?? ''
  if (dirs.some((d) => PROCESS_DIR.test(d)) || LOG_NAME.test(name)) return true
  const kind = outputKindOf(path)
  return kind !== 'html' && kind !== 'md' && (dirs.some((d) => EVIDENCE_DIR.test(d)) || (kind === 'image' && EVIDENCE_NAME.test(name)))
}

/** 相对路径按工作目录拼成完整路径，去掉 `.` 与 `..`（渲染层没有 node:path） */
export function absolutePath(cwd: string, p: string): string {
  const full = /^([\\/]|[A-Za-z]:[\\/])/.test(p) || !cwd ? p : cwd.replace(/[\\/]+$/, '') + '/' + p
  if (!/(^|[\\/])\.{1,2}([\\/]|$)/.test(full)) return full
  const sep = full.includes('\\') && !full.includes('/') ? '\\' : '/', out: string[] = []
  for (const part of full.split(/[\\/]/)) { if (part === '..') { if (out.length > 1) out.pop() } else if (part !== '.') out.push(part) }
  return out.join(sep)
}

type Receipt = { state?: unknown; kind?: unknown; detail?: unknown; output?: unknown; changes?: unknown; end?: unknown; at?: unknown }
/** 归约器原地改 exec 对象，按字段比；流式时每帧都会问一遍 */
const receiptMemo = new WeakMap<object, { of: unknown[]; out: FileChange[] }>()
/** 这次调用**确定是它自己**写成的改动：编辑工具的回执；终端命令前后对比出来的，只认命令里写明的文件（对比看不出是谁改的） */
function ownChanges(e: Receipt): FileChange[] {
  const of = [e.state, e.detail, e.output, e.changes], had = receiptMemo.get(e)
  if (had && had.of.every((v, i) => v === of[i])) return had.out
  let out = execChanges(e)
  if (out.length && e.kind === 'terminal') {
    const said = commandWrites(commandOf(typeof e.detail === 'string' ? e.detail : '')).text
    out = out.filter((c) => c.op === 'delete' || said.includes(c.path.split(/[\\/]/).pop() || c.path))
  }
  receiptMemo.set(e, { of, out })
  return out
}

export interface CodeFile { path: string; changes: FileChange[]; added: number; removed: number }
export interface RunFiles {
  /** 新增的、或这次放上画板的 */
  made: TurnOutput[]
  /** 原来就有、这次改过的 */
  modified: TurnOutput[]
  /** 验收截图、测试数据、AI 的记忆文件 */
  process: TurnOutput[]
  /** 不给人直接看的（代码、配置）：只有编辑回执里带得出改动的 */
  code: CodeFile[]
}

/** 一次回复末尾要列的文件，只挂在这次回复的最后一轮上；没有就 undefined。四个来源：放上画板的（outputs）、编辑工具回执、
 *  命令新生成的（created）、命令改过的（modified）。同一个文件只列一次，新增 / 放上画板优先于修改；这次建了又删掉的不列。
 *  `done=false`（还在回复）只给放上画板的：后面几样边写边冒、写了又删，等回复结束再出 */
export function filesForRun(turns: readonly RunTurn[], index: number, cwd: string, done = true): RunFiles | undefined {
  const start = runStart(turns, index)
  if (start < 0) return undefined
  const placed = mergeRun(turns, start, index, 'outputs')
  const made = new Map<string, TurnOutput>(), modified = new Map<string, TurnOutput>(), code = new Map<string, CodeFile>()
  if (done) {
    const added = new Set<string>(), gone = new Set<string>()
    for (let i = start; i <= index; i++) for (const e of (turns[i].execs ?? []) as readonly Receipt[]) {
      const at = Number(e.end ?? e.at) || 0
      for (const c of ownChanges(e)) {
        const path = absolutePath(cwd, c.path)
        if (c.op === 'delete') {
          made.delete(path); modified.delete(path); gone.add(path)
          if (added.delete(path)) { code.delete(path); continue }
          if (e.kind === 'terminal') continue // 前后对比看不出是谁删的：只拿来划掉，不单列
        } else gone.delete(path)
        if (c.op === 'add') added.add(path)
        if (isForReading(path)) {
          if (c.op !== 'delete') (added.has(path) ? made : modified).set(path, makeOutput(path, {}, at))
          continue
        }
        const row = code.get(path) ?? { path, changes: [], added: 0, removed: 0 }
        code.set(path, { path, changes: [...row.changes, c], added: row.added + c.added, removed: row.removed + c.removed })
      }
    }
    for (const o of mergeRun(turns, start, index, 'created')) if (isForReading(o.path) && !gone.has(o.path)) made.set(o.path, o)
    for (const o of mergeRun(turns, start, index, 'modified')) if (isForReading(o.path) && !gone.has(o.path)) modified.set(o.path, o)
  }
  const onBoard = new Set(placed.map((o) => o.path)), process: TurnOutput[] = []
  const keep = (list: Iterable<TurnOutput>): TurnOutput[] => [...list].filter((o) => {
    if (onBoard.has(o.path)) return false
    if (!isProcessFile(o.path, cwd)) return true
    process.push(o)
    return false
  })
  const fresh = keep(made.values()), changed = keep([...modified.values()].filter((o) => !made.has(o.path)))
  const out: RunFiles = { made: [...placed, ...fresh], modified: changed, process, code: [...code.values()] }
  return out.made.length || out.modified.length || out.process.length || out.code.length ? out : undefined
}

/** 一次回复带出来的规范互通提示（main/rulesSync）：事件挂在跑工具那一轮，显示在整次回复末尾。口径同 outputsForRun；没有就 undefined */
export function rulesForRun(turns: readonly { role: string; rulesSync?: readonly RulesSyncNote[]; compact?: unknown; team?: unknown; failure?: unknown }[], index: number): RulesSyncNote[] | undefined {
  const t = turns[index], next = turns[index + 1]
  if (!t || !isReplyTurn(t) || (next && isReplyTurn(next))) return undefined
  let start = index
  while (start > 0 && isReplyTurn(turns[start - 1])) start--
  const list = turns.slice(start, index + 1).flatMap((x) => x.rulesSync ?? [])
  return list.length ? list : undefined
}

/** 回复末尾文件链接里类型的固定优先级：常用的排前面，放不下的（超出 maxVisible）并进「…」。不按出现先后——先放了文档 / 3D、最后才放图片，图片也不该被折起来。 */
export const OUTPUT_KIND_PRIORITY: readonly OutputKind[] = ['image', 'html', 'video', 'audio', 'md', 'model', 'file']

/**
 * 回复末尾的文件链接按类型分组：同类型（图片 / 网页 / 视频 / 音频 / 文档 / 3D / 其它）收进一个图标，点开才列文件；
 * 组按 OUTPUT_KIND_PRIORITY 排，组内文件按放上画板的先后。超出 maxVisible 的组整组并进「…」（hidden 是这些组的全部文件，按放上画板的先后）。
 */
export function groupOutputsByKind(list: readonly TurnOutput[], maxVisible = 4): { visible: { kind: OutputKind; items: TurnOutput[] }[]; hidden: TurnOutput[] } {
  const groups: { kind: OutputKind; items: TurnOutput[] }[] = []
  for (const o of list) {
    const g = groups.find((x) => x.kind === o.kind)
    if (g) g.items.push(o)
    else groups.push({ kind: o.kind, items: [o] })
  }
  const rank = (k: OutputKind): number => { const i = OUTPUT_KIND_PRIORITY.indexOf(k); return i < 0 ? OUTPUT_KIND_PRIORITY.length : i }
  groups.sort((a, b) => rank(a.kind) - rank(b.kind))
  const cap = Math.max(1, maxVisible)
  const hiddenGroups = groups.slice(cap)
  return { visible: groups.slice(0, cap), hidden: list.filter((o) => hiddenGroups.some((g) => g.kind === o.kind)) }
}
