// 音频波形：ffmpeg 把音轨解成 4kHz 单声道 16 位 PCM（落临时文件，不走管道——大文件不撑内存），每 20ms 取一个峰值，
// 开方压缩成 0–255（弱声也看得见），缓存在 <项目>/video/.wave/。波形只给面板画「声音那一行」，用来找停顿和口癖；不进片库、不进 git。
// 约束同 peek / cover：ffmpeg 绝对路径、不经 shell、输入走白名单、没有用户文字进参数里的滤镜。
import fs from 'node:fs'
import path from 'node:path'
import { inputArgs } from './ffmpegArgs.mjs'
import { VideoError } from './project.mjs'

export const WAVE_RATE = 50                 // 每秒峰值个数（20ms 一个）
export const WAVE_SR = 4000                 // 解码采样率
export const WAVE_MAX_SECONDS = 7200        // 超过 2 小时的素材不画（峰值 ≤ 360KB）
export const WAVE_MAX_BYTES = 1024 * 1024
const MAGIC = Buffer.from('VSW1')
const ID = /^a_[0-9a-f]{32}$/
const okOut = (p) => typeof p === 'string' && path.isAbsolute(p) && p.endsWith('.raw') && !/[\u0000-\u001f\u007f]/.test(p) && !path.basename(p).startsWith('-')

export function waveArgs({ file, out }) {
  if (!okOut(out)) throw new VideoError('bad-wave', '波形输出路径不合法')
  return ['-v', 'error', '-nostdin', '-y', ...inputArgs(file), '-vn', '-ac', '1', '-ar', String(WAVE_SR), '-f', 's16le', out]
}

/** 16 位小端 PCM → 每桶一个峰值：255 × √(桶内最大绝对值 / 32768)。不足一桶的尾巴也算一桶 */
export function peaksFromPcm(buf, sampleRate = WAVE_SR) {
  const per = Math.max(1, Math.round(sampleRate / WAVE_RATE)), n = Math.floor(buf.length / 2), out = new Uint8Array(Math.ceil(n / per))
  for (let b = 0; b < out.length; b++) {
    let m = 0
    for (let i = b * per, end = Math.min(n, i + per); i < end; i++) { const v = Math.abs(buf.readInt16LE(i * 2)); if (v > m) m = v }
    out[b] = Math.min(255, Math.round(255 * Math.sqrt(m / 32768)))
  }
  return out
}

/** 分块读文件算峰值（块大小是桶的整数倍，桶不会被切开） */
export function peaksFromFile(file, sampleRate = WAVE_SR) {
  const per = Math.max(1, Math.round(sampleRate / WAVE_RATE)), chunk = per * 2 * 4000, fd = fs.openSync(file, 'r'), parts = []
  try {
    const buf = Buffer.alloc(chunk)
    for (;;) { const n = fs.readSync(fd, buf, 0, chunk, null); if (!n) break; parts.push(peaksFromPcm(buf.subarray(0, n), sampleRate)); if (n < chunk) break }
  } finally { fs.closeSync(fd) }
  const all = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0
  for (const p of parts) { all.set(p, o); o += p.length }
  return all
}

export function waveName(e) {
  if (!e || typeof e.id !== 'string' || !ID.test(e.id)) throw new VideoError('bad-asset', '片库 id 不合法')
  const n = (x) => (Number.isFinite(x) ? Math.round(x) : 0)
  return `${e.id}-${n(e.size)}-${n(e.mtimeMs)}.bin`
}
export const encodeWave = (peaks) => Buffer.concat([MAGIC, Buffer.from([WAVE_RATE]), Buffer.from(peaks)])
/** 读缓存：普通文件、不超上限、魔数对才算数 */
export function readWave(file) {
  try {
    const st = fs.lstatSync(file)
    if (!st.isFile() || st.size < 5 || st.size > WAVE_MAX_BYTES) return null
    const b = fs.readFileSync(file)
    return b.subarray(0, 4).equals(MAGIC) ? { rate: b[4], peaks: b.subarray(5) } : null
  } catch { return null }
}
export function waveDir(cwd) { return path.join(fs.realpathSync(cwd), 'video', '.wave') }
export function ensureWaveDir(cwd) {
  const dir = waveDir(cwd); fs.mkdirSync(dir, { recursive: true })
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('缓存目录不是普通目录（可能是软链接），已拒绝')   // 不可信项目里 .wave 可能是指向别处的软链，写进去会落到项目外
  const gi = path.join(dir, '.gitignore'); try { fs.writeFileSync(gi, '*\n', { flag: 'wx' }) } catch (e) { if (e.code !== 'EEXIST') throw e }   // wx：已有同名（含悬空软链）就不写，不会写穿到别处
  return dir
}
export function dropWaves(cwd, id, keep = null) {
  let dir; try { dir = waveDir(cwd) } catch { return }
  let names; try { names = fs.readdirSync(dir) } catch { return }
  for (const n of names) if ((n.startsWith(id + '-') || n.startsWith(id + '.part')) && n !== keep) { try { fs.unlinkSync(path.join(dir, n)) } catch { /* 清不掉就留着 */ } }
}
