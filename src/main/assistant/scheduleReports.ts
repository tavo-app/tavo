// 定时任务的「汇报」副本（定时任务汇报第一期，2026-11-03）：每次运行结束后，**宿主**把结果复制到
// <助理目录>/定时任务/<任务文件夹>/<年-月>/<日-时分>/，并维护 定时任务/.index.json（汇报页与团子角标读它）。
//
// 边界（改这里要同步 docs/architecture/03b「助理目录」）：
//   · 这是 files.ts 之外助理目录的第二个写入点，只写 `定时任务/`，纪律同 files.ts：
//     文件名只取最后一段并清洗、扩展名白名单、单个 ≤ 512KB、'wx' 独占创建永不覆盖、目录被换成指向别处的软链接 → 整条拒绝。
//   · 写的人是宿主，不是任务里的 AI：AI 只在任务文件夹里写（schedules/<任务>/，outputs/ 放产出），复制由宿主做；
//     助理会话仍然 write:false，碰不到这里。
//   · 不是记忆，不进记忆的本地 git（store.init 保证 .gitignore 有 定时任务/）。
//   · 读 / 显示 / 打开走 files.ts 的 resolveAssistantFile（它认 files/ 和 定时任务/，`.index.json` / `.trash/` / 点开头一律不认）。
//   · 保留（决策 D5）：每个任务最新 30 次且不超过 90 天，超出的整次目录挪到 定时任务/.trash/，回收区 30 天后才真删。
//   · 提醒（决策 D6）：notify=failure 只在「第一次失败」和「失败后恢复」时点亮；always 每次点亮；never 不点亮。
// 零 electron：根目录、时间全部注入，单测在临时目录里跑真文件。

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { FILE_EXTS, FILE_MAX_BYTES, cleanFileName } from './files.ts'
import { BRIEF_ERROR_CODES, cleanBrief, takeBriefSlot, type BriefDay } from './scheduleBrief.ts'
import { DIGEST_FOLDER, DIGEST_TASK_ID, addRun, dueBoundary, pickNarrativeCli, totalsOf, type Tally } from './scheduleDigest.ts'
import { isBriefCli, type BriefCli } from './briefCli.ts'
import type { BriefError, BriefState, ReportFile, ReportOutcome, ReportReasonCode, ReportTrigger, ScheduleReport, ScheduleReportsView } from '../../shared/scheduleReports.ts'

export const REPORTS_DIR = '定时任务'
export const REPORT_KEEP_RUNS = 30
export const REPORT_KEEP_DAYS = 90
export const TRASH_KEEP_DAYS = 30
export const ARTIFACT_MAX_FILES = 10
export const ARTIFACT_MAX_TOTAL_BYTES = 2 * 1024 * 1024
const SUMMARY_CHARS = 160
const RUN_JSON_MAX = 64 * 1024
const DAY_MS = 24 * 60 * 60 * 1000
const INDEX_FILE = '.index.json'
const TRASH_DIR = '.trash'

export const reportsRoot = (root: string): string => path.join(root, REPORTS_DIR)

export type NotifyMode = 'failure' | 'always' | 'daily' | 'never'

export interface PublishInput {
  task: { id: string; name: string; notify: NotifyMode; /** 任务自己用的 AI（写简报用它） */ cli?: BriefCli; /** 助手简报开关（任务上的 brief）；开了且这次有文字结果，条目带 briefState:'pending' 等调用方去写 */ brief?: boolean }
  /** 任务文件夹名（`<slug>-<id>`，与 schedules/ 下的目录同名）；只收小写字母 / 数字 / 连字符 */
  folder: string
  /** 宿主写好 result.md / run.json 的那次运行目录（绝对路径） */
  runDir: string
  /** 任务文件夹里放产出的 outputs/（绝对路径）；不存在就没有产出文件 */
  outputsDir: string
  outcome: ReportOutcome
  trigger?: ReportTrigger
  startedAt: number
  endedAt: number
  reason?: string
  /** 验收用：覆盖「最近一个到点时刻」 */
  digestDue?: number
}
export type PublishResult = { ok: true; report: ScheduleReport; lit: boolean } | { ok: false; message: string }

