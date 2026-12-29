import {onConfirmedQuit} from '../runtime/quitBoundary.ts'
// 定时任务的主进程接线：把引擎（scheduler.ts，零 electron）接到真实的时钟、文件系统、主窗口、会话表和电源事件上。
//
// 状态：P1。没有界面入口；任务只能由 userData/schedules.json 里的记录驱动（P2 的 schedule_* 工具与 P3 的界面之后才有写入口）。
// 所以**默认没有任何已启用任务时，这里整体是空转**（只有一个 60 秒的定时器）。
//
// 安全点（别松）：
//   · 权限档由主进程算好随 `schedule:fire` 发给渲染层（bounds.ts），渲染层只能照抄；
//   · 渲染层自报的 runId 只有在引擎里有对应运行时才生效；
//   · 定时会话不弹审批（没人点），越权操作由 CLI 层的能力边界直接拒绝；
//   · 总开关：环境变量 EAS_SCHEDULE=0 整个关掉（只在 EAS_VERIFY=1 之外也认——给用户和排障留的逃生口）。

import fs from 'node:fs'
import { productHomeDir } from '../productHome.ts'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { app, BrowserWindow, dialog, powerMonitor, powerSaveBlocker, shell } from 'electron'
import { guardedHandle } from '../ipcGuard'
import { getPrefs, setPref } from '../prefs'
import { t } from '../i18n.ts'
import { agentSessionOwner, setScheduleSessionSink, stopAgentChatSession } from '../agentChat/session'
import type { RunSummary, ScheduleTask, ScheduleView } from '../../shared/schedule.ts'
import { setUnattendedCheck } from '../secrets/spendGate.ts'
import { createScheduleStore } from './store.ts'
import { ScheduleEngine, type EngineEvent } from './scheduler.ts'
import { callScheduleTool, deleteTaskAndFiles, setTaskNotify, setTaskWhen, type ToolCtx, type ToolDeps, type ToolResult } from './tools.ts'
import { buildView, needCloseHint } from './view.ts'
import { DEFAULT_PLAN_OPTS } from './plan.ts'
import type { PublishInput } from '../assistant/scheduleReports.ts'

/** 隔离验收实例（EAS_VERIFY=1 且未打包）。函数而不是模块顶层常量：调用时现算，正式包恒为假 */
const verifyMode = (): boolean => process.env.EAS_VERIFY === '1' && !app.isPackaged

/** 任务文件夹的根：~/Eas-Term/schedules（改名后新装的用户是 ~/TAVO/schedules）（决策 4A，ASCII 路径，Windows 同理）。隔离验证时可用 EAS_SCHEDULE_ROOT 改到临时目录 */
export function schedulesRoot(): string {
  if (verifyMode() && process.env.EAS_SCHEDULE_ROOT) return process.env.EAS_SCHEDULE_ROOT
  return path.join(productHomeDir(os.homedir()), 'schedules') // 老用户 ~/Eas-Term，新用户 ~/TAVO（productHome.ts）
}

/** 目录名只用 ASCII：显示名可以是中文，目录名不用（Windows 上 CLI 和代码页处理中文路径有坑） */
export function slugOf(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24)
  return s || 'task'
}
export const taskDirOf = (task: Pick<ScheduleTask, 'id' | 'name'>): string => path.join(schedulesRoot(), `${slugOf(task.name)}-${task.id}`)

