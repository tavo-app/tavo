// 纯实拍成片导出的 ffmpeg 参数（3b-3）。所有 ffmpeg 调用仍走 ffmpegArgs（输入白名单）+ ffmpegRun（异步 / 可 kill / 登记孤儿）。
// 流程：每批 ≤8 段 → 视频 mp4（无音频）+ 音频 WAV（PCM，没有 AAC 预热延迟）→ 最后一步 concat 视频（copy，不二次编码）并混入配乐。
// 滤镜图只由本文件的固定模板 + 夹过范围的数字生成；文件名只出现在 -i 之后，用户文字永不进图。
import { inputArgs, audioInputArgs, concatInputArgs, outputArg } from './ffmpegArgs.mjs'
import { VideoError } from './project.mjs'

export const BATCH_MAX = 8                 // 同时开的解码器 / 输入数上限（80 个输入同开 = 好几 GB 内存，且命令行超 Windows 32767）
const BATCH_CHARS = 6500                   // 每批「各段」估算字符数上限（整条命令 < 8000，留给 Windows 的余量）
const ENCODERS = ['libx264', 'h264_videotoolbox', 'h264_mf', 'libopenh264']
const MAX_SPAN = 6 * 3600
const bad = (code, msg) => new VideoError(code, msg)
const num = (x) => typeof x === 'number' && Number.isFinite(x)
const r3 = (x) => String(Math.round(x * 1000) / 1000)

function checkProfile({ width, height, fps, encoder }) {
  const even = (n) => Number.isInteger(n) && n >= 16 && n <= 4096 && n % 2 === 0
  if (!even(width) || !even(height) || !Number.isInteger(fps) || fps < 1 || fps > 60) throw bad('bad-profile', '输出规格不合法（宽高 16–4096 的偶数，帧率 1–60 的整数）')
  if (!ENCODERS.includes(encoder)) throw bad('bad-profile', '不认识的编码器')
}

/** 视频编码参数。软编码按质量（crf 18）；硬件编码器没有 crf，按分辨率给码率（1080p30 ≈ 12M，4K30 ≈ 47M），否则画质很差 */
export function videoEncArgs(encoder, { width, height, fps }) {
  if (!ENCODERS.includes(encoder)) throw bad('bad-profile', '不认识的编码器')
  if (encoder === 'libx264') return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-profile:v', 'high']
  const k = Math.max(2000, Math.min(60000, Math.round((width * height * fps * 0.19) / 1000)))
  return ['-c:v', encoder, '-b:v', `${k}k`, '-maxrate', `${Math.round(k * 1.5)}k`, '-bufsize', `${k * 2}k`, ...(encoder === 'h264_videotoolbox' ? ['-profile:v', 'high'] : [])]
}

/** 配乐增益（dB）：写了 music.gain 就用；没写按已分析的响度对齐 −14 LUFS（与面板预览一致）；都没有 0 */
export function musicGainDb(music) {
  const g = num(music?.gain) ? music.gain : num(music?.loudness?.integrated) ? -14 - music.loudness.integrated : 0
  return Math.round(Math.max(-40, Math.min(20, g)) * 100) / 100
}

/** 把一串段按「≤8 段且估算命令长度不超限」切成批。顺序与段数不变 */
export function splitBatches(clips, _profile) {
  const out = []; let cur = [], len = 0
  for (const c of clips) {
    const est = 700 + String(c?.file ?? '').length
    if (cur.length && (cur.length >= BATCH_MAX || len + est > BATCH_CHARS)) { out.push(cur); cur = []; len = 0 }
    cur.push(c); len += est
  }
  if (cur.length) out.push(cur)
  return out
}