// ── 索引（只存相对信息，绝对路径读出来时再拼） ──
interface IndexFile { name: string; bytes: number; kind: string }
interface IndexEntry {
  id: string
  taskId: string
  taskName: string
  outcome: ReportOutcome
  startedAt: number
  endedAt: number
  trigger?: ReportTrigger
  summary: string
  reason?: string
  reasonCode?: ReportReasonCode
  reasonMinutes?: number
  hasResult: boolean
  files: IndexFile[]
  unread: boolean
  brief?: string
  briefAt?: number
  briefState?: BriefState
  briefError?: BriefError
  /** 这条简报那次调用的名义花费（只记账，界面不显示；用来核对「几乎不占额度」。订阅账号上是名义值） */
  briefCostUsd?: number
  /** 'digest' = 每天汇总条目（taskId 固定 digest0、文件夹 digest） */
  kind?: 'digest'
  digest?: { tasks: number; runs: number; failed: number }
  /** 写这条简报用的 AI（任务自己用的那个；汇总取叙述投票最多的） */
  cli?: BriefCli
}
interface IndexData {
  v: 1; entries: IndexEntry[]; last: Record<string, ReportOutcome>
  /** 今天已开始的简报条数（每日上限） */
  briefDay?: BriefDay
  /** 提醒选了「每天汇总」的任务自上次汇总以来的累计（见 scheduleDigest.ts） */
  tally?: Tally
  /** 上一个已处理的到点时刻（毫秒）：同一个到点时刻只处理一次 */
  digestDue?: number
}

const OUTCOMES: readonly string[] = ['ok', 'fail', 'timeout', 'interrupted']
const TRIGGERS: readonly string[] = ['scheduled', 'catchup', 'manual']
const REASON_CODES: readonly string[] = ['interrupted', 'exited', 'timeout', 'quit', 'deleted']
const BRIEF_STATES: readonly string[] = ['pending', 'ok', 'failed']
const BRIEF_FILE = '简报.md'
const FOLDER_RE = /^[a-z0-9-]{1,64}$/
const ID_RE = /^[a-z0-9-]{1,64}\/\d{4}-\d{2}\/\d{2}-\d{4}(-\d{1,3})?$/
const TASK_ID_RE = /^[a-z0-9]{4,16}$/

function emptyIndex(): IndexData { return { v: 1, entries: [], last: {} } }

function validEntry(e: unknown): e is IndexEntry {
  if (!e || typeof e !== 'object') return false
  const x = e as Record<string, unknown>
  return typeof x.id === 'string' && ID_RE.test(x.id) && typeof x.taskId === 'string' && TASK_ID_RE.test(x.taskId) &&
    typeof x.taskName === 'string' && typeof x.outcome === 'string' && OUTCOMES.includes(x.outcome) &&
    typeof x.startedAt === 'number' && typeof x.endedAt === 'number' && typeof x.summary === 'string' &&
    typeof x.hasResult === 'boolean' && typeof x.unread === 'boolean' && Array.isArray(x.files) &&
    x.files.every((f) => !!f && typeof f === 'object' && typeof (f as IndexFile).name === 'string' && (f as IndexFile).name === path.basename((f as IndexFile).name) &&
      typeof (f as IndexFile).bytes === 'number' && typeof (f as IndexFile).kind === 'string') &&
    (x.brief === undefined || (typeof x.brief === 'string' && x.brief.length <= 800)) &&
    (x.briefState === undefined || (typeof x.briefState === 'string' && BRIEF_STATES.includes(x.briefState))) &&
    (x.briefError === undefined || (typeof x.briefError === 'string' && (BRIEF_ERROR_CODES as readonly string[]).includes(x.briefError))) &&
    (x.briefCostUsd === undefined || (typeof x.briefCostUsd === 'number' && Number.isFinite(x.briefCostUsd))) &&
    (x.cli === undefined || isBriefCli(x.cli)) &&
    (x.kind === undefined || x.kind === 'digest') &&
    (x.digest === undefined || (!!x.digest && typeof x.digest === 'object' && ['tasks', 'runs', 'failed'].every((k) => Number.isFinite((x.digest as Record<string, unknown>)[k]))))
}

