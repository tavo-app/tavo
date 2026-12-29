// 画布低倍缩放内容 LOD 的快照（2026-10-22，画布流畅度 P2）。
//
// 渲染层在「节点正以当前缩放画在屏上」的那一刻，把一批节点的屏幕矩形（CSS 像素，相对窗口内容区）交过来；
// 这里对**调用方自己的窗口**截一次图，按矩形裁切、缩小、编 JPEG，返回 data URL（失败的位置给 null）。
// 换上去的像素就是刚才屏幕上的像素——换的那一下看不出来。
//
// 照 webSnapshot.ts 的规矩：只截调用方自己（guardedHandle 已限定工作台窗口）、超时放弃、限张数（16）/ 尺寸 / 字节，逐张之间让出事件循环；
// 快照只回内存，不落盘。
import { BrowserWindow } from 'electron'
import { guardedHandle } from '../ipcGuard'

const MAX_RECTS = 16
/** 单张输出最长边（设备像素）：低倍缩放下节点在屏上本来就小，够用 */
const MAX_SIDE = 900
const MAX_BYTES = 220_000
const TIMEOUT_MS = 3000

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

function toRects(raw: unknown): Rect[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_RECTS) return null
  const out: Rect[] = []
  for (const r of raw) {
    const o = r as Partial<Rect> | null
    if (!o || ![o.x, o.y, o.w, o.h].every((v) => typeof v === 'number' && Number.isFinite(v))) return null
    if ((o.w as number) < 4 || (o.h as number) < 4) return null
    out.push({ x: o.x as number, y: o.y as number, w: o.w as number, h: o.h as number })
  }
  return out
}

export function registerCanvasLodCaptureHandlers(): void {
  guardedHandle('canvas:lodCapture', async (event, raw: unknown): Promise<(string | null)[] | null> => {
    const rects = toRects(raw)
    if (!rects) return null
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || win.isDestroyed() || !win.isVisible()) return null
    try {
      const shot = await Promise.race([event.sender.capturePage(), new Promise<null>((r) => setTimeout(() => r(null), TIMEOUT_MS))])
      if (!shot || shot.isEmpty() || event.sender.isDestroyed()) return null
      // 截图的像素尺寸 / 内容区 CSS 尺寸 = 设备像素比（含页面缩放），按它把 CSS 矩形换成截图像素
      const page = shot // 收窄成非空，给下面的 cropOne 用
      const size = page.getSize()
      const [cw, ch] = win.getContentSize()
      const zoom = event.sender.getZoomFactor() || 1
      const kx = size.width / (cw / zoom)
      const ky = size.height / (ch / zoom)
      if (!Number.isFinite(kx) || !Number.isFinite(ky) || kx <= 0 || ky <= 0) return null
      // 逐张裁切 + 编码是同步的：每张之后让出一次事件循环，不让一批截图把主进程（含终端输出转发）占住上百毫秒
      const out: (string | null)[] = []
      for (const r of rects) {
        out.push(cropOne(r))
        await new Promise<void>((res) => setImmediate(res))
        if (event.sender.isDestroyed()) return null
      }
      return out
      function cropOne(r: Rect): string | null {
        const x = Math.max(0, Math.round(r.x * kx))
        const y = Math.max(0, Math.round(r.y * ky))
        const w = Math.min(size.width - x, Math.round(r.w * kx))
        const h = Math.min(size.height - y, Math.round(r.h * ky))
        if (w < 4 || h < 4) return null
        try {
          let img = page.crop({ x, y, width: w, height: h })
          const s = Math.min(1, MAX_SIDE / Math.max(w, h))
          if (s < 1) img = img.resize({ width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)), quality: 'good' })
          const jpg = img.toJPEG(72)
          if (jpg.byteLength > MAX_BYTES) return null
          return 'data:image/jpeg;base64,' + jpg.toString('base64')
        } catch {
          return null
        }
      }
    } catch {
      return null
    }
  })
}
