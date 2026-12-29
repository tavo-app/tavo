import { BrowserWindow, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { guardedHandle } from '../ipcGuard.ts'
import { getPrefs } from '../prefs'
import { runManagedTask } from '../runtime/sessionStartup.ts'
import { currentLangValue, tm } from '../../shared/i18n/current.ts'
import type { CloudNode } from '../../shared/cloudExecution.ts'
import { IDLE_SETUP, type SetupAction, type SetupDownReason, type SetupView } from '../../shared/cloudMachineSetup.ts'
import type { CloudMachineStore } from './machines.ts'
import { MachineSetup } from './machineSetup.ts'
import { provisionScript } from './provisionScript.ts'
import { askAdvice, ADVICE_SYSTEM } from './setupAdvice.ts'
import { ownAlias, runBootstrap, type BootstrapRun } from './sshBootstrap.ts'
import { ensurePublicKey, knownHostKeys, pendingRootKeys, rememberHostKeys, scanHostKeys, sshFiles } from './sshDirect.ts'

/** 「填 IP 就能用」的 Electron 接线（2026-12-21）：状态机在 machineSetup.ts，这里只把真的 SSH / 存储 / AI / 通知接上去。 */
export interface SetupIpcDeps {
  store: CloudMachineStore
  rpc(node: CloudNode, body: Record<string, unknown>): Promise<unknown>
  machinesChanged(): void
  runnerSources(): { runnerSource: string; runnerTasksSource: string }
}

/** 先看端口通不通，好分清「IP 错 / 没开机 / 安全组没放行」和「通了但不是 SSH」。不发任何数据。 */
export function reachPort(host: string, port: number, timeout = 8000): Promise<'open' | SetupDownReason> {
  return new Promise(resolve => {
    const s = net.connect({ host, port, family: 4 })
    const done = (r: 'open' | SetupDownReason): void => { s.destroy(); resolve(r) }
    s.setTimeout(timeout, () => done('timeout'))
    s.once('connect', () => done('open'))
    s.once('error', (e: NodeJS.ErrnoException) => done(e.code === 'ECONNREFUSED' ? 'refused' : e.code === 'ETIMEDOUT' ? 'timeout' : 'unreachable'))
  })
}
/** 对方连上后自己先说的那一行版本（`SSH-2.0-…`）。只听不说，用来猜是不是 Mac；没等到就空串。 */
export function readBanner(host: string, port: number, timeout = 3000): Promise<string> {
  return new Promise(resolve => {
    const s = net.connect({ host, port, family: 4 })
    let text = ''
    const done = (): void => { s.destroy(); resolve(/^SSH-[^\r\n]{1,250}/m.exec(text)?.[0].trimEnd() ?? '') }
    s.setTimeout(timeout, done)
    s.setEncoding('latin1').on('data', (d: string) => { text = (text + d).slice(0, 4096); if (/^SSH-[^\n]*\n/m.test(text) || text.length >= 4096) done() })
    s.once('error', done).once('end', done)
  })
}
/** SSH 登录 / 安装走统一准入，能在运行中心看到；名字里不带 IP。 */
function managedRun(input: BootstrapRun): ReturnType<typeof runBootstrap> {
  return runManagedTask({ id: 'cloud-setup:' + randomUUID(), windowId: null, projectId: null, name: tm('cloud.setup.task'), interactive: true, signal: input.signal,
    cost: { cpu: 1, memoryBytes: 64 * 1024 ** 2 },
    start: async signal => { const result = runBootstrap({ ...input, signal }); return { result, completed: result.then(() => {}, () => {}) } } })
}

/** 谁正开着这个向导（同一个窗口里弹层和设置页可能各开一份） */
const watching = new Map<number, number>()
function attend(wc: WebContents, on: boolean): void {
  const id = wc.id, n = (watching.get(id) ?? 0) + (on ? 1 : -1)
  if (on && !watching.has(id)) {
    wc.once('destroyed', () => watching.delete(id))
    // 刷新页面时界面来不及说「不看了」：归零，不然之后装好 / 失败都不再通知
    wc.on('did-navigate', () => { if (watching.has(id)) watching.set(id, 0) })
  }
  // 归零也留着键：监听只挂一次
  watching.set(id, Math.max(0, n))
}
async function notify(kind: 'done' | 'failed'): Promise<void> {
  if ([...watching.values()].some(n => n > 0) || getPrefs().focusMode) return
  try {
    const { Notification } = await import('electron')
    if (!Notification.isSupported()) return
    // 锁屏可见：不带 IP、不带机器名
    const n = new Notification({ title: tm(`cloud.setup.notify.${kind}Title`), body: tm(`cloud.setup.notify.${kind}Body`) })
    n.on('click', () => { const w = BrowserWindow.getAllWindows().find(x => !x.isDestroyed()); if (w) { w.show(); w.focus() } })
    n.show()
  } catch { /* 通知失败不影响结果：再打开向导能看到 */ }
}
function broadcast(view: SetupView): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('cloudMachines:setupChanged', view)
}

