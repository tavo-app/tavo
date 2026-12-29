// 画布图片节点的缩略图档位（2026-10-22，画布流畅度 P4）。
//
// `easfile://media/<路径>?w=<档>`：图片在画布上显示得比原图小很多时（一张 4000px 的照片缩在 300px 的节点里），
// 渲染层按「节点宽 × 缩放 × DPR」要一档缩略图，这里生成并缓存，省掉整张原图的解码内存与光栅。LibTV 同样按 200/400/800/1600 分档。
//   · 只给位图（png / jpg / jpeg / webp / bmp）做；动图（gif）、svg、视频不做（会丢动画 / 矢量）。
//   · 小文件（< MIN_BYTES）直接给原图：缩了也省不了多少，还免得把小图放大。
//   · 生成走系统缩略图（macOS QuickLook / Windows Shell，异步、不在主进程同步解码整张图）；系统不支持（Linux）或失败 → 返回 null，调用方给原图。
//   · 缓存在 userData/canvas-thumbs/，键 = 路径 + 修改时间 + 大小 + 档位（原图改了自动换新）；超过 MAX_FILES 删最旧的一批。
//   · 只在白名单扩展名、绝对路径、文件存在之后调用（canvas.ts 的 easfile 处理器已校验），不扩大可读范围。
import { app, nativeImage } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { widthFromHeader } from './imageHeader.ts'

export const THUMB_TIERS = [256, 512, 1024, 2048] as const
const THUMB_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'bmp'])
const MIN_BYTES = 300_000
const MAX_FILES = 600
const PRUNE_TO = 450

const inflight = new Map<string, Promise<string | null>>()
let dir: string | null = null
let writes = 0

function thumbDir(): string {
  if (!dir) {
    dir = path.join(app.getPath('userData'), 'canvas-thumbs')
    fs.mkdirSync(dir, { recursive: true })
  }
  return dir
}

/** 档位参数合法化：只认 THUMB_TIERS 里的值 */
export function thumbTier(raw: string | null): number | null {
  const w = Number(raw)
  return (THUMB_TIERS as readonly number[]).includes(w) ? w : null
}

export function thumbable(ext: string, size: number): boolean {
  return THUMB_EXT.has(ext) && size >= MIN_BYTES
}

function prune(): void {
  try {
    const d = thumbDir()
    const files = fs.readdirSync(d).map((f) => {
      const p = path.join(d, f)
      return { p, t: fs.statSync(p).mtimeMs }
    })
    if (files.length <= MAX_FILES) return
    files.sort((a, b) => a.t - b.t)
    for (const f of files.slice(0, files.length - PRUNE_TO)) fs.rmSync(f.p, { force: true })
  } catch {
    /* 清不掉就算了，下次再清 */
  }
}

async function generate(filePath: string, w: number, out: string, png: boolean): Promise<string | null> {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return null
  try {
    // 高给足（细长图按宽缩），系统缩略图按框等比缩
    const thumb = await nativeImage.createThumbnailFromPath(filePath, { width: w, height: w * 4 })
    if (thumb.isEmpty()) return null
    // 系统缩略图按屏幕倍率出（Retina 下要 512 给 1024 像素）：按编码后的真实像素宽核对，超了再缩到 w
    let buf = png ? thumb.toPNG() : thumb.toJPEG(86)
    const px = nativeImage.createFromBuffer(buf)
    const size = px.getSize()
    if (size.width > w * 1.05) {
      const fit = px.resize({ width: w, height: Math.max(1, Math.round((size.height * w) / size.width)), quality: 'good' })
      buf = png ? fit.toPNG() : fit.toJPEG(86)
    }
    const tmp = out + '.tmp'
    fs.writeFileSync(tmp, buf)
    fs.renameSync(tmp, out)
    if (++writes % 50 === 0) prune()
    return out
  } catch {
    return null
  }
}

/**
 * 只读文件头拿原图像素宽（PNG 的 IHDR、JPEG 的 SOFn），读不出返回 null。
 * 档位不小于原图宽时不做缩略图——那等于把原图重编码一遍。纯函数版本见 `widthFromHeader`（有单测）。
 */
function naturalWidth(filePath: string): number | null {
  let fd: number | null = null
  try {
    fd = fs.openSync(filePath, 'r')
    const buf = Buffer.alloc(65536)
    const n = fs.readSync(fd, buf, 0, buf.length, 0)
    return widthFromHeader(buf.subarray(0, n))
  } catch {
    return null
  } finally {
    if (fd !== null) fs.closeSync(fd)
  }
}

/**
 * 拿某一档的缩略图文件路径；生成不了返回 null（调用方给原图）。
 * 同一档同一时刻只生成一次（并发请求共用）。
 */
export async function thumbFor(filePath: string, ext: string, w: number, stat: fs.Stats): Promise<{ file: string; mime: string } | null> {
  const nat = naturalWidth(filePath)
  if (nat !== null && nat <= w * 1.05) return null // 原图不比这一档大：直接给原图
  const png = ext === 'png' || ext === 'webp' // 可能带透明，保留
  const key = crypto.createHash('sha1').update(`${filePath}|${stat.mtimeMs}|${stat.size}|${w}`).digest('hex')
  const out = path.join(thumbDir(), key + (png ? '.png' : '.jpg'))
  const mime = png ? 'image/png' : 'image/jpeg'
  if (fs.existsSync(out)) return { file: out, mime }
  let job = inflight.get(out)
  if (!job) {
    job = generate(filePath, w, out, png).finally(() => inflight.delete(out))
    inflight.set(out, job)
  }
  const file = await job
  return file ? { file, mime } : null
}
