// 项目结构校验：手写、零依赖。未知字段一律报错（防止 AI 自造字段后静默无效）。
// 返回 [{path, msg}]；空数组 = 通过。只管「结构对不对」，规范好坏归 rules.mjs。
import { TYPES, MOODS, STYLES, THEMES, COMPOSITIONS, PLACEMENTS, COMPONENTS, ENTERS, UNITS, HOLDS, EXITS, TRANSITIONS, LAYERS, SHOTS, ASPECTS } from './catalog.mjs'
import { PROFILES } from './profiles.mjs'
import { isFootage } from './engine/kind.mjs'

export const SCHEMA_ID = 'eas.video/1'
// 含实拍场景的项目写入 requires.plugin：以后的版本读到「需要更新插件」能说人话（0.4.0 读不懂任何新增顶层字段，只能报不合法）
export const FOOTAGE_MIN_PLUGIN = '0.5.0'
export const REVIEW_MIN_PLUGIN = '0.7.0'   // 0.7.0 引入：审批节奏 draft 档（旧插件只认 guided / auto）、标记框选 box（旧插件的标记只认 4 个键）
export const MARK_BOX_MIN = 0.01           // 框选最小边长（占画面比例），再小就是误点
export const VOLUME_MIN_PLUGIN = '0.6.0'   // volume / speed 都在 0.6.0 引入   // 带 volume 字段的项目：0.5.0 读不懂（实拍场景只认固定的键），要写明最低版本
const semver = (v) => String(v).split('.').map((x) => parseInt(x, 10) || 0)
// 标记框选：成片画幅上的比例坐标 [x, y, 宽, 高]（与画幅无关，换画幅也不用改）
export function validMarkBox(b) {
  if (!Array.isArray(b) || b.length !== 4 || !b.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1)) return false
  return b[2] >= MARK_BOX_MIN && b[3] >= MARK_BOX_MIN && b[0] + b[2] <= 1 + 1e-6 && b[1] + b[3] <= 1 + 1e-6
}
export function versionLt(a, b) { const x = semver(a), y = semver(b); for (let i = 0; i < 3; i++) { if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0) } return false }
// footage*：实拍场景（3b）。scenes 只数动效场景；实拍另计，总长另设上限（与 3a 代理 1200s 一致）
export const LIMITS = { scenes: 24, footage: 80, footageSeconds: 1200, footageMin: 0.2, title: 80, sub: 160, kicker: 40, bodyItems: 8, bodyItem: 120, intent: 200, message: 400 }
const GATE_IDS = ['G0', 'G1', 'G2', 'G3', 'G4', 'G5']

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const keysOf = (o) => Object.keys(o)

function strictKeys(o, allowed, path, errs) {
  for (const k of keysOf(o)) if (!allowed.includes(k)) errs.push({ path: `${path}.${k}`, msg: `不认识的字段 ${k}` })
}
function str(v, path, errs, { max, required, nullable } = {}) {
  if (v === undefined) { if (required) errs.push({ path, msg: '缺少' }); return }
  if (v === null && nullable) return
  if (typeof v !== 'string') return errs.push({ path, msg: '应为字符串' })
  if (required && !v.trim()) errs.push({ path, msg: '不能为空' })
  if (max && [...v].length > max) errs.push({ path, msg: `超过 ${max} 字` })
}
function num(v, path, errs, [lo, hi], { nullable, required } = {}) {
  if (v === undefined) { if (required) errs.push({ path, msg: '缺少' }); return }
  if (v === null && nullable) return
  if (typeof v !== 'number' || !Number.isFinite(v)) return errs.push({ path, msg: '应为数字' })
  if (v < lo || v > hi) errs.push({ path, msg: `应在 ${lo}–${hi} 之间` })
}
function oneOf(v, table, path, errs, { nullable, required } = {}) {
  if (v === undefined) { if (required) errs.push({ path, msg: '缺少' }); return }
  if (v === null && nullable) return
  if (typeof v !== 'string' || !Object.hasOwn(table, v)) errs.push({ path, msg: `不在目录里：${v}（可选：${Object.keys(table).join(' / ')}）` })
}

const ASSET_ID = /^a_[0-9a-f]{32}$/ // 与 library.mjs 的 ASSET_ID 同形；schema 保持纯函数，不引 fs
const EPS = 1e-9
export { isFootage }

