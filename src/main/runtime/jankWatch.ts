// 卡顿密集时给主窗口的渲染进程录 5 秒 CPU 采样，写明卡在哪段代码（纯逻辑与动机见 jankProfile.ts）。
// 平时零开销：没有轮询，只在黑匣子收到 longtask 时数一下。产物只存本机 userData/diagnostics/，黑匣子里记一行 `jank`。
import { app, type BrowserWindow } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CpuProfileLike } from './idleWatchdogPolicy.ts'
import { blameJank, CLOCK_MARK, createJankPolicy, jankLine, renderCost, type LongTask, type PerfMetrics } from './jankProfile.ts'

export interface JankWatchDeps {
  window: () => BrowserWindow | null
  log: (what: string) => void
  outDir?: string
  recordMs?: number
}

/** 返回「来了一次卡顿」的入口 */
export function createJankWatch(deps: JankWatchDeps): (task: LongTask) => void {
  // 10 秒里卡 5 次才算密集；隔 30 分钟、一次运行 6 份：样本散在一天里，也不会反复打扰
  const policy = createJankPolicy({ count: 5, windowMs: 10_000, cooldownMs: 30 * 60_000, maxCaptures: 6 })
  let capturing = false
  let tasks: LongTask[] = []

  const capture = async (win: BrowserWindow): Promise<void> => {
    const dbg = win.webContents.debugger
    if (dbg.isAttached()) return // 空闲看门狗或开发者工具正在用，不抢
    try {
      dbg.attach('1.3')
      const metrics = async (): Promise<PerfMetrics> => (await dbg.sendCommand('Performance.getMetrics')) as PerfMetrics
      await dbg.sendCommand('Performance.enable')
      const before = await metrics()
      await dbg.sendCommand('Profiler.enable')
      await dbg.sendCommand('Profiler.setSamplingInterval', { interval: 1000 })
      await dbg.sendCommand('Profiler.start')
      const clock = (await dbg.sendCommand('Runtime.evaluate', { expression: CLOCK_MARK, returnByValue: true })) as { result?: { value?: number } }
      await new Promise((r) => setTimeout(r, deps.recordMs ?? 5000))
      const { profile } = (await dbg.sendCommand('Profiler.stop')) as { profile: CpuProfileLike }
      // 机器被别的程序占满时，同样的操作也会卡几十次（2026-12-22 实测），不写负载就会错怪代码
      const load = Math.round(os.loadavg()[0])
      const cost = renderCost(before, await metrics())
      await new Promise((r) => setTimeout(r, 300)) // 最后一次卡顿的上报晚一点才到
      const blame = blameJank(profile, tasks, clock.result?.value ?? 0), dir = deps.outDir ?? path.join(app.getPath('userData'), 'diagnostics')
      const base = path.join(dir, `jank-${new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}`)
      await fs.promises.mkdir(dir, { recursive: true })
      await fs.promises.writeFile(base + '.cpuprofile', JSON.stringify(profile))
      await fs.promises.writeFile(base + '.json', JSON.stringify({ ...blame, cost, load, cores: os.availableParallelism() }, null, 1))
      deps.log(`${jankLine(blame)} · 5 秒里算样式 ${cost.styleMs}ms、排版 ${cost.layoutMs}ms · 机器负载 ${load}/${os.availableParallelism()} 核 → ${path.basename(base)}`) // i18n-allow: 本机诊断日志
    } catch (e) {
      deps.log(`没录成：${e instanceof Error ? e.message : String(e)}`) // i18n-allow: 本机诊断日志
    } finally {
      try { if (dbg.isAttached()) dbg.detach() } catch { /* 已经脱开 */ }
    }
  }

  return (task) => {
    if (capturing) { tasks.push(task); return }
    if (!policy.hit(performance.now())) return
    const win = deps.window()
    if (!win || win.isDestroyed()) return
    capturing = true
    tasks = []
    void capture(win).finally(() => { capturing = false })
  }
}
