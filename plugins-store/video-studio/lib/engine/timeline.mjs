// 分镜 → 绝对时间。每场：[start, end]；转场与下一场重叠（下一场 start = 本场 end − 转场时长）。
// 场内：pre（等相机到位）→ 入场 E → 停留 H（≥ 阅读时长）→ 出场 X（handoff 时为 0）→ 转场 T。
// 时间分配参照 JIZURA：入场 ≈36%、停留 ≥8%、出场 ≈30%；逐字错开铺在入场前 45–62%。
import { SPEC, TYPES } from '../catalog.mjs'
import { resolveParams, effectiveTransition, effectiveHold } from './mood.mjs'
import { readSeconds, splitUnits } from './text.mjs'
import { beatGrid } from './music.mjs'
import { isFootage } from './kind.mjs'

export function sceneText(scene) {
  const t = scene.text ?? {}
  return [t.kicker, t.title, t.sub, ...(t.body ?? []), t.number != null ? String(t.number) : '', t.unit, t.attribution].filter(Boolean).join(' ')
}

// 主动画单元数（错开用）：标题按 unit 切；列表按条；数字算 1
export function unitCount(scene) {
  const t = scene.text ?? {}, unit = scene.motion?.unit ?? 'char'
  if (scene.component === 'list' && t.body?.length) return t.body.length
  if (scene.component === 'big-number') return 1
  const primary = t.title || (t.body ?? []).join(' ') || ''
  if (unit === 'line') return Math.max(1, (t.body?.length ?? 0) || 1)
  return Math.max(1, splitUnits(primary, unit).length)
}

export function readTime(scene) {
  let r = readSeconds(sceneText(scene), SPEC.read)
  if (scene.component === 'big-number') r += 0.6          // 数字滚动要看清
  if (scene.component === 'logo-sting') r = Math.max(r, 1.4)
  return Math.max(SPEC.read.min, r)
}

// 拍点网格：有配乐用配乐的；没有配乐但档案要求卡拍（eas-promo 120 BPM）时用档案的速度，第 0 秒为强拍
export function timelineGrid(project) {
  const g = beatGrid(project.music)
  if (g) return g
  const bpm = project.look.profile === 'eas-promo' ? 120 : null
  if (!bpm) return null
  const period = 60 / bpm
  return { period, firstBeat: 0, isDownbeat: (k) => ((k % 4) + 4) % 4 === 0, beatAt: (k) => k * period,
    nearest(t, { strong = false } = {}) { let k = Math.round(t / period); if (strong) { const d = ((k % 4) + 4) % 4; k = d <= 2 ? k - d : k + 4 - d } return { t: k * period, k, strong } },
    sectionAt: () => null }
}

// 冲击帧（标题落定那一下）吸附到拍：在落定前 1.5 拍到后 2.5 拍（覆盖一整个小节）里找离它最近的强拍，
// 但不能早于 minT（相机还没到位前不许入场）；找不到强拍就用不早于 minT 的最近一拍
function snapLanding(grid, L, minT, maxWait = 2.5) {
  const p = grid.period, kLo = Math.ceil((Math.max(L - 1.5 * p, minT) - grid.firstBeat) / p - 1e-9), kHi = Math.floor((L + maxWait * p - grid.firstBeat) / p + 1e-9)
  const strong = []
  for (let k = kLo; k <= kHi; k++) if (grid.isDownbeat(k)) strong.push(grid.firstBeat + k * p)
  if (strong.length) return { t: strong.sort((a, b) => Math.abs(a - L) - Math.abs(b - L))[0], strong: true }
  const k = Math.max(kLo, Math.round((L - grid.firstBeat) / p))
  return { t: grid.firstBeat + k * p, strong: false }
}

