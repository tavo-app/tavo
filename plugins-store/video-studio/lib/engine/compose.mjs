// 合成：时刻 t → 一帧的绘制指令（屏幕像素坐标）。七层按视差系数随相机移动：
// bg 0.12 · back 0.35 · mid 1 · text 1 · front 1.5 · ui/overlay 固定在屏幕上。
// 纯函数：同一个 prep 和 t 永远得到同样的指令（确定性导出的前提）。
import { THEMES, SPEC } from '../catalog.mjs'
import { EASE, clamp01, lerp, rand, outBack } from './ease.mjs'
import { compileTimeline } from './timeline.mjs'
import { isFootage } from './kind.mjs'
import { layoutScene } from './layout.mjs'
import { splitUnits } from './text.mjs'
import { worldPositions, cameraAt, sceneCamera, shakeAt } from './camera.mjs'
import { enterCurve, unitEnter, unitExit, quantize, holdOffset, countUp } from './motion.mjs'

const PARALLAX = { bg: 0.12, back: 0.35, mid: 1, text: 1, front: 1.5 }

export function prepare(project, env) {
  const tl = compileTimeline(project)
  const layouts = project.scenes.map((s) => (isFootage(s) ? null : layoutScene(project, s, env.measureAt)))   // 实拍场景（3b）没有版式 / 参数 / 单元：画布上不画它，面板按时间线直接铺视频帧
  const params = tl.scenes.map((s) => s.params)
  const prep = { project, tl, layouts, params, world: worldPositions(project), curves: params.map((p) => (p ? enterCurve(p) : null)), theme: THEMES[project.look.theme] ?? THEMES.ink, env, impacts: [], units: [], deco: [] }
  const short = Math.min(project.format.w, project.format.h)
  project.scenes.forEach((s, i) => {
    if (isFootage(s)) { prep.units.push([]); prep.deco.push([]); return }
    const sc = tl.scenes[i], prm = params[i], lay = layouts[i], m = env.measureAt
    const mode = s.motion?.unit ?? 'char', enter = s.motion?.enter ?? 'rise'
    const units = []
    const titleBlocks = lay.blocks.filter((b) => b.field === 'title' || (s.component === 'list' && b.field === 'body') || b.field === 'number' || (!lay.blocks.some((x) => x.field === 'title') && b.field === 'body'))
    const n = Math.max(1, titleBlocks.reduce((a, b) => a + (b.field === 'number' ? 1 : b.field === 'body' && s.component === 'list' ? b.lines.length : b.lines.reduce((x, l) => x + Math.max(1, splitUnits(l.text, mode).length), 0)), 0))
    const step = n > 1 ? sc.spread / (n - 1) : 0
    const kickerFirst = lay.blocks.some((b) => b.field === 'kicker')
    let k = 0
    const titleStart = sc.enterStart + (kickerFirst ? 0.12 * prm.speedMul : 0)
    for (const b of lay.blocks) {
      const meas = m(b.size, b.weight, b.family, b.tracking)
      const primary = titleBlocks.includes(b)
      b.lines.forEach((l, li) => {
        if (primary && b.field === 'number') { units.push({ block: b, text: l.text, unit: l.unit, unitSize: l.unitSize, x: l.x, y: l.y, w: l.w, start: titleStart + k * step, field: 'number', enter: enter === 'typewriter' ? 'rise' : enter }); k++; return }
        if (primary && !(b.field === 'body' && s.component === 'list')) {
          const pieces = splitUnits(l.text, mode)
          let x = l.x
          pieces.forEach((pc, pi) => { const w = meas(pc); units.push({ block: b, text: pc, x, y: l.y, w, start: titleStart + k * step, field: b.field, line: li, idx: pi, count: pieces.length, enter }); x += w + b.size * b.tracking; k++ })
          return
        }
        if (primary) { units.push({ block: b, text: l.text, x: l.x, y: l.y, w: l.w, start: titleStart + k * step, field: b.field, enter }); k++; return }
        // 次要字段整块入场：小标签最先，副标 / 署名在主体落定前接上
        const st = b.field === 'kicker' ? sc.enterStart : titleStart + prm.unitDur * 0.7 + sc.spread * 0.8 + li * 0.06 * prm.speedMul
        units.push({ block: b, text: l.text, x: l.x, y: l.y, w: l.w, start: st, field: b.field, enter: b.field === 'kicker' ? 'track-in' : 'rise', secondary: true })
      })
    }
    prep.units.push(units)
    const landing = sc.landing   // 时间线算好的落定时刻（有配乐时已吸附到拍）
    if (enter === 'stamp') for (const u of units.filter((x) => !x.secondary).slice(0, 6)) prep.impacts.push({ at: u.start + prm.unitDur * 0.32, amp: prm.shakeAmp * short * 1.6 })
    else if (prm.settleShake) prep.impacts.push({ at: landing, amp: prm.shakeAmp * short })
    prep.deco.push(decorations(project, s, i, lay, prep.theme))
  })
  return prep
}

