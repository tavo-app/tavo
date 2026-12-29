import {recoveryAdmission} from './runtime/recoveryAdmission.ts'
// IPC 耗时埋点：把「哪个 handler 卡住了主进程」变成事实，而不是猜。
//
// 为什么需要：用户报 Windows 上「点击打开网址」「关终端」会未响应，
// 而同一份代码在 macOS 上实测全都是毫秒级（probePaths 0.1ms、切视图 1ms）。
// 平台差异查不出来 —— Windows 的文件 I/O 更慢、杀毒软件实时扫描会把每次
// statSync 拖到几十毫秒、起外部进程的开销也大一个量级。
//
// **主进程的 ipcMain.handle 是同步执行的**：一个 handler 卡 300ms，
// 这 300ms 内所有窗口的所有 IPC 全部排队，表现就是整个界面冻住。
// 所以只要记下「每个 handler 花了多久」，就能直接指认是哪一个。
//
// **「慢」不等于「堵」**（2026-12-22）：上面说的只对同步那段成立，等 CLI 回话 2 秒并不堵。所以每条慢调用后面都带两个数：
//   `停顿`＝这次调用期间主进程真正停了多久（含别人造成的），`自己`＝它自己同步跑了多久。
// 主进程停 100ms 以上另记一条 `停顿 …`，写明是谁在跑（runtime/mainStall.ts）。查卡顿先看这种行。
//
// 开销：两次取时间 + 一个比较，有 IPC 活动时每 50ms 一次空计时器。慢调用才写文件，正常调用零 I/O。
import { app, ipcMain } from 'electron'
import fs from 'fs'
import path from 'path'
import { createStallWatch } from './runtime/mainStall.ts'

/** 超过这个毫秒数才记 —— 正常调用都在 1ms 上下，100ms 已经是肉眼可感的卡顿 */
const SLOW_MS = 100
/** 日志封顶，防止长跑把磁盘写满 */
const CAP = 512_000

let enabled = false
let logPath = ''
/** 每个 channel 的累计统计，退出时汇总一次 —— 单看慢调用会漏掉「每次 30ms 但一秒十次」那种 */
const stats = new Map<string, { n: number; total: number; max: number; sync: number }>()
const stalled = { n: 0, total: 0, max: 0 }

function write(line: string): void {
  try {
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > CAP) fs.writeFileSync(logPath, '')
    fs.appendFileSync(logPath, line + '\n')
  } catch {
    /* 日志写不进去不该影响主流程 */
  }
}

/** 包装 ipcMain.handle / ipcMain.on，给每次调用计时。
 *
 *  它替换的是注册函数本身，所以**只能包到它之后注册的通道**。
 *
 *  所以 index.ts 里它是 `whenReady()` 内的**第一句**，排在 registerMcpBridge()
 *  之前 —— 这样全部业务通道都被计时。**新增的 registerXxxHandlers() 一律放在它
 *  之后**，否则那组 IPC 会悄悄不被计时，而且没有任何报错。
 *
 *  历史（留着是因为老日志会误导人）：2026-09-01 之前它排在十几个
 *  registerXxxHandlers() 后面，mcp / plugins / secrets / skill / agentInstall /
 *  hook / roles / wiki / skillLibrary / dict / rules 那批的耗时从来没进过
 *  ipc-slow.log。**那之前的日志里「没有某条通道」不等于它不慢。** */
export function installIpcProfiler(): void {
  if (enabled) return
  enabled = true
  logPath = path.join(app.getPath('userData'), 'ipc-slow.log')
  write(`\n=== ${new Date().toISOString()} 启动 · 平台 ${process.platform} · 阈值 ${SLOW_MS}ms ===`)

  const watch = createStallWatch({
    onStall: ({ ms, cpuMs, by, open }) => {
      stalled.n++
      stalled.total += ms
      stalled.max = Math.max(stalled.max, ms)
      const who = by.length ? by.join(',') : open.length ? `不在同步段，当时没回话的 ${open.slice(0, 5).join(',')}` : '不在 IPC 里'
      write(`${new Date().toISOString()} 停顿 ${Math.round(ms)}ms · CPU ${Math.round(cpuMs)}ms · ${who}`)
    }
  })

  /** 计一次调用；返回的 `returned` 在处理函数交回控制权时调，`end` 在有结果时调 */
  const time = (ch: string): { returned(): void; end(): void } => {
    const t0 = Date.now(), call = watch.enter(ch)
    return {
      returned: call.returned,
      end() {
        const ms = Date.now() - t0, { syncMs, stalledMs } = call.done()
        const s = stats.get(ch) ?? { n: 0, total: 0, max: 0, sync: 0 }
        s.n++
        s.total += ms
        s.sync += syncMs
        if (ms > s.max) s.max = ms
        stats.set(ch, s)
        if (ms >= SLOW_MS) write(`${new Date().toISOString()} ${ms}ms ${ch} · 停顿 ${Math.round(stalledMs)}ms · 自己 ${Math.round(syncMs)}ms`)
      }
    }
  }

  const origHandle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = ((ch: string, fn: (...a: unknown[]) => unknown) =>
    origHandle(ch, async (...args: unknown[]) => {
      const id=(args[0] as {sender?:{id:number}})?.sender?.id??-1
      const finish=recoveryAdmission.enter(id,ch)
      const t = time(ch)
      try {
        const out = (fn as (...a: unknown[]) => unknown)(...args)
        t.returned()
        return await out
      } finally {
        finish();t.end()
      }
    })) as typeof ipcMain.handle

  const origOn = ipcMain.on.bind(ipcMain)
  ipcMain.on = ((ch: string, fn: (...a: unknown[]) => void) =>
    origOn(ch, (...args: unknown[]) => {
      const event=args[0] as {sender?:{id:number};returnValue?:unknown}
      let finish:()=>void
      try{finish=recoveryAdmission.enter(event?.sender?.id??-1,ch)}catch{event.returnValue=false;return}
      const t = time(ch)
      try {
        ;(fn as (...a: unknown[]) => void)(...args)
      } finally {
        finish();t.end()
      }
    })) as typeof ipcMain.on
}

/** 本次运行里最慢的几个通道（单次超过阈值的，按最长一次排序），只给通道名与数字。性能自检用（2026-10-19） */
export function ipcSlowSnapshot(limit = 5): { ch: string; n: number; maxMs: number }[] {
  return [...stats.entries()]
    .filter(([, s]) => s.max >= SLOW_MS)
    .map(([ch, s]) => ({ ch, n: s.n, maxMs: s.max }))
    .sort((a, b) => b.maxMs - a.maxMs)
    .slice(0, limit)
}

/** 退出时把累计统计写一份。**按总耗时排序，不是按单次最慢** ——
 *  「每次 30ms 但被调了一千次」比「一次 500ms」更能解释持续卡顿。 */
export function flushIpcProfile(): void {
  if (!enabled || stats.size === 0) return
  const rows = [...stats.entries()]
    .map(([ch, s]) => ({ ch, ...s, avg: s.total / s.n }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 25)
  write(`--- 主进程停顿 ≥100ms：${stalled.n} 次，合计 ${Math.round(stalled.total)}ms，最长 ${Math.round(stalled.max)}ms ---`)
  write(`--- 累计（按总耗时排序，前 ${rows.length} 名）---`)
  for (const r of rows) {
    write(`  ${String(Math.round(r.total)).padStart(7)}ms 合计  ${String(r.n).padStart(5)} 次  ` +
      `均 ${r.avg.toFixed(1)}ms  峰 ${r.max}ms  自己 ${Math.round(r.sync)}ms  ${r.ch}`)
  }
}