function compileOnce(project, arousalMap, fit = { hold: {}, look: 3 }) {
  const scenes = project.scenes, out = [], notes = []
  const grid = timelineGrid(project)
  let cursor = 0
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i]
    if (isFootage(s)) {
      // 实拍场景（3b）：固定时长块 = out − in。没有入场 / 停留 / 出场 / 相机，不读阅读时长，不参与唤醒度，不吸附拍点，
      // 与任何邻居之间都是硬切（转场重叠 0）——实拍时长是用户剪出来的，引擎不许拉伸它
      const D = (s.out - s.in) / (s.speed ?? 1)   // 变速：时间线上的时长 = 源时长 ÷ 速度
      out.push({ id: s.id, index: i, kind: 'footage', asset: s.asset, in: s.in, out: s.out, mute: s.mute === true, volume: s.volume ?? 1, speed: s.speed ?? 1, start: cursor, end: cursor + D, pre: 0, enterStart: cursor, enterEnd: cursor, holdEnd: cursor + D, exitEnd: cursor + D, transOut: 0, transition: null, hold: null, exit: null, units: 0, spread: 0, read: 0, params: null, landing: null, onBeat: null })
      cursor += D
      continue
    }
    const prm = resolveParams(project, s, { arousal: arousalMap?.[s.id] })
    // 下一场是实拍：硬切（不去算它的转场；它没有 transition 字段，缺省会回落到 camera-travel 重叠转场）
    const tr = i < scenes.length - 1 ? (isFootage(scenes[i + 1]) ? { id: 'cut' } : effectiveTransition(project, scenes[i + 1])) : null
    const hold = effectiveHold(project, s)
    if (tr?.replaced) notes.push({ scene: scenes[i + 1].id, kind: 'transition', from: tr.replaced, to: tr.id, reason: tr.reason })
    if (hold.replaced) notes.push({ scene: s.id, kind: 'hold', from: hold.replaced, to: hold.id, reason: hold.reason })
    const prevT = i > 0 ? out[i - 1].transOut : 0
    const T = tr ? (tr.id === 'cut' ? 0 : Math.min(1.2, prm.transitionDur * (tr.id === 'whip' ? 0.6 : tr.id === 'dissolve' ? 0.9 : 1))) : 0
    const n = unitCount(s), d = prm.unitDur
    const spread = Math.min(prm.stagger * (n - 1), d * 1.6)
    const hasSecondary = !!(s.text?.sub || s.text?.kicker || s.text?.attribution)
    const E = d + spread + (hasSecondary ? 0.28 * prm.speedMul : 0)
    const R = readTime(s)
    const exitId = s.motion?.exit ?? 'handoff'
    const X = exitId === 'handoff' ? 0 : 0.6 * E
    // 下一场文字什么时候进：相机穿行 / 甩镜是先急冲后减速，约 30% 时相机已基本到位；溶解、色块擦屏在一半时换场
    const prevKind = i > 0 ? out[i - 1].transition : null
    let pre = i === 0 ? 0.2 : prevT * (prevKind === 'camera-travel' || prevKind === 'whip' ? 0.3 : 0.5)
    // 标题落定时刻（相对入场起点）：与 compose 的 landing 同一公式
    const landOff = (s.text?.kicker ? 0.12 * prm.speedMul : 0) + d * 0.55 + spread
    let landing = null
    if (grid) {
      const minPre = i === 0 ? 0.05 : prevT * 0.15     // 相机还没到位前不许入场（一镜一动）
      // 第一场最多只为强拍多等一拍：片头空等不划算，要让它也落强拍用「对齐起点」挪配乐起点
      const target = snapLanding(grid, cursor + pre + landOff, cursor + minPre + landOff, i === 0 ? 1 : 2.5)
      pre = target.t - landOff - cursor
      landing = target
    }
    const tail = i === scenes.length - 1 ? 0.6 : 0
    const Hmin = Math.max(R - 0.5 * E, 0.35)
    let H = Hmin, D = pre + E + H + X + T + tail
    // 写了秒数就按秒数（2026-10-05 真实 AI 实测：骨架默认 anchor:'read'，只填 s 被悄悄忽略）；beats 仍优先看拍数
    const anchor = s.duration?.anchor === 'beats' ? 'beats' : s.duration?.s > 0 ? 'fixed' : 'read'
    if (anchor === 'read') H = Math.max(Hmin, H + (fit.hold?.[s.id] ?? 0)), D = pre + E + H + X + T + tail
    if (anchor === 'fixed' && s.duration?.s) {
      const want = s.duration.s
      H = want - (pre + E + X + T + tail)
      if (H < Hmin) { notes.push({ scene: s.id, kind: 'too-short', want, min: +(want - H + Hmin).toFixed(2) }); H = Hmin }
      D = pre + E + H + X + T + tail
    } else if (anchor === 'beats' && s.duration?.beats && grid) {
      const want = s.duration.beats * grid.period
      H = Math.max(Hmin, want - (pre + E + X + T + tail)); D = pre + E + H + X + T + tail
      if (want - (pre + E + X + T + tail) < Hmin) notes.push({ scene: s.id, kind: 'too-short', want, min: +D.toFixed(2) })
    }
    if (grid && anchor === 'fixed' && i < scenes.length - 1) {
      // 固定秒数也要切在拍上：取离想要的切点最近的拍（不往前看强拍，免得把秒数拉偏），停留不低于阅读下限
      const end = cursor + D - T / 2, k = Math.round((end - grid.firstBeat) / grid.period)
      let cut = grid.firstBeat + k * grid.period
      if (H + cut - end < Hmin) cut += grid.period * Math.ceil((Hmin - (H + cut - end)) / grid.period - 1e-9)
      H += cut - end; D = pre + E + H + X + T + tail
    }
    if (grid && anchor !== 'fixed' && i < scenes.length - 1) {
      // 卡拍：本场结束（= 下一场开始的转场中点）落在拍上。往前看一场：在「下一个拍点起」的候选切点里，
      // 挑能让下一场标题落在强拍上的最早那个（落定窗口不到一拍宽，要 4 个候选才能覆盖一整个小节，最多多停 3 拍）；都不行就用第一个拍点
      const end = cursor + D - T / 2
      const k0 = Math.ceil((end - grid.firstBeat) / grid.period - 1e-6)
      const nx = scenes[i + 1]
      if (isFootage(nx)) { H += grid.firstBeat + k0 * grid.period - end; D = pre + E + H + X + T + tail } // 下一场是实拍：没有标题要落强拍，就近卡拍切过去
      else {
      const nprm = resolveParams(project, nx, { arousal: arousalMap?.[nx.id] })
      const nn = unitCount(nx), nLand = (nx.text?.kicker ? 0.12 * nprm.speedMul : 0) + nprm.unitDur * 0.55 + Math.min(nprm.stagger * (nn - 1), nprm.unitDur * 1.6)
      const nPre = T * (tr?.id === 'camera-travel' || tr?.id === 'whip' ? 0.3 : 0.5), nMin = T * 0.15
      let pick = k0
      for (let k = k0; k <= k0 + fit.look; k++) {
        const nStart = grid.firstBeat + k * grid.period - T / 2, lo = nStart + nMin + nLand, hi = nStart + nPre + nLand + grid.period * 0.6
        let hit = false
        for (let j = Math.ceil((lo - grid.firstBeat) / grid.period - 1e-9); grid.firstBeat + j * grid.period <= hi; j++) if (grid.isDownbeat(j)) { hit = true; break }
        if (hit) { pick = k; break }
      }
      H += grid.firstBeat + pick * grid.period - end; D = pre + E + H + X + T + tail
      }
    }
    const start = cursor
    const enterStart = start + pre, enterEnd = enterStart + E, holdEnd = enterEnd + H, exitEnd = holdEnd + X
    out.push({ id: s.id, index: i, start, end: start + D, pre, enterStart, enterEnd, holdEnd, exitEnd, transOut: T, transition: tr?.id ?? null, hold: hold.id, exit: exitId, units: n, spread, read: R, params: prm, landing: enterStart + landOff, onBeat: landing ? (landing.strong ? 'strong' : 'beat') : null })
    cursor = start + D - T
  }
  const total = out.length ? out[out.length - 1].end : 0
  const avail = project.music?.analyzed ? project.music.analyzed.duration - (project.music.start ?? 0) : null
  if (avail != null && total > avail + 0.05) notes.push({ kind: 'too-long', total: +total.toFixed(2), music: +avail.toFixed(2) })
  return { scenes: out, total, notes, fps: project.format.fps, frames: Math.ceil(total * project.format.fps), grid: grid ? { period: grid.period, firstBeat: grid.firstBeat } : null }
}