/** 一批：clips = [{file(绝对), in, out, audio(true=用它的音轨)}] → 视频 mp4（无音频）+ 音频 WAV */
export function buildBatchArgs({ clips, width, height, fps, encoder, videoOut, audioOut }) {
  if (!Array.isArray(clips) || !clips.length) throw bad('no-clips', '没有要导出的片段')
  if (clips.length > BATCH_MAX) throw bad('too-many', `一批最多 ${BATCH_MAX} 段`)
  checkProfile({ width, height, fps, encoder })
  outputArg(videoOut, '.mp4'); outputArg(audioOut, '.wav')
  const args = ['-v', 'error', '-nostdin', '-n', '-nostats', '-progress', 'pipe:2'], g = [], parts = []
  clips.forEach((c, i) => {
    if (!c || !num(c.in) || !num(c.out) || c.in < 0 || c.out <= c.in || c.out - c.in > MAX_SPAN) throw bad('bad-range', `第 ${i + 1} 段的入点 / 出点不合法`)
    const ss = r3(c.in), d = r3(c.out - c.in), vol = c.volume ?? 1, spd = c.speed ?? 1
    if (typeof spd !== 'number' || !Number.isFinite(spd) || spd < 0.25 || spd > 4) throw bad('bad-speed', `第 ${i + 1} 段的速度不合法（应为 0.25–4）`)
    const dOut = r3((c.out - c.in) / spd)   // 变速后的输出时长
    // atempo 每个只收 0.5–2：超出的拆成链（4 = 2×2，0.25 = 0.5×0.5）
    let tempo = '', rest = spd; while (rest > 2 + 1e-9) { tempo += ',atempo=2'; rest /= 2 } while (rest < 0.5 - 1e-9) { tempo += ',atempo=0.5'; rest *= 2 }
    if (spd !== 1) tempo += `,atempo=${r3(rest)}`
    if (typeof vol !== 'number' || !Number.isFinite(vol) || vol < 0 || vol > 2) throw bad('bad-volume', `第 ${i + 1} 段的音量不合法（应为 0–2）`)
    const gain = vol === 1 ? '' : `,volume=${r3(vol)}${vol > 1 ? ',alimiter=limit=0.95' : ''}`   // 放大时限幅，免得转 16 位 WAV 时削波
    args.push('-ss', ss, '-t', d, ...inputArgs(c.file))
    g.push(`[${i}:v:0]setpts=PTS-STARTPTS,fps=${fps},tpad=stop_mode=clone:stop_duration=1,trim=duration=${d},setpts=PTS-STARTPTS${spd === 1 ? '' : `,setpts=PTS/${spd},fps=${fps}`},scale=${width}:${height}:force_original_aspect_ratio=decrease:out_color_matrix=bt709,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p[v${i}]`)
    g.push(c.audio === true
      ? `[${i}:a:0]asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo${gain}${tempo},apad,atrim=duration=${dOut},asetpts=PTS-STARTPTS[a${i}]`
      : `anullsrc=r=48000:cl=stereo,atrim=duration=${dOut},asetpts=PTS-STARTPTS[a${i}]`)
    parts.push(`[v${i}][a${i}]`)
  })
  g.push(`${parts.join('')}concat=n=${clips.length}:v=1:a=1[v][a]`)
  args.push('-filter_complex', g.join(';'),
    '-map', '[v]', ...videoEncArgs(encoder, { width, height, fps }), '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-g', String(fps * 2), '-r', String(fps), '-an', videoOut,
    '-map', '[a]', '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2', audioOut)
  return args
}

/** concat 列表文件内容：只收我们自己生成的 segNNNN.(mp4|wav) 相对名 */
export function concatList(names) {
  for (const n of names) if (!/^seg\d{4}\.(mp4|wav)$/.test(n)) throw bad('bad-input', `concat 列表里不该有这个名字：${String(n).slice(0, 40)}`)
  return names.map((n) => `file '${n}'\n`).join('')
}

/** 最后一步：视频 copy + 音频（WAV 拼接，可选混入配乐）→ AAC，写到 out（.part）。total = 成片总秒数 */
export function buildFinalArgs({ listVideo, listAudio, music, total, out }) {
  if (!num(total) || total <= 0 || total > MAX_SPAN) throw bad('bad-range', '成片总长不合法')
  outputArg(out, '.part')
  const T = r3(total), args = ['-v', 'error', '-nostdin', '-n', '-nostats', '-progress', 'pipe:2', ...concatInputArgs(listVideo, 'video'), ...concatInputArgs(listAudio, 'audio')]
  if (!music) return [...args, '-t', T, '-map', '0:v', '-c:v', 'copy', '-map', '1:a', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-f', 'mp4', out]
  if (!num(music.start) || music.start < 0 || music.start > 3600 || !num(music.gainDb) || music.gainDb < -40 || music.gainDb > 20) throw bad('bad-range', '配乐起点 / 增益不合法')
  const st = r3(Math.max(0, total - 1.2)), fmt = 'aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo'
  // amerge + pan 求和：amix 默认把每路压成 1/N、normalize 参数还要 ffmpeg ≥4.4；配乐用 apad + atrim 对齐成片长，比成片长就截断、短了补静音（不循环）
  const f = `[1:a]${fmt}[fa];[2:a]${fmt},volume=${r3(music.gainDb)}dB,apad=whole_dur=${T},atrim=duration=${T},afade=t=out:st=${st}:d=1.2[m];[fa][m]amerge=inputs=2,pan=stereo|c0=c0+c2|c1=c1+c3,alimiter=limit=0.84[aout]`
  return [...args, '-ss', r3(music.start), ...audioInputArgs(music.file), '-t', T, '-filter_complex', f, '-map', '0:v', '-c:v', 'copy', '-map', '[aout]', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-f', 'mp4', out]
}
