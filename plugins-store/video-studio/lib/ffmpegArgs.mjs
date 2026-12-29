// 本插件所有 ffmpeg 调用共用的参数构造（peek 抽帧、3a 的播放代理、3b 的导出）。设计稿 §7.2「B1 硬约束」的落点：
//  · 每个输入前都加 -protocol_whitelist file 与 -format_whitelist（否则 http: / concat: / HLS 播放列表能让它联网或把别的本地文件读进成片）；
//  · 输入路径只能出现在 -i 之后，且必须是绝对路径、不以 - 开头、没有控制字符、扩展名在白名单内；
//  · 用户文字永不进滤镜图（这里不构造滤镜，调用方只许拼固定模板 + 夹过范围的数字）；
//  · ffmpeg 可执行文件必须是绝对路径、不接受 .cmd / .bat（Windows 的 libuv 对裸文件名会先搜 cwd）。
// 注意：ffmpeg 8.x 自带的 concat safe 模式只拦「绝对路径」的引用，相对路径的 ffconcat 脚本仍会被读——所以白名单不是多余的（已手工对照：不带白名单时成片 8419 字节）。
import path from 'node:path'
import { VideoError } from './project.mjs'

/** 只允许普通容器的解封装器：concat / hls / dash / image2 / lavfi / 字幕类一律不在名单里 */
export const FORMATS = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm'
export const INPUT_EXT = new Set(['.mp4', '.mov', '.m4v', '.webm'])

const bad = (msg) => new VideoError('bad-input', msg)
const absOk = (p) => typeof p === 'string' && p.length > 0 && path.isAbsolute(p) && !p.startsWith('-') && !/[\u0000-\u001f\u007f]/.test(p)

export function ffmpegExeOk(exe) { return typeof exe === 'string' && absOk(exe) && !/\.(cmd|bat)$/i.test(exe) }

/** 一个视频输入的参数：白名单 + -i + 绝对路径 */
export function inputArgs(file) {
  if (!absOk(file)) throw bad('输入必须是绝对路径的普通文件（不能以 - 开头、不能含控制字符、不能是 URL）')
  if (!INPUT_EXT.has(path.extname(file).toLowerCase())) throw bad(`输入只支持 ${[...INPUT_EXT].join(' / ')}`)
  return ['-protocol_whitelist', 'file', '-format_whitelist', FORMATS, '-i', file]
}

/** 叠加用的单张图片（v3 S1d）：循环成 dur 秒的视频输入。只开 file 协议，解封装器只放图片类 */
export const STILL_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp'])
export function stillInputArgs(file, dur) {
  if (!absOk(file)) throw bad('输入必须是绝对路径的普通文件（不能以 - 开头、不能含控制字符、不能是 URL）')
  if (!STILL_EXT.has(path.extname(file).toLowerCase())) throw bad(`图片输入只支持 ${[...STILL_EXT].join(' / ')}`)
  if (!Number.isFinite(dur) || dur <= 0 || dur > 3600) throw bad('图片时长不合法')
  return ['-protocol_whitelist', 'file', '-format_whitelist', 'image2,png_pipe,jpeg_pipe,webp_pipe', '-loop', '1', '-t', String(Math.round(dur * 1000) / 1000), '-i', file]
}

/** 读我们自己写在临时目录里的 PNG 序列（联系表拼图用）：同样只开 file 协议 */
export function imageSeqArgs(pattern, framerate) {
  if (!absOk(pattern) || !/%\d*d\.png$/.test(pattern) || !Number.isFinite(framerate) || framerate <= 0 || framerate > 60) throw bad('PNG 序列路径不合法')
  return ['-protocol_whitelist', 'file', '-f', 'image2', '-framerate', String(framerate), '-i', pattern]
}

// ── 3b-3 导出用 ──
const AUDIO_FORMAT = { '.mp3': 'mp3', '.wav': 'wav', '.m4a': 'mov,mp4,m4a,3gp,3g2,mj2', '.aac': 'aac', '.ogg': 'ogg', '.flac': 'flac' }
/** 配乐输入：同样 file 协议 + 格式白名单，但只放对应容器（不放 concat / hls / lavfi） */
export function audioInputArgs(file) {
  if (!absOk(file)) throw bad('配乐输入必须是绝对路径的普通文件')
  const fmt = AUDIO_FORMAT[path.extname(file).toLowerCase()]
  if (!fmt) throw bad(`配乐只支持 ${Object.keys(AUDIO_FORMAT).join(' / ')}`)
  return ['-protocol_whitelist', 'file', '-format_whitelist', fmt, '-i', file]
}
/** 读我们自己写在私有临时目录里的 concat 列表（只含 segNNNN 这类自己生成的相对名；-safe 1 = 只许同目录相对名）。
 *  这是插件里唯一放 concat 解封装器的地方，列表内容不含任何用户文字。
 *  格式白名单会传给 concat 内部打开的每个文件（真机实测：只写 concat 会报 "format not on whitelist 'concat'"），
 *  所以要连带放行内层容器——但只放那一路要拼的：视频段是 mp4，音频段是 wav */
export function concatInputArgs(listFile, kind = 'video') {
  if (!absOk(listFile) || path.extname(listFile).toLowerCase() !== '.txt') throw bad('concat 列表必须是绝对路径的 .txt')
  const inner = kind === 'audio' ? 'wav' : kind === 'video' ? 'mov,mp4,m4a,3gp,3g2,mj2' : null
  if (!inner) throw bad('concat 只拼视频段或音频段')
  return ['-f', 'concat', '-safe', '1', '-protocol_whitelist', 'file', '-format_whitelist', `concat,${inner}`, '-i', listFile]
}
/** 输出路径：绝对、指定扩展名、不以 - 开头、无控制字符 */
export function outputArg(file, ext) {
  if (!absOk(file) || path.extname(file).toLowerCase() !== ext) throw bad(`输出必须是绝对路径的 ${ext}`)
  return file
}
