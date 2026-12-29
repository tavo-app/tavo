// 第 3a 期「播」：低清代理（480p H.264/AAC）。面板里 <video> 只播这个代理，不播原片（设计稿 §4）。
// 本文件三块：① 纯函数（planProxy / pickEncoder / buildProxyArgs）② 代理任务管理器（独立内存任务表，不进 jobs.mjs）
// ③ 读取（面板 reader 令牌持有 fd）与淘汰。所有 ffmpeg 调用都走 ffmpegArgs / ffmpegRun（输入白名单、异步、可 kill）。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { inputArgs, ffmpegExeOk } from './ffmpegArgs.mjs'
import { runFfmpeg as defaultRun } from './ffmpegRun.mjs'
import { probeMp4 } from './probe.mjs'
import { ASSET_ID } from './library.mjs'
import { VideoError } from './project.mjs'

export const PROXY_LIMITS = Object.freeze({
  maxSeconds: 1200,            // 源时长上限 20 分钟（-t 边编边截断）
  maxBytes: 100 * 1024 * 1024, // 单个代理 ≤100MB（-fs 边编边截断）
  totalBytes: 1024 ** 3,       // .proxy 目录总量 ≤1GB
  chunkBytes: 1024 * 1024,     // 面板每次取 ≤1MB
  maxReaders: 4,
  idleWatchMs: 15000,          // 没人查进度这么久就判为没人要，kill
  readerIdleMs: 60000
})
const LONG_EDGE = 854
const ENCODERS = ['libx264', 'h264_videotoolbox', 'h264_mf', 'libopenh264']

const even = (n) => Math.max(16, Math.floor(n / 2) * 2)
const fin = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0

/** 由源文件探测结果算出代理的宽高与帧率（全部是偶数 / 整数常量，之后原样填进固定的滤镜模板——滤镜里不放任何依赖源的表达式） */
export function planProxy({ width, height, fps } = {}) {
  const f = fin(fps) ? Math.min(30, Math.max(1, Math.round(fps))) : 25
  if (!fin(width) || !fin(height)) return { width: LONG_EDGE, height: 480, fps: f, boxed: true }
  const s = Math.min(1, LONG_EDGE / Math.max(width, height))
  return { width: Math.min(LONG_EDGE, even(width * s)), height: Math.min(LONG_EDGE, even(height * s)), fps: f, boxed: false }
}

/** 从 `ffmpeg -encoders` 的输出里挑 H.264 编码器。没有 → null（Fedora 默认的 ffmpeg-free 就没有 libx264） */
export function pickEncoder(text) {
  const have = new Set(String(text ?? '').split('\n').map((l) => /^\s*V\S*\s+(\S+)/.exec(l)?.[1]).filter(Boolean))
  return ENCODERS.find((e) => have.has(e)) ?? null
}

const bad = (code, msg) => new VideoError(code, msg)

/** 代理的 ffmpeg 参数（不含可执行文件）。输入走 inputArgs 的白名单；滤镜只由本函数的固定模板 + 夹过范围的整数生成。 */
export function buildProxyArgs({ src, out, plan, encoder }) {
  if (!ENCODERS.includes(encoder)) throw bad('bad-profile', '不认识的编码器')
  const { width, height, fps, boxed } = plan ?? {}
  if (![width, height].every((n) => Number.isInteger(n) && n >= 16 && n <= 4096 && n % 2 === 0) || !Number.isInteger(fps) || fps < 1 || fps > 60) throw bad('bad-profile', '代理规格不合法')
  if (typeof out !== 'string' || !out.endsWith('.mp4')) throw bad('bad-input', '代理输出必须是 .mp4')
  inputArgs(out.replace(/\.mp4$/, '.mp4'))   // 复用路径校验（绝对路径、无控制字符、不以 - 开头）
  const vf = boxed
    ? `fps=${fps},scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p`
    : `fps=${fps},scale=${width}:${height},setsar=1,format=yuv420p`
  const enc = encoder === 'libx264'
    ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-maxrate', '900k', '-bufsize', '1800k']
    : ['-c:v', encoder, '-b:v', '700k', '-maxrate', '900k', '-bufsize', '1800k']
  return [
    '-v', 'error', '-nostdin', '-n', '-nostats', '-progress', 'pipe:2',
    ...inputArgs(src),
    '-map', '0:v:0', '-map', '0:a:0?',
    '-sn', '-dn', '-map_metadata', '-1', '-threads', '2',
    '-t', String(PROXY_LIMITS.maxSeconds), '-fs', '100M',
    '-vf', vf, ...enc, '-pix_fmt', 'yuv420p', '-g', String(fps * 2),
    '-c:a', 'aac', '-ac', '2', '-b:a', '96k', '-movflags', '+faststart',
    out
  ]
}


