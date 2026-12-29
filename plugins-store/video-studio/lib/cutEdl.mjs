// 剪辑清单（3b-3）：把含实拍场景的项目导出成 CMX3600 EDL + 一份 JSON 清单，给 Premiere / 达芬奇 / Final Cut 精剪。
// 纯函数 buildEdl（逐字节可对照）+ 安全落盘 saveEdl。不依赖 ffmpeg，所有人可用；剪映没有公开的草稿规范，不承诺。
// EDL 是「按行」的格式：任何来自素材名 / 简报的文字都要先清掉换行、U+2028 / U+2029、控制字符，否则能伪造事件行。
import fs from 'node:fs'
import path from 'node:path'
import { compileTimeline } from './engine/timeline.mjs'
import { markerTimes } from './engine/markers.mjs'
import { isFootage } from './engine/kind.mjs'
import { projectDir } from './store.mjs'
import { ensureGitignore } from './library.mjs'
import { VideoError } from './project.mjs'

const p2 = (n) => String(n).padStart(2, '0')
/** 秒 → 非丢帧时间码 hh:mm:ss:ff（按给定的标称帧率四舍五入到帧；29.97 之类按 30 标称，丢帧格式不做） */
export function tc(sec, fps) { return tcFrames(Math.round((Number.isFinite(sec) ? sec : 0) * (Math.round(fps) || 25)), fps) }
/** 帧数 → 非丢帧时间码，按标称基数显示。29.97 素材要先按**真实帧率**算帧数再用基数 30 显示（NLE 数的是帧，不是秒），否则 10 分钟差 18 帧 */
export function tcFrames(frames, fps) {
  const f = Math.max(1, Math.round(fps) || 25), total = Math.max(0, Math.round(frames))
  const fr = total % f, s = Math.floor(total / f)
  return `${p2(Math.floor(s / 3600))}:${p2(Math.floor((s % 3600) / 60))}:${p2(s % 60)}:${p2(fr)}`
}
const round3 = (x) => Math.round(x * 1000) / 1000
// 控制字符、C1、行 / 段分隔符一律换成空格并压缩；只用于注释行与标题
const oneLine = (s, max = 80) => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
// CMX3600 的 FROM CLIP NAME 用 ASCII：非 ASCII / 空白换成下划线、压缩连续下划线
const asciiName = (file) => { const base = String(file ?? '').split('/').pop().replace(/[^\x21-\x7e]/g, '_').replace(/_+/g, '_').slice(0, 60); return base || 'CLIP' }
const line = (n, reel, trk, a, b, c, d) => `${String(n).padStart(3, '0')}  ${reel.padEnd(8)} ${trk.padEnd(5)} C        ${a} ${b} ${c} ${d}`

