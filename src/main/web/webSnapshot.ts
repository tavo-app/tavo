// 网页节点的离屏截图（2026-10-19，档位 P2）：节点离开视口那一刻截一张小图，休眠 / 重建时盖在上面，不露空白。
// 照 browserFavorites.ts 的截图做法：只认本窗口的 webview（hostWebContents 必须是调用方）、判空图、缩小、限大小；
// 另加 2 秒超时 —— 截图失败只是少一张封面，绝不能挡住拆除（调用方不等它也能拆）。
import { webContents } from 'electron'
import { guardedHandle } from '../ipcGuard'

const MAX_W = 480
const MAX_H = 360
const MAX_BYTES = 120_000
const TIMEOUT_MS = 2000

export function registerWebSnapshotHandlers(): void {
  guardedHandle('web:snapshot', async (event, guestId: unknown): Promise<string | null> => {
    if (typeof guestId !== 'number' || !Number.isInteger(guestId) || guestId < 0) return null
    const guest = webContents.fromId(guestId)
    if (!guest || guest.isDestroyed() || guest.getType() !== 'webview' || guest.hostWebContents !== event.sender) return null
    try {
      const captured = await Promise.race([guest.capturePage(), new Promise<null>((r) => setTimeout(() => r(null), TIMEOUT_MS))])
      if (!captured || captured.isEmpty() || guest.isDestroyed()) return null
      const size = captured.getSize()
      if (!size.width || !size.height) return null
      const scale = Math.min(MAX_W / size.width, MAX_H / size.height, 1)
      const jpg = captured.resize({ width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)), quality: 'good' }).toJPEG(70)
      if (jpg.byteLength > MAX_BYTES) return null
      return 'data:image/jpeg;base64,' + jpg.toString('base64')
    } catch {
      return null
    }
  })
}