const FINAL_RE = /^a_[0-9a-f]{32}\.mp4$/
const PART_RE = /^\.a_[0-9a-f]{32}\.[0-9a-f]+\.part\.mp4$/
const READER_RE = /^[0-9a-f]{16,64}$/
const PART_STALE_MS = 3600_000

const realBase = (cwd) => {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw bad('no-project', '缺少宿主项目上下文')
  return fs.realpathSync(cwd)
}
const inside = (base, p) => { const r = path.relative(base, p); return !!r && !r.startsWith('..') && !path.isAbsolute(r) }
const isDir = (p) => { try { const st = fs.lstatSync(p); return st.isDirectory() && !st.isSymbolicLink() } catch { return false } }
const exists = (p) => { try { fs.lstatSync(p); return true } catch { return false } }

/** `<项目>/video/.proxy` 的路径；`video` 与 `.proxy` 都必须是**真目录**（不是软链）。仓库可以提交 `video/.proxy -> ~/某目录`，不防的话淘汰会删项目外的文件。 */
function proxyDirOf(base, { create }) {
  const v = path.join(base, 'video'), d = path.join(v, '.proxy')
  for (const p of [v, d]) {
    if (exists(p)) { if (!isDir(p)) throw bad('escape', `${path.basename(p)} 不是普通目录（可能是软链），拒绝使用`) }
    else if (create) fs.mkdirSync(p)
    else return null
  }
  if (!inside(base, fs.realpathSync(d))) throw bad('escape', '.proxy 指向项目外，拒绝使用')
  if (create) { const g = path.join(d, '.gitignore'); if (!exists(g)) fs.writeFileSync(g, '*\n') }   // 老项目不用动根 .gitignore 也生效
  return d
}

/** 淘汰：只删文件名匹配 `^a_<32hex>.mp4$` 的普通文件，最久没用（mtime 最小）的先删；钉住的（正在生成 / 有 reader 在读）不删；
 *  `.part` 临时文件计入总量，只有超过 1 小时才清；其他文件一律不碰。目录是软链 → 拒绝。 */
export function evictProxies(base, { maxBytes = PROXY_LIMITS.totalBytes, pinned = new Set(), now = Date.now() } = {}) {
  let dir
  try { dir = proxyDirOf(base, { create: false }) } catch { return { removed: [], refused: true } }
  if (!dir) return { removed: [] }
  const finals = [], parts = []
  let total = 0
  for (const name of fs.readdirSync(dir)) {
    let st; try { st = fs.lstatSync(path.join(dir, name)) } catch { continue }
    if (!st.isFile()) continue
    if (FINAL_RE.test(name)) { finals.push({ name, size: st.size, t: st.mtimeMs }); total += st.size }
    else if (PART_RE.test(name)) { parts.push({ name, size: st.size, t: st.mtimeMs }); total += st.size }
  }
  const removed = []
  const rm = (name) => { try { fs.unlinkSync(path.join(dir, name)); return true } catch { return false } }   // Windows 上正在被打开会 EBUSY：跳过
  for (const p of parts) if (now - p.t > PART_STALE_MS && rm(p.name)) total -= p.size
  for (const f of finals.sort((a, b) => a.t - b.t)) {
    if (total <= maxBytes) break
    if (pinned.has(f.name.slice(0, -4))) continue
    if (rm(f.name)) { total -= f.size; removed.push(f.name) }
  }
  return { removed }
}

