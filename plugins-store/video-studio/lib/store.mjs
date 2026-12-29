// 落盘：<项目>/video/<id>/{project.json, history/<rev>.json, changes.jsonl, renders/}。
// 只写项目根下的 video/；路径解析后必须仍在项目根内（防符号链接逃逸）。原子写：先写临时文件再改名。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { validateProject, versionLt, LIMITS, TRACK_LIMITS } from './schema.mjs'
import { VideoError } from './project.mjs'

const PLUGIN_VERSION = JSON.parse(fs.readFileSync(new URL('../plugin.json', import.meta.url), 'utf8')).version

const ID_RE = /^v_[a-z0-9]{4,24}$/
const HISTORY_KEEP = 50

function root(cwd) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw new VideoError('no-project', '缺少宿主项目上下文（请在项目里的 AI 会话或面板中使用）')
  return fs.realpathSync(cwd)
}
function inside(base, p) { const r = path.relative(base, p); return r && !r.startsWith('..') && !path.isAbsolute(r) }

export function videoRoot(cwd, { create = false } = {}) {
  const base = root(cwd), dir = path.join(base, 'video')
  if (create) fs.mkdirSync(dir, { recursive: true })
  if (fs.existsSync(dir) && !inside(base, fs.realpathSync(dir))) throw new VideoError('escape', 'video 目录指向项目外，拒绝写入')
  return dir
}
export function projectDir(cwd, id, opts) {
  if (!ID_RE.test(String(id))) throw new VideoError('bad-id', `项目 id 不对：${id}`)
  const base = root(cwd), dir = path.join(videoRoot(cwd, opts), id)
  if (opts?.create) fs.mkdirSync(dir, { recursive: true })
  if (fs.existsSync(dir) && !inside(base, fs.realpathSync(dir))) throw new VideoError('escape', '项目目录指向项目外，拒绝写入')
  return dir
}

function writeAtomic(file, text) { const tmp = `${file}.${process.pid}.${Date.now()}.tmp`; fs.writeFileSync(tmp, text); fs.renameSync(tmp, file) }

export function createProject(cwd, project) {
  const dir = projectDir(cwd, project.id, { create: true })
  if (fs.existsSync(path.join(dir, 'project.json'))) throw new VideoError('exists', '项目已存在')
  fs.mkdirSync(path.join(dir, 'history'), { recursive: true })
  writeAtomic(path.join(dir, 'project.json'), JSON.stringify(project, null, 1))
  return dir
}

