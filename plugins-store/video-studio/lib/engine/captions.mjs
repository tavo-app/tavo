import { FONTS } from '../catalog.mjs'
import { balancedWrap } from './text.mjs'
import { safeRect } from './layout.mjs'
// 台词字幕（v3 S1e）：project.events = [{ id, who?, text, t, end }]（时间线绝对秒，跟着配音走），project.captions = { show?, speaker?, size? }。
// 字幕画在画面底部安全区里：半透明黑底 + 白字，最多两行、前后各淡 0.12 秒。面板预览、看片、渲染与合成导出共用这一份。

export function eventAt(project, t) {
  for (const e of project.events ?? []) if (t >= e.t - 1e-9 && t < e.end - 1e-9) return e
  return null
}
export const captionsOn = (project) => !!project.events?.length && project.captions?.show !== false

/** 这一刻的字幕绘制指令（屏幕坐标、成片像素）；没有字幕返回 null。measureAt 同引擎：(size, weight, family, tracking) => (text) => 宽 */
export function captionFrame(project, t, measureAt) {
  if (!captionsOn(project)) return null
  const e = eventAt(project, t); if (!e) return null
  const cap = project.captions ?? {}, { w: W, h: H } = project.format, short = Math.min(W, H), safe = safeRect(project)
  const size = short * (cap.size === 'large' ? 0.05 : cap.size === 'small' ? 0.032 : 0.04), family = FONTS.body.family, weight = 700
  const sep = (project.brief?.lang ?? 'zh') === 'en' ? ': ' : '：'
  const text = (cap.speaker !== false && e.who ? e.who + sep : '') + e.text
  const m = measureAt(size, weight, family, 0), lines = balancedWrap(text, safe.w * 0.86, m, 2)
  const lh = size * 1.32, padX = size * 0.6, padY = size * 0.32, wmax = Math.max(...lines.map(m))
  const boxW = wmax + padX * 2, boxH = lines.length * lh + padY * 2, x0 = W / 2 - boxW / 2, y0 = safe.y + safe.h - boxH
  const a = Math.max(0, Math.min(1, (t - e.t) / 0.12, (e.end - t) / 0.12))
  const ops = [{ k: 'rect', x: x0, y: y0, w: boxW, h: boxH, color: '#000000', alpha: 0.55 * a }]
  const texts = []
  lines.forEach((line, i) => {
    const lw = m(line), x = W / 2 - lw / 2, y = y0 + padY + i * lh + size * 1.0
    ops.push({ k: 'text', text: line, x, y, size, weight, family, color: '#ffffff', alpha: a, scale: 1, scaleY: 1, blur: 0, clip: 1, w: lw, tracking: 0 })
    texts.push({ field: 'caption', color: '#ffffff', alpha: a, box: { x, y: y - size * 0.88, w: lw, h: size * 1.1 } })
  })
  return { ops, texts, event: e.id }
}
