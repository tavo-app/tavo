// S4（2026-09-14 评审）：有副作用的 IPC 只接受"某个 BrowserWindow 的主 frame"发来的调用。
// 子 frame、没有窗口的 webContents（webview guest、OOPIF 面板）一律拒——
// 和 runtime/ipc.ts 里逐个手写的那句是同一条规则，这里收成一处。
import { ipcMain, BrowserWindow, type IpcMainInvokeEvent, type IpcMainEvent, type WebContents } from 'electron'
import { isWorkbenchSender, runAdmitted, type GuardEvent } from './ipcGuardCore.ts'
export { isWorkbenchSender, setIpcAdmission } from './ipcGuardCore.ts'

const check = (event: GuardEvent): boolean => isWorkbenchSender<WebContents>(event, wc => BrowserWindow.fromWebContents(wc))

/** ipcMain.handle 的守卫版：不是工作台主 frame 发来的，抛错给调用方。
 *  再过一道准入（首启 C 期任务 6）：首启选择确认之前，起会话 / 起终端 / 装插件 / 登记项目的通道抛错（名单在 firstRunAdmission.ts）。
 *  **能起东西的入口只许用 guardedHandle 登记**：guardedOn / ipcMain.* 不过准入（firstRunAdmissionCoverage.test.ts 扫着）。 */
export function guardedHandle(channel: string, handler: (event: IpcMainInvokeEvent, ...args: any[]) => unknown): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (!check(event)) throw new Error('仅工作台可调用 ' + channel)
    return runAdmitted(channel, () => handler(event, ...args), args)
  })
}
/** ipcMain.on 的守卫版：不是工作台主 frame 发来的，静默丢弃（没有返回通道可报）。 */
export function guardedOn(channel: string, listener: (event: IpcMainEvent, ...args: any[]) => void): void {
  ipcMain.on(channel, (event, ...args) => { if (check(event)) listener(event, ...args) })
}
/** 只读的同步查询（渲染层 sendSync）的守卫版：工作台主 frame 发来的回 compute()，别的发送方回 fallback。
 *  不能用 guardedOn：它对非工作台静默丢弃、不设 returnValue，发送方的 sendSync 会一直卡着（2026-11-28，i18n:lang） */
export function guardedSyncValue<T>(channel: string, compute: () => T, fallback: T): void {
  ipcMain.on(channel, (event) => { event.returnValue = check(event) ? compute() : fallback })
}