export function loadProject(cwd, id) {
  const file = path.join(projectDir(cwd, id), 'project.json')
  if (!fs.existsSync(file)) throw new VideoError('no-project-id', `没有项目 ${id}`)
  let p
  try { p = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { throw new VideoError('corrupt', `项目文件损坏：${file}`) }
  const errs = validateProject(p, { tolerateTop: true })   // 更新版本写的可选顶层字段：读时忽略、写回时保留，不算损坏
  // 项目写了最低插件版本、而这个插件更老：说人话，不要让后面的校验报一堆「不认识」（本插件认得的字段不会走到这里）
  if (typeof p?.requires?.plugin === 'string' && versionLt(PLUGIN_VERSION, p.requires.plugin)) throw new VideoError('plugin-too-old', `这个项目需要视频导演台插件 ${p.requires.plugin} 或更新（现在是 ${PLUGIN_VERSION}），请先更新插件`)
  if (errs.length) throw new VideoError('corrupt', `项目文件不合法：${errs.slice(0, 3).map((e) => `${e.path} ${e.msg}`).join('；')}`)
  return p
}

// 写新版本：先把旧版本存进 history，再原子替换；baseRev 不等于磁盘上的 rev 就拒绝（防并发覆盖）
export function saveProject(cwd, next, prev) {
  const dir = projectDir(cwd, next.id), file = path.join(dir, 'project.json')
  const disk = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (disk.rev !== prev.rev) throw new VideoError('conflict', `版本冲突：磁盘上是 rev ${disk.rev}，你基于 rev ${prev.rev}`, { rev: disk.rev })
  const hist = path.join(dir, 'history'); fs.mkdirSync(hist, { recursive: true })
  writeAtomic(path.join(hist, `${prev.rev}.json`), JSON.stringify(prev))
  writeAtomic(file, JSON.stringify(next, null, 1))
  const old = fs.readdirSync(hist).map((f) => parseInt(f, 10)).filter(Number.isFinite).sort((a, b) => a - b)
  for (const r of old.slice(0, Math.max(0, old.length - HISTORY_KEEP))) fs.rmSync(path.join(hist, `${r}.json`), { force: true })
}

export function loadRevision(cwd, id, rev) {
  const f = path.join(projectDir(cwd, id), 'history', `${rev}.json`)
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null
}

export function listProjects(cwd) {
  const dir = videoRoot(cwd)
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter((x) => ID_RE.test(x)).map((id) => {
    try { const p = loadProject(cwd, id); return { id, type: p.type, message: p.brief.message.slice(0, 40), rev: p.rev, updatedAt: p.updatedAt, scenes: p.scenes.length } } catch (e) { return { id, error: e.message } }
  }).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
}

export function appendChange(cwd, id, entry) {
  fs.appendFileSync(path.join(projectDir(cwd, id), 'changes.jsonl'), JSON.stringify(entry) + '\n')
}
export function readChanges(cwd, id, sinceRev) {
  const f = path.join(projectDir(cwd, id), 'changes.jsonl')
  if (!fs.existsSync(f)) return []
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter((x) => x && x.rev > sinceRev)
}

// 成片分块写入：renders/<name>.part 追加，最后一块校验 sha256 后改名
const NAME_RE = /^[\w.-]{1,96}\.mp4$/
export function writeRenderChunk(cwd, id, { name, index, total, data, sha256 }) {
  if (!NAME_RE.test(name)) throw new VideoError('bad-name', '成片文件名不合法')
  const dir = path.join(projectDir(cwd, id), 'renders'); fs.mkdirSync(dir, { recursive: true })
  const part = path.join(dir, name + '.part'), buf = Buffer.from(data, 'base64')
  if (index === 0) fs.writeFileSync(part, buf)
  else { if (!fs.existsSync(part)) throw new VideoError('chunk-order', '分块顺序不对'); fs.appendFileSync(part, buf) }
  if (index < total - 1) return { ok: true, index }
  const full = fs.readFileSync(part), digest = crypto.createHash('sha256').update(full).digest('hex')
  if (sha256 && sha256 !== digest) { fs.rmSync(part, { force: true }); throw new VideoError('checksum', '成片校验不一致，已丢弃') }
  const out = path.join(dir, name); fs.renameSync(part, out)
  return { ok: true, path: out, bytes: full.length, sha256: digest }
}

// 看片联系表（video_still）：面板画好的 JPEG 一次写入 <项目>/video/<id>/stills/，只留最近 STILL_KEEP 张。
// 目录自带只写 * 的 .gitignore（同 .proxy / .cover）；必须是真目录、内容必须以 JPEG 魔数开头（面板来的字节不全信）
const STILL_RE = /^still[\w-]{1,48}\.jpg$/, STILL_MAX = 6 * 1024 * 1024, STILL_KEEP = 12
export function writeStill(cwd, id, { name, data }) {
  if (!STILL_RE.test(String(name))) throw new VideoError('bad-name', '看片文件名不合法')
  const buf = Buffer.from(String(data ?? ''), 'base64')
  if (buf.length < 4 || buf.length > STILL_MAX || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) throw new VideoError('bad-still', '看片图不是 JPEG 或超过 6MB')
  const dir = path.join(projectDir(cwd, id), 'stills')
  if (fs.existsSync(dir) && !fs.lstatSync(dir).isDirectory()) throw new VideoError('escape', 'stills 必须是真目录')
  fs.mkdirSync(dir, { recursive: true })
  if (!inside(root(cwd), fs.realpathSync(dir))) throw new VideoError('escape', 'stills 必须在项目目录内')
  const gi = path.join(dir, '.gitignore'); if (!fs.existsSync(gi)) fs.writeFileSync(gi, '*\n')
  const out = path.join(dir, name); fs.writeFileSync(out, buf)
  const old = fs.readdirSync(dir).filter((f) => STILL_RE.test(f)).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t).slice(STILL_KEEP)
  for (const { f } of old) fs.rmSync(path.join(dir, f), { force: true })
  return { ok: true, path: out, bytes: buf.length }
}