// 后景色块 / 圆环 / 色带、前景小彩片：按 seed 生成，避开文字盒子。
// 构图有视觉区时在视觉区里摆一块大色域；没有时锚在离文字最远的两个角上（一大块出血到画面外 + 一小块卫星）。
function decorations(project, s, i, lay, theme) {
  const seed = project.look.seed * 31 + i, W = lay.W, H = lay.H, short = Math.min(W, H), out = []
  const pad = short * 0.05
  const avoid = lay.textBox ? { x: lay.textBox.x - pad, y: lay.textBox.y - pad, w: lay.textBox.w + 2 * pad, h: lay.textBox.h + 2 * pad } : null
  const hit = (r) => avoid && r.x < avoid.x + avoid.w && r.x + r.w > avoid.x && r.y < avoid.y + avoid.h && r.y + r.h > avoid.y
  const lively = project.look.style === 'none' && (project.look.mood.arousal > 0.7)
  const tilt = (k) => (lively ? (rand(seed, k) - 0.5) * 8 : 0)
  const cols = theme.color.block, c0 = Math.floor(rand(seed, 1) * cols.length)
  const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([cx, cy]) => ({ cx, cy, d: lay.textBox ? Math.hypot(cx * W - (lay.textBox.x + lay.textBox.w / 2), cy * H - (lay.textBox.y + lay.textBox.h / 2)) : rand(seed, 2 + cx + cy * 2) }))
    .sort((a, b) => b.d - a.d)
  const back = s.layers?.back
  if (back === 'blocks') {
    if (lay.visual) {
      const v = lay.visual, w = v.w * 0.78, h = Math.min(v.h * 0.7, w * 1.1)
      const big = { x: v.x + (v.w - w) / 2, y: v.y + (v.h - h) / 2, w, h }
      if (!hit(big)) out.push({ kind: 'block', ...big, color: cols[c0], rot: 0, delay: 0 })
      const sm = short * 0.08
      out.push({ kind: 'block', x: big.x + big.w - sm * 0.6, y: big.y - sm * 0.4, w: sm, h: sm, color: theme.color.accent2, rot: tilt(5), delay: 0.08 })
    } else {
      corners.slice(0, 2).forEach((c, j) => {
        const w = short * lerp(0.22, 0.32, rand(seed, 10 + j)), h = w * lerp(0.7, 1.05, rand(seed, 20 + j))
        const big = { x: c.cx ? W - w * 0.7 : -w * 0.3, y: c.cy ? H - h * 0.7 : -h * 0.3, w, h }
        out.push({ kind: 'block', ...big, color: cols[(c0 + j) % cols.length], rot: tilt(30 + j), delay: j * 0.06 })
        const sm = short * lerp(0.05, 0.08, rand(seed, 40 + j))
        const sat = { x: c.cx ? big.x - sm - short * 0.03 : big.x + big.w + short * 0.03, y: c.cy ? big.y - sm * 0.2 : big.y + big.h - sm * 0.8, w: sm, h: sm }
        if (!hit(sat)) out.push({ kind: 'block', ...sat, color: cols[(c0 + j + 1) % cols.length], rot: tilt(50 + j), delay: 0.1 + j * 0.06 })
      })
    }
  } else if (back === 'bars') {
    const h = short * 0.06
    out.push({ kind: 'bar', x: -short * 0.2, y: lay.safe.y * 0.45, w: W * 1.4, h, color: cols[c0], rot: 0, delay: 0 })
    out.push({ kind: 'bar', x: -short * 0.2, y: H - lay.safe.y * 0.45 - h, w: W * 1.4, h, color: cols[(c0 + 1) % cols.length], rot: 0, delay: 0.08 })
  } else if (back === 'rings') {
    const anchor = lay.visual ? { x: lay.visual.x + lay.visual.w / 2, y: lay.visual.y + lay.visual.h / 2, r: Math.min(lay.visual.w, lay.visual.h) * 0.42 } : { x: corners[0].cx * W, y: corners[0].cy * H, r: short * 0.34 }
    for (let j = 0; j < 3; j++) out.push({ kind: 'ring', x: anchor.x, y: anchor.y, r: anchor.r * (0.55 + j * 0.22), color: j === 1 ? theme.color.accent2 : theme.color.accent, delay: j * 0.08 })
  }
  if (s.layers?.front === 'confetti') {
    for (let j = 0; j < 8; j++) {
      const c = corners[j % 2], a = rand(seed, 200 + j), b = rand(seed, 210 + j)
      const x = c.cx ? W - a * W * 0.22 : a * W * 0.22, y = c.cy ? H - b * H * 0.22 : b * H * 0.22
      const chip = { x, y, w: short * 0.016, h: short * 0.028 }
      if (!hit(chip)) out.push({ kind: 'chip', ...chip, color: cols[j % cols.length], rot: rand(seed, 250 + j) * 90, delay: 0.04 * j, front: true })
    }
  }
  return out
}

