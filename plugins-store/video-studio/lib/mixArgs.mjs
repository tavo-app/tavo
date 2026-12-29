// 合成导出的叠加一步（v3 S1d）：主画面（已拼好、带声音的 mp4）+ 叠加层 → 成片；或只有叠加层（透明底）→ ProRes 4444。
// 同 cutArgs 的规矩：所有输入走 ffmpegArgs 白名单，滤镜图只由固定模板 + 夹过范围的数字生成，用户文字永不进图。
// 字卡是两条不透明的 H.264（彩色画在黑底上 = 预乘过的颜色；遮罩 = 透明度的灰度），alphamerge 合回透明后 unpremultiply 还原成直通透明，
// 否则文字边缘会发黑。图片循环成 dur 秒；VP9 透明视频要用 libvpx 解码器读（自带的 vp9 解码器会把透明丢掉）。
import { inputArgs, stillInputArgs, outputArg } from './ffmpegArgs.mjs'
import { videoEncArgs } from './cutArgs.mjs'
import { VideoError } from './project.mjs'

export const OVERLAY_MAX = 24             // 一遍 ffmpeg 最多叠这么多层（每层一到两个输入；再多命令行与内存都吃不消）。整条片子不封顶：超了走 overlayGroups

/** 层数超过一遍的上限时按上下顺序切成几组（没超过回 null）：每组先合成一段透明中间件（interim），最后一遍把中间件当 layer 叠到主画面上。
 *  主画面只编码一次，所以分不分组画质一样；中间件是整片长、从 0 开始，时间和一遍叠完时是同一把尺，不会差帧 */
export function overlayGroups(overlays, max = OVERLAY_MAX) {
  if (overlays.length <= max) return null
  return Array.from({ length: Math.ceil(overlays.length / max) }, (_, i) => overlays.slice(i * max, (i + 1) * max))
}
const bad = (code, msg) => new VideoError(code, msg)
const num = (x) => typeof x === 'number' && Number.isFinite(x)
const r3 = (x) => String(Math.round(x * 1000) / 1000)
const even = (x) => Math.max(2, Math.round(x / 2) * 2)

/**
 * overlays：[{ kind:'unit', color, matte } | { kind:'image', file } | { kind:'video', file, srcIn, vp9 }]，每项还带
 *   start / end（成片时间）、rect {x,y,w,h}（成片像素）、opacity 0–1、fade {in,out}（秒）；
 *   或 { kind:'layer', file, start, end }：上一遍合好的透明中间件，整幅原样盖上去
 * base：{ file }（主画面，取它的画面与声音）；或 alphaOnly：{ total }（透明底，输出 ProRes 4444 .mov，没有声音；
 *   interim = 输出给下一遍用的中间件：FFV1 无损，像素格式就是 overlay 滤镜自己的 yuva420p，一来一回不转色）
 */