// 合成导出的渲染件缓存（v3 S1d）：<项目>/video/<id>/.cache/，面板渲染的动效段（<key>.mp4）与字卡（<key>-color.mp4 / <key>-matte.mp4）。
// 文件名只收 mixPlan 生成的键；分块写 .part 再改名；写完必须是合法 mp4（probeMp4）；只留最近 PIECE_KEEP 个；目录自带 .gitignore
export const PIECE_RE = /^(run|unit|cap)-[0-9a-z]{1,13}-[0-9a-z]{1,13}(-color|-matte)?\.mp4$/
const PIECE_KEEP = TRACK_LIMITS.clips * 2 + 2 + LIMITS.scenes   // 一条片子最多用到的份数（每张字卡、整片字幕各 2 份，动效段 ≤ 场景数）；少了会把同一次导出先渲好的清掉
export function pieceDir(cwd, id, { create } = {}) {
  const dir = path.join(projectDir(cwd, id), '.cache')
  if (!fs.existsSync(dir)) { if (!create) return dir; fs.mkdirSync(dir) }
  if (!fs.lstatSync(dir).isDirectory()) throw new VideoError('escape', '.cache 必须是真目录')
  if (!inside(root(cwd), fs.realpathSync(dir))) throw new VideoError('escape', '.cache 必须在项目目录内')
  const gi = path.join(dir, '.gitignore'); if (create && !fs.existsSync(gi)) fs.writeFileSync(gi, '*\n')
  return dir
}
export function pieceFile(cwd, id, name) {
  if (!PIECE_RE.test(String(name))) throw new VideoError('bad-name', '渲染件文件名不合法')
  const f = path.join(pieceDir(cwd, id), name)
  try { const st = fs.lstatSync(f); return st.isFile() && st.size > 0 ? f : null } catch { return null }
}
export function writePieceChunk(cwd, id, { name, index, total, data }, { probe } = {}) {
  if (!PIECE_RE.test(String(name))) throw new VideoError('bad-name', '渲染件文件名不合法')
  if (!Number.isInteger(index) || !Number.isInteger(total) || index < 0 || total < 1 || index >= total || total > 4096) throw new VideoError('chunk-order', '分块序号不对')
  const dir = pieceDir(cwd, id, { create: true }), part = path.join(dir, name + '.part'), buf = Buffer.from(String(data ?? ''), 'base64')
  if (index === 0) fs.writeFileSync(part, buf)
  else { if (!fs.existsSync(part)) throw new VideoError('chunk-order', '分块顺序不对'); fs.appendFileSync(part, buf) }
  if (index < total - 1) return { ok: true, index }
  if (probe && !probe(part).ok) { fs.rmSync(part, { force: true }); throw new VideoError('bad-piece', '渲染件不是合法的 mp4，已丢弃') }
  const out = path.join(dir, name); fs.renameSync(part, out)
  const all = fs.readdirSync(dir).filter((f) => PIECE_RE.test(f)).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t)
  for (const { f } of all.slice(PIECE_KEEP)) fs.rmSync(path.join(dir, f), { force: true })
  return { ok: true, name }
}