function stamp(ms: number): string {
  const d = new Date(ms)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function writeAtomic(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp-' + crypto.randomUUID()
  fs.writeFileSync(tmp, text, { mode: 0o600 })
  fs.renameSync(tmp, file)
}

let engine: ScheduleEngine | null = null
let rendererReady = false
let startTimer: NodeJS.Timeout | null = null
let blocker: number | null = null

function dayStartOf(now: number): number { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime() }

function currentView(): ScheduleView {
  const root = schedulesRoot()
  if (!engine) return { tasks: [], runsToday: 0, globalCap: DEFAULT_PLAN_OPTS.globalDailyCap, maxConcurrent: DEFAULT_PLAN_OPTS.maxConcurrent, root, enabled: false }
  const now = Date.now()
  const running = new Set(engine.active().map((r) => r.taskId))
  return buildView(engine.snapshot(), now, running, { root, enabled: true, globalCap: DEFAULT_PLAN_OPTS.globalDailyCap, maxConcurrent: DEFAULT_PLAN_OPTS.maxConcurrent, dayStart: dayStartOf(now) })
}

/** 根目录里的约定说明：新建对话的 cwd 就是它，AI 读到这里就知道「建任务要调 schedule_create、不要自己写文件」。
 *  AI 面向文本，保持中文；只在不存在时写，不覆盖用户改过的。 */
function prepareRoot(): string {
  const root = schedulesRoot()
  fs.mkdirSync(root, { recursive: true })
  const note = `# 定时任务约定（TAVO 写入）\n\n这个文件夹里每个子目录是一个定时任务，由 TAVO 管理。\n\n- **建任务 / 改任务 / 删任务：调 \`schedule_create\` / \`schedule_update\` / \`schedule_delete\`**，不要自己写 task.json、prompt.md 或建目录——那些只是给人看的镜像，改了不会改变任务的实际运行。\n- 你只能建**草稿**：启用要用户在「更多 → 定时任务」面板里点；你不能启用，也不能提升权限档。\n- 建好后把工具返回的「接下来三次运行时间」念给用户核对（时区、夏令时最容易错）。\n- \`prompt\` 要自包含：到点运行的是一段全新的会话，不记得这次对话。\n- 每次运行的结果在 \`<任务目录>/runs/<时间>/result.md\`。\n- 要交给用户的文件（报告、表格、图表页）写到 \`<任务目录>/outputs/\`（.md / .html / .txt / .csv / .json，单个 ≤ 512KB）：TAVO 会在运行结束后把结果和这些文件一起复制到助手的「汇报」页。\n` // i18n-allow: 写给 AI 的约定
  for (const name of ['AGENTS.md', 'CLAUDE.md']) {
    const f = path.join(root, name)
    if (!fs.existsSync(f)) { try { writeAtomic(f, note) } catch { /* 写不了不影响使用 */ } }
  }
  return root
}

/** 任务文件夹里的 runs/ 历史（读每次的 run.json）；任务 id → 目录靠 id 后缀匹配，不信渲染层给的路径 */
function runsOf(taskId: string): RunSummary[] {
  const root = schedulesRoot()
  let dirs: string[] = []
  try { dirs = fs.readdirSync(root).filter((n) => n.endsWith('-' + taskId) && !n.startsWith('.')) } catch { return [] }
  const out: RunSummary[] = []
  for (const d of dirs) {
    const runsDir = path.join(root, d, 'runs')
    let names: string[] = []
    try { names = fs.readdirSync(runsDir) } catch { continue }
    for (const n of names.sort().reverse().slice(0, 50)) {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(runsDir, n, 'run.json'), 'utf8')) as Record<string, unknown>
        out.push({
          dir: n, status: String(j.status ?? ''), startedAt: Number(j.startedAt ?? 0),
          ...(typeof j.endedAt === 'number' ? { endedAt: j.endedAt } : {}), ...(typeof j.durationMs === 'number' ? { durationMs: j.durationMs } : {}),
          ...(typeof j.trigger === 'string' ? { trigger: j.trigger } : {}), ...(typeof j.reason === 'string' ? { reason: j.reason } : {}),
          ...(j.usage && typeof j.usage === 'object' ? { usage: j.usage as RunSummary['usage'] } : {}), ...(typeof j.costUsd === 'number' ? { costUsd: j.costUsd } : {}),
          hasResult: fs.existsSync(path.join(runsDir, n, 'result.md'))
        })
      } catch { /* 读不了的那一条跳过 */ }
    }
  }
  return out.sort((a, b) => b.startedAt - a.startedAt).slice(0, 50)
}

function taskFolder(taskId: string): string | null {
  try {
    const d = fs.readdirSync(schedulesRoot()).find((n) => n.endsWith('-' + taskId) && !n.startsWith('.'))
    return d ? path.join(schedulesRoot(), d) : null
  } catch { return null }
}

function mainWindow(): BrowserWindow | null {
  const wins = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed())
  return wins.find((w) => w.webContents.getURL().startsWith('file:') || w.webContents.getURL().startsWith('http://localhost')) ?? wins[0] ?? null
}

