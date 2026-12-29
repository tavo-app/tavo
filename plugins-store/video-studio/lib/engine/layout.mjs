// 版式：画幅 → 安全区 → 构图区域 → 文字落位（字阶、字号适配、逐行坐标）。
// 坐标是「场景本地」像素（0..W, 0..H），相机变换在 compose 里做。测量函数由调用方注入。
import { SPEC, COMPOSITIONS, PLACEMENTS, COMPONENTS, THEMES, FONTS } from '../catalog.mjs'
import { PROFILES } from '../profiles.mjs'
import { wrapText, balancedWrap, textLang } from './text.mjs'

const RATIO = 1.5   // 字阶比（modular scale）

export function safeRect(project) {
  const { w: W, h: H, aspect } = project.format
  const prof = project.look.profile ? PROFILES[project.look.profile] : null
  let mx = Math.max(SPEC.safe.title, prof?.safe?.x ?? 0), top = Math.max(SPEC.safe.title, prof?.safe?.y ?? 0), bottom = top
  if (aspect === '9:16') { top = Math.max(top, 0.1); bottom = Math.max(bottom, 0.2) }   // 竖版平台按钮与文案遮挡，数值待真机校准
  return { x: W * mx, y: H * top, w: W * (1 - 2 * mx), h: H * (1 - top - bottom) }
}

const sub = (r, [x, y, w, h]) => ({ x: r.x + r.w * x, y: r.y + r.h * y, w: r.w * w, h: r.h * h })

// 写了的文字一律排出来（不因落位没列而静默丢掉）；落位与组件只决定排法
function fieldsFor(scene) {
  const t = scene.text ?? {}, list = []
  for (const f of ['kicker', 'number', 'title', 'unit', 'sub', 'body', 'attribution']) {
    if (f === 'body') { if (t.body?.length) list.push({ field: 'body', items: t.body }) }
    else if (t[f] != null && String(t[f]).trim()) list.push({ field: f, text: String(t[f]) })
  }
  return list
}

