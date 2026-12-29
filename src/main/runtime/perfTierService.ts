import {onConfirmedQuit} from './quitBoundary.ts'
// 本机档位服务（2026-10-19）：把档位判定（tierPolicy）、启动 / 内存紧张记录（perfHistory）、偏好与 IPC 接到一起。
// 方案：docs/superpowers/plans/2026-10-19-按机器分档的资源预算.md P1。
//
// IPC（都在 installIpcProfiler 之后注册，见 index.ts）：
//   perf:tier          读快照（进了 recoveryAdmission 的 reads）
//   perf:setTier       改档位 → 只转调 prefs.setPerfTierPref（唯一写入口），由它的回调广播 perf:tierChanged
//   perf:startupMark   渲染层「能操作」打点（只进 passive：闲置换窗的候选窗口调用会被准入直接拒）
//   perf:exportSelfCheck / perf:revealSelfCheck   性能自检：不收路径，保存位置只来自主进程弹的对话框
import { app, BrowserWindow, dialog, shell, type WebContents } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { guardedHandle } from '../ipcGuard'
import { getPrefs, onPerfTierPref, setPerfTierPref } from '../prefs'
import { t } from '../i18n.ts'
import { ipcSlowSnapshot } from '../ipcProfiler.ts'
import { ownedSessions } from './ownedSessions.ts'
import { recoveryAdmission } from './recoveryAdmission.ts'
import { effectiveTier, nextFlags, resolveHardware, type HardwareInfo } from './tierPolicy.ts'
import {
  acceptStartup, beginRun, createPressureCounter, loadPerfHistory, savePerfHistory, setCurrentRunPressure, type PerfHistory, judgedStartupsMs
} from './perfHistory.ts'
import { buildSelfCheck, sanitizeCanvasCounts } from './selfCheck.ts'
import { tierBudgets, type PerfTierSnapshot } from '../../shared/perfTier.ts'

interface State {
  file: string
  hw: HardwareInfo
  cpuModel: string
  history: PerfHistory
  /** 本次运行之前的各次运行的紧张次数（判定用；本次运行的在 counter 里） */
  previousRuns: number[]
  counter: ReturnType<typeof createPressureCounter>
  processStartAt: number
  markTaken: boolean
  /** 不可见时已经挂过那一次性 show 监听了（别挂第二个） */
  markDeferred: boolean
  lastKey: string
  lastSavedReport: string | null
  /** 最近一次采样是不是严重紧张（读不到时保持原值） */
  critical: boolean
  fakePressure: 'critical' | null
}
let state: State | null = null

function snapshot(s: State): PerfTierSnapshot {
  const setting = getPrefs().perfTier
  const r = effectiveTier({ hw: s.hw, flags: s.history.flags, setting })
  return {
    tier: r.tier, setting, source: r.source, hardwareTier: r.hardwareTier, autoTier: r.autoTier, reasons: r.reasons,
    budgets: tierBudgets(r.tier),
    hw: { memGB: Math.round((s.hw.memBytes / 1024 ** 3) * 10) / 10, cpus: s.hw.cpus, arch: s.hw.arch, platform: s.hw.platform, cpuModel: s.cpuModel },
    startupsMs: judgedStartupsMs(s.history),
    // 内核压力信号只有 macOS 读得到（readPlatformMetrics.ts）；Windows / Linux 恒为 null
    pressureSupported: process.platform === 'darwin',
    pressureCritical: s.critical,
    live: { sessions: ownedSessions.countKind('agent') }
  }
}

/** 主进程内的档位订阅者（会话预算：档位变低 / 进入严重紧张时收一次超额，2026-10-20 档位 P3） */
const tierListeners = new Set<(snap: PerfTierSnapshot) => void>()
export function onPerfTierChanged(fn: (snap: PerfTierSnapshot) => void): () => void {
  tierListeners.add(fn)
  return () => { tierListeners.delete(fn) }
}

/** 档位或其来由变了才广播（每次存盘都发会让设置页白白重渲染） */
function broadcastIfChanged(s: State): void {
  const snap = snapshot(s)
  const key = [snap.tier, snap.setting, snap.source, snap.reasons.join(','), snap.pressureCritical].join('|')
  if (key === s.lastKey) return
  s.lastKey = key
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('perf:tierChanged', snap)
  for (const fn of tierListeners) { try { fn(snap) } catch { /* 订阅者出错不影响广播 */ } }
}

