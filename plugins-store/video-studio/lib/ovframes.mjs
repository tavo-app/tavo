// 叠加轨视频的预览帧（v3 S1c）：带透明的视频在面板里没法直接播（播放代理是 H.264，没有透明），
// 所以把用到的那一段一次性抽成 10fps、≤480 宽的 PNG 序列，面板按帧号取来画。只给预览用；导出走 ffmpeg 原片 overlay。
// 缓存在 <项目>/video/.ovframes/<素材id>-<大小>-<mtime>-<起点>-<时长>/（目录自带只写 * 的 .gitignore）。
// 按总大小淘汰（OV_MAX_BYTES，最久没备过的先清），**别改回按份数**：一条片子叠几十段很正常，按份数留会把正在放的挤掉，画面上只剩背景。
import fs from 'node:fs'
import path from 'node:path'
import { inputArgs, outputArg } from './ffmpegArgs.mjs'
import { VideoError } from './project.mjs'

export const OV_FPS = 10, OV_MAX_SECONDS = 60, OV_MAX_BYTES = 1024 ** 3, OV_FRAME_MAX = 4 * 1024 * 1024

export function ovKey(entry, srcIn, dur) {
  return `${entry.id}-${entry.size ?? 0}-${entry.mtimeMs ?? 0}-${Math.round(srcIn * 1000)}-${Math.round(dur * 1000)}`
}
function baseDir(cwd, { create }) {
  const video = path.join(cwd, 'video'), dir = path.join(video, '.ovframes')
  for (const d of [video, dir]) {
    if (!fs.existsSync(d)) { if (!create) return null; fs.mkdirSync(d) }
    if (!fs.lstatSync(d).isDirectory()) throw new VideoError('escape', `${path.basename(d)} 必须是真目录`)
  }
  const gi = path.join(dir, '.gitignore'); if (create && !fs.existsSync(gi)) fs.writeFileSync(gi, '*\n')
  return dir
}

/** ffmpeg 参数：只抽 [srcIn, srcIn+dur) 这段；VP9 要用 libvpx 解码器，否则透明通道丢掉 */
export function ovArgs({ file, outDir, srcIn, dur, width, codec }) {
  const w = Math.max(2, Math.min(480, Math.floor((width || 480) / 2) * 2))
  return ['-hide_banner', '-v', 'error', ...(codec === 'vp9' ? ['-c:v', 'libvpx-vp9'] : []), '-ss', String(Math.max(0, srcIn)), ...inputArgs(file), '-t', String(dur), '-an',
    '-vf', `fps=${OV_FPS},scale=${w}:-2:flags=bilinear,format=rgba`, '-f', 'image2', '-c:v', 'png', outputArg(path.join(outDir, 'f%05d.png'), '.png')]
}

const dirBytes = (d) => fs.readdirSync(d).reduce((a, n) => a + fs.statSync(path.join(d, n)).size, 0)
/** 总量超了就从最久没备过的清起；刚备好的那份（keep）不清。被清掉的那段，面板取帧时会拿到 no-frames 再来备一次 */
function evict(base, keep, maxBytes) {
  const all = fs.readdirSync(base).filter((n) => !n.startsWith('.') && n !== keep).map((n) => ({ n, t: fs.statSync(path.join(base, n)).mtimeMs })).sort((a, b) => b.t - a.t)
  let sum = dirBytes(path.join(base, keep))
  for (const { n } of all) { const d = path.join(base, n); sum += dirBytes(d); if (sum > maxBytes) fs.rmSync(d, { recursive: true, force: true }) }
}

/** 准备好某段的帧：已有就直接回 { key, count, fps }；没有就跑一次 ffmpeg */
export async function prepareOvFrames({ cwd, entry, file, srcIn = 0, dur, ffmpeg, run, maxBytes = OV_MAX_BYTES }) {
  if (!(dur > 0) || dur > OV_MAX_SECONDS) throw new VideoError('too-long', `叠加视频预览一次最多 ${OV_MAX_SECONDS} 秒`)
  const base = baseDir(cwd, { create: true }), key = ovKey(entry, srcIn, dur), dir = path.join(base, key)
  const count = () => fs.readdirSync(dir).filter((f) => /^f\d{5}\.png$/.test(f)).length
  if (fs.existsSync(path.join(dir, '.done'))) { fs.utimesSync(dir, new Date(), new Date()); return { key, count: count(), fps: OV_FPS } }
  if (!ffmpeg) return { key, none: true, reason: 'no-ffmpeg' }
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir)
  const r = await run(ffmpeg, ovArgs({ file, outDir: dir, srcIn, dur, width: entry.probe?.width, codec: entry.probe?.codec }), { timeoutMs: 60000 })
  if (r.status !== 0 || !count()) { fs.rmSync(dir, { recursive: true, force: true }); return { key, none: true, reason: 'failed' } }
  fs.writeFileSync(path.join(dir, '.done'), '')
  evict(base, key, maxBytes)
  return { key, count: count(), fps: OV_FPS }
}

/** 删素材时一并清掉它的预览帧 */
export function dropOvFrames(cwd, id) {
  try {
    const base = baseDir(cwd, { create: false }); if (!base || !/^a_[0-9a-f]{32}$/.test(id)) return
    for (const n of fs.readdirSync(base)) if (n.startsWith(id + '-')) fs.rmSync(path.join(base, n), { recursive: true, force: true })
  } catch { /* 清不掉不影响删素材 */ }
}

/** 取一帧（面板按帧号要）：key 与帧号都按白名单校验，只读 .ovframes 里我们自己写的 PNG */
export function readOvFrame(cwd, key, i) {
  if (typeof key !== 'string' || !/^a_[0-9a-f]{32}-\d+-\d+-\d+-\d+$/.test(key) || !Number.isInteger(i) || i < 0 || i > 99999) throw new VideoError('bad-input', '帧参数不合法')
  const base = baseDir(cwd, { create: false }); if (!base) throw new VideoError('no-frames', '还没有抽帧')
  const f = path.join(base, key, `f${String(i + 1).padStart(5, '0')}.png`)
  if (!fs.existsSync(f)) throw new VideoError('no-frames', '没有这一帧')
  const st = fs.lstatSync(f); if (!st.isFile() || st.size > OV_FRAME_MAX) throw new VideoError('bad-input', '帧文件不对')
  return { mime: 'image/png', b64: fs.readFileSync(f).toString('base64') }
}