// 场景自带参考（D4）：参考包 id（= video/refs/ 下的文件名去掉 .json）。schema 只管形状：磁盘上有没有那个包它不知道（可能被删，面板显示为已删除）
export const REF_ID = /^[^\\/\u0000-\u001f\u007f.][^\\/\u0000-\u001f\u007f]{0,95}$/
export const SCENE_REFS_MAX = 4
function validateSceneRefs(refs, path, errs) {
  if (refs === undefined) return
  if (!Array.isArray(refs)) return errs.push({ path: `${path}.refs`, msg: 'refs 应为参考包 id 的数组' })
  if (refs.length > SCENE_REFS_MAX) errs.push({ path: `${path}.refs`, msg: `每场最多挂 ${SCENE_REFS_MAX} 个参考` })
  refs.forEach((r, i) => { if (typeof r !== 'string' || !REF_ID.test(r)) errs.push({ path: `${path}.refs[${i}]`, msg: '参考 id 不合规（不能含路径分隔符 / 控制符，不能以点开头）' }) })
  if (new Set(refs).size !== refs.length) errs.push({ path: `${path}.refs`, msg: 'refs 里有重复的参考 id' })
}

// 实拍场景：只认这几个键，动效字段一律报错（防 AI 往实拍场景上塞 text / motion）
function validateFootage(s, path, errs) {
  strictKeys(s, ['id', 'kind', 'role', 'intent', 'asset', 'in', 'out', 'mute', 'volume', 'speed', 'refs', 'status', 'locked'], path, errs)
  if (s.locked !== undefined && s.locked !== true) errs.push({ path: `${path}.locked`, msg: 'locked 只能是 true（不锁就不写）' })
  if (typeof s.id !== 'string' || !/^[a-z][a-z0-9-]{0,23}$/.test(s.id)) errs.push({ path: `${path}.id`, msg: 'id 应为小写字母开头的短标识（≤24）' })
  if (s.role !== 'clip') errs.push({ path: `${path}.role`, msg: '实拍场景的 role 固定为 clip' })
  str(s.intent, `${path}.intent`, errs, { max: LIMITS.intent })
  validateSceneRefs(s.refs, path, errs)
  if (typeof s.asset !== 'string' || !ASSET_ID.test(s.asset)) errs.push({ path: `${path}.asset`, msg: '缺少片库素材 id（a_ 开头，来自 video_asset list）' })
  num(s.in, `${path}.in`, errs, [0, 86400], { required: true })
  num(s.out, `${path}.out`, errs, [0, 86400], { required: true })
  if (typeof s.in === 'number' && typeof s.out === 'number' && s.out - s.in < LIMITS.footageMin - EPS) errs.push({ path: `${path}.out`, msg: `实拍片段至少 ${LIMITS.footageMin} 秒（out 要比 in 大）` })
  if (s.mute !== undefined && typeof s.mute !== 'boolean') errs.push({ path: `${path}.mute`, msg: 'mute 应为布尔' })
  if (s.speed !== undefined) num(s.speed, `${path}.speed`, errs, [0.25, 4], { required: true })   // 速度倍数：0.25–4，缺省 = 1（不写）；片段在时间线上的时长 = (out − in) ÷ speed
  if (s.volume !== undefined) num(s.volume, `${path}.volume`, errs, [0, 2], { required: true })   // 音量倍数：0–2，缺省 = 1（不写）
  if (s.status !== undefined && !['draft', 'ok'].includes(s.status)) errs.push({ path: `${path}.status`, msg: '应为 draft / ok' })
}

function validateText(t, p, errs) {
  if (t === undefined) return
  if (!isObj(t)) return errs.push({ path: p, msg: '应为对象' })
  strictKeys(t, ['kicker', 'title', 'sub', 'body', 'number', 'unit', 'attribution'], p, errs)
  str(t.kicker, `${p}.kicker`, errs, { max: LIMITS.kicker, nullable: true })
  str(t.title, `${p}.title`, errs, { max: LIMITS.title, nullable: true })
  str(t.sub, `${p}.sub`, errs, { max: LIMITS.sub, nullable: true })
  str(t.unit, `${p}.unit`, errs, { max: 16, nullable: true })
  str(t.attribution, `${p}.attribution`, errs, { max: 60, nullable: true })
  if (t.number !== undefined && t.number !== null && !(typeof t.number === 'number' && Number.isFinite(t.number)) && !(typeof t.number === 'string' && /^[+-]?[\d.,]+%?$/.test(t.number))) errs.push({ path: `${p}.number`, msg: '应为数字或数字字符串' })
  if (t.body !== undefined && t.body !== null) {
    if (!Array.isArray(t.body) || t.body.length > LIMITS.bodyItems) errs.push({ path: `${p}.body`, msg: `应为最多 ${LIMITS.bodyItems} 项的数组` })
    else t.body.forEach((b, i) => str(b, `${p}.body[${i}]`, errs, { max: LIMITS.bodyItem, required: true }))
  }
}

