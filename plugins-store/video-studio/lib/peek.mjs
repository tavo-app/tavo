// 「看片」：用本机 ffmpeg 抽几帧拼成一张联系表（PNG），给 AI 的读图能力看。
// 约束（规格 §4.3 / §7.2 的 B1 硬约束同口径）：只检测、不自动安装、不随包；ffmpeg 用绝对路径起、不经 shell；
// 用户文字永远不进滤镜图（时间点只收有限数字）；每次只出一张图；联系表只落在 <项目>/video/.peek/，一小时后自动清。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { inputArgs, imageSeqArgs } from './ffmpegArgs.mjs'
import { runFfmpeg } from './ffmpegRun.mjs'

const EXTRA = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']
export const PEEK_MAX = 12
export const PEEK_DEFAULT = 8
const KEEP_MS = 60 * 60 * 1000

export function findFfmpeg(env = process.env, extra = EXTRA) {
  const name = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  for (const dir of [...String(env.PATH ?? '').split(path.delimiter), ...extra]) {
    if (!dir || !path.isAbsolute(dir)) continue
    const f = path.join(dir, name)
    try { if (fs.statSync(f).isFile()) { fs.accessSync(f, fs.constants.X_OK); return f } } catch { /* 下一个 */ }
  }
  return null
}

/** 规整时间点：有限数字、≥0、不超过时长（已知时）、保留两位、去重、升序、最多 12 个；没给就在时长内均匀取 8 个 */
export function normalizeTimes(times, duration) {
  const dur = Number.isFinite(duration) && duration > 0 ? duration : null
  let ts = Array.isArray(times) ? times.filter((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && (dur === null || x <= dur)).map((x) => Math.round(x * 100) / 100) : []
  ts = [...new Set(ts)].sort((a, b) => a - b)
  if (!ts.length && !(Array.isArray(times) && times.length)) ts = dur === null ? [0.5, 1, 2, 4] : Array.from({ length: PEEK_DEFAULT }, (_, i) => Math.round(dur * ((i + 0.5) / PEEK_DEFAULT) * 100) / 100)
  return ts.slice(0, PEEK_MAX)
}

export async function contactSheet({ ffmpeg, file, times, outDir, tag = 'x', run = runFfmpeg, now = Date.now() }) {
  fs.mkdirSync(outDir, { recursive: true })
  for (const n of fs.readdirSync(outDir)) { try { const f = path.join(outDir, n); if (n.startsWith('peek-') && now - fs.statSync(f).mtimeMs > KEEP_MS) fs.unlinkSync(f) } catch { /* 清不掉就留着 */ } }
  const work = fs.mkdtempSync(path.join(outDir, 't-'))
  try {
    let n = 0
    for (const t of times) {
      // 输入白名单与路径校验统一走 ffmpegArgs（3a-0）；时间点只收有限数字（normalizeTimes），不进滤镜图
      const out = path.join(work, `f_${n + 1}.png`)
      const r = await run(ffmpeg, ['-v', 'error', '-nostdin', '-y', '-ss', String(t), ...inputArgs(file), '-frames:v', '1', '-vf', 'scale=320:-2', out], { timeoutMs: 20000 })
      if (r.status === 0 && fs.existsSync(out)) n++
    }
    if (!n) return null
    const cols = Math.min(4, n), rows = Math.ceil(n / cols), sheet = path.join(outDir, `peek-${tag}-${now}.png`)
    const r = await run(ffmpeg, ['-v', 'error', '-nostdin', '-y', ...imageSeqArgs(path.join(work, 'f_%d.png'), 1), '-vf', `tile=${cols}x${rows}`, '-frames:v', '1', sheet], { timeoutMs: 20000 })
    return r.status === 0 && fs.existsSync(sheet) ? { sheet, frames: n, grid: `${cols}x${rows}` } : null
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
}
