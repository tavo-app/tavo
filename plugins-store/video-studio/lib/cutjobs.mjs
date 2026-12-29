// 纯实拍成片导出的任务管理器（3b-3）。独立内存任务表，**不进 jobs.mjs**：那套靠面板心跳续租、面板一关就重排队，
// 而这里是插件自己用 ffmpeg 跑的活——没有心跳、不被面板领取、插件重启后不自动重跑（任务只在内存里）。
// 只能由面板的用户点击（panel/grant）发起；AI 没有任何入口。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { assetFile } from './library.mjs'
import { probeMp4 } from './probe.mjs'
import { isFootage } from './engine/kind.mjs'
import { runFfmpeg } from './ffmpegRun.mjs'
import { ffmpegExeOk } from './ffmpegArgs.mjs'
import { buildBatchArgs, buildFinalArgs, splitBatches, concatList, musicGainDb, videoEncArgs } from './cutArgs.mjs'
import { exportsDir } from './cutEdl.mjs'
import { buildOverlayArgs, overlayGroups } from './mixArgs.mjs'
import { VideoError } from './project.mjs'

const GB = 1024 ** 3
const PROBE_EXT = new Set(['.mp4', '.mov', '.m4v'])
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const stampOf = (iso) => String(iso).replace(/\.\d+Z$/, '').replace(/[-:]/g, '').replace('T', '-').replace('Z', '')
const finger = (f) => { const s = fs.statSync(f); return `${s.size}:${Math.round(s.mtimeMs)}:${s.ino}:${s.dev}` }
const defaultFree = (dir) => { try { const s = fs.statfsSync(dir); return Number(s.bavail) * Number(s.bsize) } catch { return Infinity } }

/** 估算成片 / 中间文件大小（字节）：与 videoEncArgs 的码率同一口径 */
export function estimateBytes(total, { width, height, fps }) {
  const kbps = Math.max(2000, Math.min(60000, Math.round((width * height * fps * 0.19) / 1000)))
  return { video: Math.ceil((total * kbps * 1000) / 8), wav: Math.ceil(total * 192000) }
}