const ACTIONS: readonly string[] = ['connect', 'login', 'install', 'paste', 'use-password', 'retry', 'ask', 'approve', 'decline', 'reset', 'attend'] satisfies SetupAction['type'][]
const SWEEP_DELAY_MS = 30_000
let setup: MachineSetup | undefined
export function registerMachineSetup(d: SetupIpcDeps): void {
  const machine = (): MachineSetup => setup ??= new MachineSetup({
    supported: process.platform !== 'win32',
    reach: reachPort, banner: readBanner, localUser: () => os.userInfo().username, scan: scanHostKeys, remember: rememberHostKeys, publicKey: ensurePublicKey, alias: ownAlias, run: managedRun, rootKeys: pendingRootKeys,
    known: async (host, port) => ({ own: await knownHostKeys(sshFiles().knownHosts, host, port), user: await knownHostKeys(path.join(os.homedir(), '.ssh', 'known_hosts'), host, port) }),
    script: input => provisionScript({ ...input, ...d.runnerSources() }),
    rpc: d.rpc, store: d.store,
    advise: (input, cli, signal) => askAdvice(async which => {
      // 动态引：briefService 牵着运行时调度那一串，没点「让 AI 看看」之前不付这个启动成本
      const { oneShotRunner } = await import('../assistant/briefService.ts')
      return oneShotRunner(which, { system: ADVICE_SYSTEM, taskName: () => tm('cloud.setup.adviceTask'), idPrefix: 'cloud-setup-advice', interactive: true, timeoutMs: 120_000 })
    }, { ...input, lang: currentLangValue() === 'en' ? 'en' : 'zh' }, cli, signal),
    defaultName: mac => {
      const taken = new Set(d.store.list().map(v => v.machine?.name)), base = tm(mac ? 'cloud.setup.defaultMacName' : 'cloud.setup.defaultName')
      for (let n = 1; ; n++) { const name = n === 1 ? base : `${base} ${n}`; if (!taken.has(name)) return name }
    },
    changed: broadcast, machinesChanged: d.machinesChanged, notify: kind => { void notify(kind) },
  })
  // 上次贴过临时公钥、没来得及删就退出了：开机一会儿后补删。没有这种记录（绝大多数情况）就什么都不做
  setTimeout(() => { if (process.platform !== 'win32' && pendingRootKeys.list().length) void machine().sweep() }, SWEEP_DELAY_MS).unref()
  guardedHandle('cloudMachines:setupGet', (): SetupView => setup?.get() ?? IDLE_SETUP)
  guardedHandle('cloudMachines:setupAct', (e, raw: unknown): SetupView => {
    const a = raw as SetupAction | null
    if (!a || typeof a !== 'object' || !ACTIONS.includes(a.type)) return setup?.get() ?? IDLE_SETUP
    if (a.type === 'attend') { attend(e.sender, a.on === true); return setup?.get() ?? IDLE_SETUP }
    return machine().act(a)
  })
}
