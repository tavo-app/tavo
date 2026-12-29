// 抠图边缘检查（v3 S1f）：透明素材的半透明边缘一圈，跟紧挨着的不透明内部比——
// 明显更亮（发白）= 白边（抠图时带进了浅色底）；明显更暗 = 黑边（按预乘保存、读成直通透明时边缘发黑）。
// 用本机 ffmpeg 抽一帧 RGBA（≤512 宽）到临时文件，分析是纯函数（单测直接喂像素）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { inputArgs, stillInputArgs, outputArg, STILL_EXT } from './ffmpegArgs.mjs'

const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b

/** px：直通透明的 RGBA；返回 { edge：边缘像素数, halo：发白占比, dark：发黑占比 } */
export function analyzeFringe(px, w, h) {
  let edge = 0, halo = 0, dark = 0
  const A = (x, y) => px[(y * w + x) * 4 + 3]
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = A(x, y); if (a < 24 || a > 232) continue
    let r = 0, g = 0, b = 0, n = 0
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h || A(xx, yy) < 250) continue
      const i = (yy * w + xx) * 4; r += px[i]; g += px[i + 1]; b += px[i + 2]; n++
    }
    if (!n) continue
    edge++
    const i = (y * w + x) * 4, d = luma(px[i], px[i + 1], px[i + 2]) - luma(r / n, g / n, b / n)
    if (d > 55) halo++; else if (d < -55) dark++
  }
  return { edge, halo: edge ? Math.round((halo / edge) * 1000) / 1000 : 0, dark: edge ? Math.round((dark / edge) * 1000) / 1000 : 0 }
}

/** 量一个素材：图片取本身，视频取中间一帧（VP9 用 libvpx 解码保透明）。没有 ffmpeg / 失败返回 null */
export async function measureFringe({ ffmpeg, file, probe, run }) {
  if (!ffmpeg || !probe?.width) return null
  const w = Math.max(2, Math.min(512, Math.floor(probe.width / 2) * 2)), h = Math.max(2, Math.round((probe.height / probe.width) * w / 2) * 2)
  const out = path.join(os.tmpdir(), `eas-vs-fringe-${crypto.randomBytes(6).toString('hex')}.raw`)
  const image = STILL_EXT.has(path.extname(file).toLowerCase())
  const input = image ? stillInputArgs(file, 0.1) : [...(probe.codec === 'vp9' ? ['-c:v', 'libvpx-vp9'] : []), '-ss', String(Math.max(0, (probe.duration ?? 0) / 2)), ...inputArgs(file)]
  try {
    const r = await run(ffmpeg, ['-v', 'error', '-y', ...input, '-frames:v', '1', '-vf', `scale=${w}:${h}:flags=area,format=rgba`, '-f', 'rawvideo', outputArg(out, '.raw')], { timeoutMs: 20000 })
    if (r.status !== 0 || !fs.existsSync(out) || fs.statSync(out).size !== w * h * 4) return null
    return analyzeFringe(fs.readFileSync(out), w, h)
  } catch { return null } finally { try { fs.rmSync(out, { force: true }) } catch { /* 临时文件 */ } }
}