function syncBlocker(): void {
  const busy = (engine?.active().length ?? 0) > 0
  if (busy && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension')
  else if (!busy && blocker !== null) { try { powerSaveBlocker.stop(blocker) } catch { /* 已经停了 */ } blocker = null }
}

function pushView(): void {
  const win = mainWindow()
  if (win && !win.webContents.isDestroyed() && rendererReady) win.webContents.send('schedule:state', currentView())
}

/** 汇报出口：每次运行结束（含失败 / 超时 / 中断）把结果交给助理目录的汇报副本。
 *  由 assistant/ipc.ts 的 registerAssistantHandlers 挂上——这里不直接 import assistant/service（它已经 import 了本文件，会成环）。 */
let reportSink: ((input: PublishInput) => void) | null = null
export function setScheduleReportSink(fn: ((input: PublishInput) => void) | null): void { reportSink = fn }

function publishReport(ev: Extract<EngineEvent, { kind: 'run.finished' }>): void {
  if (!reportSink || ev.outcome === 'not-started') return // 没跑起来的不算一次运行，没有结果可汇报
  const task = engine?.getTask(ev.taskId)
  if (!task) return // 运行中途被删掉的任务：没有名字和提醒设置，不留汇报
  try {
    reportSink({
      task: { id: task.id, name: task.name, notify: task.notify, cli: task.cli, brief: task.brief === true },
      folder: path.basename(taskDirOf(task)),
      runDir: ev.runDir, outputsDir: path.join(taskDirOf(task), 'outputs'),
      outcome: ev.outcome, trigger: ev.trigger, startedAt: ev.startedAt, endedAt: ev.endedAt,
      ...(ev.reason ? { reason: ev.reason } : {})
    })
  } catch (e) { console.warn('[schedule] 汇报副本没生成：', e instanceof Error ? e.message : e) }
}

function onEngineEvent(ev: EngineEvent): void {
  syncBlocker()
  if (ev.kind === 'state.changed' || ev.kind === 'run.finished' || ev.kind === 'task.broken') pushView()
  if (ev.kind === 'run.finished') {
    publishReport(ev)
    const win = mainWindow()
    if (win && !win.webContents.isDestroyed()) win.webContents.send('schedule:finished', { runId: ev.runId, taskId: ev.taskId, outcome: ev.outcome })
  }
}

/** 在 app ready、主窗口创建之后调一次。读盘损坏时不启动引擎（见 store.ts），只记日志。 */
export function registerScheduleService(): void {
  guardedHandle('schedule:rendererReady', () => { rendererReady = true })
  guardedHandle('schedule:list', () => currentView())
  guardedHandle('schedule:prepareRoot', () => prepareRoot())
  guardedHandle('schedule:runs', (_e, id: unknown) => (typeof id === 'string' && /^[a-z0-9]{4,16}$/.test(id) ? runsOf(id) : []))
  guardedHandle('schedule:result', (_e, id: unknown, dir: unknown) => {
    // 只收任务 id 与运行目录名（都过白名单），路径由主进程自己拼，不信渲染层给的任何路径
    if (typeof id !== 'string' || typeof dir !== 'string' || !/^[a-z0-9]{4,16}$/.test(id) || !/^[0-9_-]{8,40}$/.test(dir)) return null
    const folder = taskFolder(id)
    if (!folder) return null
    try { return fs.readFileSync(path.join(folder, 'runs', dir, 'result.md'), 'utf8').slice(0, 200_000) } catch { return null }
  })
  guardedHandle('schedule:delete', (_e, id: unknown) => (engine && typeof id === 'string' ? { ok: deleteTaskAndFiles(id, toolDepsOf(engine)).ok } : { ok: false }))
  guardedHandle('schedule:openFolder', (_e, id: unknown) => { const f = typeof id === 'string' && /^[a-z0-9]{4,16}$/.test(id) ? taskFolder(id) : null; if (f) shell.showItemInFolder(f); return !!f })
  guardedHandle('schedule:enable', (_e, id: unknown) => (engine && typeof id === 'string' ? summarize(engine.enable(id)) : { ok: false }))
  guardedHandle('schedule:pause', (_e, id: unknown) => (engine && typeof id === 'string' ? summarize(engine.pause(id)) : { ok: false }))
  // 「助手简报」开关：只有用户点才会改（AI 的 schedule_* 工具改不了它，见 shared/schedule.ts 的 brief 注释）
  guardedHandle('schedule:setBrief', (_e, id: unknown, on: unknown) => (engine && typeof id === 'string' && typeof on === 'boolean' ? summarize(engine.setBrief(id, on)) : { ok: false }))
  // 「提醒」档：用户在任务详情里选的（failure / always / daily / never）；daily = 单次不亮、每天 18:00 汇总一条
  guardedHandle('schedule:setNotify', (_e, id: unknown, mode: unknown) => (engine && typeof id === 'string' ? setTaskNotify(id, mode, toolDepsOf(engine)) : { ok: false, code: 'not-found' }))
  guardedHandle('schedule:runNow', (_e, id: unknown) => (engine && typeof id === 'string' ? engine.runNow(id) : { ok: false }))
  // 个人助理提醒卡上的「改时间」（人点的，只改 when；改了退回草稿，要再点启用——同 schedule_update 的规矩，见 tools.ts setTaskWhen）
  guardedHandle('schedule:setWhen', (_e, id: unknown, when: unknown) => (engine && typeof id === 'string' ? setTaskWhen(id, when, toolDepsOf(engine)) : { ok: false, code: 'not-found' }))

  if (process.env.EAS_SCHEDULE === '0') { console.log('[schedule] 总开关关闭（EAS_SCHEDULE=0），不调度'); return }

  setUnattendedCheck((sid) => agentSessionOwner(sid) === 'schedule') // 定时运行无人值守：不能借用户开的付费授权窗口
  const store = createScheduleStore(() => path.join(app.getPath('userData'), 'schedules.json'))
  try {
    engine = new ScheduleEngine({
      now: () => Date.now(),
      taskDir: taskDirOf,
      makeRunDir: (task, startedAt) => {
        const dir = path.join(taskDirOf(task), 'runs', stamp(startedAt))
        fs.mkdirSync(dir, { recursive: true })
        return dir
      },
      writeFile: writeAtomic,
      fire: (req) => {
        const win = mainWindow()
        if (!rendererReady || !win || win.webContents.isDestroyed() || win.webContents.isLoading()) return false
        win.webContents.send('schedule:fire', req)
        return true
      },
      stopSession: (id) => stopAgentChatSession(id),
      store,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as NodeJS.Timeout),
      dayStart: (now) => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime() },
      emit: onEngineEvent
    })
  } catch (e) {
    console.error('[schedule] 记录不可用，已停止调度：', e instanceof Error ? e.message : e)
    return
  }
  setScheduleSessionSink({
    attach: (runId, sessionId) => engine?.attachSession(runId, sessionId),
    event: (runId, e) => engine?.onSessionEvent(runId, e),
    exit: (sessionId) => engine?.onSessionExit(sessionId)
  })
  const resume = (): void => engine?.wake()
  powerMonitor.on('resume', resume)
  powerMonitor.on('unlock-screen', resume)
  // 渲染层重载 / 崩溃：在跑的运行都算被中断，ready 标志复位等它重新报到
  app.on('web-contents-created', (_e, wc) => {
    if (wc.getType() !== 'window') return
    wc.on('did-start-navigation', (_ev, _url, _inPlace, isMainFrame) => { if (isMainFrame) rendererReady = false })
    wc.on('render-process-gone', () => { rendererReady = false })
  })
  onConfirmedQuit(() => { engine?.abortAll('应用退出'); engine?.stop() }) // i18n-allow: 内部原因
  // 等主窗口与自检都稳下来再开始（方案：窗口就绪后再等 60 秒；验证时可缩短）
  const delay = verifyMode() && process.env.EAS_SCHEDULE_START_DELAY_MS ? Number(process.env.EAS_SCHEDULE_START_DELAY_MS) : 60_000
  startTimer = setTimeout(() => { startTimer = null; engine?.start() }, Number.isFinite(delay) ? delay : 60_000)
}

