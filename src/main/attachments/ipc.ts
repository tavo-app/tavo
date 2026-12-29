// attachments:* 四个通道。请求的校验、凭证拒收、限额都在 service.ts 里（渲染层的话一个字都不信）。
import { app } from 'electron'
import { guardedHandle } from '../ipcGuard'
import { getAttachmentService } from './runtime.ts'

const FIRST_SWEEP_DELAY_MS = 60_000
const SWEEP_EVERY_MS = 6 * 3600 * 1000

/** 验收用：让 stage 慢下来，好真机测「拷贝中禁发」（页面里的 window.api 是 contextBridge 冻结的，替换不了）。
 *  只在隔离验收实例（EAS_VERIFY=1 且未打包）生效，正式版恒为 0 */
function verifyStageDelayMs(): number {
  if (process.env.EAS_VERIFY === '1' && !app.isPackaged) return Math.max(0, Number(process.env.EAS_ATT_STAGE_DELAY_MS) || 0)
  return 0
}

export function registerAttachmentHandlers(): void {
  guardedHandle('attachments:stage', async (_e, req: unknown) => {
    const delay = verifyStageDelayMs()
    if (delay) await new Promise<void>((resolve) => setTimeout(resolve, delay))
    return getAttachmentService().stage(req)
  })
  guardedHandle('attachments:adopt', async (_e, req: unknown) => {
    const delay = verifyStageDelayMs()
    if (delay) await new Promise<void>((resolve) => setTimeout(resolve, delay))
    return getAttachmentService().adopt(req)
  })
  guardedHandle('attachments:release', (_e, key: unknown, ids: unknown) => getAttachmentService().release(key, ids))
  guardedHandle('attachments:touch', (_e, key: unknown, ids: unknown) => getAttachmentService().touch(key, ids))
  // 异步清扫：启动一分钟后第一次，之后每 6 小时。**不在启动路径上同步做**（旧的 pasteImages 在 index.ts 里同步清扫会卡启动）
  const run = (): void => {
    void getAttachmentService().sweep().catch(() => undefined)
  }
  setTimeout(run, FIRST_SWEEP_DELAY_MS).unref()
  setInterval(run, SWEEP_EVERY_MS).unref()
}