/** 读盘校验 tally：结构不对的任务整条丢掉，任务数封顶 200 */
function parseTally(raw: unknown): Tally | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const out: Tally = {}
  for (const [id, v] of Object.entries(raw as Record<string, unknown>).slice(0, 200)) {
    const e = v as Record<string, unknown> | null
    if (!TASK_ID_RE.test(id) || !e || typeof e.name !== 'string' || !Number.isFinite(e.runs) || !Number.isFinite(e.failed) || typeof e.last !== 'string' || !OUTCOMES.includes(e.last) ||
      !Number.isFinite(e.lastAt) || typeof e.lastSummary !== 'string' || typeof e.brief !== 'boolean') continue
    out[id] = { name: Array.from(e.name).slice(0, 80).join(''), runs: e.runs as number, failed: e.failed as number, last: e.last as ReportOutcome, lastAt: e.lastAt as number, lastSummary: Array.from(e.lastSummary).slice(0, 200).join(''), brief: e.brief, ...(isBriefCli(e.cli) ? { cli: e.cli } : {}) }
  }
  return Object.keys(out).length ? out : undefined
}

function readIndex(root: string): IndexData {
  const file = path.join(reportsRoot(root), INDEX_FILE)
  let raw: string
  try { raw = fs.readFileSync(file, 'utf8') } catch { return emptyIndex() }
  try {
    const j = JSON.parse(raw) as Partial<IndexData>
    const entries = Array.isArray(j.entries) ? j.entries.filter(validEntry) : []
    const last: Record<string, ReportOutcome> = {}
    if (j.last && typeof j.last === 'object') {
      for (const [k, v] of Object.entries(j.last)) if (TASK_ID_RE.test(k) && typeof v === 'string' && OUTCOMES.includes(v)) last[k] = v as ReportOutcome
    }
    const bd = (j as { briefDay?: { day?: unknown; n?: unknown } }).briefDay
    const briefDay = bd && typeof bd.day === 'string' && Number.isInteger(bd.n) && (bd.n as number) >= 0 ? { day: bd.day, n: bd.n as number } : undefined
    const tally = parseTally((j as { tally?: unknown }).tally)
    const dd = (j as { digestDue?: unknown }).digestDue
    return { v: 1, entries, last, ...(briefDay ? { briefDay } : {}), ...(tally ? { tally } : {}), ...(typeof dd === 'number' && Number.isFinite(dd) ? { digestDue: dd } : {}) }
  } catch {
    // 索引坏了：留一份 .bad 给人看，从空白开始（目录里的副本都还在，只是汇报页暂时看不到旧的）
    try { fs.renameSync(file, file + '.bad') } catch { /* 留不了就算了 */ }
    return emptyIndex()
  }
}

function writeAtomic(file: string, text: string): void {
  const tmp = path.join(path.dirname(file), `.tmp-${crypto.randomUUID()}`)
  fs.writeFileSync(tmp, text, { mode: 0o600 })
  fs.renameSync(tmp, file)
}

function writeIndex(root: string, data: IndexData): void {
  writeAtomic(path.join(reportsRoot(root), INDEX_FILE), JSON.stringify(data) + '\n')
}

/** 真实路径要等于「期望的真实路径」：挡 定时任务/、任务目录、月份目录被换成指向别处的软链接 */
function sameReal(p: string, expected: string): boolean {
  try { return fs.realpathSync(p) === expected } catch { return false }
}

const pad = (n: number): string => String(n).padStart(2, '0')
const monthOf = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}` }
const slotOf = (ms: number): string => { const d = new Date(ms); return `${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}` }

/** 摘要：结果的前两行非空文字，去掉 markdown 的行首记号，≤160 字 */
export function summarize(text: string): string {
  const lines = text.split('\n').map((l) => l.replace(/^[\s>#*\-+]+/, '').replace(/\*\*|__|`/g, '').trim()).filter(Boolean)
  return Array.from(lines.slice(0, 2).join(' · ')).slice(0, SUMMARY_CHARS).join('')
}

function readCapped(file: string, max: number): string | null {
  try {
    const st = fs.lstatSync(file)
    if (!st.isFile()) return null
    const buf = fs.readFileSync(file)
    return buf.subarray(0, max).toString('utf8')
  } catch { return null }
}