export function createCutExporter({ run = runFfmpeg, now = () => new Date().toISOString(), probe = probeMp4, freeBytes = defaultFree, tmpRoot = os.tmpdir(), stallMs = 120000, linkRetry = [50, 100, 200, 400] } = {}) {
  const jobs = new Map()
  let running = null

  const view = (j) => ({ jobId: j.id, projectId: j.projectId, state: j.state, pct: Math.round(j.pct), step: j.step, ...(j.result ?? {}), ...(j.error ? { error: j.error } : {}) })
  const fail = (j, code, message, detail) => { j.state = 'failed'; j.error = { code, message, ...(detail ? { detail: String(detail).slice(-400) } : {}) } }

  // mix（v3 S1d 合成导出）：{ base: [{kind:'run', file, dur} | {kind:'clip', scene}], overlays: [mixArgs 的叠加层], alphaOnly, total }
  //   主画面按段走原来的分批 / 拼接；有叠加层再多一步 buildOverlayArgs；alphaOnly 只出叠加层（透明 ProRes 4444 .mov）
  async function execute(j, { cwd, project, entries, ffmpeg, encoder, musicFile, onDone, mix }) {
    const width = project.format.w, height = project.format.h, fps = project.format.fps
    let tmp = null, part = null
    const cleanup = () => { try { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }) } catch { /* 清不掉就留着 */ } try { if (part) fs.rmSync(part, { force: true }) } catch { /* 同上 */ } }
    try {
      // ① 解析片段：素材文件走 assetFile（realpath 校验）；登记后被换过 / 越界当场报错；记下指纹，导出后再核
      const clips = [], prints = new Map(), audioOf = new Map()
      const sceneOf = new Map(project.scenes.map((s) => [s.id, s]))
      const pieces = mix ? (mix.alphaOnly ? [] : mix.base) : project.scenes.map((s) => ({ kind: 'clip', scene: s.id }))
      for (const pc of pieces) {
        if (pc.kind === 'run') { if (!fs.existsSync(pc.file)) throw new VideoError('stale', '动效段的渲染文件不在了，请重新导出'); prints.set(pc.file, finger(pc.file)); clips.push({ file: pc.file, in: 0, out: pc.dur, audio: false, volume: 1, speed: 1 }); continue }
        const s = sceneOf.get(pc.scene)
        if (!s || !isFootage(s)) throw new VideoError('not-pure', '只有纯实拍项目能导出成片')
        const e = entries[s.asset]
        if (!e) throw new VideoError('no-asset', `片库里没有 ${s.asset}`)
        const file = assetFile(cwd, e)
        if (!fs.existsSync(file)) throw new VideoError('no-asset', `素材文件不在了：${e.file}`)
        if (!prints.has(file)) {
          prints.set(file, finger(file))
          const changed = Number.isFinite(e.size) && Number.isFinite(e.mtimeMs) && finger(file).split(':').slice(0, 2).join(':') !== `${e.size}:${Math.round(e.mtimeMs)}`
          const p = PROBE_EXT.has(path.extname(file).toLowerCase()) && (changed || !e.probe) ? probe(file) : null
          const dur = p?.ok ? p.probe?.duration : e.probe?.duration
          if (Number.isFinite(dur) && s.out > dur + 1e-6) throw new VideoError('source-changed', `素材 ${e.file} 现在只有 ${dur} 秒，片段 ${s.id} 的出点 ${s.out} 超出了（素材被换过？）`)
          // 有没有音轨：以新探测的结果为准（素材被换过时旧登记不可信）；探测不到（比如 webm 登记时不探测）就不猜——猜错整批 ffmpeg 都会失败
          const aud = p?.ok && typeof p.probe?.audio === 'boolean' ? p.probe.audio : e.probe?.audio
          if (typeof aud !== 'boolean') throw new VideoError('no-probe', `读不到素材 ${e.file} 有没有音轨（webm 之类登记时没探测），暂时不能导出成片；转成 mp4 再登记，或先导出剪辑清单`)
          audioOf.set(file, aud)
        }
        clips.push({ file, in: s.in, out: s.out, audio: s.mute !== true && audioOf.get(file) === true, volume: s.volume ?? 1, speed: s.speed ?? 1 })
      }
      const total = mix?.alphaOnly ? mix.total : clips.reduce((a, c) => a + (c.out - c.in) / (c.speed ?? 1), 0)
      // 叠加层用到的文件（字卡渲染件 / 素材原片）也记指纹，导出后再核
      for (const o of mix?.overlays ?? []) for (const f of [o.file, o.color, o.matte].filter(Boolean)) { if (!fs.existsSync(f)) throw new VideoError('stale', '叠加层用到的文件不在了，请重新导出'); if (!prints.has(f)) prints.set(f, finger(f)) }
      const overlays = mix?.overlays ?? [], hasOv = overlays.length > 0
      // ② 磁盘余量：中间文件在临时目录，成片在 exports
      const est = estimateBytes(total, { width, height, fps }), dir = exportsDir(cwd, project.id), groups = overlayGroups(overlays)
      const interim = est.video * 6 * (groups?.length ?? 0)   // 分组的无损中间件：实测约为成片的 4 倍一份
      if (freeBytes(tmpRoot) < (est.video + est.wav) * (hasOv ? 2.5 : 1.5) + interim + GB || freeBytes(dir) < est.video * (mix?.alphaOnly ? 4 : 1.5) + GB) throw new VideoError('disk', '磁盘剩余空间不够导出这条片子（需要成片大小的约 3 倍加 1GB）')
      tmp = fs.mkdtempSync(path.join(tmpRoot, 'eas-cut-')); fs.chmodSync(tmp, 0o700)
      if (mix?.alphaOnly) {
        // 只出叠加层：透明底 + 各层 → ProRes 4444
        j.step = 'final'
        part = path.join(dir, `.${crypto.randomBytes(6).toString('hex')}.part`)
        const g = await mergeGroups(j, groups, { ffmpeg, total, width, height, fps, encoder, tmp, onPart: (x) => { j.pct = x * 99 } })
        if (j.cancelled) return
        const r = await runStep(j, ffmpeg, buildOverlayArgs({ alphaOnly: { total }, overlays: g.layers ?? overlays, width, height, fps, encoder, out: part }), tmp, total, (sec) => { j.pct = (g.from + (1 - g.from) * Math.min(1, sec / total)) * 99 }, Math.max(600000, total * 30000))
        if (j.cancelled) return
        if (r.timedOut) throw new VideoError('timeout', '导出超时')
        if (j.stalled) throw new VideoError('stalled', '导出长时间没有进展，已中止')
        if (r.status !== 0 || !fs.existsSync(part) || fs.statSync(part).size === 0) throw new VideoError('ffmpeg-failed', '叠加层合成失败（ffmpeg 可能缺 ProRes 编码器）', { detail: r.stderr })
        return await land(j, { cwd, dir, part, total, prints, ext: '.mov', tag: 'overlay', onDone, setPart: (p) => { part = p } })
      }
      j.step = 'batches'
      // 分批段的进度走到 batchTop，最后一步从同一个数接着走：有叠加层时后面还有拼接（80–85）和叠加（85–99），分批只到 80。
      // 这个数只在这里定——分开写过（分批固定乘 90、最后一步从 80 起），有叠加层的导出进度会从 90 掉回 80
      const batchTop = hasOv ? 80 : 90
      // ③ 分批：每批 ≤8 段 → 视频 mp4 + 音频 WAV
      const batches = splitBatches(clips, { width, height, fps, encoder }), names = { v: [], a: [] }
      let done = 0
      for (let b = 0; b < batches.length; b++) {
        if (j.cancelled) return
        const clipsB = batches[b], dB = clipsB.reduce((a, c) => a + (c.out - c.in) / (c.speed ?? 1), 0), n = String(b + 1).padStart(4, '0')
        const args = buildBatchArgs({ clips: clipsB, width, height, fps, encoder, videoOut: path.join(tmp, `seg${n}.mp4`), audioOut: path.join(tmp, `seg${n}.wav`) })
        const r = await runStep(j, ffmpeg, args, tmp, dB, (sec) => { j.pct = ((done + Math.min(dB, sec)) / total) * batchTop }, Math.max(600000, dB * 30000))
        if (j.cancelled) return
        if (r.timedOut) throw new VideoError('timeout', '导出超时')
        if (j.stalled) throw new VideoError('stalled', '导出长时间没有进展，已中止')
        if (r.status !== 0) throw new VideoError('ffmpeg-failed', `第 ${b + 1} 批没能编码（素材可能损坏或编码器不支持）`, { detail: r.stderr })
        names.v.push(`seg${n}.mp4`); names.a.push(`seg${n}.wav`); done += dB
      }
      // ④ 最后一步：视频 copy 拼接 + 音频（可混配乐）→ AAC，先写 .part（在 exports 里，才能 link 成最终名）
      j.step = 'final'; j.pct = batchTop
      fs.writeFileSync(path.join(tmp, 'v.txt'), concatList(names.v)); fs.writeFileSync(path.join(tmp, 'a.txt'), concatList(names.a))
      // 有叠加层：拼好的主画面先落在临时目录，再叠一步写进 exports；没有就照旧直接写 exports
      const basePart = hasOv ? path.join(tmp, 'base.part') : null
      part = path.join(dir, `.${crypto.randomBytes(6).toString('hex')}.part`)
      const music = musicFile ? { file: musicFile, start: Math.max(0, project.music?.start ?? 0), gainDb: musicGainDb(project.music) } : null
      const fargs = buildFinalArgs({ listVideo: path.join(tmp, 'v.txt'), listAudio: path.join(tmp, 'a.txt'), music, total, out: basePart ?? part })
      const r = await runStep(j, ffmpeg, fargs, tmp, total, (sec) => { j.pct = batchTop + Math.min(1, sec / total) * (hasOv ? 5 : 9) }, Math.max(600000, total * 10000))
      if (j.cancelled) return
      if (r.timedOut) throw new VideoError('timeout', '导出超时')
      if (j.stalled) throw new VideoError('stalled', '导出长时间没有进展，已中止')
      if (r.status !== 0 || !fs.existsSync(basePart ?? part) || fs.statSync(basePart ?? part).size === 0) throw new VideoError('ffmpeg-failed', '拼接成片失败', { detail: r.stderr })
      if (hasOv) {
        j.step = 'overlay'
        const baseMp4 = path.join(tmp, 'base.mp4'); fs.renameSync(basePart, baseMp4)
        const g = await mergeGroups(j, groups, { ffmpeg, total, width, height, fps, encoder, tmp, onPart: (x) => { j.pct = 85 + x * 14 } })
        if (j.cancelled) return
        const r2 = await runStep(j, ffmpeg, buildOverlayArgs({ base: { file: baseMp4 }, overlays: g.layers ?? overlays, width, height, fps, encoder, out: part }), tmp, total, (sec) => { j.pct = 85 + (g.from + (1 - g.from) * Math.min(1, sec / total)) * 14 }, Math.max(600000, total * 30000))
        if (j.cancelled) return
        if (r2.timedOut) throw new VideoError('timeout', '导出超时')
        if (j.stalled) throw new VideoError('stalled', '导出长时间没有进展，已中止')
        if (r2.status !== 0 || !fs.existsSync(part) || fs.statSync(part).size === 0) throw new VideoError('ffmpeg-failed', '叠加层合成失败', { detail: r2.stderr })
      }
      await land(j, { cwd, dir, part, total, prints, ext: '.mp4', tag: mix ? 'mix' : 'cut', onDone, setPart: (p) => { part = p } })
    } catch (e) {
      if (e instanceof VideoError) fail(j, e.code, e.message, e.detail)
      else fail(j, 'error', String(e?.message ?? e))
    } finally {
      if (j.cancelled && j.state === 'running') { j.state = 'cancelled'; j.step = 'cancelled' }
      cleanup(); running = null; j.kill = null
    }
  }

  // 层数超过一遍的上限：逐组合成透明中间件（临时目录，随 cleanup 一起清），回最后一遍要叠的 layers；from = 这几遍占整个叠加步骤的比例。
  //   没超过回 { layers:null, from:0 }，照旧一遍叠完。取消时直接回来，由调用处看 j.cancelled
  async function mergeGroups(j, groups, { ffmpeg, total, width, height, fps, encoder, tmp, onPart }) {
    const n = groups?.length ?? 0, layers = []
    for (let i = 0; i < n && !j.cancelled; i++) {
      const out = path.join(tmp, `layer${i + 1}.part`), file = path.join(tmp, `layer${i + 1}.mov`)
      const r = await runStep(j, ffmpeg, buildOverlayArgs({ alphaOnly: { total }, interim: true, overlays: groups[i], width, height, fps, encoder, out }), tmp, total, (sec) => onPart((i + Math.min(1, sec / total)) / (n + 1)), Math.max(600000, total * 30000))
      if (j.cancelled) break
      if (r.timedOut) throw new VideoError('timeout', '导出超时')
      if (j.stalled) throw new VideoError('stalled', '导出长时间没有进展，已中止')
      if (r.status !== 0 || !fs.existsSync(out) || fs.statSync(out).size === 0) throw new VideoError('ffmpeg-failed', `第 ${i + 1} 组叠加层合成失败`, { detail: r.stderr })
      fs.renameSync(out, file); layers.push({ kind: 'layer', file, start: 0, end: total })
    }
    return { layers: n ? layers : null, from: n / (n + 1) }
  }

  // ⑤ 导出期间素材被换了（TOCTOU）：成片作废。⑥ 落盘：link + unlink（目标已存在 link 直接失败，不会像 rename 那样静默覆盖；
  //    Windows 上杀毒软件占着文件时退避重试；文件系统不支持硬链接时退回独占复制）
  async function land(j, { cwd, dir, part, total, prints, ext, tag, onDone }) {
    for (const [f, fp] of prints) if (!fs.existsSync(f) || finger(f) !== fp) throw new VideoError('source-changed', '导出过程中素材文件被改动，成片已作废，请重新导出')
    const stem = `${stampOf(now())}-${tag}`
    let final = null
    for (let k = 1; k < 50 && !final; k++) {
      const cand = path.join(dir, k === 1 ? `${stem}${ext}` : `${stem}-${k}${ext}`)
      for (let t = 0; ; t++) {
        try { fs.linkSync(part, cand); final = cand; break } catch (e) {
          if (e.code === 'EEXIST') break
          const noLink = ['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'].includes(e.code) || (e.code === 'EPERM' && t >= linkRetry.length)
          if (noLink) { try { fs.copyFileSync(part, cand, fs.constants.COPYFILE_EXCL); final = cand; break } catch (e2) { if (e2.code === 'EEXIST') break; throw e2 } }
          if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || t >= linkRetry.length) throw e
          await sleep(linkRetry[t])
        }
      }
    }
    if (!final) throw new VideoError('exists', '同一秒内导出太多次，稍后再试')
    const bytes = fs.statSync(final).size, rel = path.relative(fs.realpathSync(cwd), final).split(path.sep).join('/')
    j.result = { file: rel, abs: final, bytes, seconds: Math.round(total * 1000) / 1000 }
    await onDone?.(j.result)
    j.state = 'done'; j.pct = 100; j.step = 'done'
  }

  // 跑一步 ffmpeg：解析 -progress 输出的 out_time_ms；stallMs 没有任何输出就判卡死并 kill
  async function runStep(j, exe, args, cwd, durSec, onSec, timeoutMs) {
    // 计时从 ffmpeg 真正起来（onStart）才开始：全局只有 1 个名额，排队等代理任务的时间不算卡死；取消发生在排队时，名额一到就立刻 kill
    let last = null; j.stalled = false
    const watch = setInterval(() => { if (last !== null && Date.now() - last > stallMs) { j.stalled = true; j.kill?.() } }, Math.min(5000, Math.max(20, stallMs / 4)))
    watch.unref?.()
    try {
      return await run(exe, args, { cwd, timeoutMs, onStart: (kill) => { j.kill = kill; last = Date.now(); if (j.cancelled) kill() }, onStderr: (s) => { last = Date.now(); const m = [...String(s).matchAll(/out_time_ms=(\d+)/g)].pop(); if (m) onSec(Number(m[1]) / 1e6) } })
    } finally { clearInterval(watch) }
  }

  return {
    busy: () => !!running,
    has: (id) => jobs.has(id),
    /** 正在跑的那个（面板重开后 load 带回它，才能继续看进度 / 取消） */
    current: () => (running ? view(running) : null),
    /** 开始导出。同一时刻只有一个；返回 jobId，之后用 status 查。onDone(result) 在落盘成功后、状态变 done 前调用（service 在这里把结果记进项目） */
    start({ cwd, project, entries, ffmpeg, encoder, musicFile, onDone, mix }) {
      if (running) throw new VideoError('busy', '已经有一个导出在进行，等它做完或先取消')
      if (!ffmpegExeOk(ffmpeg)) throw new VideoError('no-ffmpeg', '没找到 ffmpeg：装好视频工具后再导出成片（剪辑清单不需要它）')
      videoEncArgs(encoder, { width: project.format.w, height: project.format.h, fps: project.format.fps })   // 编码器 / 规格不合法就在这里抛
      const j = { id: 'cut_' + crypto.randomBytes(6).toString('hex'), projectId: project.id, state: 'running', pct: 0, step: 'prepare', cancelled: false, kill: null, result: null, error: null }
      jobs.set(j.id, j); running = j
      const done = [...jobs.keys()].filter((k) => jobs.get(k).state !== 'running'); for (const k of done.slice(0, Math.max(0, done.length - 20))) jobs.delete(k)   // 只留最近 20 个已结束的
      execute(j, { cwd, project, entries, ffmpeg, encoder, musicFile, onDone, mix })
      return { jobId: j.id }
    },
    status(id) { const j = jobs.get(id); if (!j) throw new VideoError('no-job', `没有这个导出任务：${id}`); return view(j) },
    cancel(id) { const j = jobs.get(id); if (!j) throw new VideoError('no-job', `没有这个导出任务：${id}`); if (j.state === 'running') { j.cancelled = true; j.kill?.() } return view(j) }
  }
}
