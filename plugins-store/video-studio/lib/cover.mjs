// 素材封面：用本机 ffmpeg 取开场的代表帧（前 30 帧里最有代表性的一帧，避开黑场 / 淡入），缩到 480 宽的 JPEG，缓存在 <项目>/video/.cover/。
// 约束同 peek：ffmpeg 用绝对路径起、不经 shell；输入走 ffmpegArgs 的白名单；滤镜图只有固定模板，用户文字永不进滤镜；封面只给面板看，不进片库、不进 git（目录自带 .gitignore）。
import fs from 'node:fs'
import path from 'node:path'
import { inputArgs } from './ffmpegArgs.mjs'
import { VideoError } from './project.mjs'

export const COVER_MAX_BYTES = 2 * 1024 * 1024
const ID = /^a_[0-9a-f]{32}$/
const okOut = (p) => typeof p === 'string' && path.isAbsolute(p) && p.endsWith('.jpg') && !/[\u0000-\u001f\u007f]/.test(p) && !path.basename(p).startsWith('-')

export function coverArgs({ file, out }) {
  if (!okOut(out)) throw new VideoError('bad-cover', '封面输出路径不合法')
  return ['-v', 'error', '-nostdin', '-y', '-ss', '0', ...inputArgs(file), '-vf', 'thumbnail=30,scale=480:-2:flags=bicubic', '-frames:v', '1', '-q:v', '4', out]
}

/** 缓存文件名：编号 + 大小 + 修改时间——素材被换过就是另一个名字，旧缓存自然失效 */
export function coverName(e) {
  if (!e || typeof e.id !== 'string' || !ID.test(e.id)) throw new VideoError('bad-asset', '片库 id 不合法')
  const n = (x) => (Number.isFinite(x) ? Math.round(x) : 0)
  return `${e.id}-${n(e.size)}-${n(e.mtimeMs)}.jpg`
}

/** 读缓存：是普通文件、不超过上限、开头是 JPEG 魔数才算数（别人往目录里放的东西不信） */
export function readCover(file) {
  try {
    const st = fs.lstatSync(file)
    if (!st.isFile() || st.size < 4 || st.size > COVER_MAX_BYTES) return null
    const b = fs.readFileSync(file)
    return b[0] === 0xff && b[1] === 0xd8 ? b : null
  } catch { return null }
}

export function coverDir(cwd) { return path.join(fs.realpathSync(cwd), 'video', '.cover') }
export function ensureCoverDir(cwd) {
  const dir = coverDir(cwd)
  fs.mkdirSync(dir, { recursive: true })
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('缓存目录不是普通目录（可能是软链接），已拒绝')   // 不可信项目里 .cover 可能是指向别处的软链，写进去会落到项目外
  const gi = path.join(dir, '.gitignore')
  try { fs.writeFileSync(gi, '*\n', { flag: 'wx' }) } catch (e) { if (e.code !== 'EEXIST') throw e }   // wx：已有同名（含悬空软链）就不写
  return dir
}
/** 清掉某个素材的封面（keep = 要保留的那个文件名）；删素材 / 换新封面时用 */
export function dropCovers(cwd, id, keep = null) {
  let dir; try { dir = coverDir(cwd) } catch { return }
  let names; try { names = fs.readdirSync(dir) } catch { return }
  for (const n of names) if ((n.startsWith(id + '-') || n.startsWith(id + '.part')) && n !== keep) { try { fs.unlinkSync(path.join(dir, n)) } catch { /* 清不掉就留着 */ } }
}
