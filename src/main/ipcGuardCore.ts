// ipcGuard 的纯判定部分（零 electron，可测）：主 frame 且归属某个窗口才算工作台发来的。
export type GuardEvent = { senderFrame: unknown; sender: { mainFrame: unknown } }
export function isWorkbenchSender<W>(event: GuardEvent, fromWebContents: (wc: W) => unknown): boolean {
  if (event.senderFrame !== event.sender.mainFrame) return false
  return !!fromWebContents(event.sender as unknown as W)
}

/** guardedHandle 的准入回调（首启 C 期任务 6：index.ts 注入 firstRunAdmission.beforeFirstRun）。
 *  回 true = 照常跑；false = 抛错；`{ stub }` = 不调 handler、原样回这个值（确认前的只读查询，修订 1）。
 *  **缺省放行**：没注入（单测、Island Lab 之类）时行为与加这道闸之前一字不差。 */
export type IpcAdmission = (channel: string, args: readonly unknown[]) => boolean | { stub: unknown }
let admission: IpcAdmission | null = null
export function setIpcAdmission(fn: IpcAdmission | null): void {
  admission = fn
}
/** 过了准入才跑 run；拒绝时抛错、run 一次都不调（错误只进调用方的日志，不上界面）；替身时原样回替身 */
export function runAdmitted<T>(channel: string, run: () => T, args: readonly unknown[] = []): T {
  const v = admission ? admission(channel, args) : true
  if (v === false) throw new Error('首启选择确认之前不能调用 ' + channel) // i18n-allow: 只进日志
  if (v !== true) return v.stub as T
  return run()
}