// ── 叠加轨（v3 S1，0.8.0）：主画面仍是 scenes（V0），tracks 只放压在上面的东西 ──────────
// 片段锚在「场景 + 位置」上（同标记：实拍 = 素材秒数，动效 = 场景内秒数），重排 / 变速 / 切开后跟着走；不锚场景时用 t（时间线绝对秒）。
// media = 片库素材（透明视频 / 图片），unit = 插件字卡（透明底）。x / y 是中心点占画面的比例，scale 1 = 按画面完整放下。
export const TRACKS_MIN_PLUGIN = '0.8.0'
export const TRACK_LIMITS = { tracks: 6, clips: 120, dur: [0.2, 600], scale: [0.05, 4], pos: [-0.5, 1.5], fade: [0, 5] }
export const TRACK_ROLES = ['overlay']
export const TRACK_ID = /^[a-z][a-z0-9-]{0,11}$/, OVERLAY_CLIP_ID = /^o\d{1,6}$/
function validateTracks(tracks, sceneIds, errs) {
  if (!Array.isArray(tracks) || tracks.length > TRACK_LIMITS.tracks) return errs.push({ path: 'tracks', msg: `应为最多 ${TRACK_LIMITS.tracks} 条轨道的数组` })
  const seenT = new Set(), seenC = new Set(); let n = 0
  tracks.forEach((t, i) => {
    const path = `tracks[${i}]`
    if (!isObj(t)) return errs.push({ path, msg: '应为对象' })
    strictKeys(t, ['id', 'role', 'hidden', 'locked', 'opacity', 'clips'], path, errs)
    if (typeof t.id !== 'string' || !TRACK_ID.test(t.id)) errs.push({ path: `${path}.id`, msg: '轨道 id 应为小写字母开头的短标识（≤12）' })
    else { if (seenT.has(t.id)) errs.push({ path: `${path}.id`, msg: '轨道 id 重复' }); seenT.add(t.id) }
    if (!TRACK_ROLES.includes(t.role)) errs.push({ path: `${path}.role`, msg: `轨道 role 只认 ${TRACK_ROLES.join(' / ')}` })
    for (const k of ['hidden', 'locked']) if (t[k] !== undefined && t[k] !== true) errs.push({ path: `${path}.${k}`, msg: `${k} 只能是 true（不开就不写）` })
    num(t.opacity, `${path}.opacity`, errs, [0, 1])
    if (!Array.isArray(t.clips)) return errs.push({ path: `${path}.clips`, msg: '应为数组' })
    t.clips.forEach((c, j) => {
      const cp = `${path}.clips[${j}]`; n++
      if (!isObj(c)) return errs.push({ path: cp, msg: '应为对象' })
      const common = ['id', 'kind', 'scene', 'at', 't', 'dur', 'x', 'y', 'scale', 'opacity', 'fade', 'locked', 'note']
      if (c.kind === 'media') strictKeys(c, [...common, 'asset', 'srcIn'], cp, errs)
      else if (c.kind === 'unit') strictKeys(c, [...common, 'text', 'component', 'motion', 'layout'], cp, errs)
      else return errs.push({ path: `${cp}.kind`, msg: '叠加片段 kind 只认 media（片库素材）/ unit（插件字卡）' })
      if (typeof c.id !== 'string' || !OVERLAY_CLIP_ID.test(c.id)) errs.push({ path: `${cp}.id`, msg: '叠加片段 id 应为 o 加数字' })
      else { if (seenC.has(c.id)) errs.push({ path: `${cp}.id`, msg: '叠加片段 id 重复' }); seenC.add(c.id) }
      if ((c.scene === undefined) === (c.t === undefined)) errs.push({ path: cp, msg: '要么锚在场景上（scene + at），要么写时间线绝对秒 t，二选一' })
      if (c.scene !== undefined) { if (!sceneIds.has(c.scene)) errs.push({ path: `${cp}.scene`, msg: `指向不存在的场景 ${String(c.scene)}` }); num(c.at, `${cp}.at`, errs, [0, 86400], { required: true }) }
      else if (c.at !== undefined) errs.push({ path: `${cp}.at`, msg: '没锚场景时不写 at（用 t）' })
      num(c.t, `${cp}.t`, errs, [0, 86400])
      num(c.dur, `${cp}.dur`, errs, TRACK_LIMITS.dur, { required: true })
      num(c.x, `${cp}.x`, errs, TRACK_LIMITS.pos); num(c.y, `${cp}.y`, errs, TRACK_LIMITS.pos)
      num(c.scale, `${cp}.scale`, errs, TRACK_LIMITS.scale); num(c.opacity, `${cp}.opacity`, errs, [0, 1])
      if (c.fade !== undefined) { if (!isObj(c.fade)) errs.push({ path: `${cp}.fade`, msg: '应为 {in, out}' }); else { strictKeys(c.fade, ['in', 'out'], `${cp}.fade`, errs); num(c.fade.in, `${cp}.fade.in`, errs, TRACK_LIMITS.fade); num(c.fade.out, `${cp}.fade.out`, errs, TRACK_LIMITS.fade) } }
      if (c.locked !== undefined && c.locked !== true) errs.push({ path: `${cp}.locked`, msg: 'locked 只能是 true（不锁就不写）' })
      str(c.note, `${cp}.note`, errs, { max: 120 })
      if (c.kind === 'media') {
        if (typeof c.asset !== 'string' || !ASSET_ID.test(c.asset)) errs.push({ path: `${cp}.asset`, msg: '缺少片库素材 id（a_ 开头）' })
        num(c.srcIn, `${cp}.srcIn`, errs, [0, 86400])
      } else {
        validateText(c.text, `${cp}.text`, errs)
        oneOf(c.component, COMPONENTS, `${cp}.component`, errs, { nullable: true })
        if (c.motion !== undefined) { if (!isObj(c.motion)) errs.push({ path: `${cp}.motion`, msg: '应为对象' }); else { strictKeys(c.motion, ['enter', 'unit'], `${cp}.motion`, errs); oneOf(c.motion.enter, ENTERS, `${cp}.motion.enter`, errs); oneOf(c.motion.unit, UNITS, `${cp}.motion.unit`, errs) } }
        if (c.layout !== undefined) { if (!isObj(c.layout)) errs.push({ path: `${cp}.layout`, msg: '应为对象' }); else { strictKeys(c.layout, ['composition', 'placement'], `${cp}.layout`, errs); oneOf(c.layout.composition, COMPOSITIONS, `${cp}.layout.composition`, errs); oneOf(c.layout.placement, PLACEMENTS, `${cp}.layout.placement`, errs) } }
      }
    })
  })
  if (n > TRACK_LIMITS.clips) errs.push({ path: 'tracks', msg: `叠加片段最多 ${TRACK_LIMITS.clips} 个` })
}

