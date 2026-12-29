// 崩溃 / 错误报告的接线（核心逻辑与规矩见 crashReports.ts 文件头；方案：本机记录 + 下次启动用户确认后再发，无新出站端点）。
import { app, clipboard, crashReporter, shell, webContents } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { guardedHandle } from '../ipcGuard'
import { applicationHome } from '../appHome.ts'
import { loadProjects } from '../projects/projects.ts'
import { SUPPORT_EMAIL } from '../../shared/contact.ts'
import {
  buildReport, signatureOf, CrashLimiter, saveReport, loadReport, pendingReports, markHandled, clearReports,
  reportText, mailtoFor, type BuildInput, type CrashReport, type ScrubContext, type Store
} from './crashReports.ts'

const limiter = new CrashLimiter()
const store = (): Store => ({ dir: path.join(app.getPath('userData'), 'crash-reports') })
const appInfo = () => ({ version: app.getVersion(), platform: process.platform, arch: process.arch, electron: process.versions.electron })

function scrubContext(): ScrubContext {
  let username: string | undefined
  try { username = os.userInfo().username } catch { /* 取不到就不脱这一项 */ }
  let roots: string[] = []
  try { roots = loadProjects().map((p) => p.path).filter((p): p is string => typeof p === 'string') } catch { /* 项目表读不了就只脱主目录 */ }
  return { homes: [os.homedir(), applicationHome()], projectRoots: roots, username }
}

/** 统计层（telemetry.ts）来认领：接上之前发生的先攒着，最多 20 条（启动时查出的「上次原生崩溃」早于统计启动） */
type Crash = BuildInput & { name?: string }
let sink: ((input: Crash) => void) | null = null
const early: Crash[] = []
export function onCrashRecorded(fn: (input: Crash) => void): void {
  sink = fn
  for (const c of early.splice(0)) fn(c)
}

/** 记一份报告。**绝不抛**：崩溃上报自己出错不能再制造新的崩溃。 */
export function recordCrash(input: Crash): CrashReport | null {
  try {
    const r = buildReport(input, appInfo(), scrubContext())
    if (!limiter.allow(signatureOf(r))) return null
    if (sink) sink(input)
    else if (early.length < 20) early.push(input)
    // 渲染 / 子进程崩溃本身就会产生一份 Crashpad dump：先把「已见过的 dump 时间」推到几秒后，
    // 下次启动的原生崩溃检测才不会把同一次崩溃再记一遍（它只该抓没有任何钩子能看到的主进程原生崩溃）
    if (input.kind === 'renderer-gone' || input.kind === 'child-gone') markDumpsSeen(Date.now() + 6_000)
    return saveReport(store(), r)
  } catch {
    return null
  }
}

function markDumpsSeen(t: number): void {
  try {
    fs.mkdirSync(store().dir, { recursive: true })
    fs.writeFileSync(path.join(store().dir, 'native-seen'), String(t))
  } catch { /* 记不下来最坏是多记一条 */ }
}

/** 这些 reason 才算「崩了」；killed（被系统 / 我们自己杀）和 clean-exit 不是 */
const CRASHY = new Set(['crashed', 'abnormal-exit', 'launch-failed', 'integrity-failure', 'oom', 'memory-eviction'])

const DUMP_KEEP_MS = 14 * 24 * 3600 * 1000

/** 上次运行有没有原生崩溃：Crashpad 的 dump 在 crashDumps/completed。**dump 里有内存片段，永远不进报告、不发送**，
 *  只据此生成一份「发生过原生崩溃」的记录（无内容），并把 14 天前的 dump 删掉。 */
function detectNativeCrashes(): void {
  try {
    const dumps = app.getPath('crashDumps')
    const seenFile = path.join(store().dir, 'native-seen')
    fs.mkdirSync(store().dir, { recursive: true })
    let seen = 0
    try { seen = Number(fs.readFileSync(seenFile, 'utf8')) || 0 } catch { /* 第一次 */ }
    let newest = seen
    let fresh = false
    for (const sub of ['completed', 'pending', 'new', '']) {
      const d = path.join(dumps, sub)
      if (!fs.existsSync(d)) continue
      for (const f of fs.readdirSync(d)) {
        if (!f.endsWith('.dmp')) continue
        const p = path.join(d, f)
        const m = fs.statSync(p).mtimeMs
        if (Date.now() - m > DUMP_KEEP_MS) { fs.rmSync(p, { force: true }); continue }
        if (m > seen) { fresh = true; newest = Math.max(newest, m) }
      }
    }
    // 一次崩溃可能同时留下好几个 dump 文件，只记一条
    if (fresh) recordCrash({ kind: 'native-crash', reason: 'native crash (Crashpad dump stays on this device, not included in the report)' })
    if (newest > seen) fs.writeFileSync(seenFile, String(newest))
  } catch { /* 检测失败不影响启动 */ }
}

