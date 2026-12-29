// 用本机 ffmpeg 读视频信息（v3 S1）：webm 没有 MP4 头可读，登记时一直不知道时长；带透明的 webm 要靠它认出来。
// 只跑 `ffmpeg -hide_banner <白名单输入>`（不给输出，ffmpeg 打完信息就退出），从 stderr 里解析；解析是纯函数，单测直接喂文本。
import { inputArgs } from './ffmpegArgs.mjs'

/** 从 ffmpeg 的输入信息里取：时长、首条视频流的编码 / 像素格式 / 宽高 / 帧率、有没有音轨、带不带透明 */
export function parseFfmpegInfo(stderr) {
  const s = String(stderr ?? '')
  const d = /Duration:\s*(\d+):(\d\d):(\d\d(?:\.\d+)?)/.exec(s)
  const v = /Stream #\d+:\d+[^:]*: Video: ([^\s,]+)[^\n]*?,\s*([a-z0-9]+)(?:\([^)]*\))?(?:,|\s)[^\n]*?(\d{2,5})x(\d{2,5})/.exec(s)
  const fps = /(\d+(?:\.\d+)?) fps/.exec(s)
  const alpha = /\b(yuva\w*|rgba\w*|argb|bgra|abgr|gbrap\w*|ya8|ya16\w*)\b/.test(v?.[2] ?? '') || /alpha_mode\s*:\s*1/i.test(s)
  return {
    duration: d ? Math.round((+d[1] * 3600 + +d[2] * 60 + +d[3]) * 100) / 100 : null,
    width: v ? +v[3] : null, height: v ? +v[4] : null,
    fps: fps ? +fps[1] : null, codec: v ? v[1] : null,
    audio: /Stream #\d+:\d+[^:]*: Audio:/.test(s),
    ...(alpha ? { alpha: true } : {})
  }
}

/** 跑一次；没有 ffmpeg / 失败返回 null（调用方当「不知道」） */
export async function mediaInfo({ ffmpeg, file, run }) {
  if (!ffmpeg) return null
  try {
    const r = await run(ffmpeg, ['-hide_banner', ...inputArgs(file)], { timeoutMs: 15000 })
    const info = parseFfmpegInfo(r.stderr)
    return info.duration == null && info.width == null ? null : info
  } catch { return null }
}