export function validateScene(s, path, errs) {
  if (!isObj(s)) return errs.push({ path, msg: '应为对象' })
  if (s.kind !== undefined) {
    if (s.kind !== 'footage') return errs.push({ path: `${path}.kind`, msg: `kind 只认 footage（动效场景不写 kind），收到 ${String(s.kind)}` })
    return validateFootage(s, path, errs)
  }
  strictKeys(s, ['id', 'role', 'intent', 'text', 'component', 'duration', 'layout', 'layers', 'motion', 'transition', 'shot', 'carry', 'arousal', 'refs', 'status', 'locked'], path, errs)
  if (typeof s.id !== 'string' || !/^[a-z][a-z0-9-]{0,23}$/.test(s.id)) errs.push({ path: `${path}.id`, msg: 'id 应为小写字母开头的短标识（≤24）' })
  str(s.role, `${path}.role`, errs, { max: 24, required: true })
  str(s.intent, `${path}.intent`, errs, { max: LIMITS.intent })
  validateSceneRefs(s.refs, path, errs)
  if (s.locked !== undefined && s.locked !== true) errs.push({ path: `${path}.locked`, msg: 'locked 只能是 true（不锁就不写）' })
  validateText(s.text, `${path}.text`, errs)
  oneOf(s.component, COMPONENTS, `${path}.component`, errs, { nullable: true })
  if (s.duration !== undefined) {
    const d = s.duration, p = `${path}.duration`
    if (!isObj(d)) errs.push({ path: p, msg: '应为对象' })
    else {
      strictKeys(d, ['s', 'anchor', 'beats'], p, errs)
      num(d.s, `${p}.s`, errs, [0.5, 30], { nullable: true })
      if (d.anchor !== undefined && !['read', 'fixed', 'beats'].includes(d.anchor)) errs.push({ path: `${p}.anchor`, msg: '应为 read / fixed / beats' })
      num(d.beats, `${p}.beats`, errs, [1, 64], { nullable: true })
    }
  }
  if (s.layout !== undefined) {
    if (!isObj(s.layout)) errs.push({ path: `${path}.layout`, msg: '应为对象' })
    else { strictKeys(s.layout, ['composition', 'placement'], `${path}.layout`, errs); oneOf(s.layout.composition, COMPOSITIONS, `${path}.layout.composition`, errs); oneOf(s.layout.placement, PLACEMENTS, `${path}.layout.placement`, errs) }
  }
  if (s.layers !== undefined) {
    if (!isObj(s.layers)) errs.push({ path: `${path}.layers`, msg: '应为对象' })
    else { strictKeys(s.layers, ['bg', 'back', 'front', 'overlay'], `${path}.layers`, errs); for (const k of ['bg', 'back', 'front', 'overlay']) oneOf(s.layers[k], LAYERS[k], `${path}.layers.${k}`, errs, { nullable: true }) }
  }
  if (s.motion !== undefined) {
    const m = s.motion, p = `${path}.motion`
    if (!isObj(m)) errs.push({ path: p, msg: '应为对象' })
    else {
      strictKeys(m, ['enter', 'unit', 'hold', 'exit', 'override'], p, errs)
      oneOf(m.enter, ENTERS, `${p}.enter`, errs); oneOf(m.unit, UNITS, `${p}.unit`, errs); oneOf(m.hold, HOLDS, `${p}.hold`, errs); oneOf(m.exit, EXITS, `${p}.exit`, errs)
      if (m.override !== undefined) {
        if (!isObj(m.override)) errs.push({ path: `${p}.override`, msg: '应为对象' })
        else { strictKeys(m.override, ['speed', 'overshoot', 'stagger', 'distance'], `${p}.override`, errs); for (const k of ['speed', 'overshoot', 'stagger', 'distance']) num(m.override[k], `${p}.override.${k}`, errs, [0, 3]) }
      }
    }
  }
  oneOf(s.transition, TRANSITIONS, `${path}.transition`, errs)
  if (s.shot !== undefined) { if (!isObj(s.shot)) errs.push({ path: `${path}.shot`, msg: '应为对象' }); else { strictKeys(s.shot, ['size'], `${path}.shot`, errs); oneOf(s.shot.size, SHOTS, `${path}.shot.size`, errs) } }
  if (s.carry !== undefined && (!Array.isArray(s.carry) || s.carry.some((c) => typeof c !== 'string'))) errs.push({ path: `${path}.carry`, msg: '应为元素 id 数组' })
  num(s.arousal, `${path}.arousal`, errs, [0, 1], { nullable: true })
  if (s.status !== undefined && !['draft', 'ok'].includes(s.status)) errs.push({ path: `${path}.status`, msg: '应为 draft / ok' })
}

