// 素材库（自媒体助手 0.4.0）：对话里的 AI 用 desk_asset add 把成品素材放进来，插件把文件**复制**进用户授权的「素材文件夹」。
//   <素材文件夹>/自媒体助手-素材/<YYYY-MM>/<YYYYMMDD-HHMMSS>_<清洗后的原名>
// 铁律：只新建文件，永不覆盖 / 修改 / 删除 / 移动素材文件夹里已有的东西；「移出素材库」只删清单登记，文件原样在。
// 放入守卫：绝对路径、源是普通文件且不是软链接、扩展名白名单、大小上限、不在素材文件夹内、凭证与应用数据黑名单、磁盘余量；
// 复制先写隐藏 .part 再以「不存在才建」挂到最终名，任何一步失败都清干净（不留 .part、不留最终文件、不留清单条目）。
// 清单在 assets.json（不动 publish-desk.json，回退到旧版插件不会误伤）。授权目录每次使用前核对仍是授权时的那个（writeroot.mjs）。
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { createJsonStore } from './jsonstore.mjs'
import { probe } from './media.mjs'
import { openWriteRoot } from './writeroot.mjs'

export const FOLDER = '自媒体助手-素材'
export const EXT_KINDS = {
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'heic'],
  video: ['mp4', 'mov', 'm4v', 'webm'],
  doc: ['pdf', 'doc', 'docx', 'txt', 'md']
}
export const MAX_BYTES = { image: 50e6, video: 4e9, doc: 100e6 }
export const MAX_PER_CALL = 10
export const MAX_ASSETS = 2000
const MAX_TAGS = 20, MAX_TAG = 40, MAX_NOTE = 500
/** 凭证特征的文件名（小写比较）。与宿主 attachments/credentials.refuseReason 同源但各自维护——插件是独立包，不能 import 宿主 */
export const DENY_NAMES = [/^\.env/, /^id_(rsa|ed25519|ecdsa|dsa)/, /\.(pem|key|p12|pfx|ppk)$/, /^credentials/, /^\.npmrc$/, /^\.netrc$/]
const denyDirs = () => {
  const h = os.homedir()
  const home = ['.ssh', '.aws', '.gnupg', '.claude', '.codex', '.eas', '.config', '.docker', '.kube', '.openclaw', 'keys-vault'].map((d) => path.join(h, d))
  const lib = [['Library', 'Application Support', 'Eas-Term'], ['Library', 'Keychains'], ['Library', 'Messages'], ['Library', 'Mail']].map((seg) => path.join(h, ...seg))
  return [...home, ...lib]
}
/** a 是不是 b 本身或在 b 之下。**不区分大小写**：macOS / Windows 的默认文件系统不分大小写，.SSH 与 .ssh 是同一个目录 */
const under = (a, b) => { const x = a.toLowerCase(), y = b.toLowerCase(); return x === y || x.startsWith(y + path.sep) }
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', webm: 'video/webm', pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain', md: 'text/markdown' }
const kindOfExt = (ext) => Object.entries(EXT_KINDS).find(([, list]) => list.includes(ext))?.[0] ?? null

const fail = (message, code = 'INVALID_INPUT') => { throw Object.assign(new Error(message), { code }) }
class Refused extends Error {}
const refuse = (m) => { throw new Refused(m) }
const pad = (n) => String(n).padStart(2, '0')
const stampOf = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
const monthOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
/* eslint-disable-next-line no-control-regex */
const cleanName = (n) => {
  // 去控制字符、双向控制符（U+202A–202E / U+2066–2069）、零宽字符（U+200B–200F / U+FEFF）：否则 clip‮cod.mp4 这类名字在访达里显示成别的样子
  let s = n.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/[/\\:]/g, '_').replace(/^[\s.]+/, '').trim()
  // 按 UTF-8 字节截断（APFS 单个名字上限 255 字节；时间戳前缀与 .part-xxxx 后缀要留余地），保住扩展名
  const e = path.extname(s)
  const stem = s.slice(0, s.length - e.length)
  const cps = Array.from(stem)
  while (cps.length && Buffer.byteLength(cps.join('')) > 120) cps.pop()
  s = cps.join('') + e
  return s || 'file'
}
const numbered = (name, n) => { if (n <= 1) return name; const e = path.extname(name); return `${name.slice(0, name.length - e.length)}-${n}${e}` }

