// v3 S1f 新质检（静态，在数据上做；回给 AI 的 msg 是中文、en 给英文面板）：
//  R22 叠加素材对账（不在片库）· R23 放大过度（叠加素材 / 实拍按显示尺寸 ÷ 原始像素 > 1.5 会发糊）
//  R24 平台界面遮挡区（竖版 + 写了平台：叠加层 / 字幕落进按钮、文案区）· R25 抠图白边 / 黑边（登记时量过的才有）
//  R26 卡拍（有配乐分析时：实拍相关的切点离最近拍点 > 1/8 拍）· R27 字幕（读不完 / 台词重叠 / 超出片尾）
// 平台遮挡区是第三方从各平台广告模板量出来的近似值（2026-10-14 整理），没有官方原文、未经真机校准，所以只给警告。
import { overlayTimes, overlayRect, unitProject } from './engine/overlays.mjs'
import { captionFrame } from './engine/captions.mjs'
import { prepare, frameOps } from './engine/compose.mjs'
import { estimateMeasure } from './engine/text.mjs'
import { isFootage } from './engine/kind.mjs'

const estAt = (size, _w, _f, tracking) => estimateMeasure(size, tracking ?? 0)
export const UPSCALE_MAX = 1.5
// 竖版平台的遮挡区（占画面比例的矩形 [x, y, 宽, 高]）
export const PLATFORM_ZONES = {
  douyin: { name: ['抖音', 'Douyin'], re: /抖音|douyin/i, zones: [[0, 0.656, 1, 0.344], [0.833, 0.44, 0.167, 0.56], [0, 0, 1, 0.125]] },
  tiktok: { name: ['TikTok', 'TikTok'], re: /tiktok/i, zones: [[0, 0.656, 1, 0.344], [0.833, 0.44, 0.167, 0.56], [0, 0, 1, 0.125]] },
  xhs: { name: ['小红书', 'Xiaohongshu'], re: /小红书|xhs|rednote/i, zones: [[0, 0.8, 1, 0.2], [0.85, 0.5, 0.15, 0.3]] },
  channels: { name: ['视频号', 'WeChat Channels'], re: /视频号|channels/i, zones: [[0, 0.75, 1, 0.25]] },
  reels: { name: ['Reels', 'Reels'], re: /reels|instagram/i, zones: [[0, 0.65, 1, 0.35], [0, 0, 1, 0.14]] },
  shorts: { name: ['Shorts', 'Shorts'], re: /shorts|youtube/i, zones: [[0, 0.7, 1, 0.3], [0.85, 0.45, 0.15, 0.4]] }
}
const SRC_ZONE = ['平台界面遮挡区：第三方量取的近似值（未经真机校准）', 'Platform UI zones: third-party approximations (not device-verified)']
export function platformOf(project) {
  if (project.format.aspect !== '9:16') return null
  const p = String(project.brief?.platform ?? '')
  return Object.values(PLATFORM_ZONES).find((z) => z.re.test(p)) ?? null
}
const overlapShare = (r, [zx, zy, zw, zh], W, H) => {
  const x0 = Math.max(r.x, zx * W), y0 = Math.max(r.y, zy * H), x1 = Math.min(r.x + r.w, (zx + zw) * W), y1 = Math.min(r.y + r.h, (zy + zh) * H)
  return x1 > x0 && y1 > y0 ? ((x1 - x0) * (y1 - y0)) / Math.max(1, r.w * r.h) : 0
}
// 字卡实际画出来的范围（估算字宽，够判断有没有落进遮挡区）
function unitContentRect(project, c) {
  try {
    const prep = prepare(unitProject(project, c), { measureAt: estAt }), f = frameOps(prep, Math.min(c.dur * 0.6, c.dur - 0.05), { transparent: true })
    const boxes = [...f.texts.map((x) => x.box), ...f.ops.filter((o) => o.k === 'rect').map((o) => ({ x: o.x, y: o.y, w: o.w, h: o.h }))]
    if (!boxes.length) return null
    const r = overlayRect(project.format, c, project.format.w, project.format.h), k = r.w / project.format.w
    const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y)), x1 = Math.max(...boxes.map((b) => b.x + b.w)), y1 = Math.max(...boxes.map((b) => b.y + b.h))
    return { x: r.x + x0 * k, y: r.y + y0 * k, w: (x1 - x0) * k, h: (y1 - y0) * k }
  } catch { return null }
}