/** assets：{ <素材id>: { file: 'video/assets/…', fps, audio } }（由 service 按片库填）。返回 { edl, manifest } */
export function buildEdl(project, assets) {
  const tl = compileTimeline(project), fps = project.format.fps
  const out = ['TITLE: ' + oneLine(project.id, 24), 'FCM: NON-DROP FRAME', `* RECORD FPS: ${fps}`, "* SOURCE TIMECODES USE EACH SOURCE'S NOMINAL FRAME RATE", '* SOURCE TIMECODE ASSUMED TO START AT 00:00:00:00', '']
  const events = []
  let n = 0
  tl.scenes.forEach((sc, i) => {
    // 动效场景之间有转场重叠；EDL 的录制区间不能互相重叠（部分 NLE 会拒收）：出点取到下一场的入点为止
    const s = project.scenes[i], endAt = Math.min(sc.end, tl.scenes[i + 1]?.start ?? sc.end), recIn = tc(sc.start, fps), recOut = tc(endAt, fps)
    n++
    if (!isFootage(s)) {
      out.push(line(n, 'BL', 'V', tc(0, fps), tc(endAt - sc.start, fps), recIn, recOut), `* MOTION SCENE ${oneLine(s.id, 24)} - not part of this cut (black placeholder)`, '')
      events.push({ n, kind: 'motion', id: s.id, recIn: round3(sc.start), recOut: round3(endAt) })
      return
    }
    const a = assets?.[s.asset] ?? {}, file = String(a.file ?? ''), sfps = Math.round(a.fps) || fps
    const realFps = Number.isFinite(a.fps) && a.fps > 0 ? a.fps : fps, si = tcFrames(s.in * realFps, sfps), so = tcFrames(s.out * realFps, sfps)
    const names = [`* FROM CLIP NAME: ${asciiName(file)}`]
    if (/[^\x20-\x7e]/.test(file) || /\s/.test(file)) names.push(`* SOURCE FILE: ${oneLine(file, 200)}`)
    const spd = s.speed ?? 1, m2 = spd === 1 ? [] : [`M2   AX       ${(sfps * spd).toFixed(1).padStart(5, '0')}                 ${si}`]   // 变速：源帧率 × 速度 帧/秒，从源入点起
    out.push(line(n, 'AX', 'V', si, so, recIn, recOut), ...m2, ...names)
    if (s.mute === true) out.push('* MUTED')
    else if (a.audio !== false) out.push(line(n, 'AX', 'A', si, so, recIn, recOut), ...m2, ...names)
    if (spd !== 1) out.push(`* SPEED ${Math.round(spd * 100)}%`)
    if (s.mute !== true && s.volume != null && s.volume !== 1) out.push(`* VOLUME ${Math.round(s.volume * 100)}%`)
    out.push('')
    events.push({ n, kind: 'footage', id: s.id, asset: s.asset, file, in: round3(s.in), out: round3(s.out), recIn: round3(sc.start), recOut: round3(endAt), mute: s.mute === true, volume: s.volume ?? 1, speed: s.speed ?? 1, sourceFps: a.fps ?? null })
  })
  const marks = markerTimes(project, tl).filter((m) => m.t != null)   // 标记写成 NLE 认的注释行；被裁掉的不写
  if (marks.length) out.push(...marks.map((m) => `* MARKER ${tc(m.t, fps)} ${oneLine(m.note, 120)}`), '')
  const manifest = { schema: 'eas.video.cut/1', project: project.id, format: { w: project.format.w, h: project.format.h, fps }, total: round3(tl.total), music: project.music?.file ?? null, events, ...(marks.length ? { markers: marks.map(({ id, scene, at, t, note }) => ({ id, scene, at, t, note })) } : {}) }
  return { edl: out.join('\n'), manifest }
}

/** 写进 video/<id>/exports/。exports 必须是真目录（不是软链）、realpath 在项目内；wx 不覆盖（同名加序号）；顺手把 exports 写进 .gitignore（老项目也补） */
export function exportsDir(cwd, id) {
  const base = fs.realpathSync(cwd), pdir = projectDir(cwd, id), dir = path.join(pdir, 'exports')
  fs.mkdirSync(pdir, { recursive: true })
  let st = null
  try { st = fs.lstatSync(dir) } catch { /* 还没有 */ }
  if (st?.isSymbolicLink() || (st && !st.isDirectory())) throw new VideoError('escape', 'exports 不是普通目录（软链或文件），拒绝写入')
  if (!st) fs.mkdirSync(dir)
  const real = fs.realpathSync(dir), rel = path.relative(base, real)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new VideoError('escape', 'exports 指向项目外，拒绝写入')
  try { ensureGitignore(base) } catch { /* .gitignore 写不进去不影响导出 */ }
  return real
}
const stamp = (now) => String(now).replace(/\.\d+Z$/, '').replace(/[-:]/g, '').replace('T', '-').replace('Z', '')
export function saveEdl(cwd, id, { edl, manifest }, { now = new Date().toISOString() } = {}) {
  const dir = exportsDir(cwd, id), base = fs.realpathSync(cwd), stem = `${stamp(now)}-cut`
  for (let k = 1; k < 50; k++) {
    const name = k === 1 ? stem : `${stem}-${k}`, fe = path.join(dir, name + '.edl'), fj = path.join(dir, name + '.json')
    try { fs.writeFileSync(fe, edl, { flag: 'wx' }) } catch (e) { if (e.code === 'EEXIST') continue; throw e }
    try { fs.writeFileSync(fj, JSON.stringify(manifest, null, 1) + '\n', { flag: 'wx' }) } catch (e) { fs.rmSync(fe, { force: true }); if (e.code === 'EEXIST') continue; throw e }
    return { edl: path.relative(base, fe).split(path.sep).join('/'), json: path.relative(base, fj).split(path.sep).join('/') }
  }
  throw new VideoError('exists', '同一秒内导出太多次，稍后再试')
}
