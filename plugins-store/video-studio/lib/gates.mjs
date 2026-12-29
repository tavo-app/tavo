// 闸门：只能由面板（panel/grant，AI 发不出）批准。批准时记下受保护内容的哈希，内容一变就「失效」。
// G0 简报 · G1 结构 · G2 观感三选一 · G3 草图 · G5 成片（每次导出成片都要你点，记在任务上，不在这里）。
import { hashStr, rand } from './engine/ease.mjs'
import { MOODS, THEMES } from './catalog.mjs'
import { isFootage } from './schema.mjs'

export const GATES = ['G0', 'G1', 'G2', 'G3', 'G4']
export const GATE_NAMES = { G0: '简报', G1: '结构', G2: '观感', G3: '草图', G4: '对拍', G5: '成片' }
// 纯实拍项目（至少一个场景、全是实拍）：观感 / 草图 / 对拍对它没有意义，只留 G1（素材存在 + 入出点合法）再加导出确认
export const pureFootage = (p) => p.scenes.length > 0 && p.scenes.every(isFootage)
// G4 对拍只在有配乐时存在
export const activeGates = (p) => (pureFootage(p) ? ['G1'] : p.music?.file ? GATES : GATES.slice(0, 4))

const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x))
// 实拍场景的哈希项：素材与剪法全进（剪完已批准的闸门要作废）；status 不进，intent 对画面无影响也不进
// volume 只在不是缺省（1）时才进哈希：升级前批准过的闸门不会因为多了这一项而作废
const clip = (s) => [s.id, 'footage', s.asset, s.in, s.out, s.mute === true, ...(s.volume != null && s.volume !== 1 ? [s.volume] : []), ...(s.speed != null && s.speed !== 1 ? ['x', s.speed] : [])]
const slice = {
  G0: (p) => p.brief,
  G1: (p) => p.scenes.map((s) => (isFootage(s) ? clip(s) : [s.id, s.role, s.intent, s.component])),
  G2: (p) => p.look,
  // 叠加轨（v3 S1）进草图哈希：批完再改叠层会作废；没有叠加轨的项目哈希逐位不变（不多出一项）；锁和备注不算内容
  G3: (p) => [p.format, p.scenes.map((s) => (isFootage(s) ? clip(s) : [s.id, s.text, s.component, s.layout, s.motion, s.transition, s.layers, s.duration])), ...(p.tracks?.length ? [p.tracks.map((t) => [t.id, t.hidden === true, t.opacity ?? 1, t.clips.map(({ locked, note, ...c }) => c)])] : []), ...(p.events?.length ? [['ev', p.events, p.captions ?? null]] : [])],
  G4: (p) => [p.music ? [p.music.file, p.music.start ?? 0, p.music.bpm, p.music.offset, p.music.downbeat, p.music.sections] : null, p.scenes.map((s) => (isFootage(s) ? clip(s) : [s.id, s.duration, s.transition, s.text]))]
}
export const gateHash = (p, g) => hashStr(stable(slice[g](p))).toString(36)

export function gateState(p, g) {
  const rec = p.gates?.[g]
  if (!rec || rec.state !== 'approved') return 'open'
  return rec.hash === gateHash(p, g) ? 'approved' : 'stale'
}
export function gateSummary(p) { return Object.fromEntries(activeGates(p).map((g) => [g, gateState(p, g)])) }

// 当前该过哪一道闸
export function currentGate(p) {
  if (p.mode === 'auto') return 'G5'
  for (const g of activeGates(p)) if (gateState(p, g) !== 'approved') return g
  return 'G5'
}

export function finalAllowed(p) { return p.mode === 'auto' || activeGates(p).every((g) => gateState(p, g) === 'approved') }

// 审批节奏（只有面板能改，AI_ROOTS 里没有 mode）：guided 逐道确认 · draft AI 做到草稿、你在成片前一次确认全部闸门 · auto 只在导出成片时停
export const MODES = ['guided', 'draft', 'auto']
// 还没批准的闸门（按顺序）；draft 档的主按钮一次批完它们
export const openGates = (p) => activeGates(p).filter((g) => gateState(p, g) !== 'approved')

// 一次批准全部未过的闸门：在副本上逐道判前置条件并批准，任何一道过不了就整批不批（返回那一道和原因）
export function approveAll(p, { by, now, checkErrors = 0 } = {}) {
  let next = p
  for (const g of openGates(p)) {
    const blocker = approveBlocker(next, g, { checkErrors })
    if (blocker) return { error: blocker, gate: g }
    next = approve(next, g, { by, now }).project
  }
  return { project: next }
}

// 批准前置条件；返回错误码（面板按码翻译）或 null
export function approveBlocker(p, g, { checkErrors = 0 } = {}) {
  const gates = activeGates(p), idx = gates.indexOf(g)
  if (idx < 0) return 'bad-gate'
  for (const prev of gates.slice(0, idx)) if (gateState(p, prev) !== 'approved') return 'prev-gate'
  if (g === 'G0' && !p.brief?.message?.trim()) return 'no-brief'
  if (g === 'G1') {
    if (!p.scenes.length) return 'no-scenes'
    if (p.scenes.some((s) => !isFootage(s) && !s.intent?.trim() && !s.text?.title && !s.text?.number && !(s.text?.body ?? []).length)) return 'empty-scene'
    if (checkErrors) return 'check-errors'
  }
  if (g === 'G2' && !p.candidates?.length) return 'no-candidates'
  if (g === 'G3' && checkErrors) return 'check-errors'
  if (g === 'G4') { if (!p.music?.bpm) return 'music-unanalyzed'; if (checkErrors) return 'check-errors' }
  return null
}

export function approve(p, g, { by, now, pick } = {}) {
  const next = structuredClone(p)
  if (g === 'G2' && pick != null) {
    const c = next.candidates?.find((x) => x.id === pick)
    if (!c) return { error: 'no-candidate' }
    next.look = { ...next.look, ...structuredClone(c.look) }
  }
  next.gates = { ...next.gates, [g]: { state: 'approved', hash: gateHash(next, g), at: now, by } }
  return { project: next }
}

export function revoke(p, g) { const next = structuredClone(p); delete next.gates[g]; return next }

// G2 三个候选：当前观感 + 两个对比方案（唤醒度拉开、主题 / 风格换一个）。确定性：只看 seed。
export function lookCandidates(p) {
  const base = p.look, seed = base.seed
  const presets = Object.keys(MOODS), themes = Object.keys(THEMES)
  const far = (fn) => presets.filter((k) => k !== base.preset).sort((a, b) => fn(MOODS[b]) - fn(MOODS[a]) || a.localeCompare(b))
  const hi = far((m) => Math.abs(m.arousal - base.mood.arousal) - Math.abs(m.valence - base.mood.valence) * 0.3)[Math.floor(rand(seed, 1) * 2)]
  const alt = far((m) => Math.abs(m.valence - base.mood.valence) + (m.style !== base.style ? 0.4 : 0)).filter((k) => k !== hi)[Math.floor(rand(seed, 2) * 2)]
  const otherTheme = (k) => themes.filter((t) => t !== base.theme)[Math.floor(rand(seed, k) * (themes.length - 1))]
  const mk = (id, preset, theme) => ({ id, look: { preset, mood: { valence: MOODS[preset].valence, arousal: MOODS[preset].arousal }, style: MOODS[preset].style, theme } })
  return [
    { id: 'a', look: { preset: base.preset, mood: { ...base.mood }, style: base.style, theme: base.theme } },
    mk('b', hi, base.theme),
    mk('c', alt, otherTheme(3))
  ]
}