/** outputs/ 里本次运行新写的文件（修改时间不早于开始时间 2 秒前）：白名单扩展名、≤512KB、≤10 个、合计 ≤2MB，软链接 / 子目录一律不收 */
function collectArtifacts(outputsDir: string, startedAt: number): { name: string; content: Buffer }[] {
  const out: { name: string; content: Buffer }[] = []
  let names: string[] = []
  try { names = fs.readdirSync(outputsDir).sort() } catch { return out }
  let total = 0
  for (const n of names) {
    if (out.length >= ARTIFACT_MAX_FILES) break
    const clean = cleanFileName(n)
    if (!clean.ok) continue
    try {
      const f = path.join(outputsDir, n)
      const st = fs.lstatSync(f)
      if (!st.isFile() || st.mtimeMs < startedAt - 2000 || st.size > FILE_MAX_BYTES || st.size === 0) continue
      if (total + st.size > ARTIFACT_MAX_TOTAL_BYTES) continue
      out.push({ name: `${clean.base}.${clean.ext}`, content: fs.readFileSync(f) })
      total += st.size
    } catch { /* 读不了的那一个跳过 */ }
  }
  return out
}

/** 'wx' 独占创建；重名加序号，永不覆盖。返回最终文件名 */
function writeExclusive(dir: string, name: string, content: string | Buffer): string {
  const ext = path.extname(name)
  const base = name.slice(0, name.length - ext.length)
  for (let i = 1; i < 1000; i++) {
    const n = i === 1 ? name : `${base}-${i}${ext}`
    try { fs.writeFileSync(path.join(dir, n), content, { flag: 'wx' }); return n } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw e
    }
  }
  throw new Error('同名文件太多') // i18n-allow: 内部异常，publish 会收成 io 失败
}

/** 运行器写的固定原因（原文在 schedule/runner.ts 与 service.ts，scheduleReports.test.ts 钉着它们还在）→ 代码。认不出的（CLI 自己的报错等）返回 null，界面照原文显示 */
export function reasonCodeOf(reason: string | undefined): { code: ReportReasonCode; minutes?: number } | null {
  if (!reason) return null
  const r = reason.trim()
  if (r === '会话被中断') return { code: 'interrupted' } // i18n-allow: 认 runner.ts 写的内部原因原文
  if (r === '会话进程退出') return { code: 'exited' } // i18n-allow: 同上
  if (r === '应用退出') return { code: 'quit' } // i18n-allow: 同上
  if (r === '任务已删除') return { code: 'deleted' } // i18n-allow: 同上
  const m = /^超过 (\d{1,5}) 分钟$/.exec(r) // i18n-allow: 同上
  return m ? { code: 'timeout', minutes: Number(m[1]) } : null
}

/** 点亮规则（D6）。`prev` 是这个任务上一次的结果 */
export function shouldLight(mode: NotifyMode, outcome: ReportOutcome, prev: ReportOutcome | undefined): boolean {
  if (mode === 'never' || mode === 'daily') return false // daily：单次运行不亮，每天 18:00 的汇总再亮
  if (mode === 'always') return true
  if (outcome === 'ok') return prev !== undefined && prev !== 'ok' // 失败后恢复
  return prev === undefined || prev === 'ok' // 第一次失败；连续失败不再点
}

function kindOf(name: string): string {
  const ext = path.extname(name).slice(1).toLowerCase()
  return (FILE_EXTS as readonly string[]).includes(ext) ? ext : 'txt'
}