export const TOP_KEYS = ['schema', 'id', 'rev', 'createdAt', 'updatedAt', 'type', 'brief', 'format', 'look', 'music', 'brand', 'elements', 'scenes', 'gates', 'candidates', 'renders', 'mode', 'requires', 'markers', 'tracks', 'events', 'captions']

// 台词事件轴（v3 S1e，0.8.0）：时间线绝对秒（跟着配音 / 配乐走，不锚场景），字幕与以后的口型都从这里取
export const EVENT_LIMITS = { events: 400, text: 200, who: 24, dur: [0.2, 30] }
function validateEvents(events, errs) {
  if (!Array.isArray(events) || events.length > EVENT_LIMITS.events) return errs.push({ path: 'events', msg: `应为最多 ${EVENT_LIMITS.events} 条的数组` })
  const seen = new Set()
  events.forEach((e, i) => {
    const path = `events[${i}]`
    if (!isObj(e)) return errs.push({ path, msg: '应为对象' })
    strictKeys(e, ['id', 'who', 't', 'end', 'text'], path, errs)
    if (typeof e.id !== 'string' || !/^e\d{1,5}$/.test(e.id)) errs.push({ path: `${path}.id`, msg: 'id 应为 e 加数字' })
    else { if (seen.has(e.id)) errs.push({ path: `${path}.id`, msg: '台词 id 重复' }); seen.add(e.id) }
    str(e.text, `${path}.text`, errs, { max: EVENT_LIMITS.text, required: true })
    str(e.who, `${path}.who`, errs, { max: EVENT_LIMITS.who })
    num(e.t, `${path}.t`, errs, [0, 86400], { required: true }); num(e.end, `${path}.end`, errs, [0, 86400], { required: true })
    if (typeof e.t === 'number' && typeof e.end === 'number' && (e.end - e.t < EVENT_LIMITS.dur[0] - EPS || e.end - e.t > EVENT_LIMITS.dur[1] + EPS)) errs.push({ path: `${path}.end`, msg: `每条台词 ${EVENT_LIMITS.dur[0]}–${EVENT_LIMITS.dur[1]} 秒（end 要比 t 大）` })
  })
}
function validateCaptions(c, errs) {
  if (!isObj(c)) return errs.push({ path: 'captions', msg: '应为对象' })
  strictKeys(c, ['show', 'speaker', 'size'], 'captions', errs)
  for (const k of ['show', 'speaker']) if (c[k] !== undefined && typeof c[k] !== 'boolean') errs.push({ path: `captions.${k}`, msg: '应为布尔' })
  if (c.size !== undefined && !['small', 'medium', 'large'].includes(c.size)) errs.push({ path: 'captions.size', msg: '应为 small / medium / large' })
}

