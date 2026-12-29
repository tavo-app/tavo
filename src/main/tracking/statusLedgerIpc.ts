// 状态账的 IPC：读（启动恢复）与写（渲染层每次状态变化整集合写入）。存储规则见 statusLedger.ts。
import { app } from 'electron'
import { join } from 'node:path'
import { guardedHandle } from '../ipcGuard'
import { createLedgerStore } from './statusLedger.ts'

let store: ReturnType<typeof createLedgerStore> | null = null
const get = (): ReturnType<typeof createLedgerStore> =>
  (store ??= createLedgerStore(join(app.getPath('userData'), 'status-ledger.json')))

export function registerStatusLedgerHandlers(): void {
  guardedHandle('statusLedger:read', () => get().read())
  guardedHandle('statusLedger:put', (_e, marks: unknown) => {
    get().put(marks)
  })
}

/** before-quit 最先调：刷盘并冻结，之后退出流程里塌空的信号写不进账 */
export function freezeStatusLedger(): void {
  get().freeze()
}