export function publishScheduleRun(root: string, input: PublishInput, now: number): PublishResult {
  if (!FOLDER_RE.test(input.folder) || !TASK_ID_RE.test(input.task.id)) return { ok: false, message: '任务文件夹名不合规，没有生成汇报。' } // i18n-allow: 内部日志
  if (!OUTCOMES.includes(input.outcome)) return { ok: false, message: '运行结果类型不认识，没有生成汇报。' } // i18n-allow: 内部日志
  try {
    fs.mkdirSync(root, { recursive: true })
    const realRoot = fs.realpathSync(root)
    const top = reportsRoot(root)
    fs.mkdirSync(top, { recursive: true })
    if (!sameReal(top, path.join(realRoot, REPORTS_DIR))) return { ok: false, message: '助理目录的「定时任务」指向了别处，没有生成汇报。' } // i18n-allow: 内部日志
    const realTop = path.join(realRoot, REPORTS_DIR)

    // 一层一层建、每建一层就验一次：任务目录若是指向别处的软链接，月份目录不能经由它建到别处去
    const month = monthOf(input.startedAt)
    const taskDir = path.join(realTop, input.folder)
    fs.mkdirSync(taskDir, { recursive: true })
    if (!sameReal(taskDir, taskDir)) return { ok: false, message: '汇报的任务目录被换成了指向别处的链接，没有生成汇报。' } // i18n-allow: 内部日志
    const monthDir = path.join(taskDir, month)
    fs.mkdirSync(monthDir, { recursive: true })
    if (!sameReal(monthDir, monthDir)) return { ok: false, message: '汇报的月份目录被换成了指向别处的链接，没有生成汇报。' } // i18n-allow: 内部日志
    // 这次运行的目录：日-时分，同一分钟里有第二次就加序号
    let slot = slotOf(input.startedAt)
    let dest = path.join(monthDir, slot)
    for (let i = 2; ; i++) {
      try { fs.mkdirSync(dest); break } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || i > 99) throw e
        slot = `${slotOf(input.startedAt)}-${i}`
        dest = path.join(monthDir, slot)
      }
    }
    const id = `${input.folder}/${month}/${slot}`

    // 结果文字与运行记录（由宿主写在运行目录里，这里复制）
    const result = readCapped(path.join(input.runDir, 'result.md'), FILE_MAX_BYTES)
    if (result && result.trim()) writeExclusive(dest, 'result.md', result)
    const hasResult = !!(result && result.trim())
    const runJsonRaw = readCapped(path.join(input.runDir, 'run.json'), RUN_JSON_MAX)
    let runJson: string | null = null
    if (runJsonRaw) { try { JSON.parse(runJsonRaw); runJson = runJsonRaw } catch { /* 坏了就自己合一份 */ } }
    if (!runJson) {
      runJson = JSON.stringify({
        taskId: input.task.id, taskName: input.task.name, status: input.outcome, trigger: input.trigger,
        startedAt: input.startedAt, endedAt: input.endedAt, durationMs: input.endedAt - input.startedAt,
        ...(input.reason ? { reason: input.reason } : {})
      }, null, 2) + '\n'
    }
    writeExclusive(dest, 'run.json', runJson)

    // 产出文件
    const files: IndexFile[] = []
    for (const a of collectArtifacts(input.outputsDir, input.startedAt)) {
      const name = writeExclusive(dest, a.name, a.content)
      files.push({ name, bytes: a.content.length, kind: kindOf(name) })
    }

    // 「最新」：只有成功的一次才更新，失败时留着上一次好的结果
    if (input.outcome === 'ok' && hasResult) { try { writeAtomic(path.join(taskDir, '最新.md'), result!) } catch { /* 最新.md 写不了不影响汇报本身 */ } }

    // 索引
    const index = readIndex(root)
    const prev = index.last[input.task.id]
    const lit = shouldLight(input.task.notify, input.outcome, prev)
    const dailyMode = input.task.notify === 'daily'
    const code = reasonCodeOf(input.reason)
    const entry: IndexEntry = {
      id, taskId: input.task.id, taskName: input.task.name, outcome: input.outcome,
      startedAt: input.startedAt, endedAt: input.endedAt,
      ...(input.trigger ? { trigger: input.trigger } : {}),
      summary: hasResult ? summarize(result!) : '',
      ...(input.reason ? { reason: Array.from(input.reason).slice(0, 400).join('') } : {}),
      ...(code ? { reasonCode: code.code, ...(code.minutes !== undefined ? { reasonMinutes: code.minutes } : {}) } : {}),
      hasResult, files, unread: lit,
      // 选了「每天汇总」的任务不逐次写简报（高频任务会烧光每日名额）：简报开关改为「汇总末尾写一句叙述」
      ...(input.task.cli ? { cli: input.task.cli } : {}),
      ...(input.task.brief === true && hasResult && !dailyMode ? { briefState: 'pending' as const } : {})
    }
    index.entries.unshift(entry)
    index.last[input.task.id] = input.outcome
    if (dailyMode) {
      index.tally = addRun(index.tally, input.task.id, { name: input.task.name, outcome: input.outcome, at: input.endedAt, summary: entry.summary || (input.reason ?? ''), brief: input.task.brief === true, ...(input.task.cli ? { cli: input.task.cli } : {}) })
      // 第一次有任务进入每天汇总：把「已处理到点时刻」设成此刻最近的那个，下一个到点才汇总（不是马上补一条）
      if (index.digestDue === undefined) index.digestDue = input.digestDue ?? dueBoundary(now)
    }
    applyRetention(realTop, index, input.task.id, now)
    writeIndex(root, index)
    purgeTrash(realTop, now)
    return { ok: true, report: toReport(realTop, entry), lit }
  } catch (e) {
    return { ok: false, message: `没有生成汇报（${e instanceof Error ? e.message : String(e)}）。` } // i18n-allow: 内部日志
  }
}