// 面板要读的项目内素材（logo 等）：必须在项目根内、是图片、≤8MB
const IMG = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' }
export function readAsset(cwd, rel) {
  const base = root(cwd), abs = path.resolve(base, String(rel))
  if (!inside(base, abs)) throw new VideoError('escape', '素材必须在项目目录内')
  const real = fs.realpathSync(abs)
  if (!inside(base, real)) throw new VideoError('escape', '素材必须在项目目录内')
  const mime = IMG[path.extname(real).toLowerCase()]
  if (!mime) throw new VideoError('bad-asset', '只支持 png / jpg / webp / svg')
  const st = fs.statSync(real)
  if (st.size > 8 * 1024 * 1024) throw new VideoError('too-big', '素材超过 8MB')
  return { mime, data: fs.readFileSync(real).toString('base64') }
}

// 配乐：项目内的音频文件，按块读给面板解码（≤60MB，单块 ≤4MB）
export const AUDIO = { '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.flac': 'audio/flac' }
export function audioInfo(cwd, rel) {
  const base = root(cwd), abs = path.resolve(base, String(rel ?? ''))
  if (!rel || !inside(base, abs)) throw new VideoError('escape', '配乐必须在项目目录内')
  if (!fs.existsSync(abs)) throw new VideoError('music-missing', `配乐文件不存在：${rel}`)
  const real = fs.realpathSync(abs)
  if (!inside(base, real)) throw new VideoError('escape', '配乐必须在项目目录内')
  const mime = AUDIO[path.extname(real).toLowerCase()]
  if (!mime) throw new VideoError('music-format', `配乐只支持 ${Object.keys(AUDIO).join(' / ')}`)
  const size = fs.statSync(real).size
  if (size > 60 * 1024 * 1024) throw new VideoError('too-big', '配乐超过 60MB')
  return { real, mime, size }
}
/** 扫项目里的音频文件（配乐选择器用）：深度 ≤3、扩展名在 AUDIO 白名单、≤60MB、不跟软链、跳过点目录与 node_modules，最多 60 个。只读 */
export function listAudio(cwd, { max = 60, depth = 3 } = {}) {
  const base = root(cwd), out = []
  const walk = (dir, d) => {
    let names
    try { names = fs.readdirSync(dir).sort() } catch { return }
    for (const n of names) {
      if (out.length >= max) return
      if (n.startsWith('.') || n === 'node_modules') continue
      const f = path.join(dir, n)
      let st
      try { st = fs.lstatSync(f) } catch { continue }
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) { if (d < depth) walk(f, d + 1); continue }
      if (!st.isFile() || !AUDIO[path.extname(n).toLowerCase()] || st.size > 60 * 1024 * 1024 || st.size === 0) continue
      out.push({ path: path.relative(base, f).split(path.sep).join('/'), name: n, size: st.size })
    }
  }
  walk(base, 1)
  return out
}
export function readAudioChunk(cwd, rel, offset = 0, length = 4 * 1024 * 1024) {
  const { real, mime, size } = audioInfo(cwd, rel)
  const len = Math.max(0, Math.min(4 * 1024 * 1024, length, size - offset))
  const fd = fs.openSync(real, 'r'), buf = Buffer.alloc(len)
  try { fs.readSync(fd, buf, 0, len, offset) } finally { fs.closeSync(fd) }
  return { mime, total: size, offset, data: buf.toString('base64') }
}


// 渲染任务表（2026-10-06）：<项目>/video/.jobs.json。插件进程重启后排队 / 等确认的任务不丢（jobs.mjs 的 persist / restore）。
// 读坏了当没有（任务表只是账，不是项目数据），写失败不打断渲染。
export function readJobs(cwd) {
  try { const f = path.join(videoRoot(cwd), '.jobs.json'); if (!fs.existsSync(f)) return []; const v = JSON.parse(fs.readFileSync(f, 'utf8')); return Array.isArray(v?.jobs) ? v.jobs : [] } catch { return [] }
}
export function writeJobs(cwd, jobs) {
  try { const dir = videoRoot(cwd, { create: true }); writeAtomic(path.join(dir, '.jobs.json'), JSON.stringify({ jobs }, null, 1)) } catch { /* 账写不进去不影响渲染本身 */ }
}