function toolDepsOf(eng: ScheduleEngine): ToolDeps {
  return {
    now: () => Date.now(),
    newId: () => { const b = crypto.randomBytes(6); return Array.from(b, (x) => 'abcdefghijklmnopqrstuvwxyz0123456789'[x % 36]).join('') },
    defaultTz: () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    state: () => eng.snapshot(),
    commit: (next) => eng.replaceState(next),
    taskDir: taskDirOf,
    isScheduleRun: (id) => agentSessionOwner(id) === 'schedule',
    stopTaskRuns: (taskId) => eng.abortTask(taskId, '任务已删除'), // i18n-allow: 内部原因
    fs: {
      mkdirp: (d) => { fs.mkdirSync(d, { recursive: true }) },
      writeFile: writeAtomic,
      exists: (p) => fs.existsSync(p),
      move: (from, to) => { fs.renameSync(from, to) }
    }
  }
}

/** 给 mcpBridge 的 workbench 模块用：执行 schedule_* 工具（主进程内，不经渲染层）。引擎没起来时如实告诉 AI */
export async function callScheduleToolFromBridge(name: string, args: unknown, ctx: ToolCtx): Promise<ToolResult> {
  const eng = engine
  if (!eng) return { isError: true, content: [{ type: 'text', text: '定时任务功能当前未启用（总开关关闭，或任务记录损坏已停止调度）。' }] } // i18n-allow: 回给 AI 的工具结果
  return callScheduleTool(name, args, ctx, toolDepsOf(eng))
}