/** 一个任务最新 30 次且不超过 90 天；超出的整次目录挪到 .trash/，索引里去掉 */
function applyRetention(realTop: string, index: IndexData, taskId: string, now: number): void {
  const mine = index.entries.filter((e) => e.taskId === taskId).sort((a, b) => b.startedAt - a.startedAt)
  const drop = new Set<string>()
  mine.forEach((e, i) => { if (i >= REPORT_KEEP_RUNS || e.startedAt < now - REPORT_KEEP_DAYS * DAY_MS) drop.add(e.id) })
  if (!drop.size) return
  const trash = path.join(realTop, TRASH_DIR)
  for (const e of index.entries) {
    if (!drop.has(e.id)) continue
    const src = path.join(realTop, e.id)
    try {
      if (fs.existsSync(src)) {
        fs.mkdirSync(trash, { recursive: true })
        fs.renameSync(src, path.join(trash, `${now}-${e.id.replace(/\//g, '_')}`))
        // 月份目录空了就收掉（rmdir 只删空目录）
        try { fs.rmdirSync(path.dirname(src)) } catch { /* 还有别的运行 */ }
      }
    } catch { /* 挪不动就留在原地，下次再试；索引照样去掉避免一直占着名额 */ }
  }
  index.entries = index.entries.filter((e) => !drop.has(e.id))
}

/** 回收区里放满 30 天的真删。名字以挪进去的毫秒时间开头，认不出的一律不碰 */
function purgeTrash(realTop: string, now: number): void {
  const trash = path.join(realTop, TRASH_DIR)
  let names: string[] = []
  try { names = fs.readdirSync(trash) } catch { return }
  for (const n of names) {
    const m = /^(\d{13})-/.exec(n)
    if (!m || Number(m[1]) > now - TRASH_KEEP_DAYS * DAY_MS) continue
    try { fs.rmSync(path.join(trash, n), { recursive: true, force: true }) } catch { /* 下次再说 */ }
  }
}

function toReport(realTop: string, e: IndexEntry): ScheduleReport {
  const dir = path.join(realTop, e.id)
  const files: ReportFile[] = e.files.map((f) => ({ name: f.name, bytes: f.bytes, kind: f.kind, path: path.join(dir, f.name) }))
  return {
    id: e.id, taskId: e.taskId, taskName: e.taskName, outcome: e.outcome, startedAt: e.startedAt, endedAt: e.endedAt,
    ...(e.trigger && TRIGGERS.includes(e.trigger) ? { trigger: e.trigger } : {}),
    summary: e.summary, ...(e.reason ? { reason: e.reason } : {}),
    ...(e.reasonCode && REASON_CODES.includes(e.reasonCode) ? { reasonCode: e.reasonCode, ...(typeof e.reasonMinutes === 'number' ? { reasonMinutes: e.reasonMinutes } : {}) } : {}),
    dir,
    ...(e.hasResult ? { resultPath: path.join(dir, 'result.md') } : {}),
    runPath: path.join(dir, 'run.json'),
    files, unread: e.unread,
    ...(e.brief ? { brief: e.brief } : {}), ...(e.briefState ? { briefState: e.briefState } : {}), ...(e.briefError ? { briefError: e.briefError } : {}),
    ...(e.kind === 'digest' ? { kind: 'digest' as const } : {}), ...(e.digest ? { digest: e.digest } : {}), ...(e.cli ? { cli: e.cli } : {})
  }
}

