// 实拍场景（3b）与片库的对账：schema / applyOps 是不碰文件的纯函数，素材在不在、多长、有没有被换，都在这里查。
// 只读；永不抛（读不到的当「不知道」，由调用方决定拦不拦）。
import fs from 'node:fs'
import path from 'node:path'
import * as lib from './library.mjs'
import { probeMp4 } from './probe.mjs'
import { isFootage } from './schema.mjs'

const PROBE_EXT = new Set(['.mp4', '.mov', '.m4v'])

/** { <素材id>: { duration } }：给 applyOps 的 assets 参数。duration 不知道就是 null（比如 webm 登记时没探测） */
export function assetTable(cwd) {
  const t = {}
  for (const e of lib.listAssets(cwd)) { const d = e.probe?.duration; t[e.id] = { duration: typeof d === 'number' && Number.isFinite(d) ? d : null, ...(lib.isImageEntry(e) ? { image: true } : {}), ...(e.probe?.alpha ? { alpha: true } : {}), ...(e.probe?.width ? { width: e.probe.width, height: e.probe.height } : {}), ...(e.qc ? { qc: e.qc } : {}) } }
  return t
}

/** { <素材id>: { file, fps, audio } }：给剪辑清单（cutEdl.buildEdl）用 */
export function assetDetails(cwd) {
  const t = {}
  for (const e of lib.listAssets(cwd)) t[e.id] = { file: e.file, fps: e.probe?.fps ?? null, audio: e.probe?.audio }
  return t
}

/** 哪些项目的实拍场景在用这个素材（删素材前问）。读不开的项目跳过——它们本来就打不开 */
export function assetRefs(cwd, assetId, { listProjects, loadProject, projectDir }) {
  const out = []
  for (const row of listProjects(cwd)) {
    if (row.error) {   // 读不开（损坏 / 需要更新插件）：不能因为打不开就当没人用——原文里还写着这个 id 就算引用（宁可多拦）
      try { if (fs.readFileSync(path.join(projectDir(cwd, row.id), 'project.json'), 'utf8').includes(assetId)) out.push(row.id) } catch { /* 连文件都读不了：没法判断，放过 */ }
      continue
    }
    try { const p = loadProject(cwd, row.id); if (p.scenes.some((s) => isFootage(s) && s.asset === assetId)) out.push(row.id) } catch { /* 读不开就不算 */ }
  }
  return out
}

function inspect(cwd, entry, probe) {
  let file
  try { file = lib.assetFile(cwd, entry) } catch { return { missing: 'file' } }
  let st
  try { st = fs.statSync(file) } catch { return { missing: 'file' } }
  const stamped = Number.isFinite(entry.size) && Number.isFinite(entry.mtimeMs)
  const changed = stamped && (st.size !== entry.size || Math.round(st.mtimeMs) !== entry.mtimeMs)
  let duration = entry.probe?.duration ?? null
  if (changed) { // 文件登记之后被换过：登记时探测的时长不再可信，按现在的文件重探测
    const p = PROBE_EXT.has(path.extname(file).toLowerCase()) ? probe(file) : { ok: false }
    duration = p?.ok && Number.isFinite(p.probe?.duration) ? p.probe.duration : null
  }
  return { changed, duration: Number.isFinite(duration) ? duration : null }
}

export function footageIssues(cwd, project, { probe = probeMp4 } = {}) {
  const clips = (project.scenes ?? []).filter(isFootage)
  if (!clips.length) return []
  const entries = new Map(lib.listAssets(cwd).map((e) => [e.id, e]))
  const seen = new Map(), out = []
  const push = (id, level, scene, zh, en) => out.push({ id, level, scene, msg: zh, source: '实拍素材', en: { msg: en, source: 'Footage' } })
  for (const s of clips) {
    const entry = entries.get(s.asset)
    if (!entry) { push('R20-asset', 'error', s.id, `场景 ${s.id} 引用的素材 ${s.asset} 不在片库里（被删了？用 video_asset list 看现有素材）`, `Scene ${s.id}: footage ${s.asset} is not in the library`); continue }
    if (!seen.has(s.asset)) seen.set(s.asset, inspect(cwd, entry, probe))
    const info = seen.get(s.asset)
    if (info.missing) { push('R20-file', 'error', s.id, `场景 ${s.id} 的素材文件不在了：${entry.file}`, `Scene ${s.id}: the footage file is gone (${entry.file})`); continue }
    if (info.changed && !info.warned) { info.warned = true; push('R20-changed', 'warn', s.id, `素材 ${entry.file} 在登记之后被改过，入出点已按新文件重新核对`, `${entry.file} changed after it was added; in/out were re-checked against the new file`) }
    if (info.duration != null && s.out > info.duration + 1e-6) push('R20-range', 'error', s.id, `场景 ${s.id} 的 out=${s.out} 超出素材现在的时长 ${info.duration} 秒（素材被换短了？请重新设入出点）`, `Scene ${s.id}: out=${s.out} is beyond the footage length (${info.duration}s)`)
    else if (info.duration == null && !info.noted) { info.noted = true; push('R20-nodur', 'info', s.id, `素材 ${entry.file} 没有时长信息，入出点无法对照源文件`, `${entry.file} has no duration info; in/out can't be checked against the source`) }
  }
  return out
}
