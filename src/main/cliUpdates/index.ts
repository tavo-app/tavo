import {onConfirmedQuit} from '../runtime/quitBoundary.ts'
import { guardedHandle } from '../ipcGuard'
import { app, BrowserWindow } from 'electron'
import path from 'node:path'
import { CliUpdateManager, CLI_IDS } from './manager.ts'
import { latestVersion, systemVersion, verifyVersion } from './packages.ts'
import { managedStage } from './managedStage.ts'
import { relaunchDue, RELAUNCH_WINDOW_MS } from './restart.ts'
import { setManagedCliPaths } from '../probeEnv.ts'
import type { UpdatableCli } from '../../shared/cliUpdates.ts'

/** `whenFirstRunChosen`：首启选择确认之后（已确认过的当场）调一次（index.ts 注入；首启 C 期任务 6）。
 *  refreshVersions 会起 `claude --version` / `codex --version`：新装等确认之后才跑（设计稿 4.1「--version 挪到确认之后」） */
export function registerCliUpdateHandlers(o: { whenFirstRunChosen: (fn: () => void) => void }): void {
  const root = path.join(app.getPath('userData'), 'cli-versions')
  let bootPins: Map<string,string> | undefined = new Map()
  const manager = new CliUpdateManager(root, {
    latest: latestVersion,
    // 下载/校验走应用级托管任务（首次检查在启动 30 秒后，资源管理器那时已装好）。
    stage: (id, version, signal, onProgress) => managedStage(root, id, version, signal, { onProgress }),
    verify: (id, version) => verifyVersion(root, id, version, bootPins),
    systemVersion,
    changed: () => {
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('cliUpdates:changed', manager.snapshot())
    }
  })
  try { setManagedCliPaths(manager.boot(), bootPins) }
  catch (e) { setManagedCliPaths([]); console.error('[cliUpdates] 无法保存更新状态，保留系统 CLI', e) }
  finally { bootPins = undefined }
  // 30 秒首查与轮询都挂在 ready 后面，一并推后（确认晚于 30 秒的，确认那一下就查一次）。
  // **确认之前任何通道都不等 ready**（修订 1，裁定 4）：ready 要到确认才会落，等它就是把调用方挂到确认为止 —— 当场回此刻的快照（没有版本号）
  let confirmed = false
  const ready = new Promise<void>((resolve) => o.whenFirstRunChosen(() => { confirmed = true; resolve() })).then(() => manager.refreshVersions())
  const validId = (id: unknown): id is UpdatableCli => CLI_IDS.includes(id as UpdatableCli)
  guardedHandle('cliUpdates:get', async () => {
    if (!confirmed) return manager.snapshot()
    await ready
    return manager.snapshot()
  })
  guardedHandle('cliUpdates:setEnabled', async (_e, id: unknown, value: unknown) => {
    if (!validId(id) || typeof value !== 'boolean') throw new Error('无效 CLI 更新设置')
    manager.setEnabled(id, value)
    if (value) void ready.then(() => manager.check(id))
    return manager.snapshot()
  })
  guardedHandle('cliUpdates:retry', async (_e, id: unknown) => {
    if (!validId(id)) throw new Error('无效 CLI')
    if (!confirmed) return manager.snapshot()
    await ready
    void manager.check(id)
    return manager.snapshot()
  })
  guardedHandle('cliUpdates:rollback', (_e, id: unknown) => {
    if (!validId(id)) throw new Error('无效 CLI')
    manager.rollback(id)
    return manager.snapshot()
  })
  // 下面五条是「看得见的更新」（2026-12-21）：检查 / 立即更新 / 取消 / 稍后 / 重启生效。
  // 同样只认 codex、claude，不接路径、包名、URL、命令；进展靠 cliUpdates:changed 推，不挂着等。
  guardedHandle('cliUpdates:check', (_e, id: unknown) => {
    if (!validId(id)) throw new Error('无效 CLI')
    if (confirmed) void ready.then(() => manager.check(id, true))
    return manager.snapshot()
  })
  guardedHandle('cliUpdates:update', (_e, id: unknown) => {
    if (!validId(id)) throw new Error('无效 CLI')
    if (confirmed) void ready.then(() => manager.update(id))
    return manager.snapshot()
  })
  guardedHandle('cliUpdates:cancel', (_e, id: unknown) => {
    if (!validId(id)) throw new Error('无效 CLI')
    manager.cancel(id)
    return manager.snapshot()
  })
  guardedHandle('cliUpdates:dismiss', (_e, id: unknown, forGood: unknown) => {
    if (!validId(id)) throw new Error('无效 CLI')
    manager.dismiss(id, forGood === true)
    return manager.snapshot()
  })
  // 重启生效：走正常退出流程（有没存的草稿照样会问），确认退出那一刻才登记「退出后再起来」。
  // 用户在确认框里取消的话，过了时限这次请求作废，之后他自己退出不会莫名其妙又弹回来。
  // 验收实例不重启：重启出来的进程不在实例登记表里，没人收。
  let relaunchAt = 0
  guardedHandle('cliUpdates:restart', () => {
    if (process.env.EAS_VERIFY && !app.isPackaged) return false
    relaunchAt = Date.now()
    app.quit()
    return true
  })
  // 启动后及每 6 小时检查。自动更新关着的只读一次官方版本号（给「有新版本」提示用），不下载；开着的查到就下载。
  const check = (): void => { void ready.then(() => Promise.all(CLI_IDS.map(id => manager.check(id)))) }
  const initial = setTimeout(check, 30_000)
  const timer = setInterval(check, 6 * 60 * 60_000)
  initial.unref(); timer.unref()
  onConfirmedQuit(() => {
    clearTimeout(initial); clearInterval(timer); manager.stop()
    if (relaunchDue(relaunchAt, Date.now(), RELAUNCH_WINDOW_MS)) app.relaunch()
  })
}