// tolerateTop（0.2.1 起）：不认识的**顶层**字段不报错。给「读盘 / 改已有项目 / 规则检查」用 —— 之后每一期只往
// eas.video/1 里加可选字段（不 bump 版本），旧版读到新项目文件不能报「项目文件损坏」；读时忽略、写时因为整份对象
// 原样带着而保留。**只放开顶层**：场景、文字、brief 等嵌套层仍然严格，newProject 也仍然严格。
// 放开不会让 AI 自造顶层字段：AI / 面板能改的根是 project.mjs 里的白名单（AI_ROOTS / PANEL_ROOTS），新字段进不来。
export function validateProject(p, { tolerateTop = false } = {}) {
  const errs = []
  if (!isObj(p)) return [{ path: '', msg: '项目应为对象' }]
  if (!tolerateTop) strictKeys(p, TOP_KEYS, '', errs)
  if (p.schema !== SCHEMA_ID) errs.push({ path: 'schema', msg: `应为 ${SCHEMA_ID}` })
  if (typeof p.id !== 'string' || !/^v_[a-z0-9]{4,24}$/.test(p.id)) errs.push({ path: 'id', msg: 'id 格式不对' })
  num(p.rev, 'rev', errs, [0, 1e9], { required: true })
  oneOf(p.type, TYPES, 'type', errs, { required: true })
  if (!isObj(p.brief)) errs.push({ path: 'brief', msg: '缺少 brief' })
  else {
    strictKeys(p.brief, ['message', 'audience', 'platform', 'lang', 'duration'], 'brief', errs)
    if (p.brief.duration != null && !(typeof p.brief.duration === 'number' && p.brief.duration >= 3 && p.brief.duration <= 180)) errs.push({ path: 'brief.duration', msg: '整片目标时长应为 3–180 秒的数字' })
    str(p.brief.message, 'brief.message', errs, { max: LIMITS.message })
    str(p.brief.audience, 'brief.audience', errs, { max: 120, nullable: true })
    str(p.brief.platform, 'brief.platform', errs, { max: 40, nullable: true })
    if (p.brief.lang !== undefined && !['zh', 'en'].includes(p.brief.lang)) errs.push({ path: 'brief.lang', msg: '应为 zh / en' })
  }
  if (!isObj(p.format)) errs.push({ path: 'format', msg: '缺少 format' })
  else {
    strictKeys(p.format, ['aspect', 'w', 'h', 'fps'], 'format', errs)
    oneOf(p.format.aspect, ASPECTS, 'format.aspect', errs, { required: true })
    if (![24, 25, 30, 60].includes(p.format.fps)) errs.push({ path: 'format.fps', msg: '应为 24 / 25 / 30 / 60' })
    const want = ASPECTS[p.format.aspect]
    if (want && (p.format.w !== want[0] || p.format.h !== want[1])) errs.push({ path: 'format.w', msg: `画幅 ${p.format.aspect} 应为 ${want.join('×')}` })
  }
  if (!isObj(p.look)) errs.push({ path: 'look', msg: '缺少 look' })
  else {
    const l = p.look
    strictKeys(l, ['theme', 'style', 'mood', 'preset', 'intensity', 'profile', 'signature', 'seed'], 'look', errs)
    oneOf(l.theme, THEMES, 'look.theme', errs, { required: true }); oneOf(l.style, STYLES, 'look.style', errs, { required: true })
    oneOf(l.preset, MOODS, 'look.preset', errs, { nullable: true }); oneOf(l.profile, PROFILES, 'look.profile', errs, { nullable: true })
    if (!isObj(l.mood)) errs.push({ path: 'look.mood', msg: '缺少 mood' })
    else { strictKeys(l.mood, ['valence', 'arousal'], 'look.mood', errs); num(l.mood.valence, 'look.mood.valence', errs, [-1, 1], { required: true }); num(l.mood.arousal, 'look.mood.arousal', errs, [0, 1], { required: true }) }
    num(l.intensity, 'look.intensity', errs, [0, 1], { required: true })
    num(l.seed, 'look.seed', errs, [0, 2 ** 31], { required: true })
    if (l.signature !== undefined) {
      if (!isObj(l.signature)) errs.push({ path: 'look.signature', msg: '应为对象' })
      else { strictKeys(l.signature, ['enter', 'transition', 'accent'], 'look.signature', errs); oneOf(l.signature.enter, ENTERS, 'look.signature.enter', errs); oneOf(l.signature.transition, TRANSITIONS, 'look.signature.transition', errs); oneOf(l.signature.accent, ENTERS, 'look.signature.accent', errs) }
    }
  }
  if (p.requires !== undefined) {
    if (!isObj(p.requires)) errs.push({ path: 'requires', msg: '应为对象' })
    else { strictKeys(p.requires, ['plugin'], 'requires', errs); if (typeof p.requires.plugin !== 'string' || !/^\d+\.\d+\.\d+$/.test(p.requires.plugin)) errs.push({ path: 'requires.plugin', msg: '应为 x.y.z 版本号' }) }
  }
  if (p.markers !== undefined) {   // 时间线标记（给 AI 的锚点）：≤60 条，锚在场景上
    if (!Array.isArray(p.markers) || p.markers.length > 60) errs.push({ path: 'markers', msg: '应为最多 60 条的数组' })
    else {
      const sceneIds = new Set((p.scenes ?? []).map((s) => s?.id)), seenM = new Set()
      p.markers.forEach((m, i) => {
        const path = `markers[${i}]`
        if (!isObj(m)) return errs.push({ path, msg: '应为对象' })
        strictKeys(m, ['id', 'scene', 'at', 'note', 'box'], path, errs)
        if (m.box !== undefined && !validMarkBox(m.box)) errs.push({ path: `${path}.box`, msg: `框选应为 [x, y, 宽, 高]，都是 0–1 的画面比例、宽高 ≥ ${MARK_BOX_MIN}、不出画面` })
        if (typeof m.id !== 'string' || !/^m\d{1,6}$/.test(m.id)) errs.push({ path: `${path}.id`, msg: 'id 应为 m 加数字' })
        else { if (seenM.has(m.id)) errs.push({ path: `${path}.id`, msg: '标记 id 重复' }); seenM.add(m.id) }
        if (!sceneIds.has(m.scene)) errs.push({ path: `${path}.scene`, msg: `标记指向不存在的场景 ${String(m.scene)}` })
        num(m.at, `${path}.at`, errs, [0, 86400], { required: true })
        str(m.note, `${path}.note`, errs, { max: 120 })
      })
    }
  }
  if (p.mode !== undefined && !['guided', 'draft', 'auto'].includes(p.mode)) errs.push({ path: 'mode', msg: '应为 guided / draft / auto' })
  if (p.music !== undefined && p.music !== null) {
    if (!isObj(p.music)) errs.push({ path: 'music', msg: '应为对象或 null' })
    else {
      const m = p.music
      strictKeys(m, ['file', 'bpm', 'offset', 'beatsPerBar', 'downbeat', 'start', 'gain', 'sections', 'analyzed', 'loudness', 'confidence', 'drift'], 'music', errs)
      str(m.file, 'music.file', errs, { max: 260, nullable: true })
      num(m.bpm, 'music.bpm', errs, [40, 240], { nullable: true }); num(m.offset, 'music.offset', errs, [0, 10], { nullable: true })
      if (m.beatsPerBar !== undefined && m.beatsPerBar !== 4) errs.push({ path: 'music.beatsPerBar', msg: '目前只支持 4/4' })
      num(m.downbeat, 'music.downbeat', errs, [0, 3], { nullable: true }); num(m.start, 'music.start', errs, [0, 3600], { nullable: true })
      num(m.gain, 'music.gain', errs, [-40, 20], { nullable: true }); num(m.confidence, 'music.confidence', errs, [0, 1], { nullable: true }); num(m.drift, 'music.drift', errs, [0, 10], { nullable: true })
      if (m.analyzed !== undefined && m.analyzed !== null) { if (!isObj(m.analyzed)) errs.push({ path: 'music.analyzed', msg: '应为对象' }); else { strictKeys(m.analyzed, ['at', 'duration', 'sampleRate', 'file'], 'music.analyzed', errs); num(m.analyzed.duration, 'music.analyzed.duration', errs, [0, 7200], { required: true }) } }
      if (m.loudness !== undefined && m.loudness !== null) { if (!isObj(m.loudness)) errs.push({ path: 'music.loudness', msg: '应为对象' }); else strictKeys(m.loudness, ['integrated', 'peak'], 'music.loudness', errs) }
      if (m.sections !== undefined && m.sections !== null) {
        if (!Array.isArray(m.sections) || m.sections.length > 64) errs.push({ path: 'music.sections', msg: '应为最多 64 段的数组' })
        else m.sections.forEach((x, i) => { if (!isObj(x)) return errs.push({ path: `music.sections[${i}]`, msg: '应为对象' }); strictKeys(x, ['start', 'end', 'label', 'energy'], `music.sections[${i}]`, errs); num(x.start, `music.sections[${i}].start`, errs, [0, 7200], { required: true }); num(x.end, `music.sections[${i}].end`, errs, [0, 7200], { required: true }); num(x.energy, `music.sections[${i}].energy`, errs, [0, 1], { required: true }); if (!['intro', 'build', 'main', 'peak', 'break', 'outro'].includes(x.label)) errs.push({ path: `music.sections[${i}].label`, msg: '段落标签不对' }) })
      }
    }
  }
  if (p.brand !== undefined) {
    if (!isObj(p.brand)) errs.push({ path: 'brand', msg: '应为对象' })
    else { strictKeys(p.brand, ['logo', 'name'], 'brand', errs); str(p.brand.logo, 'brand.logo', errs, { max: 260, nullable: true }); str(p.brand.name, 'brand.name', errs, { max: 60, nullable: true }) }
  }
  if (p.elements !== undefined && !isObj(p.elements)) errs.push({ path: 'elements', msg: '应为对象' })
  if (!Array.isArray(p.scenes)) errs.push({ path: 'scenes', msg: '应为数组' })
  else {
    const clips = p.scenes.filter(isFootage)
    if (p.scenes.length - clips.length > LIMITS.scenes) errs.push({ path: 'scenes', msg: `动效场景最多 ${LIMITS.scenes} 场` })
    if (clips.length > LIMITS.footage) errs.push({ path: 'scenes', msg: `实拍场景最多 ${LIMITS.footage} 个` })
    const clipSeconds = clips.reduce((a, c) => a + (typeof c.out === 'number' && typeof c.in === 'number' ? Math.max(0, c.out - c.in) / (typeof c.speed === 'number' && c.speed >= 0.25 && c.speed <= 4 ? c.speed : 1) : 0), 0)   // 按变速后的时长算上限
    if (clipSeconds > LIMITS.footageSeconds + EPS) errs.push({ path: 'scenes', msg: `实拍总长最多 ${LIMITS.footageSeconds / 60} 分钟（现在 ${(clipSeconds / 60).toFixed(1)} 分钟）` })
    const seen = new Set()
    p.scenes.forEach((s, i) => { validateScene(s, `scenes.${s?.id ?? i}`, errs); if (s?.id) { if (seen.has(s.id)) errs.push({ path: `scenes.${s.id}`, msg: '场景 id 重复' }); seen.add(s.id) } })
  }
  if (p.events !== undefined) validateEvents(p.events, errs)
  if (p.captions !== undefined) validateCaptions(p.captions, errs)
  if (p.tracks !== undefined) validateTracks(p.tracks, new Set((Array.isArray(p.scenes) ? p.scenes : []).map((s) => s?.id)), errs)
  if (!isObj(p.gates)) errs.push({ path: 'gates', msg: '缺少 gates' })
  else for (const k of keysOf(p.gates)) if (!GATE_IDS.includes(k)) errs.push({ path: `gates.${k}`, msg: '不认识的闸门' })
  if (p.candidates !== undefined && p.candidates !== null && !Array.isArray(p.candidates)) errs.push({ path: 'candidates', msg: '应为数组或 null' })
  if (p.renders !== undefined && !Array.isArray(p.renders)) errs.push({ path: 'renders', msg: '应为数组' })
  return errs
}
