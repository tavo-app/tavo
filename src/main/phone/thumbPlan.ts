// 手机缩略图怎么做（纯函数，2026-10-26，第二轮审查 H1）：主进程**不解码像素**（chatImageDimensions.ts 的规矩）。
// 只读文件头判宽高：已经不大于缩略图边长的原样给；像素超上限的不缩（一张 2MB 的 PNG 解出来可能是 1.6GB）；
// 其余交给系统缩图（nativeImage.createThumbnailFromPath：macOS 走 QuickLook、Windows 走外壳缩图，不在主线程解）。
// 一次只做一张、结果按键缓存（键 = 内容哈希 / 路径 + 修改时间 + 大小），手机一屏几十张缩略图不会把电脑压住。
import { imageDimensions, TOO_MANY_PIXELS } from '../chatImages/chatImageDimensions.ts'

/** 缩略图长边（像素）：手机上一格约 112pt，3 倍屏够用 */
export const THUMB_EDGE = 480
/** 中图长边：手机满屏看一张够清楚，放大看细节再取原图 */
export const MID_EDGE = 2048

export const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }
/** 带透明的格式出 PNG（JPEG 会把透明处变黑：抠图、图标）；其余 JPEG */
const ALPHA = new Set(['png', 'gif', 'webp', 'svg', 'bmp', 'tif', 'tiff', 'ico', 'avif'])

/** 交给系统缩图的像素上限（解出来约 240MB，在系统自己的进程里）。手机照片 2400 万、6K 截图 2000 万都要能看；再大的多半是坏文件或解压炸弹 */
const OS_MAX_PIXELS = 60_000_000

export type ThumbPlan = { kind: 'original'; mime: string } | { kind: 'os'; out: 'png' | 'jpeg' } | { kind: 'refuse' }

/** head = 文件开头一段（几十 KB 足够找到宽高）；ext 不带点、小写 */
export function thumbPlan(head: Buffer, ext: string, edge = THUMB_EDGE): ThumbPlan {
  const e = ext.toLowerCase()
  const out = ALPHA.has(e) ? 'png' : 'jpeg'
  const mime = MIME[e]
  if (!mime) return { kind: 'os', out }
  const size = headSize(head, mime)
  if (!size) return { kind: 'refuse' } // 头坏了
  const { width, height } = size
  if (width <= edge && height <= edge) return { kind: 'original', mime }
  return width * height <= OS_MAX_PIXELS && Math.max(width, height) <= 16384 ? { kind: 'os', out } : { kind: 'refuse' }
}

type Size = { width: number; height: number }

/** 小图的长边：手机把图裁进格子（短边铺满），长图按 480 缩完短边只剩几十像素、裁出来是糊的。保住短边 240，最长到 MID_EDGE */
export function thumbEdge(size: Size | null): number {
  if (!size || !size.width || !size.height) return THUMB_EDGE
  const ratio = Math.max(size.width, size.height) / Math.min(size.width, size.height)
  return Math.min(MID_EDGE, Math.max(THUMB_EDGE, Math.round(240 * ratio)))
}

/** 只看文件头的宽高；头坏了 / 认不出回 null。imageDimensions 的 1600 万像素线是给「自己解码」定的，这里只要宽高 */
export function headSize(head: Buffer, mime: string): Size | null {
  try { return imageDimensions(head, mime) } catch (e) {
    const { code, width = 0, height = 0 } = e as { code?: string; width?: number; height?: number }
    return code === TOO_MANY_PIXELS && width > 0 && height > 0 ? { width, height } : null
  }
}

/** 向系统要多大的框（点）：出来的像素 = 点 × 屏幕倍率。要到 2048 点，QuickLook 不报错、只回一张文件图标（2026-12-23 实测） */
export const osBox = (edge: number, scale: number): number => Math.min(2047, Math.ceil(edge / (scale > 0 ? scale : 1)))

/** 真实像素超过边长才等比缩；null = 不用动 */
export function fitEdge(width: number, height: number, edge: number): Size | null {
  const long = Math.max(width, height)
  if (long <= edge * 1.05) return null
  return { width: Math.max(1, Math.round((width * edge) / long)), height: Math.max(1, Math.round((height * edge) / long)) }
}

/** 系统缩出来的是不是这张图：比例对得上（横竖对调也算，照片方向写在 EXIF 里）；头里没读出宽高的没得比，当是 */
export function sameShape(source: Size | null, got: Size): boolean {
  if (!source || !got.width || !got.height) return true
  if (Math.min(got.width, got.height) <= 8) return true
  const a = source.width / source.height, b = got.width / got.height
  const near = (x: number): boolean => Math.abs(x - 1) < 0.06
  return near(a / b) || near(a * b)
}

/** 一次只做一张 + 按键缓存（最多 max 个，挤掉最久没用的）。做出来是 null（缩不了）不缓存，下次再试 */
export function createThumbQueue(max = 64): { run: (key: string, make: () => Promise<string | null>) => Promise<string | null> } {
  const cache = new Map<string, string>()
  let tail: Promise<unknown> = Promise.resolve()
  return {
    run(key, make) {
      const hit = cache.get(key)
      if (hit !== undefined) { cache.delete(key); cache.set(key, hit); return Promise.resolve(hit) }
      const p = tail.then(async () => {
        const again = cache.get(key) // 排队期间同一个键已经有人做好了
        if (again !== undefined) return again
        const v = await make().catch(() => null)
        if (v !== null) { cache.set(key, v); while (cache.size > max) cache.delete(cache.keys().next().value as string) }
        return v
      })
      tail = p.catch(() => null)
      return p
    }
  }
}
