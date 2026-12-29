// 手机对话里的缩略图（2026-10-26）：对话里 AI 返回的图（chatImage）、放进画布的图片（file 的 thumb）。
// 在电脑上缩好再给手机——一屏几张原图（画布图片最大 30MB）整份 base64 走隧道既慢又费流量。
// **主进程不解码像素**（第二轮审查 H1，同 chatImageDimensions.ts）：怎么做由 thumbPlan.ts 只看文件头决定，
// 要缩的交给系统缩图 nativeImage.createThumbnailFromPath（不在主线程解）；一次一张、按「路径 + 修改时间 + 大小」缓存。
// 缩不了（像素超上限、格式系统也认不出、Linux 没有系统缩图）回 null，调用方回 415 no-thumb，手机摆占位格——不退回原图。
import fs from 'node:fs'
import path from 'node:path'
import { nativeImage, screen } from 'electron'
import { MID_EDGE, MIME, THUMB_EDGE, createThumbQueue, fitEdge, headSize, osBox, sameShape, thumbEdge, thumbPlan } from './thumbPlan'

/** 读文件头的长度：PNG / GIF / WebP 几十字节就有宽高，JPEG 的尺寸段可能排在大段 EXIF 后面 */
const HEAD = 256 * 1024
/** 「原样给」只给小文件：边长不超过缩略图、体积也不大的 */
const ORIGINAL_MAX = 2 * 1024 * 1024

const queue = createThumbQueue(64)
/** 中图一张几百 KB，少留几张；和小图分开排队，看大图不用等一屏小图缩完 */
const midQueue = createThumbQueue(8)

function readHead(file: string): Buffer {
  const fd = fs.openSync(file, fs.constants.O_RDONLY)
  try {
    const b = Buffer.alloc(HEAD)
    const n = fs.readSync(fd, b, 0, HEAD, 0)
    return b.subarray(0, n)
  } finally { fs.closeSync(fd) }
}

/** 一个文件（已过各自的校验：项目文件过了节点 / fsGuard / phoneRefuse，图片库的过了哈希核对）的缩略图 data URL；缩不了回 null */
export async function thumbOfFile(file: string, want = THUMB_EDGE): Promise<string | null> {
  let st: fs.Stats
  try { st = fs.statSync(file) } catch { return null }
  if (!st.isFile()) return null
  return (want === MID_EDGE ? midQueue : queue).run(`${file}|${st.mtimeMs}|${st.size}`, async () => {
    const head = readHead(file)
    const mime = MIME[path.extname(file).slice(1).toLowerCase()]
    const source = mime ? headSize(head, mime) : null
    const edge = want === THUMB_EDGE ? thumbEdge(source) : want
    const plan = thumbPlan(head, path.extname(file).slice(1), edge)
    if (plan.kind === 'refuse') return null
    if (plan.kind === 'original' && st.size <= ORIGINAL_MAX) return `data:${plan.mime};base64,${fs.readFileSync(file).toString('base64')}`
    // 边长不大、体积却超了的：小图照旧不给；中图重新压一遍（一张 2000×1500 的 PNG 常有好几 MB）
    if (plan.kind === 'original' && want === THUMB_EDGE) return null
    const png = plan.kind === 'original' ? plan.mime !== 'image/jpeg' : plan.out === 'png'
    const box = osBox(edge, screen.getPrimaryDisplay().scaleFactor)
    const img = await nativeImage.createThumbnailFromPath(file, { width: box, height: box })
    if (img.isEmpty()) return null
    // 系统缩图的 getSize() 报的是要的那个框，不是图的大小（长图也报正方形）；真实像素只有编码后的头里有。
    // 2026-12-23 之前按 getSize() 再缩一次，非正方形的图到手机上全被压成正方形。
    const encode = (i: Electron.NativeImage): Buffer => (png ? i.toPNG() : i.toJPEG(82))
    const type = png ? 'image/png' : 'image/jpeg'
    let out = encode(img)
    const got = headSize(out, type)
    if (!got) return null
    if (!sameShape(source, got)) return null // 给的是文件图标，不是这张图：手机改要原图
    const fit = fitEdge(got.width, got.height, edge)
    if (fit) out = encode(nativeImage.createFromBuffer(out).resize({ ...fit, quality: 'good' }))
    return `data:${type};base64,${out.toString('base64')}`
  })
}