/** assets：{ id: { width, height, image, alpha, qc } }（service 从片库填）；tl：已编译的时间线 */
export function overlayIssues(project, tl, assets = {}) {
  const out = [], push = (id, level, [zh, en], [sz, se], scene) => out.push({ id, level, ...(scene ? { scene } : {}), msg: zh, source: sz, en: { msg: en, source: se } })
  const { w: W, h: H } = project.format, plat = platformOf(project)
  const times = new Map(overlayTimes(project, tl).map((o) => [o.id, o]))
  for (const t of project.tracks ?? []) for (const c of t.clips) {
    if (t.hidden || times.get(c.id)?.start == null) continue
    let rect = null
    if (c.kind === 'media') {
      const a = assets[c.asset]
      if (!a) { push('R22-asset', 'error', [`叠加片段 ${c.id} 的素材 ${c.asset} 不在片库里`, `Overlay ${c.id}: asset ${c.asset} is not in the library`], ['叠加素材对账', 'Overlay assets']); continue }
      if (a.width && a.height) {
        rect = overlayRect(project.format, c, a.width, a.height)
        const up = rect.w / a.width
        if (up > UPSCALE_MAX) push('R23-upscale', 'warn', [`叠加片段 ${c.id} 被放大到原始像素的 ${up.toFixed(1)} 倍（> ${UPSCALE_MAX}），会发糊：换更大的素材或把 scale 调小`, `Overlay ${c.id} is enlarged ${up.toFixed(1)}× its native pixels (> ${UPSCALE_MAX}) and will look soft`], ['放大过度：显示尺寸 ÷ 原始像素', 'Upscaling: displayed size ÷ native pixels'])
      }
      const f = a.qc?.fringe
      if (f && f.edge >= 300 && f.halo > 0.2) push('R25-fringe', 'warn', [`叠加素材 ${c.asset.slice(0, 10)} 疑似抠图白边（边缘 ${Math.round(f.halo * 100)}% 比内部明显更亮）：重新抠图或把边缘收缩 1–2 像素`, `Overlay asset ${c.asset.slice(0, 10)} likely has a white matte fringe (${Math.round(f.halo * 100)}% of edge pixels much brighter than the inside)`], ['抠图边缘：半透明边与内部对比', 'Matte edge vs. interior'])
      else if (f && f.edge >= 300 && f.dark > 0.2) push('R25-fringe', 'warn', [`叠加素材 ${c.asset.slice(0, 10)} 疑似黑边（边缘 ${Math.round(f.dark * 100)}% 比内部明显更暗，常见于按预乘保存的透明素材）`, `Overlay asset ${c.asset.slice(0, 10)} likely has a dark fringe (${Math.round(f.dark * 100)}% of edge pixels much darker; often premultiplied alpha saved as straight)`], ['抠图边缘：半透明边与内部对比', 'Matte edge vs. interior'])
    } else rect = unitContentRect(project, c)
    if (plat && rect) {
      const hit = plat.zones.map((z) => overlapShare(rect, z, W, H)).reduce((a, b) => Math.max(a, b), 0)
      if (hit > 0.3) push('R24-platform', 'warn', [`叠加片段 ${c.id} 有 ${Math.round(hit * 100)}% 落在${plat.name[0]}的界面遮挡区（按钮 / 文案），发出去会被挡`, `${Math.round(hit * 100)}% of overlay ${c.id} sits under ${plat.name[1]}’s UI (buttons / caption area)`], SRC_ZONE)
    }
  }
  // 实拍放大过度：画面按 contain 放下，倍数 = min(画面宽 ÷ 素材宽, 画面高 ÷ 素材高)
  project.scenes.forEach((s) => {
    if (!isFootage(s)) return
    const a = assets[s.asset]; if (!a?.width || !a?.height) return
    const k = Math.min(W / a.width, H / a.height)
    if (k > UPSCALE_MAX) push('R23-upscale', 'warn', [`实拍片段 ${s.id} 的素材只有 ${a.width}×${a.height}，放到 ${W}×${H} 要放大 ${k.toFixed(1)} 倍，会发糊`, `Clip ${s.id} source is ${a.width}×${a.height}; filling ${W}×${H} enlarges it ${k.toFixed(1)}× and will look soft`], ['放大过度：显示尺寸 ÷ 原始像素', 'Upscaling: displayed size ÷ native pixels'], s.id)
  })
  // 卡拍：只查跟实拍有关的切点（动效场景的切点引擎已经吸附到拍上）
  const m = project.music
  if (m?.bpm && tl.scenes.length > 1) {
    const beat = 60 / m.bpm, origin = (m.offset ?? 0) - (m.start ?? 0)
    tl.scenes.forEach((sc, i) => {
      if (i === 0 || !(isFootage(project.scenes[i]) || isFootage(project.scenes[i - 1]))) return
      const k = Math.round((sc.start - origin) / beat), dev = Math.abs(sc.start - (origin + k * beat))
      if (dev > beat / 8 + 1e-6) push('R26-beat', 'warn', [`第 ${i + 1} 段的切点离最近的拍点差 ${dev.toFixed(2)}s（> 1/8 拍 ${(beat / 8).toFixed(2)}s）：挪一下入出点让切点卡在拍上`, `Cut into part ${i + 1} is ${dev.toFixed(2)}s off the nearest beat (> 1/8 beat)`], ['卡拍：切点离拍点 ≤ 1/8 拍', 'On-beat cuts: within 1/8 beat'], project.scenes[i].id)
    })
  }
  // 字幕
  const ev = project.events ?? []
  ev.forEach((e, i) => {
    const d = e.end - e.t, zh = (e.text.match(/[㐀-鿿]/g) ?? []).length, words = (e.text.replace(/[㐀-鿿]/g, ' ').match(/[A-Za-z0-9']+/g) ?? []).length
    const need = zh / 9 + words / 3
    if (need > d * 1.25) push('R27-caption', 'warn', [`台词 ${e.id} 要读约 ${need.toFixed(1)}s，只显示 ${d.toFixed(1)}s，读不完`, `Line ${e.id} needs about ${need.toFixed(1)}s to read but shows for ${d.toFixed(1)}s`], ['字幕阅读速度：中文 9 字/秒、英文 3 词/秒', 'Caption reading speed: 9 CJK chars/s, 3 words/s'])
    if (i > 0 && e.t < ev[i - 1].end - 0.01) push('R27-caption', 'warn', [`台词 ${e.id} 与上一句 ${ev[i - 1].id} 时间重叠，字幕会被顶掉`, `Line ${e.id} overlaps ${ev[i - 1].id}`], ['字幕：台词不重叠', 'Captions: no overlapping lines'])
    if (e.end > tl.total + 0.05) push('R27-caption', 'warn', [`台词 ${e.id} 结束在 ${e.end}s，超出片尾 ${tl.total.toFixed(2)}s`, `Line ${e.id} ends after the film (${tl.total.toFixed(2)}s)`], ['字幕：在片子之内', 'Captions: within the film'])
  })
  if (plat && ev.length && project.captions?.show !== false) {
    const f = captionFrame(project, (ev[0].t + ev[0].end) / 2, estAt), box = f?.ops?.[0]
    if (box) { const hit = plat.zones.map((z) => overlapShare(box, z, W, H)).reduce((a, b) => Math.max(a, b), 0); if (hit > 0.3) push('R24-platform', 'warn', [`字幕有 ${Math.round(hit * 100)}% 落在${plat.name[0]}的界面遮挡区，发出去会被挡：把字号调小或改用叠加字卡放高一点`, `${Math.round(hit * 100)}% of the captions sit under ${plat.name[1]}’s UI`], SRC_ZONE) }
  }
  return out
}