/** 汇报列表（新的在前，最多 `limit` 条）。只读：没用过定时任务的人不会因此多出一个目录 */
export function listScheduleReports(root: string, limit = 100): ScheduleReportsView {
  const top = reportsRoot(root)
  let realTop = top
  try { realTop = path.join(fs.realpathSync(root), REPORTS_DIR) } catch { return { reports: [], unread: 0 } }
  if (!fs.existsSync(top)) return { reports: [], unread: 0 }
  const index = readIndex(root)
  const sorted = [...index.entries].sort((a, b) => b.startedAt - a.startedAt)
  return { reports: sorted.slice(0, limit).map((e) => toReport(realTop, e)), unread: sorted.filter((e) => e.unread).length }
}

/** 未读个数（角标）：只读、不创建目录 */
export function unreadReportCount(root: string): number {
  if (!fs.existsSync(reportsRoot(root))) return 0
  return readIndex(root).entries.filter((e) => e.unread).length
}

/** 标已读：`'all'` 或一组 id；返回还剩几条未读。没有变化就不写盘 */
export function markReportsSeen(root: string, ids: readonly string[] | 'all'): number {
  if (!fs.existsSync(reportsRoot(root))) return 0
  const index = readIndex(root)
  const set = ids === 'all' ? null : new Set(ids)
  let changed = false
  for (const e of index.entries) if (e.unread && (!set || set.has(e.id))) { e.unread = false; changed = true }
  if (changed) writeIndex(root, index)
  return index.entries.filter((e) => e.unread).length
}


// ───────────────────────── 助手简报（P2b）─────────────────────────
// 写简报的那次模型调用在 briefService.ts；这里只管索引与文件：领一个今天的名额 → 写结果 / 写失败原因。
// 简报只是显示用的一句话：**不碰 outcome / unread / lit**（那些由宿主按运行结果算，注入改不了）。

export interface BriefContext { taskName: string; outcome: ReportOutcome; resultPath: string; dir: string; /** 用哪家 AI 写（老条目没记就当 claude） */ cli: BriefCli }
export type BeginBrief = { ok: true; ctx: BriefContext } | { ok: false; code: BriefError | 'gone' }

/** 开始（或重试）一条简报：条目要在、要有文字结果；领今天的名额（满了写 cap 失败）；置 pending。返回要发给模型的上下文 */
export function beginBrief(root: string, id: string, now: number, cap?: number): BeginBrief {
  if (!ID_RE.test(id) || !fs.existsSync(reportsRoot(root))) return { ok: false, code: 'gone' }
  const index = readIndex(root)
  const e = index.entries.find((x) => x.id === id)
  if (!e || !e.hasResult) return { ok: false, code: 'gone' }
  const slot = takeBriefSlot(index.briefDay, now, cap)
  if (!slot.ok) {
    e.briefState = 'failed'; e.briefError = 'cap'
    writeIndex(root, index)
    return { ok: false, code: 'cap' }
  }
  index.briefDay = slot.next
  e.briefState = 'pending'
  delete e.briefError
  writeIndex(root, index)
  const realTop = path.join(fs.realpathSync(root), REPORTS_DIR)
  const dir = path.join(realTop, e.id)
  return { ok: true, ctx: { taskName: e.kind === 'digest' ? 'Daily digest of all scheduled tasks' : e.taskName, outcome: e.outcome, resultPath: path.join(dir, 'result.md'), dir, cli: e.cli ?? 'claude' } }
}

/** 读结果副本的文字（给模型用）：只读 ≤512KB 的普通文件，软链接 / 目录 / 读不了一律 null */
export function readResultText(ctx: BriefContext): string | null {
  return readCapped(ctx.resultPath, FILE_MAX_BYTES)
}

/** 写回结果：text 清洗后为空按 badReply 处理；成功时同时写 简报.md（助手问起时能读到）。返回更新后的汇报（条目没了返回 null） */
export function finishBrief(root: string, id: string, result: { text: string; costUsd?: number } | { error: BriefError }, now: number): ScheduleReport | null {
  if (!ID_RE.test(id) || !fs.existsSync(reportsRoot(root))) return null
  const index = readIndex(root)
  const e = index.entries.find((x) => x.id === id)
  if (!e) return null
  const realTop = path.join(fs.realpathSync(root), REPORTS_DIR)
  const text = 'text' in result ? cleanBrief(result.text) : null
  if (text) {
    e.brief = text; e.briefAt = now; e.briefState = 'ok'; delete e.briefError
    if ('text' in result && typeof result.costUsd === 'number') e.briefCostUsd = result.costUsd
    try { writeAtomic(path.join(realTop, e.id, BRIEF_FILE), text + '\n') } catch { /* 简报.md 写不了不影响索引里的简报 */ }
  } else {
    e.briefState = 'failed'; e.briefError = 'error' in result ? result.error : 'badReply'
  }
  writeIndex(root, index)
  return toReport(realTop, e)
}

