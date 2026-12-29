// 合成导出的计划（v3 S1d，纯函数）：把一个项目拆成「主画面的段」+「叠加层」，并给每个要面板渲染的部分算缓存键。
// 主画面（V0）：连续的动效场景合成一段（run，面板按时间线绝对时刻出帧，场景之间的转场留在段内），实拍场景各是一段（ffmpeg 直接剪）；
//   动效 → 实拍一律硬切（3b 规则），所以段与段之间没有跨段转场。
// 叠加层：字卡（面板出「彩色 + 遮罩」两条 H.264，ffmpeg alphamerge 还原透明）、图片、透明视频（ffmpeg 直接读原片）。
// 缓存键：只包含会影响那一段画面的东西——改一个字卡只重渲那个字卡；改实拍片段的剪法只影响时间，动效段的键里只记实拍场景的时长。
import { compileTimeline } from './engine/timeline.mjs'
import { overlayTimes, overlayRect } from './engine/overlays.mjs'
import { isFootage } from './engine/kind.mjs'
import { hashStr } from './engine/ease.mjs'
import { captionsOn } from './engine/captions.mjs'

export const MIX_VERSION = 1
const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x))
const key = (prefix, v) => `${prefix}-${hashStr(stable([MIX_VERSION, v])).toString(36)}-${hashStr(stable(['b', MIX_VERSION, v])).toString(36)}`
const r3 = (x) => Math.round(x * 1000) / 1000

/** @returns {{ total, base: Array<{kind:'run', key, range:[number,number]} | {kind:'clip', scene:string}>, units: Array<{key, clip:string}>, overlays: Array<{id, kind:'unit'|'media', track, start, end, unitKey?, asset?, srcIn?, rect?, opacity, fade}> }} */
export function planMix(project, { alphaOnly = false, imageSize = () => null } = {}) {
  const tl = compileTimeline(project), total = r3(tl.total)
  // 动效段的键：画面由整个项目的动效内容 + 时间决定（相机世界坐标、配乐吸附都看全局），实拍场景只贡献时长
  const timingView = { format: project.format, look: project.look, music: project.music ? { file: project.music.file, start: project.music.start, bpm: project.music.bpm, offset: project.music.offset, downbeat: project.music.downbeat, sections: project.music.sections } : null, brand: project.brand, scenes: project.scenes.map((s, i) => (isFootage(s) ? { clip: r3(tl.scenes[i].end - tl.scenes[i].start) } : { ...s, locked: undefined, status: undefined, refs: undefined })) }
  const base = []
  if (!alphaOnly) {
    let run = null
    tl.scenes.forEach((sc, i) => {
      const s = project.scenes[i]
      if (isFootage(s)) { if (run) { base.push(run); run = null } base.push({ kind: 'clip', scene: s.id }); return }
      if (!run) run = { kind: 'run', range: [r3(sc.start), r3(sc.end)] }
      else run.range[1] = r3(sc.end)
    })
    if (run) base.push(run)
    for (const b of base) if (b.kind === 'run') { const last = b.range[1] >= total - 1e-6; if (last) b.range[1] = total; b.key = key('run', { timingView, range: b.range }) }
  }
  const hidden = new Set((project.tracks ?? []).filter((t) => t.hidden).map((t) => t.id))
  const byId = new Map(); for (const t of project.tracks ?? []) for (const c of t.clips) byId.set(c.id, { t, c })
  const units = [], overlays = []
  for (const o of overlayTimes(project, tl)) {
    if (o.start == null || hidden.has(o.track) || o.start >= total) continue
    const { t, c } = byId.get(o.id), end = Math.min(o.end, total), opacity = (c.opacity ?? 1) * (t.opacity ?? 1)
    if (opacity <= 0.001) continue
    const common = { id: c.id, kind: c.kind, track: t.id, start: o.start, end: r3(end), opacity: r3(opacity), fade: { in: c.fade?.in ?? 0, out: c.fade?.out ?? 0 } }
    if (c.kind === 'unit') {
      const k = key('unit', { format: project.format, look: project.look, text: c.text, component: c.component, motion: c.motion, layout: c.layout, dur: c.dur })
      if (!units.some((u) => u.key === k)) units.push({ key: k, clip: c.id })
      overlays.push({ ...common, unitKey: k, rect: overlayRect(project.format, c, project.format.w, project.format.h) })
    } else {
      const sz = imageSize(c.asset)   // 素材原始宽高（片库 probe 里有）；不知道就按画面大小（scale 照算）
      overlays.push({ ...common, asset: c.asset, srcIn: c.srcIn ?? 0, rect: overlayRect(project.format, c, sz?.width ?? project.format.w, sz?.height ?? project.format.h) })
    }
  }
  // 台词字幕（S1e）：整片一件（彩色 + 遮罩），压在所有叠加层最上面；键只随台词 / 字幕设置 / 画幅 / 总长变
  if (captionsOn(project)) {
    const k = key('cap', { format: project.format, lang: project.brief?.lang ?? 'zh', events: project.events, captions: project.captions ?? null, total })
    units.push({ key: k, captions: true })
    overlays.push({ id: 'captions', kind: 'unit', track: 'captions', start: 0, end: total, opacity: 1, fade: { in: 0, out: 0 }, unitKey: k, rect: { x: 0, y: 0, w: project.format.w, h: project.format.h } })
  }
  return { total, base, units, overlays }
}