const save = (s: State): void => { savePerfHistory(s.file, s.history) }

/** 此刻内存是不是严重紧张（后台的磁盘活据此让路） */
export const memoryCritical = (): boolean => state?.critical === true

/** 内存压力采样回调（runtime/ipc.ts 把它挂到资源控制器上）。没初始化前什么都不做 */
export function feedPressure(level: 'normal' | 'warning' | 'critical' | null): void {
  const s = state
  if (!s) return
  // 验收专用：EAS_PERF_FAKE_PRESSURE=critical 一直报严重紧张（只认验收实例且未打包，同 resolveHardware 的口径）
  if (s.fakePressure) level = s.fakePressure
  // 进入 / 离开严重紧张都要广播（网页节点据此硬收 / 放行等名额的）；读不到（null）保持原状
  if (level !== null && (level === 'critical') !== s.critical) { s.critical = level === 'critical'; broadcastIfChanged(s) }
  if (!s.counter.feed(level)) return
  const n = s.counter.count()
  s.history = setCurrentRunPressure(s.history, n)
  // 本次运行里第 3 次进入严重紧张：当场重判（nextFlags 会降档）并广播
  s.history = { ...s.history, flags: nextFlags({ startupsMs: judgedStartupsMs(s.history), pressureRuns: s.previousRuns, currentRunPressure: n, flags: s.history.flags }) }
  save(s)
  broadcastIfChanged(s)
}

/** 当前档位快照；服务还没起（启动极早期）返回 null，调用方按「标准」处理 */
export function currentPerfTier(): PerfTierSnapshot | null {
  return state ? snapshot(state) : null
}

function workbenchOnly(sender: WebContents, frame: unknown): BrowserWindow {
  const win = BrowserWindow.fromWebContents(sender)
  if (frame !== sender.mainFrame || !win) throw Error('Only workbench may call perf IPC')
  return win
}