function hexA(hex, a) { const m = /^#([0-9a-f]{6})$/i.exec(hex); if (!m) return hex; const v = parseInt(m[1], 16); return `rgba(${v >> 16},${(v >> 8) & 255},${v & 255},${a})` }

// 场景本地坐标 → 屏幕：相机按视差系数 f 作用
function projector(prep, i, cam, f, shake) {
  const { w: W, h: H } = prep.project.format, pos = prep.world[i]
  const ex = pos.x + (cam.x - pos.x) * f, ey = pos.y + (cam.y - pos.y) * f, z = 1 + (cam.z - 1) * f
  return { z, pt: (lx, ly) => ({ x: (pos.x + lx - W / 2 - ex) * z + W / 2 + shake.dx, y: (pos.y + ly - H / 2 - ey) * z + H / 2 + shake.dy }) }
}

// transparent（v3 S1 叠加字卡）：不铺底色、不画背景 / 后景色块 / 转场色块 / 颗粒色调，只留组件图形与文字——压在别的画面上用
export function frameOps(prep, tRaw, { draft = false, transparent = false } = {}) {
  const { project, tl, theme } = prep, { w: W, h: H, fps } = project.format, short = Math.min(W, H)
  const t = quantize(tRaw, prep.params[0]?.stepped || 0)
  const ops = [], texts = []
  const cam = cameraAt(prep, t), shake = shakeAt(prep, t)
  if (!transparent) ops.push({ k: 'fill', color: theme.color.bg })
  // bg：世界网格 / 点阵 / 渐变，跟全局相机走
  const cur = cam.trans ? (cam.trans.k < 0.5 ? cam.trans.from : cam.trans.to) : cam.current
  const bgKind = transparent ? 'none' : project.scenes[cur]?.layers?.bg ?? 'solid'
  if (bgKind === 'gradient') ops.push({ k: 'radial', cx: W * 0.3, cy: H * 0.25, r: Math.hypot(W, H) * 0.8, from: theme.color.surface, to: theme.color.bg })
  if (bgKind === 'grid' || bgKind === 'dots') {
    const g = short * 0.075, f = PARALLAX.bg, z = 1 + (cam.z - 1) * f
    ops.push({ k: bgKind, spacing: g * z, ox: -(cam.x * f * z) % (g * z), oy: -(cam.y * f * z) % (g * z), color: hexA(theme.color.fg, theme.dark ? 0.06 : 0.08), W, H })
  }
  const visible = []
  tl.scenes.forEach((sc, i) => { if (tRaw >= sc.start && tRaw < sc.end + (i === tl.scenes.length - 1 ? 1 : 0)) visible.push(i) })
  for (const i of visible) {
    let c = cam, alpha = 1
    if (cam.trans && (cam.trans.kind === 'dissolve' || cam.trans.kind === 'block-wipe' || cam.trans.kind === 'cut')) {
      if (i === cam.trans.from) { c = cam.own[0]; alpha = cam.trans.kind === 'dissolve' ? 1 - EASE.inOutSine(cam.trans.k) : cam.trans.k < 0.5 ? 1 : 0 }
      else if (i === cam.trans.to) { c = cam.own[1]; alpha = cam.trans.kind === 'dissolve' ? EASE.inOutSine(cam.trans.k) : cam.trans.k < 0.5 ? 0 : 1 }
    }
    if (alpha <= 0.001) continue
    drawScene(prep, i, t, c, alpha, shake, ops, texts, transparent)
  }
  if (transparent) return { ops, texts, camera: cam }
  // 转场覆盖物：色块擦屏（纯色 + 印刷网点，不发光）
  if (cam.trans?.kind === 'block-wipe') {
    const k = cam.trans.k, cols = theme.color.block
    for (let j = 0; j < 3; j++) {
      const kk = clamp01((k - j * 0.08) / 0.84), lead = EASE.inOutSine(clamp01(kk * 2)), trail = EASE.inOutSine(clamp01(kk * 2 - 1))
      const x0 = lerp(-0.1, 1.1, trail) * W, x1 = lerp(-0.1, 1.1, lead) * W
      if (x1 > x0) ops.push({ k: 'rect', x: x0, y: 0, w: x1 - x0, h: H, color: cols[j % cols.length], alpha: 1, halftone: j === 1 ? short * 0.012 : 0 })
    }
  }
  if (cam.trans?.blur > 0.05) ops.push({ k: 'motionblur', amount: cam.trans.blur * short * 0.012 })
  // 前景固定饰物：取景器边饰
  if (!isFootage(project.scenes[cur]) && project.scenes[cur]?.layers?.front === 'corner-marks') {
    const s = tl.scenes[cur], a = clamp01((t - s.enterStart) / 0.4) * 0.55
    const lay = prep.layouts[cur], L = short * 0.035, m = short * 0.025
    ops.push({ k: 'corners', x: lay.safe.x - m, y: lay.safe.y - m, w: lay.safe.w + 2 * m, h: lay.safe.h + 2 * m, len: L, lw: Math.max(1.5, short * 0.0022), color: theme.color.sub, alpha: a })
  }
  // overlay：颗粒、暗角、网点、色调（总不透明 ≤ 0.35）
  const ov = project.scenes[cur]?.layers?.overlay ?? 'grain', prm = prep.params[cur] ?? prep.params.find(Boolean)
  let budget = SPEC.overlayMaxOpacity
  if (!prm || isFootage(project.scenes[cur])) return { ops, texts, camera: cam }   // 实拍场景上不叠颗粒 / 色调 / 暗角：别脏了视频画面
  const tintA = Math.min(budget, prm.tintAmount); if (prm.tint && tintA > 0) { ops.push({ k: 'tint', color: prm.tint, alpha: tintA }); budget -= tintA }
  if (ov === 'grain' || project.look.style !== 'none') { const g = Math.min(budget, prm.grain); if (g > 0) { ops.push({ k: 'grain', alpha: g, frame: Math.floor(tRaw * fps), seed: project.look.seed }); budget -= g } }
  if (ov === 'vignette') ops.push({ k: 'vignette', alpha: Math.min(budget, 0.3) })
  if (ov === 'halftone') ops.push({ k: 'halftone', alpha: Math.min(budget, 0.07), size: short * 0.01, color: theme.color.fg })
  if (draft) ops.push({ k: 'label', text: 'DRAFT · 草稿', x: W - short * 0.03, y: H - short * 0.03, size: short * 0.024, color: theme.color.sub })
  return { ops, texts, camera: cam }
}

function drawScene(prep, i, t, cam, sceneAlpha, shake, ops, texts, bare = false) {
  const { project, tl, theme } = prep, s = project.scenes[i], sc = tl.scenes[i], prm = prep.params[i], lay = prep.layouts[i]
  if (isFootage(s)) return
  const { w: W, h: H } = project.format, short = Math.min(W, H)
  const k = clamp01((t - sc.enterStart) / Math.max(0.5, sc.end - sc.enterStart))
  const hold = holdOffset(sc.hold, k, t, W)
  const exitK = sc.exit !== 'handoff' && t > sc.holdEnd ? (t - sc.holdEnd) / Math.max(0.05, sc.exitEnd - sc.holdEnd) : 0
  const ex = unitExit(sc.exit, exitK)
  // 后景
  const back = projector(prep, i, cam, PARALLAX.back, shake), front = projector(prep, i, cam, PARALLAX.front, shake)
  for (const d of bare ? [] : prep.deco[i]) {
    const pj = d.front ? front : back
    const pk = clamp01((t - sc.landing - d.delay) / (0.45 * prm.speedMul))
    if (pk <= 0) continue
    const pop = d.kind === 'bar' ? EASE.outExpo(pk) : outBack(1.4 + prm.overshoot * 4)(pk)
    if (d.kind === 'ring') { const c = pj.pt(d.x, d.y); ops.push({ k: 'ring', x: c.x, y: c.y, r: d.r * pj.z * pop, lw: Math.max(1.5, short * 0.003), color: d.color, alpha: sceneAlpha * 0.7 * ex.alpha }); continue }
    const c = pj.pt(d.x + d.w / 2, d.y + d.h / 2)
    const w = d.kind === 'bar' ? d.w * pj.z * pop : d.w * pj.z * pop, h = d.h * pj.z * (d.kind === 'bar' ? 1 : pop)
    ops.push({ k: 'rect', x: d.kind === 'bar' ? c.x - (d.w * pj.z) / 2 : c.x - w / 2, y: c.y - h / 2, w, h, rot: d.rot, color: d.color, alpha: sceneAlpha * ex.alpha * (d.front ? 1 : 0.92) })
  }
  // 主体（组件图形）
  const mid = projector(prep, i, cam, PARALLAX.mid, shake)
  const comp = s.component
  if (comp === 'lower-third' && lay.textBox) {
    const b = lay.textBox, pk = EASE.outExpo(clamp01((t - sc.enterStart) / (prm.unitDur * 1.2)))
    const p0 = mid.pt(b.x - short * 0.03, b.y - short * 0.022)
    ops.push({ k: 'rect', x: p0.x, y: p0.y, w: (b.w + short * 0.06) * mid.z * pk, h: (b.h + short * 0.044) * mid.z, color: theme.color.surface, alpha: sceneAlpha * 0.92 * ex.alpha })
    ops.push({ k: 'rect', x: p0.x, y: p0.y, w: short * 0.008 * mid.z, h: (b.h + short * 0.044) * mid.z * pk, color: theme.color.accent, alpha: sceneAlpha * ex.alpha })
  }
  if (comp === 'quote' && lay.textBox) {
    const pk = clamp01((t - sc.enterStart) / (prm.unitDur * 0.8)), q = mid.pt(lay.textBox.x - (lay.align === 'center' ? -lay.textBox.w / 2 + short * 0.05 : short * 0.01), lay.textBox.y - short * 0.02)
    ops.push({ k: 'text', text: '“', x: q.x, y: q.y, size: short * 0.16 * mid.z, weight: 800, family: 'Georgia,serif', color: theme.color.accent, alpha: sceneAlpha * EASE.outExpo(pk) * ex.alpha, scale: 1, scaleY: 1, blur: 0, clip: 1, w: short * 0.08 })
  }
  if ((comp === 'logo-sting' || comp === 'end-card') && prep.env.assets?.logo) {
    const lg = prep.env.assets.logo, size = short * (comp === 'logo-sting' ? 0.22 : 0.1)
    const ar = lg.w / lg.h, w = ar >= 1 ? size : size * ar, h = ar >= 1 ? size / ar : size
    const cy = lay.textBox ? lay.textBox.y - h * 0.75 - short * 0.03 : H / 2
    const pk = clamp01((t - sc.enterStart) / (prm.unitDur * 1.1)), sc0 = outBack(1.6)(pk)
    const c = mid.pt(W / 2, Math.max(lay.safe.y + h / 2, cy))
    ops.push({ k: 'image', key: 'logo', x: c.x - (w * mid.z * sc0) / 2, y: c.y - (h * mid.z * sc0) / 2, w: w * mid.z * sc0, h: h * mid.z * sc0, alpha: sceneAlpha * clamp01(pk * 3) * ex.alpha })
  }
  // 文字
  const curve = prep.curves[i]
  for (const u of prep.units[i]) {
    const isPrimary = !u.secondary
    const d = isPrimary ? prm.unitDur : prm.unitDur * 0.8
    const local = (t - u.start) / d
    const st = unitEnter(u.enter, prm, local, curve)
    if (st.alpha <= 0.001) continue
    const b = u.block, size = b.size
    const trackShift = st.track && u.count > 1 ? (u.idx - (u.count - 1) / 2) * st.track * size : 0
    const lx = u.x + st.dx * size + trackShift + hold.dx, ly = u.y + st.dy * size + ex.dy * size
    const p = mid.pt(lx, ly)
    let text = u.text
    if (u.field === 'number') text = countUp(u.text, clamp01((t - u.start) / (d * 2.2)))
    const op = { k: 'text', text, x: p.x, y: p.y, size: size * mid.z * hold.scale, weight: b.weight, family: b.family, color: theme.color[b.color] ?? theme.color.fg, alpha: sceneAlpha * st.alpha * ex.alpha, scale: st.scale, scaleY: st.scaleY, blur: st.blur * size * mid.z, clip: Math.min(st.clip, ex.clip), w: u.w * mid.z, tracking: b.tracking }
    ops.push(op)
    if (u.unit) { const uw = u.w * mid.z; ops.push({ ...op, text: u.unit, x: p.x + uw - prep.env.measureAt(u.unitSize, 700, b.family, 0)(u.unit) * mid.z, size: u.unitSize * mid.z, color: theme.color.fg, w: 0 }) }
    texts.push({ field: u.field, color: op.color, alpha: op.alpha, box: { x: p.x, y: p.y - op.size * 0.88, w: u.w * mid.z, h: op.size * 1.1 }, scene: i, settled: t > sc.enterEnd && t < sc.holdEnd })
  }
}