// 有配乐段落时排两遍：第一遍定位，第二遍按每场所在段落的能量定唤醒度（0.5 × 情绪基调 + 0.5 × 段落能量）
export function compileTimeline(project) {
  const first = compileOnce(project, null)
  let map = null
  if (project.music?.sections?.length && project.music?.bpm) {
    const grid = beatGrid(project.music), base = project.look.mood.arousal
    map = {}
    first.scenes.forEach((sc, i) => { if (sc.kind === 'footage') return; const sec = grid.sectionAt((sc.enterStart + sc.holdEnd) / 2); if (sec && typeof project.scenes[i].arousal !== 'number') map[sc.id] = Math.max(0, Math.min(1, 0.5 * base + 0.5 * sec.energy)) })
  }
  const target = project.brief?.duration
  if (!(target > 0) || project.scenes.some(isFootage)) return map ? compileOnce(project, map) : first   // 含实拍：brief.duration 不生效（实拍时长不被拉伸）
  return fitTarget(project, map, target)
}

// 整片目标时长（brief.duration，2026-10-05）：只给「按阅读时长」的场景加停留去凑，停留不低于阅读下限。
// 卡拍让总长随停留跳台阶（吸附一次跳一整拍，标题落定吸强拍可能跳一小节），所有场景同时加会一起跳好几秒——
// 所以一场一场加：每步给「目前加得最少、且加完不超目标」的那场多一拍（无配乐 0.2 秒）。超了先停掉「为强拍多等最多 3 拍」。
// 两种方式（等强拍 / 只卡最近的拍）各凑一遍，取离目标最近的，同样近时优先等强拍。凑不到记一条 target，不悄悄超时。
function fitTarget(project, map, target) {
  const flex = project.scenes.filter((s) => !(s.duration?.anchor === 'beats' || s.duration?.s > 0)).map((s) => s.id)
  const base = compileOnce(project, map)
  const tol = base.grid ? base.grid.period / 2 : 0.25, step = base.grid ? base.grid.period : 0.2
  let best = base
  const better = (tl) => { if (Math.abs(target - tl.total) < Math.abs(target - best.total) - 1e-6) best = tl }
  for (const look of [3, 0]) {
    let holds = {}, cur = compileOnce(project, map, { hold: holds, look })
    better(cur)
    for (let n = 0; n < 80 && cur.total < target - tol; n++) {
      let pick = null
      for (const id of flex) {
        const h = { ...holds, [id]: (holds[id] ?? 0) + step }, tl = compileOnce(project, map, { hold: h, look })
        if (tl.total <= cur.total + 1e-6 || tl.total > target + tol) continue
        if (!pick || (holds[id] ?? 0) < (holds[pick.id] ?? 0)) pick = { id, h, tl }
      }
      if (!pick) break
      holds = pick.h; cur = pick.tl; better(cur)
    }
    if (Math.abs(target - best.total) <= tol) break
  }
  if (Math.abs(target - best.total) > tol) best.notes.push({ kind: 'target', target, total: +best.total.toFixed(2), reason: best.total > target ? 'text' : 'fixed' })
  return best
}

// 「对齐起点」：前后各试 4 拍的配乐起点，取让第一场标题落在强拍上、挪得最少的那个；找不到回 null。面板按钮与 R18 提示共用
export function alignedMusicStart(project) {
  const m = project.music
  if (!m?.bpm) return null
  const period = 60 / m.bpm, base = m.start ?? 0, cands = []
  for (let k = -4; k <= 4; k++) { const st = base + k * period; if (st < -1e-6) continue; const tl = compileTimeline({ ...project, music: { ...m, start: Math.max(0, st) } }); if (tl.scenes[0]?.onBeat === 'strong') cands.push({ st: Math.max(0, st), k: Math.abs(k) }) }
  return cands.length ? +cands.sort((a, b) => a.k - b.k)[0].st.toFixed(3) : null
}

export function sceneAt(tl, t) { return tl.scenes.filter((s) => t >= s.start && t < s.end) }

// 类型给的时长区间（用于校验，不强改）
export function roleRange(project, scene) { return TYPES[project.type]?.roles?.[scene.role]?.duration ?? null }