export function registerPerfTierHandlers(): void {
  const realHw: HardwareInfo = { memBytes: os.totalmem(), cpus: os.cpus().length, arch: process.arch, platform: process.platform }
  const loaded = loadPerfHistory(path.join(app.getPath('userData'), 'perf-history.json'))
  const run = beginRun(loaded)
  const s: State = {
    file: path.join(app.getPath('userData'), 'perf-history.json'),
    hw: resolveHardware(realHw, process.env, app.isPackaged),
    cpuModel: os.cpus()[0]?.model ?? '',
    history: run.history,
    previousRuns: run.previousRuns,
    counter: createPressureCounter(),
    processStartAt: Date.now() - process.uptime() * 1000,
    markTaken: false, markDeferred: false,
    lastKey: '',
    lastSavedReport: null,
    critical: false,
    fakePressure: process.env.EAS_VERIFY === '1' && !app.isPackaged && process.env.EAS_PERF_FAKE_PRESSURE === 'critical' ? 'critical' : null
  }
  // 启动时按上几次的记录重判一次（回差状态在 flags 里），本次运行开的那一格一起落盘
  s.history = { ...s.history, flags: nextFlags({ startupsMs: judgedStartupsMs(s.history), pressureRuns: s.previousRuns, currentRunPressure: 0, flags: s.history.flags }) }
  save(s)
  state = s
  s.lastKey = ((): string => { const x = snapshot(s); return [x.tier, x.setting, x.source, x.reasons.join(','), x.pressureCritical].join('|') })()
  onPerfTierPref(() => broadcastIfChanged(s))
  onConfirmedQuit(() => save(s))

  guardedHandle('perf:tier', (e) => { workbenchOnly(e.sender, e.senderFrame); return snapshot(s) })

  guardedHandle('perf:setTier', (e, value: unknown) => {
    workbenchOnly(e.sender, e.senderFrame)
    setPerfTierPref(value) // 非法值在里面原样返回、不广播
    return snapshot(s)
  })

  // 「能操作」打点。防污染：每个进程只收第一条；闲置换窗的候选窗口不收（准入那一层已经拒，这里再判一次）；
  // > 60 秒由 acceptStartup 丢弃；版本变了之后的第一次**也记**，但带 upgrade 标记、不进降档判定。
  //
  // **窗口还没显示时不是「拒」，是「等它显示」**（2026-11-14 改）：原来那一版把 `markTaken = true`
  // 写在可见性检查之前，于是「渲染层打点跑在 window 显示之前」这个竞态会让**这一次运行的启动耗时永久丢掉**
  // —— 既拒了这一条，又立下了「本进程已打过点」。真机验收里两轮一红一绿只差几百毫秒，就是它。
  // 而「升级后第一次有多慢」恰恰是最该留下的那个数字，丢不起。
  const takeMark = (): { recorded: boolean; why?: string; ms?: number } => {
    const ms = Date.now() - s.processStartAt
    const r = acceptStartup(s.history, { ms, tier: snapshot(s).tier, version: app.getVersion() })
    s.history = r.history
    save(s)
    return { recorded: r.recorded, why: r.why, ms: Math.round(ms) }
  }
  guardedHandle('perf:startupMark', (e) => {
    const win = workbenchOnly(e.sender, e.senderFrame)
    if (s.markTaken) return { recorded: false, why: 'already' }
    // 候选窗口（闲置换窗）是这个窗口的身份，不会随时间变 —— 照旧当场拒，并占住 markTaken
    if (recoveryAdmission.isCandidate(e.sender.id)) { s.markTaken = true; return { recorded: false, why: 'candidate' } }
    // 不可见是**暂时**的：挂一次性 show，显示那一刻再量。期间 markTaken 保持为假，
    // 所以万一渲染层又打一次点也不会被「already」吞掉（真正的单次保证在下面那句 once 里）
    if (!win.isVisible() || win.isMinimized()) {
      if (!s.markDeferred) {
        s.markDeferred = true
        win.once('show', () => { if (!s.markTaken) { s.markTaken = true; takeMark() } })
      }
      return { recorded: false, why: 'deferred' }
    }
    s.markTaken = true
    return takeMark()
  })

  guardedHandle('perf:exportSelfCheck', async (e, counts: unknown) => {
    const win = workbenchOnly(e.sender, e.senderFrame)
    const text = buildSelfCheck({
      version: app.getVersion(), platform: process.platform, osRelease: os.release(), arch: process.arch,
      // 总内存与核数用档位判定时的那份读数（验收伪造硬件时两者一致）；可用内存是此刻的真实值
      cpuModel: s.cpuModel, cpus: s.hw.cpus, memTotalBytes: s.hw.memBytes, memFreeBytes: Math.min(os.freemem(), s.hw.memBytes),
      tier: snapshot(s), pressureRuns: [...s.previousRuns, s.counter.count()], canvas: sanitizeCanvasCounts(counts), slowIpc: ipcSlowSnapshot(5)
    }, t)
    const d = new Date()
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`
    const fileName = `${t('settings.runtime.tier.fileName')}-${stamp}.txt`
    // 验收专用：原生「另存为」脚本点不了。只在验收实例且未打包时认 EAS_VERIFY_SAVE_DIR，直接存进去（同 resolveHardware 的口径）
    const verifyDir = process.env.EAS_VERIFY === '1' && !app.isPackaged ? process.env.EAS_VERIFY_SAVE_DIR : undefined
    const picked = verifyDir
      ? { canceled: false, filePath: path.join(verifyDir, fileName) }
      : await dialog.showSaveDialog(win, {
          defaultPath: path.join(app.getPath('downloads'), fileName),
          filters: [{ name: t('settings.runtime.tier.fileType'), extensions: ['txt'] }]
        })
    if (picked.canceled || !picked.filePath) return { ok: false, canceled: true }
    try {
      fs.writeFileSync(picked.filePath, text)
      s.lastSavedReport = picked.filePath
      return { ok: true }
    } catch {
      return { ok: false, canceled: false }
    }
  })

  // 「在访达中显示」：只认上一次自己保存的那份，不收渲染层传来的路径
  guardedHandle('perf:revealSelfCheck', (e) => {
    workbenchOnly(e.sender, e.senderFrame)
    if (s.lastSavedReport && fs.existsSync(s.lastSavedReport)) shell.showItemInFolder(s.lastSavedReport)
    return { ok: !!s.lastSavedReport }
  })
}