/** 启动时：上次退出时还在写的简报（进程没了）标成失败，不让界面永远显示「正在写简报…」。返回改了几条 */
export function failStalePendingBriefs(root: string): number {
  if (!fs.existsSync(reportsRoot(root))) return 0
  const index = readIndex(root)
  let n = 0
  for (const e of index.entries) if (e.briefState === 'pending') { e.briefState = 'failed'; e.briefError = 'other'; n++ }
  if (n) writeIndex(root, index)
  return n
}


// ───────────────────────── 每天汇总（P2c）─────────────────────────
export type DigestResult = { published: false } | { published: true; report: ScheduleReport; narrative: boolean }

/** 到点就把 tally 归成一条汇总汇报（亮角标）并清零；**同一个到点时刻只处理一次**，tally 为空也算处理过。
 *  `due` 由调用方给（scheduleDigest.dueBoundary）；`render` 把 tally 渲染成 Markdown（主进程用词典）。返回有没有发、要不要写叙述句 */
export function publishDigestIfDue(root: string, now: number, due: number, render: (tally: Tally, day: string) => string, dayLabel: (ms: number) => string): DigestResult {
  const none: DigestResult = { published: false }
  try {
    if (!fs.existsSync(reportsRoot(root))) return none
    const index = readIndex(root)
    if (index.digestDue !== undefined && index.digestDue >= due) return none
    const first = index.digestDue === undefined
    index.digestDue = due
    const tally = index.tally
    if (first || !tally || Object.keys(tally).length === 0) { writeIndex(root, index); return none }
    const realRoot = fs.realpathSync(root)
    const realTop = path.join(realRoot, REPORTS_DIR)
    if (!sameReal(reportsRoot(root), realTop)) return none
    const month = monthOf(due)
    const digestDir = path.join(realTop, DIGEST_FOLDER)
    fs.mkdirSync(digestDir, { recursive: true })
    if (!sameReal(digestDir, digestDir)) return none
    const monthDir = path.join(digestDir, month)
    fs.mkdirSync(monthDir, { recursive: true })
    if (!sameReal(monthDir, monthDir)) return none
    let slot = slotOf(due)
    let dest = path.join(monthDir, slot)
    for (let i = 2; ; i++) {
      try { fs.mkdirSync(dest); break } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || i > 99) throw e
        slot = `${slotOf(due)}-${i}`
        dest = path.join(monthDir, slot)
      }
    }
    const totals = totalsOf(tally)
    const md = render(tally, dayLabel(due))
    writeExclusive(dest, 'result.md', md)
    writeExclusive(dest, 'run.json', JSON.stringify({ kind: 'digest', day: dayLabel(due), ...totals, at: now }, null, 2) + '\n')
    const entry: IndexEntry = {
      id: `${DIGEST_FOLDER}/${month}/${slot}`, taskId: DIGEST_TASK_ID, taskName: 'digest', outcome: totals.failed > 0 ? 'fail' : 'ok',
      startedAt: due, endedAt: now, summary: '', hasResult: true, files: [], unread: true,
      kind: 'digest', digest: { tasks: totals.tasks, runs: totals.runs, failed: totals.failed },
      ...(pickNarrativeCli(tally) ? { cli: pickNarrativeCli(tally) } : {}),
      ...(totals.brief ? { briefState: 'pending' as const } : {})
    }
    index.entries.unshift(entry)
    index.tally = undefined
    applyRetention(realTop, index, DIGEST_TASK_ID, now)
    writeIndex(root, index)
    purgeTrash(realTop, now)
    return { published: true, report: toReport(realTop, entry), narrative: totals.brief }
  } catch {
    return none
  }
}
