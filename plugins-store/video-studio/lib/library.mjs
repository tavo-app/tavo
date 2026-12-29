// 片库：<项目>/video/library.json 与 <项目>/video/assets/（规格 §4.1）。
// 片库独立于视频项目——外部成片登记时不该被迫先建一个带 type / brief / look 的项目。
// 只有「复制进来」一种模式：canvas_open_file 只认项目内路径，宿主没给插件 guardDir 接口，「只记引用」会把 /Users/… 写进会被提交的文件。
// 项目外的片子由 AI 先放进项目再登记。登记项里**不存绝对路径、不存提示词**。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { VideoError } from './project.mjs'
import { probeMp4 } from './probe.mjs'
import { probeImage, IMAGE_EXT } from './imageProbe.mjs'

export const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.webm'])
// 图片（v3 S1）：只能放在叠加轨上（实拍场景不收），登记项 kind:'image'、probe 里有宽高与是否带透明
export { IMAGE_EXT }
const MAX_IMAGE = 64 * 1024 * 1024
export const isImageEntry = (e) => IMAGE_EXT.has(path.extname(String(e?.file ?? '')).toLowerCase())
const PROBE_EXT = new Set(['.mp4', '.mov', '.m4v'])
export const SCAN_DEPTH = 3
export const SCAN_MAX = 50
const MAX_FILE = 4 * 1024 ** 3
const SKIP_DIR = new Set(['node_modules'])
const IGNORE_LINES = ['video/assets/', 'video/*/renders/', 'video/*/history/', 'video/*/exports/']

const root = (cwd) => {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw new VideoError('no-project', '缺少宿主项目上下文（请在项目里的 AI 会话或面板中使用）')
  return fs.realpathSync(cwd)
}
const inside = (base, p) => { const r = path.relative(base, p); return !!r && !r.startsWith('..') && !path.isAbsolute(r) }
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
const posix = (p) => p.split(path.sep).join('/')

function writeAtomic(file, text) { const tmp = `${file}.${process.pid}.${Date.now()}.tmp`; fs.writeFileSync(tmp, text); fs.renameSync(tmp, file) }