export function layoutScene(project, scene, measureAt) {
  const { w: W, h: H } = project.format, short = Math.min(W, H)
  const theme = THEMES[project.look.theme] ?? THEMES.ink
  const safe = safeRect(project)
  const comp = COMPOSITIONS[scene.layout?.composition] ?? COMPOSITIONS.center
  const region = sub(safe, comp.text), visual = comp.visual ? sub(safe, comp.visual) : null
  const align = comp.align
  const tracking = project.look.style === 'luxury' ? 0.08 : project.look.style === 'tech' ? 0.04 : 0
  const fields = fieldsFor(scene)
  const minSize = SPEC.minFontRatio * short
  const fullBleed = scene.layout?.composition === 'full-bleed'
  const titleMax = (fullBleed ? 0.3 : 0.15) * short * (H > W ? 1.15 : 1)
  const numberMax = 0.34 * short
  const lang = project.brief?.lang ?? textLang(fields.map((f) => f.text ?? '').join(''))

  const spec = (f, titleSize) => {
    switch (f.field) {
      case 'title': return { size: titleSize, weight: FONTS.display.weight, family: FONTS.display.family, lh: lang === 'zh' ? 1.18 : 1.06, color: 'fg', tracking: tracking - (lang === 'zh' ? 0 : 0.01) }
      case 'number': return { size: Math.min(numberMax, titleSize * RATIO * 1.2), weight: 800, family: FONTS.display.family, lh: 1, color: 'accent', tracking: -0.02 }
      case 'unit': return { size: Math.max(minSize, titleSize / RATIO), weight: 700, family: FONTS.display.family, lh: 1.1, color: 'fg', tracking: 0 }
      case 'kicker': return { size: Math.max(minSize, titleSize / (RATIO * RATIO)), weight: 700, family: FONTS.body.family, lh: 1.2, color: 'accent', tracking: 0.14, upper: true }
      case 'sub': return { size: Math.max(minSize, titleSize / (RATIO * 1.2)), weight: FONTS.body.weight, family: FONTS.body.family, lh: lang === 'zh' ? 1.5 : 1.35, color: 'sub', tracking: 0 }
      case 'body': return { size: Math.max(minSize, titleSize / RATIO), weight: 600, family: FONTS.body.family, lh: 1.42, color: 'fg', tracking: 0 }
      case 'attribution': return { size: Math.max(minSize, titleSize / (RATIO * RATIO)), weight: 500, family: FONTS.body.family, lh: 1.3, color: 'sub', tracking: 0.04 }
    }
  }
  const gapAfter = (f, s) => (f.field === 'kicker' ? s.size * 0.7 : f.field === 'number' ? s.size * 0.06 : s.size * 0.42)

  // 单位贴在数字右边（同一行）时不占独立行
  const unitInline = fields.some((f) => f.field === 'number') && fields.some((f) => f.field === 'unit')

  const build = (titleSize, titleLines = 4) => {
    const blocks = []; let h = 0, overflow = false
    for (const f of fields) {
      if (f.field === 'unit' && unitInline) continue
      const s = spec(f, titleSize), m = measureAt(s.size, s.weight, s.family, s.tracking)
      const items = f.field === 'body' ? f.items.map((x) => (scene.component === 'list' ? '— ' : '') + x) : [s.upper ? f.text.toUpperCase() : f.text]
      let lines = []
      for (const it of items) {
        const wrapped = f.field === 'title' ? balancedWrap(it, region.w, m, titleLines) : wrapText(it, region.w * (f.field === 'number' ? 1 : 0.92), m)
        if (f.field === 'title' && wrapped.length > titleLines) overflow = true
        lines.push(...wrapped.map((text) => ({ text, item: items.indexOf(it) })))
      }
      if (f.field === 'number' && unitInline) {
        const u = fields.find((x) => x.field === 'unit'), us = spec(u, titleSize)
        lines = [{ text: f.text, unit: u.text, unitSize: us.size, unitW: measureAt(us.size, us.weight, us.family, 0)(u.text), item: 0 }]
      }
      const widths = lines.map((l) => m(l.text) + (l.unitW ? l.unitW + s.size * 0.12 : 0))
      if (widths.some((w) => w > region.w + 1)) overflow = true
      const bh = lines.length * s.size * s.lh
      blocks.push({ field: f.field, ...s, lines: lines.map((l, i) => ({ ...l, w: widths[i] })), h: bh, gap: gapAfter(f, s) })
      h += bh + gapAfter(f, s)
    }
    if (blocks.length) h -= blocks[blocks.length - 1].gap
    return { blocks, h, overflow }
  }

  // 主字号：标题按 1–4 行分别二分求最大字号，再按「字大、行少」打分挑一个（行数每多一行打 0.86 折）
  let best = null
  for (let L = 1; L <= 4; L++) {
    let lo = minSize, hi = titleMax, found = null
    for (let i = 0; i < 16 && hi - lo >= 0.5; i++) {
      const size = (lo + hi) / 2, r = build(size, L)
      if (!r.overflow && r.h <= region.h) { found = { size, r }; lo = size } else hi = size
    }
    if (found) { const score = found.size * Math.pow(0.86, L - 1); if (!best || score > best.score) best = { ...found, score } }
  }
  const overflow = !best
  if (!best) best = { size: minSize, r: build(minSize) }
  const { blocks, h } = best.r
  // 竖向落位：上重靠上、底部字带靠下、其余居中
  const comp0 = scene.layout?.composition
  let y = comp0 === 'top-heavy' ? region.y : comp0 === 'bottom-band' ? region.y + region.h - h : region.y + (region.h - h) / 2
  for (const b of blocks) {
    for (let i = 0; i < b.lines.length; i++) {
      const l = b.lines[i], baseline = y + b.size * (b.lh * i) + b.size * (0.5 * (b.lh - 1) + 0.86)
      l.x = align === 'center' ? region.x + (region.w - l.w) / 2 : region.x
      l.y = baseline
    }
    b.box = { x: Math.min(...b.lines.map((l) => l.x)), y, w: Math.max(...b.lines.map((l) => l.w)), h: b.h }
    y += b.h + b.gap
  }
  const all = blocks.length ? { x: Math.min(...blocks.map((b) => b.box.x)), y: blocks[0].box.y, w: Math.max(...blocks.map((b) => b.box.x + b.box.w)) - Math.min(...blocks.map((b) => b.box.x)), h } : null
  return { W, H, safe, region, visual, align, blocks, textBox: all, titleSize: best.size, overflow, minSize, theme }
}