export function buildOverlayArgs({ base, alphaOnly, interim = false, overlays, width, height, fps, encoder, out }) {
  if (!Array.isArray(overlays)) throw bad('bad-input', 'overlays 应为数组')
  if (overlays.length > OVERLAY_MAX) throw bad('too-many', `一次最多叠 ${OVERLAY_MAX} 层`)
  if (!Number.isInteger(width) || !Number.isInteger(height) || width % 2 || height % 2 || width < 16 || height < 16 || width > 4096 || height > 4096 || !Number.isInteger(fps) || fps < 1 || fps > 60) throw bad('bad-profile', '输出规格不合法')
  const args = ['-v', 'error', '-nostdin', '-n', '-nostats', '-progress', 'pipe:2'], g = []
  let total
  if (alphaOnly) {
    total = alphaOnly.total
    if (!num(total) || total <= 0 || total > 6 * 3600) throw bad('bad-range', '成片总长不合法')
    outputArg(out, '.part')
    // 中间件的底要标成 bt709（黑色在哪个矩阵里都一样）：不标的话，没带颜色标记的素材会按 601 叠上去，再盖到 709 的主画面上就偏色
    g.push(`color=c=black@0.0:s=${width}x${height}:r=${fps}:d=${r3(total)},${interim ? 'format=yuva420p,setparams=range=tv:colorspace=bt709' : 'format=rgba'}[b0]`)
  } else {
    if (!base?.file) throw bad('bad-input', '缺少主画面')
    outputArg(out, '.part')
    args.push(...inputArgs(base.file))
    g.push(`[0:v]setpts=PTS-STARTPTS,format=rgba[b0]`)
  }
  let k = alphaOnly ? 0 : 1, cur = 'b0'
  overlays.forEach((o, i) => {
    if (!num(o.start) || !num(o.end) || o.end - o.start < 0.04 || o.start < 0) throw bad('bad-range', `第 ${i + 1} 层的起止时间不合法`)
    if (o.kind === 'layer') {
      // mov 里的 FFV1 不带颜色矩阵标记，ffmpeg 7+ 会当成 601 再转一次（实测整幅偏暗 1–2 级），所以读回来时明说是 bt709
      args.push(...inputArgs(o.file)); g.push(`[${k}:v]setpts=PTS-STARTPTS,setparams=range=tv:colorspace=bt709[o${i}]`, `[${cur}][o${i}]overlay=x=0:y=0:eof_action=pass[b${i + 1}]`)
      cur = `b${i + 1}`; k += 1; return
    }
    const d = o.end - o.start, op =Math.max(0, Math.min(1, num(o.opacity) ? o.opacity : 1))
    const fi = Math.max(0, Math.min(5, o.fade?.in ?? 0)), fo = Math.max(0, Math.min(5, o.fade?.out ?? 0))
    const r = o.rect; if (!r || ![r.x, r.y, r.w, r.h].every(num) || r.w < 1 || r.h < 1 || r.w > 16384 || r.h > 16384) throw bad('bad-range', `第 ${i + 1} 层的位置不合法`)
    let src
    if (o.kind === 'unit') {
      args.push('-t', r3(d), ...inputArgs(o.color), '-t', r3(d), ...inputArgs(o.matte))
      g.push(`[${k}:v][${k + 1}:v]scale2ref[uc${i}][um${i}];[um${i}]format=gray[ug${i}];[uc${i}][ug${i}]alphamerge,unpremultiply=inplace=1[s${i}]`); src = `s${i}`; k += 2
    } else if (o.kind === 'image') {
      args.push(...stillInputArgs(o.file, d)); src = `${k}:v`; k += 1
    } else if (o.kind === 'video') {
      if (!num(o.srcIn) || o.srcIn < 0) throw bad('bad-range', `第 ${i + 1} 层的素材起点不合法`)
      args.push(...(o.vp9 ? ['-c:v', 'libvpx-vp9'] : []), '-ss', r3(o.srcIn), '-t', r3(d), ...inputArgs(o.file)); src = `${k}:v`; k += 1
    } else throw bad('bad-input', `第 ${i + 1} 层的种类不认识`)
    const fades = `${fi > 0 ? `,fade=t=in:st=0:d=${r3(fi)}:alpha=1` : ''}${fo > 0 ? `,fade=t=out:st=${r3(Math.max(0, d - fo))}:d=${r3(fo)}:alpha=1` : ''}`
    g.push(`[${src}]setpts=PTS-STARTPTS,fps=${fps},format=rgba,scale=${even(r.w)}:${even(r.h)}${fades}${op < 1 ? `,colorchannelmixer=aa=${r3(op)}` : ''},setpts=PTS+${r3(o.start)}/TB[o${i}]`)
    g.push(`[${cur}][o${i}]overlay=x=${Math.round(r.x)}:y=${Math.round(r.y)}:eof_action=pass:enable='between(t,${r3(o.start)},${r3(o.end)})'[b${i + 1}]`)
    cur = `b${i + 1}`
  })
  if (alphaOnly && interim) {
    g.push(`[${cur}]format=yuva420p[vout]`)
    return [...args, '-filter_complex', g.join(';'), '-map', '[vout]', '-c:v', 'ffv1', '-level', '3', '-g', '1', '-pix_fmt', 'yuva420p', '-r', String(fps), '-t', r3(total), '-f', 'mov', out]
  }
  if (alphaOnly) {
    g.push(`[${cur}]format=yuva444p10le[vout]`)
    return [...args, '-filter_complex', g.join(';'), '-map', '[vout]', '-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-r', String(fps), '-t', r3(total), '-f', 'mov', out]
  }
  g.push(`[${cur}]format=yuv420p[vout]`)
  return [...args, '-filter_complex', g.join(';'), '-map', '[vout]', ...videoEncArgs(encoder, { width, height, fps }), '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-g', String(fps * 2), '-r', String(fps),
    '-map', '0:a?', '-c:a', 'copy', '-movflags', '+faststart', '-f', 'mp4', out]
}