let inited = false
/** 在 index.ts 最前面调用（crashReporter.start 要尽早）。 */
export function initCrashReports(): void {
  if (inited) return
  inited = true
  // uploadToServer:false —— Crashpad 只在本机写 dump，**不联网**。submitURL 在 false 时可省，这里不给，免得有人误以为会传
  try { crashReporter.start({ uploadToServer: false, compress: true, productName: 'Eas-Term' }) } catch { /* 起不来就没有原生崩溃检测，其余照常 */ }
  process.on('uncaughtException', (err) => { recordCrash({ kind: 'main-exception', name: err?.name, message: err?.message, stack: err?.stack }) })
  process.on('unhandledRejection', (reason) => {
    const e = reason instanceof Error ? reason : undefined
    recordCrash({ kind: 'main-rejection', name: e?.name, message: e ? e.message : String(reason), stack: e?.stack })
  })
  app.on('render-process-gone', (_e, _wc, d) => { if (CRASHY.has(d.reason)) recordCrash({ kind: 'renderer-gone', reason: `${d.reason} exit=${d.exitCode}` }) })
  app.on('child-process-gone', (_e, d) => { if (CRASHY.has(d.reason)) recordCrash({ kind: 'child-gone', reason: `${d.type}${d.name ? ' ' + d.name : ''} ${d.reason} exit=${d.exitCode}` }) })
  app.whenReady().then(detectNativeCrashes).catch(() => {})
}

const summaryOf = (r: CrashReport): { id: string; at: string; kind: string; summary: string } => ({
  id: r.id, at: r.at, kind: r.kind, summary: (r.message || r.reason || r.kind).slice(0, 120)
})

export function registerCrashHandlers(): void {
  guardedHandle('crash:pending', () => pendingReports(store()).map(summaryOf))
  guardedHandle('crash:count', () => {
    try { return fs.readdirSync(store().dir).filter((f) => f.endsWith('.json') && f !== 'index.json').length } catch { return 0 }
  })
  guardedHandle('crash:text', (_e, id: string) => { const r = loadReport(store(), String(id)); return r ? reportText(r) : null })
  // 复制 / 发邮件都由主进程动手：渲染层只传 id，拿不到剪贴板内容之外的任何东西，更传不进收件人
  guardedHandle('crash:copy', (_e, id: string) => { const r = loadReport(store(), String(id)); if (!r) return false; clipboard.writeText(reportText(r)); return true })
  guardedHandle('crash:email', async (_e, id: string) => {
    const r = loadReport(store(), String(id))
    if (!r) return false
    // 同时把完整报告放进剪贴板：mailto 正文有长度上限，只带摘要
    clipboard.writeText(reportText(r))
    const url = mailtoFor(SUPPORT_EMAIL, r)
    // 验收实例不真的拉起邮件软件：把 mailto 写到文件里供脚本核对
    if (process.env.EAS_VERIFY === '1' && !app.isPackaged) fs.writeFileSync(path.join(store().dir, 'last-mailto.txt'), url)
    else await shell.openExternal(url)
    // 卡片一次展示全部待处理的报告，所以「发送」等于处理了这一批（否则下次启动又弹同一批里剩下的）
    markHandled(store(), [r.id, ...pendingReports(store()).map((x) => x.id)])
    return true
  })
  guardedHandle('crash:reveal', () => { fs.mkdirSync(store().dir, { recursive: true }); shell.openPath(store().dir); return true })
  guardedHandle('crash:dismiss', (_e, ids: string[]) => { markHandled(store(), (Array.isArray(ids) ? ids : []).filter((x) => typeof x === 'string')); return true })
  guardedHandle('crash:clear', () => clearReports(store()))

  // 只给隔离验收实例用（EAS_VERIFY=1 且未打包）：EAS_VERIFY_CRASH=exception,rejection,renderer,native 启动后造真的故障，
  // 验证「落盘 → 下次启动弹卡片」整条链。不走 IPC，渲染层碰不到
  const sim = process.env.EAS_VERIFY === '1' && !app.isPackaged ? process.env.EAS_VERIFY_CRASH : undefined
  if (sim) {
    app.whenReady().then(() => setTimeout(() => {
      for (const kind of sim.split(',')) {
        if (kind === 'exception') setImmediate(() => { throw new Error('verify-simulated exception at /Users/alice/secret-project/src/x.ts with sk-abcdefghijklmnopqrstuvwx') })
        else if (kind === 'rejection') void Promise.reject(new Error('verify-simulated rejection'))
        else if (kind === 'renderer') webContents.getAllWebContents().find((w) => w.getType() === 'window')?.forcefullyCrashRenderer()
        else if (kind === 'native') setTimeout(() => process.crash(), 500)
      }
    }, 4000))
  }
}