const libFile = (base) => path.join(base, 'video', 'library.json')
// 片库是会被提交进仓库的文件：别人 push 过来的 library.json 不能指挥我们去碰项目外的东西（3a-0 评审发现 video_peek 就有这个洞）。
// 所以**读入时**就把不合格的条目丢掉：id 必须是 a_ + 32 位十六进制；file 必须是 `video/assets/<单层或多层名字>`，
// 不许绝对路径、反斜杠、`..` 段、控制字符；扩展名在白名单内。取文件时（assetFile）再做 realpath 校验，防 assets 里放软链。
export const ASSET_ID = /^a_[0-9a-f]{32}$/
const ASSET_REL = /^video\/assets\/[^\\\u0000-\u001f\u007f]+$/
export function validAssetEntry(a) {
  if (!a || typeof a.id !== 'string' || !ASSET_ID.test(a.id) || typeof a.file !== 'string' || !ASSET_REL.test(a.file)) return false
  if (a.file.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')) return false
  const ext = path.extname(a.file).toLowerCase()
  return VIDEO_EXT.has(ext) || IMAGE_EXT.has(ext)
}
function readLib(base) {
  try {
    const j = JSON.parse(fs.readFileSync(libFile(base), 'utf8'))
    return Array.isArray(j?.assets) ? j.assets.filter(validAssetEntry) : []
  } catch { return [] }   // 读坏了当空库：它只是账，不是项目数据
}

/** 登记项对应的真实文件路径（绝对）。文件不存在时只做词法校验并返回拼出的路径（由调用方判断存在与否）；
 *  文件存在时 `video/assets` 与文件本身的 realpath 必须都落在项目内的 assets 目录里，且是普通文件——软链指到项目外一律 escape。 */
export function assetFile(cwd, entry) {
  const base = root(cwd)
  if (!validAssetEntry(entry)) throw new VideoError('escape', '片库登记项不合法')
  const lex = path.join(base, ...entry.file.split('/'))
  let st
  try { st = fs.lstatSync(lex) } catch { return lex }
  const assetsDir = fs.realpathSync(path.join(base, 'video', 'assets'))
  if (!inside(base, assetsDir)) throw new VideoError('escape', 'video/assets 指向项目外，拒绝读取')
  const real = fs.realpathSync(lex)
  if (!inside(assetsDir, real) || !fs.statSync(real).isFile()) throw new VideoError('escape', '片库里的文件不在 video/assets 内（或不是普通文件），拒绝读取')
  void st
  return real
}
function saveLib(base, assets) {
  fs.mkdirSync(path.join(base, 'video'), { recursive: true })
  writeAtomic(libFile(base), JSON.stringify({ version: 1, assets }, null, 1))
}

/** 首次建 video/ 时：把素材与渲染产物写进 .gitignore（只追加缺的行；没有 .gitignore 也不是 git 仓库就不碰） */
export function ensureGitignore(base) {
  const f = path.join(base, '.gitignore')
  if (!fs.existsSync(f) && !fs.existsSync(path.join(base, '.git'))) return
  const cur = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''
  const have = new Set(cur.split(/\r?\n/).map((l) => l.trim()))
  const add = IGNORE_LINES.filter((l) => !have.has(l))
  if (!add.length) return
  fs.writeFileSync(f, cur + (cur && !cur.endsWith('\n') ? '\n' : '') + '# 视频导演台：素材与渲染产物不入库\n' + add.join('\n') + '\n')
}

export function listAssets(cwd) { return readLib(root(cwd)) }

export function addAsset(cwd, { path: input, source = '', note = '' } = {}) {
  const base = root(cwd)
  const abs = path.resolve(base, String(input ?? ''))
  if (!input || !fs.existsSync(abs)) throw new VideoError('no-asset', `文件不存在：${input}`)
  const real = fs.realpathSync(abs)
  if (!inside(base, real)) throw new VideoError('escape', '文件必须在项目目录内（项目外的片子请先放进项目再登记）')
  const ext = path.extname(real).toLowerCase(), image = IMAGE_EXT.has(ext)
  if (!VIDEO_EXT.has(ext) && !image) throw new VideoError('bad-asset', `只支持视频 ${[...VIDEO_EXT].join(' / ')} 与图片 ${[...IMAGE_EXT].join(' / ')}`)
  const st = fs.statSync(real)
  if (!st.isFile()) throw new VideoError('bad-asset', '不是普通文件')
  if (st.size > (image ? MAX_IMAGE : MAX_FILE)) throw new VideoError('too-big', image ? '图片超过 64MB' : '视频超过 4GB')
  if (image && !probeImage(real).ok) throw new VideoError('bad-asset', '读不出这张图片（只收 PNG / JPEG / WebP）')

  const assetsDir = path.join(base, 'video', 'assets')
  const fresh = !fs.existsSync(path.join(base, 'video'))
  let rel
  if (fs.existsSync(assetsDir) && inside(fs.realpathSync(assetsDir), real)) rel = posix(path.relative(base, real))   // 已在 assets 里：原位登记
  else {
    fs.mkdirSync(assetsDir, { recursive: true })
    if (!inside(base, fs.realpathSync(assetsDir))) throw new VideoError('escape', 'video/assets 指向项目外，拒绝写入')
    const stem = path.basename(real, path.extname(real))
    let name = stem + ext
    for (let i = 2; fs.existsSync(path.join(assetsDir, name)); i++) name = `${stem}-${i}${ext}`
    fs.copyFileSync(real, path.join(assetsDir, name), fs.constants.COPYFILE_FICLONE)   // APFS 克隆不占额外空间；不支持时自动退回普通复制
    rel = `video/assets/${name}`
  }
  const lib = readLib(base)
  const existing = lib.find((a) => a.file === rel)
  if (existing) return existing
  const p = image ? probeImage(path.join(base, rel)) : PROBE_EXT.has(ext) ? probeMp4(path.join(base, rel)) : { ok: false }
  // size / mtimeMs：登记时的指纹。3b 的实拍场景靠它发现「文件登记之后被换了」（老登记项没有这两项，就不比）
  const fst = fs.statSync(path.join(base, rel))
  const entry = { id: 'a_' + crypto.randomBytes(16).toString('hex'), file: rel, source: clean(source, 40), note: clean(note, 200), addedAt: new Date().toISOString(), probe: p.ok ? p.probe : null, size: fst.size, mtimeMs: Math.round(fst.mtimeMs), ...(image ? { kind: 'image' } : {}) }
  saveLib(base, [...lib, entry])
  if (fresh) { try { ensureGitignore(base) } catch { /* .gitignore 写不进去不影响登记 */ } }
  return entry
}

/** 登记后补探测（webm 没有 MP4 头可读）：只填 probe 为空的登记项，文件指纹对不上（登记后被换）就不写 */
export function setProbe(cwd, id, probe) {
  const base = root(cwd), lib = readLib(base), e = lib.find((a) => a.id === id)
  if (!e || e.probe || !probe) return e ?? null
  const st = fs.statSync(path.join(base, ...e.file.split('/')))
  if (e.size != null && (st.size !== e.size || Math.round(st.mtimeMs) !== e.mtimeMs)) return e
  e.probe = probe; saveLib(base, lib)
  return e
}

/** 登记后量出来的质检数据（v3 S1f，比如抠图边缘）：同样要求文件指纹没变 */
export function setQc(cwd, id, qc) {
  const base = root(cwd), lib = readLib(base), e = lib.find((a) => a.id === id)
  if (!e || !qc) return e ?? null
  const st = fs.statSync(path.join(base, ...e.file.split('/')))
  if (e.size != null && (st.size !== e.size || Math.round(st.mtimeMs) !== e.mtimeMs)) return e
  e.qc = { ...(e.qc ?? {}), ...qc }; saveLib(base, lib)
  return e
}

export function removeAsset(cwd, id) {
  const base = root(cwd), lib = readLib(base), e = lib.find((a) => a.id === id)
  if (!e) return { removed: false }
  const rest = lib.filter((a) => a.id !== id)
  saveLib(base, rest)
  // 只清 assets 里复制进来的那份，且没有别的登记项还指着它；用户的原文件永远不动
  const abs = path.resolve(base, e.file)
  try {
    const assetsDir = path.join(base, 'video', 'assets')
    if (fs.existsSync(abs) && !rest.some((a) => a.file === e.file) && inside(fs.realpathSync(assetsDir), fs.realpathSync(abs))) fs.unlinkSync(abs)
  } catch { /* 清不掉就留着，账已经改了 */ }
  return { removed: true }
}

/** 发现：项目内深度 ≤3 的视频（不跟符号链接，跳过 node_modules 与点目录），最多 50 个 */
export function scanVideos(cwd) {
  const base = root(cwd), reg = new Set(readLib(base).map((a) => a.file)), out = []
  const walk = (dir, depth) => {
    let names
    try { names = fs.readdirSync(dir).sort() } catch { return }
    for (const n of names) {
      if (out.length >= SCAN_MAX) return
      if (n.startsWith('.') || SKIP_DIR.has(n)) continue
      const f = path.join(dir, n)
      let st
      try { st = fs.lstatSync(f) } catch { continue }
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) { if (depth < SCAN_DEPTH) walk(f, depth + 1) }
      else if (st.isFile() && VIDEO_EXT.has(path.extname(n).toLowerCase())) {
        const rel = posix(path.relative(base, f)), ext = path.extname(n).toLowerCase()
        const p = PROBE_EXT.has(ext) ? probeMp4(f) : { ok: false }
        out.push({ path: rel, size: st.size, probe: p.ok ? p.probe : null, registered: reg.has(rel) })
      }
    }
  }
  walk(base, 1)
  return out
}