function cleanTags(tags) {
  if (tags === undefined) return undefined
  if (!Array.isArray(tags)) fail('标签必须是数组')
  const out = []
  for (const t of tags) {
    if (typeof t !== 'string') fail('标签必须是文字')
    /* eslint-disable-next-line no-control-regex */
    const s = t.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().replace(/^#+/, '').trim()
    if (!s) continue
    if (Array.from(s).length > MAX_TAG) fail(`标签最长 ${MAX_TAG} 字`)
    if (!out.includes(s)) out.push(s)
  }
  if (out.length > MAX_TAGS) fail(`标签最多 ${MAX_TAGS} 个`)
  return out
}
function cleanNote(note) {
  if (note === undefined) return undefined
  if (typeof note !== 'string') fail('备注必须是文字')
  if (Array.from(note).length > MAX_NOTE) fail(`备注最长 ${MAX_NOTE} 字`)
  return note
}

const store = createJsonStore({
  name: 'assets',
  empty: () => ({ schema: 1, version: 0, assets: [] }),
  validate: (db) => { if (db.schema !== 1 || !Array.isArray(db.assets)) fail('自媒体助手素材数据损坏（未覆盖原文件）', 'CORRUPT_DATA') }
})
const pub = (a) => { const { hash, ...rest } = a; return rest }

/** config：宿主注入的 EAS_PLUGIN_CONFIG（含 assets 读写目录授权）；clock 仅测试注入 */
export function createAssets(config, clock = () => new Date()) {
  const wr = openWriteRoot(config, 'assets')

  function absPathOf(asset) {
    const root = wr.guard()
    const rel = String(asset.relPath ?? '')
    if (!rel || path.isAbsolute(rel) || rel.split('/').includes('..') || rel.includes('\0')) fail('素材路径无效', 'UNSAFE_PATH')
    const abs = path.join(root, rel)
    if (!abs.startsWith(root + path.sep)) fail('素材路径不在素材文件夹内', 'UNSAFE_PATH')
    return abs
  }
  /** 逐段确认是真目录（不是软链接）；不存在才建（不用 recursive，免得顺着软链接建到别处） */
  function ensureDir(p) {
    let st
    try { st = fs.lstatSync(p) } catch (e) { if (e.code !== 'ENOENT') throw e }
    if (st) { if (st.isSymbolicLink() || !st.isDirectory()) refuse(`${path.basename(p)} 不是普通文件夹（可能是软链接），为安全起见不写入`); return }
    fs.mkdirSync(p, { mode: 0o755 })
  }
  /** 头 64KB + 尾 64KB（大于 128KB 时）+ 大小：只改中段 / 只改片尾的两版导出不会被误判成同一份 */
  async function contentHash(fh, size) {
    const h = createHash('sha256').update(`${size}:`)
    const N = 65536
    const head = Buffer.alloc(Math.min(N, size))
    const { bytesRead } = await fh.read(head, 0, head.length, 0)
    h.update(head.subarray(0, bytesRead))
    if (size > 2 * N) { const tail = Buffer.alloc(N); const r = await fh.read(tail, 0, N, size - N); h.update(tail.subarray(0, r.bytesRead)) }
    return h.digest('hex').slice(0, 32)
  }
  /** 清掉被强退 / 超时回收留下的旧 .part（只认本模块的命名、只删普通文件、只删超过一小时的；用户自己的文件一个不碰） */
  function sweepParts(root) {
    const top = path.join(root, FOLDER)
    let months = []
    try { months = fs.readdirSync(top, { withFileTypes: true }).filter((d) => d.isDirectory()) } catch { return }
    for (const m of months) {
      let names = []
      try { names = fs.readdirSync(path.join(top, m.name)) } catch { continue }
      for (const n of names) {
        if (!/^\..+\.part-[0-9a-f]{12}$/.test(n)) continue
        const f = path.join(top, m.name, n)
        try { const st = fs.lstatSync(f); if (st.isFile() && Date.now() - st.mtimeMs > 3600_000) fs.unlinkSync(f) } catch { /* 并发删了 */ }
      }
    }
  }

  async function addOne(p, ctx, hooks) {
    if (typeof p !== 'string' || !p || p.includes('\0')) refuse('路径无效')
    if (!path.isAbsolute(p)) refuse('必须是绝对路径')
    let lst
    try { lst = fs.lstatSync(p) } catch { refuse('文件不存在或读不了') }
    if (lst.isSymbolicLink()) refuse('源文件是软链接，请给真实文件的路径')
    if (!lst.isFile()) refuse('不是普通文件（文件夹 / 设备等不能放入）')
    let real
    try { real = fs.realpathSync(p) } catch { refuse('文件不存在或读不了') }
    if (under(real, ctx.root)) refuse('这个文件已经在素材文件夹里了')
    const base = path.basename(real)
    if (DENY_NAMES.some((re) => re.test(base.toLowerCase()))) refuse('疑似凭证文件，素材库不收')
    for (const d of ctx.deny) if (under(real, d)) refuse('这个位置是凭证 / 应用数据目录，素材库不收')
    const ext = path.extname(base).slice(1).toLowerCase()
    const kind = kindOfExt(ext)
    if (!kind) refuse(`不支持的类型 .${Array.from(ext).slice(0, 12).join('') || '（无扩展名）'}：素材库只收图片 / 视频 / 文档`)
    if (lst.size > MAX_BYTES[kind]) refuse(`文件太大（${Math.round(lst.size / 1e6)}MB），${kind === 'image' ? '图片' : kind === 'video' ? '视频' : '文档'}上限 ${MAX_BYTES[kind] / 1e6}MB`)
    if (lst.size === 0) refuse('空文件')
    hooks.beforeCopy?.(p) // 测试钩子：检查之后、打开之前

    // 只打开一次：之后哈希与复制都用这个 fd（O_NOFOLLOW 防软链接、O_NONBLOCK 防被换成 FIFO 时挂死；fstat 核对 dev / ino / size）
    let fh
    try { fh = await fsp.open(real, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0)) } catch { refuse('复制时源文件已不在或被换掉') }
    let final = null, part = null, partMade = false
    try {
      const st = await fh.stat()
      if (!st.isFile() || st.dev !== lst.dev || st.ino !== lst.ino || st.size !== lst.size) refuse('源文件已变化，没有放入')
      const hash = await contentHash(fh, st.size)
      const db = await store.read()
      const dup = db.assets.find((a) => a.hash === hash)
      if (dup && fs.existsSync(path.join(ctx.root, dup.relPath))) return { status: 'duplicate', name: base, asset: pub(dup) }
      if (db.assets.length + ctx.added >= MAX_ASSETS) refuse(`素材库已满（最多 ${MAX_ASSETS} 个）`)
      try { const sf = fs.statfsSync(ctx.root); if (Number(sf.bavail) * Number(sf.bsize) < st.size * 1.1 + 1e9) refuse('素材文件夹所在磁盘剩余空间不够') } catch (e) { if (e instanceof Refused) throw e }

      const top = path.join(ctx.root, FOLDER), dir = path.join(top, ctx.month)
      ensureDir(top); ensureDir(dir)
      const landBase = `${ctx.stamp}_${cleanName(base)}`
      part = path.join(dir, `.${landBase}.part-${randomBytes(6).toString('hex')}`)
      const out = await fsp.open(part, 'wx', 0o644); partMade = true
      try {
        // 异步分块：每块之间让出事件循环，别的工具调用 / 面板请求不会被一个大视频卡住
        const buf = Buffer.allocUnsafe(Math.max(1, Math.min(4 * 1024 * 1024, st.size)))
        let off = 0
        while (off < st.size) {
          const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, st.size - off), off)
          if (bytesRead === 0) break
          let w = 0
          while (w < bytesRead) w += (await out.write(buf, w, bytesRead - w)).bytesWritten
          off += bytesRead
        }
        if (off !== st.size) refuse('复制时源文件被改动，没有放入')
      } finally { await out.close() }
      const after = await fh.stat()
      if (after.size !== st.size || after.mtimeMs !== st.mtimeMs) refuse('复制时源文件被改动，没有放入')
      // 挂到最终名：link（目标已存在就失败，不会覆盖）；文件系统不支持硬链接就退回 COPYFILE_EXCL
      for (let n = 1; n <= 999 && !final; n++) {
        const name = numbered(landBase, n), target = path.join(dir, name)
        try { fs.linkSync(part, target); final = target } catch (e) {
          if (e.code === 'EEXIST') continue
          if (!['ENOTSUP', 'EXDEV', 'EPERM', 'ENOSYS'].includes(e.code)) throw e
          try { fs.copyFileSync(part, target, fs.constants.COPYFILE_EXCL); final = target } catch (e2) {
            if (e2.code === 'EEXIST') continue
            try { fs.unlinkSync(target) } catch { /* EXCL 保证这个文件是刚才这次建的；没建出来就没有 */ }
            throw e2
          }
        }
      }
      if (!final) refuse('同名文件太多，没有放入')
      fs.unlinkSync(part); partMade = false
      const info = probe(final)
      const asset = {
        id: 'a' + randomBytes(4).toString('hex'), name: base, relPath: path.relative(ctx.root, final).split(path.sep).join('/'), kind, bytes: st.size, mime: MIME[ext] ?? 'application/octet-stream',
        ...(info.width ? { width: info.width, height: info.height } : {}), ...(info.durationSec != null ? { durationSec: info.durationSec } : {}), ...(info.codec ? { codec: info.codec } : {}),
        tags: ctx.tags ?? [], note: ctx.note ?? '', addedAt: ctx.now.toISOString(), hash
      }
      await store.mutate((d) => { if (d.assets.some((a) => a.id === asset.id)) fail('素材编号冲突，请重试'); d.assets.push(asset) })
      ctx.added += 1
      return { status: 'added', name: base, asset: pub(asset) }
    } catch (e) {
      if (final) { try { fs.unlinkSync(final) } catch { /* 已不在 */ } }
      if (e instanceof Refused) throw e
      refuse(`复制失败：${e.message}`)
    } finally {
      await fh.close().catch(() => {})
      if (partMade) { try { fs.unlinkSync(part) } catch { /* 已不在 */ } }
    }
  }

  return {
    get configured() { return wr.configured },
    /** 放入素材。一个文件拒收不影响别的；返回每个文件的结果 */
    async add({ paths, tags, note } = {}, hooks = {}) {
      const root = wr.guard()
      if (!Array.isArray(paths) || !paths.length) fail('要放入的文件路径不能是空的')
      if (paths.length > MAX_PER_CALL) fail(`一次最多放入 ${MAX_PER_CALL} 个素材`)
      sweepParts(root)
      const now = clock()
      const ctx = { root, now, stamp: stampOf(now), month: monthOf(now), tags: cleanTags(tags), note: cleanNote(note), added: 0, deny: denyDirs().flatMap((d) => { try { return [fs.realpathSync(d), d] } catch { return [d] } }) }
      const items = []
      for (const p of paths) {
        try { items.push(await addOne(p, ctx, hooks)) } catch (e) { if (e instanceof Refused) items.push({ status: 'refused', name: typeof p === 'string' ? path.basename(p) : '?', reason: e.message }); else throw e }
      }
      return { items }
    },
    async list({ kind, tag, query, limit = 50 } = {}) {
      const q = typeof query === 'string' ? query.trim().toLowerCase() : ''
      const out = (await store.read()).assets
        .map((a) => ({ ...a, tags: Array.isArray(a.tags) ? a.tags : [], note: typeof a.note === 'string' ? a.note : '' }))
        .filter((a) => (!kind || a.kind === kind) && (!tag || a.tags.includes(tag)) && (!q || String(a.name).toLowerCase().includes(q) || a.note.toLowerCase().includes(q) || a.tags.some((t) => String(t).toLowerCase().includes(q))))
        .sort((a, b) => (a.addedAt < b.addedAt ? 1 : a.addedAt > b.addedAt ? -1 : 0))
        .slice(0, Math.max(1, Math.min(limit, MAX_ASSETS)))
      return out.map((a) => ({ ...pub(a), exists: this.configured ? existsIn(wr, a) : false }))
    },
    async get(id) {
      const a = (await store.read()).assets.find((x) => x.id === String(id))
      if (!a) fail('没有这个素材：' + String(id))
      const abs = absPathOf(a)
      return { ...pub(a), absPath: abs, exists: fs.existsSync(abs) }
    },
    async update(id, { tags, note } = {}) {
      const t = cleanTags(tags), n = cleanNote(note)
      return pub(await store.mutate((d) => {
        const a = d.assets.find((x) => x.id === String(id))
        if (!a) fail('没有这个素材：' + String(id))
        if (t !== undefined) a.tags = t
        if (n !== undefined) a.note = n
        return { ...a }
      }))
    },
    /** 只删清单登记，不碰文件 */
    async remove(id) {
      await store.mutate((d) => {
        const i = d.assets.findIndex((x) => x.id === String(id))
        if (i < 0) fail('没有这个素材：' + String(id))
        d.assets.splice(i, 1)
      })
      return { removed: String(id) }
    },
    absPathOf,
    /** id → 素材文件夹内绝对路径；没有（已移出 / 编号不对 / 没配置）→ null */
    async resolve(id) {
      if (!wr.configured) return null
      const a = (await store.read()).assets.find((x) => x.id === String(id).trim().toLowerCase())
      return a ? absPathOf(a) : null
    }
  }
}
function existsIn(wr, a) { try { return fs.existsSync(path.join(wr.guard(), a.relPath)) } catch { return false } }