const defaultFree = (dir) => { try { const s = fs.statfsSync(dir); return Number(s.bavail) * Number(s.bsize) } catch { return Infinity } }
const defaultProbeEncoders = async (exe) => (await defaultRun(exe, ['-hide_banner', '-encoders'], { timeoutMs: 15000, captureStdout: true })).stdout ?? ''

export function createProxyManager({ ffmpeg = () => null, probeEncoders = defaultProbeEncoders, run = defaultRun, now = Date.now, probeFile = probeMp4, freeBytes = defaultFree, limits = PROXY_LIMITS } = {}) {
  const tasks = new Map()      // key → task（queued / making / failed）；ready 的在 ready 表里
  const queue = []             // 排队的 key；栈序：最后点的先跑
  const ready = new Map()      // key → 成品身份（dev/ino/size/mtimeNs 只记在内存里：盘上的 sidecar 谁都能改，不可信）
  const readers = new Map()    // `${key}\0${reader}` → { fd, key, lastUse }
  const encoders = new Map()   // ffmpeg 路径 → 选中的编码器（null = 没有）
  let runningKey = null

  const keyOf = (base, id) => `${base}\0${id}`
  const idOk = (id) => { if (typeof id !== 'string' || !ASSET_ID.test(id)) throw bad('bad-id', `片库 id 不对：${id}`); return id }
  const fail = (task, reason) => { task.state = 'failed'; task.reason = reason; task.pct = null }
  const pinnedIds = () => new Set([...[...readers.values()].map((r) => r.key.split('\0')[1]), ...[...tasks.values()].filter((t) => t.state === 'making').map((t) => t.id)])

  function statusOf(key) {
    const t = tasks.get(key)
    if (t) {
      t.lastSeen = now()
      if (t.state === 'failed') return { state: 'failed', reason: t.reason }
      if (t.state === 'making') return { state: 'making', pct: t.pct }
      const idx = queue.indexOf(key)
      return { state: 'queued', queue: (runningKey ? 1 : 0) + (queue.length - 1 - idx) }
    }
    const m = ready.get(key)
    if (m) {
      if (!exists(m.file)) { ready.delete(key); return { state: 'none' } }   // 被淘汰了 / 被删了
      return { state: 'ready', size: Number(m.size), fps: m.fps, width: m.width, height: m.height, duration: m.duration }
    }
    return { state: 'none' }
  }

  function closeReaders(key) { for (const [rk, r] of [...readers]) if (r.key === key) { try { fs.closeSync(r.fd) } catch { /* 已关 */ } readers.delete(rk) } }

  function cancelKey(key) {
    const t = tasks.get(key)
    if (!t) return { cancelled: false }
    if (t.state === 'queued') { const i = queue.indexOf(key); if (i >= 0) queue.splice(i, 1); tasks.delete(key); return { cancelled: true } }
    if (t.state === 'making') { t.cancelled = true; t.kill?.(); return { cancelled: true } }
    tasks.delete(key)   // failed：清掉，之后可以重试
    return { cancelled: false }
  }

  async function startTask(task) {
    const { base, id } = task
    const dir = proxyDirOf(base, { create: true })
    const exe = ffmpeg()
    let part = null
    const cleanup = () => { if (part) { try { fs.rmSync(part, { force: true }) } catch { /* 清不掉就留着，下次淘汰会清 */ } } }
    try {
      if (!encoders.has(exe)) encoders.set(exe, pickEncoder(await probeEncoders(exe)))
      const encoder = encoders.get(exe)
      if (!encoder) return fail(task, 'no-encoder')
      if (freeBytes(dir) < 2 * limits.maxBytes) return fail(task, 'disk')
      const before = fs.statSync(task.srcFile)
      const plan = planProxy(task.probe)
      part = path.join(dir, `.${id}.${crypto.randomBytes(6).toString('hex')}.part.mp4`)
      const args = buildProxyArgs({ src: task.srcFile, out: part, plan, encoder })
      const dur = task.probe?.duration
      const r = await run(exe, args, {
        timeoutMs: Math.min(600_000, Math.max(60_000, (dur ?? 300) * 4000)),
        onStart: (kill) => { task.kill = kill; if (task.cancelled) kill() },
        onStderr: (chunk) => { const m = [...chunk.matchAll(/out_time_us=(\d+)/g)].pop(); if (m && dur > 0) task.pct = Math.min(99, Math.round((Number(m[1]) / 1e6 / dur) * 100)) }
      })
      if (task.cancelled) { cleanup(); tasks.delete(task.key); return }
      if (r.status !== 0 || !exists(part)) return fail(task, 'failed')
      const size = fs.statSync(part).size
      if (size >= limits.maxBytes) return fail(task, 'too-big')           // 撞到 -fs 上限：成品是被截断的
      const after = fs.statSync(task.srcFile)
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) return fail(task, 'stale')   // 编码期间源文件被换了
      if (!probeFile(part).ok) return fail(task, 'failed')                // rename 前校验：必须是合法 mp4
      const final = path.join(dir, `${id}.mp4`)
      fs.rmSync(final, { force: true })
      fs.renameSync(part, final); part = null
      const st = fs.statSync(final, { bigint: true })
      ready.set(task.key, { file: final, dev: st.dev, ino: st.ino, size: st.size, mtimeNs: st.mtimeNs, fps: plan.fps, width: plan.width, height: plan.height, duration: dur ?? null })
      tasks.delete(task.key)
      evictProxies(base, { maxBytes: limits.totalBytes, pinned: pinnedIds() })
    } catch { fail(task, 'failed') } finally { cleanup() }
  }

  function pump() {
    if (runningKey || !queue.length) return
    const key = queue.pop()
    const task = tasks.get(key)
    if (!task || task.state !== 'queued') return pump()
    runningKey = key; task.state = 'making'
    startTask(task).finally(() => { runningKey = null; pump() })
  }

  return {
    /** 面板打开时问一次：有没有 ffmpeg、选哪个编码器（决定「播放」按钮是否可用） */
    async probe() {
      const exe = ffmpeg()
      if (!exe || !ffmpegExeOk(exe)) return { ffmpeg: false }
      if (!encoders.has(exe)) encoders.set(exe, pickEncoder(await probeEncoders(exe)))
      return { ffmpeg: true, encoder: encoders.get(exe) }
    },
    make({ cwd, entry, srcFile }) {
      idOk(entry?.id)
      const base = realBase(cwd), key = keyOf(base, entry.id)
      const cur = tasks.get(key)
      if (cur && cur.state !== 'failed') {
        cur.lastSeen = now()
        if (cur.state === 'queued') { const i = queue.indexOf(key); if (i >= 0) { queue.splice(i, 1); queue.push(key) } }   // 最新点击的抢先
        return statusOf(key)
      }
      const have = statusOf(key)
      if (have.state === 'ready') return have
      proxyDirOf(base, { create: true })   // video / .proxy 是软链 → escape
      const task = { key, base, id: entry.id, srcFile, probe: entry.probe ?? null, state: 'queued', reason: null, pct: null, lastSeen: now(), cancelled: false, kill: null }
      tasks.set(key, task)
      const exe = ffmpeg()
      if (!exe || !ffmpegExeOk(exe)) fail(task, 'no-ffmpeg')
      else if (task.probe?.duration > limits.maxSeconds) fail(task, 'too-long')
      else { queue.push(key); pump() }
      return statusOf(key)
    },
    status({ cwd, id }) { idOk(id); return statusOf(keyOf(realBase(cwd), id)) },
    cancel({ cwd, id }) { idOk(id); return cancelKey(keyOf(realBase(cwd), id)) },
    /** 没人查进度的任务判为没人要并 kill；空闲太久的 reader 关掉 fd。由 server.mjs 的定时器调用 */
    sweep() {
      const t = now()
      for (const [key, task] of [...tasks]) if ((task.state === 'queued' || task.state === 'making') && t - task.lastSeen > limits.idleWatchMs) cancelKey(key)
      for (const [rk, r] of [...readers]) if (t - r.lastUse > limits.readerIdleMs) { try { fs.closeSync(r.fd) } catch { /* 已关 */ } readers.delete(rk) }
    },
    read({ cwd, id, reader, offset, n }) {
      idOk(id)
      if (typeof reader !== 'string' || !READER_RE.test(reader)) throw bad('bad-reader', 'reader 令牌不合法')
      if (!Number.isInteger(offset) || offset < 0) throw bad('bad-range', 'offset 必须是非负整数')
      const key = keyOf(realBase(cwd), id), meta = ready.get(key)
      if (!meta) throw bad('not-ready', '代理还没生成好')
      const rk = `${key}\0${reader}`
      let rd = readers.get(rk)
      if (!rd) {
        if (readers.size >= limits.maxReaders) { const [ok, old] = [...readers].sort((a, b) => a[1].lastUse - b[1].lastUse)[0]; try { fs.closeSync(old.fd) } catch { /* 已关 */ } readers.delete(ok) }
        // 第一次读：O_NOFOLLOW 打开并**一直持有**——之后分块都从这个 fd 读，代理中途被换也读到一致的字节；
        // 打开后核对 fstat：普通文件、nlink===1（防硬链）、dev/ino/size/mtime 与内存里记的一致（防「代理被换成别的文件」）
        let fd
        try { fd = fs.openSync(meta.file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0)) } catch { throw bad('stale', '代理文件已变化，请重新生成') }
        const st = fs.fstatSync(fd, { bigint: true })
        if (!st.isFile() || st.nlink !== 1n || st.dev !== meta.dev || st.size !== meta.size || st.mtimeNs !== meta.mtimeNs || (meta.ino !== 0n && st.ino !== meta.ino)) { fs.closeSync(fd); throw bad('stale', '代理文件已变化，请重新生成') }
        rd = { fd, key, lastUse: now() }; readers.set(rk, rd)
      }
      rd.lastUse = now()
      const size = Number(meta.size), want = Math.max(1, Math.min(Number.isInteger(n) ? n : limits.chunkBytes, limits.chunkBytes))
      const len = Math.max(0, Math.min(want, size - offset))
      const buf = Buffer.alloc(len)
      if (len) fs.readSync(rd.fd, buf, 0, len, offset)
      return { b64: buf.toString('base64'), size, eof: offset + len >= size }
    },
    closeReader({ cwd, id, reader }) { idOk(id); const rk = `${keyOf(realBase(cwd), id)}\0${reader}`; const r = readers.get(rk); if (r) { try { fs.closeSync(r.fd) } catch { /* 已关 */ } readers.delete(rk) } },
    openReaders: () => readers.size,
    /** asset_remove 用：取消任务、关 reader、删代理 */
    remove({ cwd, id }) {
      idOk(id)
      const base = realBase(cwd), key = keyOf(base, id)
      cancelKey(key); tasks.delete(key); closeReaders(key)
      const m = ready.get(key); ready.delete(key)
      if (m) { try { fs.rmSync(m.file, { force: true }) } catch { /* 清不掉淘汰时再清 */ } }
    },
    evict(cwd) { return evictProxies(realBase(cwd), { maxBytes: limits.totalBytes, pinned: pinnedIds() }) },
    /** 片库页显示「播放缓存 xxMB · 清理」 */
    cacheInfo(cwd) {
      const dir = proxyDirOf(realBase(cwd), { create: false }); let count = 0, bytes = 0
      if (dir) for (const name of fs.readdirSync(dir)) if (FINAL_RE.test(name)) { try { const st = fs.lstatSync(path.join(dir, name)); if (st.isFile()) { count++; bytes += st.size } } catch { /* 刚被删 */ } }
      return { count, bytes }
    },
    /** 清空播放缓存：钉住的（有 reader 在读 / 正在生成）不删 */
    clear(cwd) {
      const base = realBase(cwd), dir = proxyDirOf(base, { create: false }); let removed = 0
      if (!dir) return { removed }
      const pinned = pinnedIds()
      for (const name of fs.readdirSync(dir)) {
        if (!FINAL_RE.test(name) || pinned.has(name.slice(0, -4))) continue
        try { if (fs.lstatSync(path.join(dir, name)).isFile()) { fs.unlinkSync(path.join(dir, name)); ready.delete(keyOf(base, name.slice(0, -4))); removed++ } } catch { /* EBUSY 等：跳过 */ }
      }
      return { removed }
    }
  }
}