function summarize(r: { ok: true; task: ScheduleTask } | { ok: false; error: string }): { ok: boolean; error?: string; state?: string } {
  return r.ok ? { ok: true, state: r.task.state } : { ok: false, error: r.error }
}

/** 手机上助理提醒卡用（phone/asstRemind.ts）：任务表（带「是不是助理建的」）与四个动作。引擎没起来 = null / 拒绝。
 *  规矩（谁能动什么、运行中不许动）在 asstRemind.ts 判，这里只是把私有的引擎递出去，并在变更后刷新电脑上的面板。 */
export function phoneReminderTasks(): import('../phone/asstRemind.ts').RemindTask[] | null {
  if (!engine) return null
  const snap = engine.snapshot()
  const byAi = new Set(snap.tasks.filter((t) => t.createdBy).map((t) => t.id))
  return currentView().tasks.map((t) => ({ id: t.id, name: t.name, state: t.state, when: t.when, tz: t.tz, nextAt: t.nextAt, last: t.last, running: t.running, byAi: byAi.has(t.id) }))
}
export function phoneReminderAct(op: 'enable' | 'pause' | 'drop' | 'setWhen', id: string, when?: import('../../shared/schedule.ts').When): { ok: true } | { ok: false; code?: string } {
  if (!engine) return { ok: false, code: 'off' }
  let r: { ok: boolean; code?: string }
  if (op === 'enable') r = engine.enable(id)
  else if (op === 'pause') r = engine.pause(id)
  else if (op === 'drop') r = deleteTaskAndFiles(id, toolDepsOf(engine))
  else r = setTaskWhen(id, when, toolDepsOf(engine))
  if (r.ok) pushView()
  return r.ok ? { ok: true } : { ok: false, ...(r.code ? { code: r.code } : {}) }
}

/** 点关闭窗口（红绿灯 / ⌘W）时：还有已启用的定时任务就提醒一次——关窗就是退出，期间到点的不会运行（决策 5A）。
 *  返回 false = 用户取消，不要关。勾「不再提示」写进偏好。⌘Q（用户明确要退出）不走这里，见 index.ts 的调用点。 */
export async function confirmScheduleClose(win: BrowserWindow): Promise<boolean> {
  if (!engine) return true
  const n = engine.snapshot().tasks.filter((t0) => t0.state === 'active').length
  if (!needCloseHint(n, getPrefs().scheduleCloseHintOff)) return true
  const r = await dialog.showMessageBox(win, {
    type: 'warning', buttons: [t('schedule.close.cancel'), t('schedule.close.quit')], defaultId: 0, cancelId: 0,
    message: t('schedule.close.title'), detail: t('schedule.close.detail', { n }), checkboxLabel: t('schedule.close.never'), checkboxChecked: false
  })
  if (r.checkboxChecked) setPref('scheduleCloseHintOff', true)
  return r.response === 1
}

export function stopScheduleService(): void {
  if (startTimer) { clearTimeout(startTimer); startTimer = null }
  engine?.stop()
}
