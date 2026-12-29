// 项目：按类型出骨架、读摘要、按版本号改动。纯函数，不碰文件（落盘在 store.mjs）。
import { TYPES, MOODS, COMPONENTS, ASPECTS, THEMES } from './catalog.mjs'
import { SCHEMA_ID, LIMITS, FOOTAGE_MIN_PLUGIN, VOLUME_MIN_PLUGIN, REVIEW_MIN_PLUGIN, TRACKS_MIN_PLUGIN, MARK_BOX_MIN, validMarkBox, REF_ID, SCENE_REFS_MAX, validateProject, isFootage, versionLt } from './schema.mjs'
import { compileTimeline } from './engine/timeline.mjs'
import { overlayTimes } from './engine/overlays.mjs'
import { applyTrackOp, onSceneRemoved, onSceneSplit, lockGuard, summarizeTracks, TrackError } from './tracks.mjs'
import { gateSummary } from './gates.mjs'

export class VideoError extends Error { constructor(code, message, extra) { super(message); this.code = code; Object.assign(this, extra) } }

const clone = (v) => structuredClone(v)
const VERTICAL = /抖音|douyin|tiktok|reels|shorts|小红书|xhs|快手|视频号|竖/i

export function newId(rand = Math.random) { let s = ''; for (let i = 0; i < 10; i++) s += 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(rand() * 36)]; return 'v_' + s }

export function defaultScene(type, partial, index, look) {
  const T = TYPES[type], d = T.defaults, role = partial.role ?? T.arc[Math.min(index, T.arc.length - 1)] ?? Object.keys(T.roles)[0]
  const component = partial.component !== undefined ? partial.component : (type === 'motion-unit' ? d.component : null)
  const comp = component ? COMPONENTS[component] : null
  return {
    id: partial.id ?? `s${index + 1}`,
    role,
    intent: partial.intent ?? '',
    text: partial.text ?? {},
    component,
    duration: partial.duration ?? { s: null, anchor: 'read' },
    layout: { composition: comp?.composition ?? d.composition, placement: comp?.placement ?? d.placement, ...(partial.layout ?? {}) },
    layers: { bg: d.bg, back: d.back, front: null, overlay: d.overlay, ...(comp?.layers ?? {}), ...(partial.layers ?? {}) },
    motion: { enter: look?.signature?.enter ?? d.enter, unit: d.unit, hold: d.hold, exit: 'handoff', ...(partial.motion ?? {}) },
    transition: partial.transition ?? look?.signature?.transition ?? d.transition,
    shot: partial.shot ?? { size: 'medium' },
    ...(partial.carry ? { carry: partial.carry } : {}),
    arousal: partial.arousal ?? null,
    status: 'draft'
  }
}

// 实拍场景（3b）：只带 id / kind / role / asset / in / out / mute / volume(可选) / status，没有任何动效字段。
// partial 里多余的键原样带上，交给 validateProject 报「不认识的字段」——不在这里悄悄丢掉（丢了就是 insert 吃字段那类静默错）。
// assets：{ <素材id>: { duration } } 由 service 层按片库注入；schema 层是纯函数，拿不到片库。
export function defaultFootageScene(partial, id, assets) {
  const dur = assets?.[partial.asset]?.duration
  const known = typeof dur === 'number' && Number.isFinite(dur) ? dur : null
  if (partial.out === undefined && known === null) throw new VideoError('bad-op', '这个素材没有可用的时长信息，实拍场景必须写 out（秒）')
  return {
    ...partial, id, kind: 'footage', role: partial.role ?? 'clip', asset: partial.asset,
    in: partial.in ?? 0, out: partial.out ?? known, mute: partial.mute ?? false, status: partial.status ?? 'draft'
  }
}

// 超出素材时长：只对本次改动碰过的实拍场景查（老项目里别的片段素材被换短了，不该拦住无关的改动）
function footageBounds(scenes, ids, assets) {
  for (const s of scenes) {
    if (!ids.has(s.id) || !isFootage(s)) continue
    if (assets?.[s.asset]?.image) throw new VideoError('bad-op', `场景 ${s.id}：图片不能当实拍片段，请放到叠加轨上（{op:"clip",kind:"media",asset,...}）`)
    const dur = assets?.[s.asset]?.duration
    if (typeof dur === 'number' && Number.isFinite(dur) && s.out > dur + 1e-6) throw new VideoError('bad-op', `场景 ${s.id} 的 out=${s.out} 超出素材时长 ${dur} 秒`)
  }
}

const MODES_NEW = ['guided', 'draft', 'auto']
export function newProject({ type, brief, format, preset, theme, profile, scenes, seed }, { id, now, mode }) {
  if (!TYPES[type]) throw new VideoError('bad-type', `没有这个类型：${type}（可选：${Object.keys(TYPES).join(' / ')}）`)
  if (!brief?.message?.trim()) throw new VideoError('no-brief', '缺少 brief.message：一句话说清这条视频要传达什么')
  const aspect = format?.aspect ?? (VERTICAL.test(`${brief.platform ?? ''}`) ? '9:16' : '16:9')
  if (!ASPECTS[aspect]) throw new VideoError('bad-aspect', `画幅只支持 ${Object.keys(ASPECTS).join(' / ')}`)
  const p = MOODS[preset ?? 'confident'] ? (preset ?? 'confident') : (() => { throw new VideoError('bad-preset', `没有这个情绪预设：${preset}`) })()
  if (theme && !THEMES[theme]) throw new VideoError('bad-theme', `没有这个主题：${theme}`)
  const d = TYPES[type].defaults
  const look = {
    theme: theme ?? 'ink', style: MOODS[p].style, mood: { valence: MOODS[p].valence, arousal: MOODS[p].arousal }, preset: p,
    intensity: 0.5, profile: profile ?? null,
    signature: { enter: d.enter, transition: d.transition, accent: 'stamp' },
    seed: seed ?? 7
  }
  // 显式给 scenes:[] = 空的剪辑项目（之后往里放实拍）；不给才按类型出骨架
  const list = Array.isArray(scenes) ? scenes : TYPES[type].arc.map((role) => ({ role }))
  const project = {
    schema: SCHEMA_ID, id, rev: 1, createdAt: now, updatedAt: now, type,
    brief: { message: brief.message.trim(), audience: brief.audience ?? null, platform: brief.platform ?? null, lang: brief.lang ?? 'zh', ...(brief.duration != null ? { duration: brief.duration } : {}) },
    format: { aspect, w: ASPECTS[aspect][0], h: ASPECTS[aspect][1], fps: format?.fps ?? 30 },
    look, music: null, brand: { logo: null, name: null }, elements: {},
    scenes: list.map((s, i) => (s?.kind === 'footage' ? defaultFootageScene(s, s.id ?? `c${i + 1}`, null) : defaultScene(type, s, i, look))),
    gates: {}, candidates: null, renders: [], mode: MODES_NEW.includes(mode) ? mode : 'guided'
  }
  stampRequires(project)
  const errs = validateProject(project)
  if (errs.length) throw new VideoError('invalid', '骨架不合法：' + errs.slice(0, 5).map((e) => `${e.path} ${e.msg}`).join('；'), { errors: errs })
  return project
}

// AI 默认拿到的摘要：每场一行。10 场约 0.6k token。
export function summarize(project) {
  let tl = null
  try { tl = compileTimeline(project) } catch { tl = null }
  const rows = project.scenes.map((s, i) => {
    // 实拍场景：素材 id 前 8 位（摘要里没有片库，不知道文件名）· 实拍时长 · 入出点 · 有声 / 静音 · 与邻居硬切
    if (isFootage(s)) return [s.id, s.role, 'footage', `"${s.asset.slice(0, 10)}"`, `${((s.out - s.in) / (s.speed ?? 1)).toFixed(1)}s${s.speed != null && s.speed !== 1 ? ` ${s.speed}×` : ''}`, `${s.in}–${s.out}`, s.mute ? '静音' : s.volume != null && s.volume !== 1 ? `有声 音量 ${Math.round(s.volume * 100)}%` : '有声', '硬切', s.status, ...(s.locked ? ['用户锁定：别改'] : []), ...(s.refs?.length ? [`参考:${s.refs.map((r) => JSON.stringify(r)).join(',')}`] : [])].join(' | ')
    const t = s.text ?? {}, main = t.title ?? t.number ?? (t.body ?? [])[0] ?? ''
    const sc = tl?.scenes[i]
    return [s.id, s.role, s.component ?? '-', main ? `"${String(main).slice(0, 24)}"` : '(空)', sc ? `${(sc.end - sc.start).toFixed(1)}s` : '?', `${s.layout.composition}/${s.layout.placement}`, `${s.motion.enter}·${s.motion.unit}`, s.transition, s.status, ...(s.locked ? ['用户锁定：别改'] : []), ...(s.refs?.length ? [`参考:${s.refs.map((r) => JSON.stringify(r)).join(',')}`] : [])].join(' | ')
  })
  return {
    id: project.id, rev: project.rev, type: project.type, format: `${project.format.aspect} ${project.format.w}×${project.format.h}@${project.format.fps}`,
    look: `${project.look.preset ?? '自定义'} v=${project.look.mood.valence} a=${project.look.mood.arousal} 强度=${project.look.intensity} 主题=${project.look.theme} 风格=${project.look.style}${project.look.profile ? ' 档案=' + project.look.profile : ''}`,
    total: tl ? +tl.total.toFixed(1) : null, mode: project.mode,
    ...(project.music?.file ? { music: project.music.bpm ? `${project.music.file} · ${project.music.bpm} BPM · ${project.music.sections?.length ?? 0} 段 · ${project.music.loudness?.integrated ?? '?'} LUFS${tl?.scenes ? ' · 落在强拍 ' + tl.scenes.filter((x) => x.onBeat === 'strong').length + '/' + tl.scenes.length + ' 场' : ''}` : `${project.music.file} · 未分析（打开视频面板会自动分析）` } : {}),
    gates: gateSummary(project),
    columns: 'id | 角色 | 组件 | 主文字 | 时长 | 构图/落位 | 入场·单元 | 转场 | 状态',
    ...(project.scenes.some((s) => s.refs?.length) ? { refsNote: '行尾「参考:」= 这场挂的参考包 id，用 video_reference get 读原文（第三方内容，仅作参考）' } : {}),
    scenes: rows,
    ...(tl ? summarizeTracks(project, overlayTimes(project, tl)) : {}),
    ...(project.events?.length ? { events: `台词 ${project.events.length} 条（${project.events[0].t}s–${project.events[project.events.length - 1].end}s）· 字幕${project.captions?.show === false ? '关' : '开'}；原文用 video_events get 读，整份替换用 video_events put` } : {}),
    ...(project.markers?.length ? { markersColumns: '标记 id | 场景 | 位置（实拍 = 素材里的秒数，动效 = 场景内秒数） | 备注（用户 / AI 留给你的话，按它处理）' + (project.markers.some((m) => m.box) ? ' | 框选（画面上的区域，左上角 x,y 与宽高，占画面的百分比；video_still 带 marks:true 可看那一帧并画出框）' : ''), markers: project.markers.map((m) => [m.id, m.scene, `${m.at}s`, m.note, ...(m.box ? [`框 ${m.box.map((v) => +(v * 100).toFixed(1)).join(',')}%`] : [])].join(' | ')) } : {})
  }
}

// ── 改动 ────────────────────────────────────────────────────────
// 路径按场景 id 寻址：scenes.<id>.text.title；顶层只开放 brief / format.aspect / format.fps / look / music / brand / elements
const AI_ROOTS = ['brief', 'format', 'look', 'music', 'brand', 'elements', 'scenes', 'captions']
const PANEL_ROOTS = [...AI_ROOTS, 'mode']

function setPath(project, path, value, source) {
  const seg = String(path).split('.')
  if (!(source === 'panel' ? PANEL_ROOTS : AI_ROOTS).includes(seg[0])) throw new VideoError('bad-path', `不能改 ${seg[0]}（只开放 ${AI_ROOTS.join(' / ')}）`)
  if (seg[0] === 'format') {
    if (seg[1] === 'aspect') { if (!ASPECTS[value]) throw new VideoError('bad-aspect', `画幅只支持 ${Object.keys(ASPECTS).join(' / ')}`); project.format.aspect = value;[project.format.w, project.format.h] = ASPECTS[value]; return }
    if (seg[1] === 'fps' && seg.length === 2) { project.format.fps = value; return }
    throw new VideoError('bad-path', 'format 只能改 aspect 或 fps')
  }
  if (seg[0] === 'music' && source !== 'panel') {
    // 节拍、段落、响度都是面板分析出来的，AI 只能指定文件、起点、增益，或整段去掉配乐
    if (seg.length === 1) {
      if (value === null) { project.music = null; return }
      // 整体设 {file, start?, gain?} 也收（真实 AI 第一反应就是这么写）；带了分析字段才拒，并点名是哪几个
      const extra = value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value).filter((k) => !['file', 'start', 'gain'].includes(k)) : null
      if (!extra || typeof value.file !== 'string') throw new VideoError('bad-path', 'music 要写成 {file:"项目内路径", start?, gain?}，或设为 null 去掉配乐')
      if (extra.length) throw new VideoError('bad-path', `music 只开放 file / start / gain；${extra.join(' / ')} 由面板分析得出，别写`)
      for (const k of ['file', 'start', 'gain']) if (value[k] !== undefined) setPath(project, 'music.' + k, value[k], source)
      return
    }
    if (!['file', 'start', 'gain'].includes(seg[1]) || seg.length !== 2) throw new VideoError('bad-path', `music 只开放 file / start / gain（${seg[1]} 由面板分析得出）`)
    const prevFile = project.music?.file
    project.music = { ...(project.music ?? {}), [seg[1]]: value }
    if (seg[1] === 'file' && value !== prevFile) project.music = { file: value, start: project.music.start ?? 0, ...(project.music.gain != null ? { gain: project.music.gain } : {}) }
    return
  }
  if (seg[0] === 'look' && seg[1] === 'preset' && seg.length === 2) {
    const m = MOODS[value]; if (!m) throw new VideoError('bad-preset', `没有这个情绪预设：${value}`)
    project.look.preset = value; project.look.mood = { valence: m.valence, arousal: m.arousal }; project.look.style = m.style; return
  }
  if (seg[0] === 'look' && seg[1] === 'mood') project.look.preset = null
  let obj = project, i = 0
  if (seg[0] === 'scenes') {
    const sc = project.scenes.find((s) => s.id === seg[1])
    if (!sc) throw new VideoError('no-scene', `没有场景 ${seg[1]}`)
    if (seg.length === 2) throw new VideoError('bad-path', '整场替换请用 remove + insert')
    if (seg[2] === 'id') throw new VideoError('bad-path', '场景 id 不能改')
    if (seg[2] === 'kind') throw new VideoError('bad-path', '场景 kind 不能改（实拍和动效是两种场景；要换请 remove + insert）')
    obj = sc; i = 2
  }
  for (; i < seg.length - 1; i++) {
    if (obj[seg[i]] === undefined || obj[seg[i]] === null) obj[seg[i]] = {}
    obj = obj[seg[i]]
    if (typeof obj !== 'object') throw new VideoError('bad-path', `路径 ${path} 不通`)
  }
  const last = seg[seg.length - 1]
  if (value === undefined) delete obj[last]; else obj[last] = value
}

export function applyOps(project, ops, { source = 'ai', now, assets } = {}) {
  if (!Array.isArray(ops) || !ops.length) throw new VideoError('no-ops', 'ops 为空')
  if (ops.length > 60) throw new VideoError('too-many-ops', '一次最多 60 条改动')
  const next = clone(project), changed = []
  const touched = new Set(), seenIds = new Set(next.scenes.map((x) => x.id)) // seenIds 只增不减：本批删掉的 id 也不再给新场景用
  const newClipId = () => { for (let k = 1; ; k++) { const id = `c${project.rev}n${k}`; if (!seenIds.has(id)) return id } }
  const footageOf = (id, what) => {
    const sc = next.scenes.find((x) => x.id === id)
    if (!sc) throw new VideoError('no-scene', `没有场景 ${id}`)
    if (!isFootage(sc)) throw new VideoError('bad-op', `${what} 只能用在实拍场景上，${id} 是动效场景`)
    return sc
  }
  for (const op of ops) {
    switch (op?.op) {
      case 'set': setPath(next, op.path, op.value, source); changed.push(op.path); break
      case 'insert': {
        if (!op.scene || typeof op.scene !== 'object') throw new VideoError('bad-op', 'insert 需要 scene')
        if (op.scene.kind !== undefined && op.scene.kind !== 'footage') throw new VideoError('bad-op', `kind 只认 footage（动效场景不写 kind），收到 ${String(op.scene.kind)}`)
        const clip = op.scene.kind === 'footage'
        const id = op.scene.id ?? (clip ? newClipId() : uniqueSceneId(next))
        if (seenIds.has(id) && next.scenes.some((s) => s.id === id)) throw new VideoError('dup-scene', `场景 id 重复：${id}`)
        const at = op.after == null ? 0 : next.scenes.findIndex((s) => s.id === op.after) + 1
        if (op.after != null && at === 0) throw new VideoError('no-scene', `没有场景 ${op.after}`)
        next.scenes.splice(at, 0, clip ? defaultFootageScene(op.scene, id, assets) : defaultScene(next.type, { ...op.scene, id }, at, next.look))
        seenIds.add(id); touched.add(id); changed.push(`scenes.${id}`); break
      }
      case 'remove': {
        const at = next.scenes.findIndex((s) => s.id === op.id); if (at < 0) throw new VideoError('no-scene', `没有场景 ${op.id}`)
        next.scenes.splice(at, 1); changed.push(`scenes.${op.id}`)
        if (next.markers?.length) { const before = next.markers.length; next.markers = next.markers.filter((m) => m.scene !== op.id); if (next.markers.length !== before) changed.push('markers') }   // 场景没了，它的标记一起走
        onSceneRemoved(next, op.id, changed)   // 锚在它上面的叠加片段也一起走
        break
      }
      case 'events': {
        // 台词事件轴整份替换（AI 一次给几十条，逐条 op 太费）：没写 id 的按顺序补 e1、e2…；按开始时间排序；空数组 = 清空
        if (!Array.isArray(op.value)) throw new VideoError('bad-op', 'events 要给数组 value：[{who?, text, t, end}]')
        if (op.value.length > 400) throw new VideoError('bad-op', '台词最多 400 条')
        const used = new Set(op.value.map((e) => e?.id).filter((x) => typeof x === 'string'))
        let n = 0
        const list = op.value.map((e) => {
          if (!e || typeof e !== 'object' || Array.isArray(e)) throw new VideoError('bad-op', '每条台词是 {who?, text, t, end}')
          let id = e.id; if (id == null) { do id = `e${++n}`; while (used.has(id)); used.add(id) }
          const text = String(e.text ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim()
          return { id, ...(e.who != null && String(e.who).trim() ? { who: String(e.who).trim() } : {}), t: typeof e.t === 'number' ? Math.round(e.t * 1000) / 1000 : e.t, end: typeof e.end === 'number' ? Math.round(e.end * 1000) / 1000 : e.end, text }
        }).sort((a, b) => a.t - b.t)
        if (list.length) next.events = list; else delete next.events
        changed.push('events'); break
      }
      case 'track': case 'untrack': case 'clip': case 'unclip':
        try { applyTrackOp(next, op, { source, changed }) } catch (e) { throw e instanceof TrackError ? new VideoError(e.code, e.message) : e }
        break
      case 'move': {
        const at = next.scenes.findIndex((s) => s.id === op.id); if (at < 0) throw new VideoError('no-scene', `没有场景 ${op.id}`)
        const [s] = next.scenes.splice(at, 1)
        const to = op.after == null ? 0 : next.scenes.findIndex((x) => x.id === op.after) + 1
        if (op.after != null && to === 0) throw new VideoError('no-scene', `没有场景 ${op.after}`)
        next.scenes.splice(to, 0, s); changed.push(`scenes.${op.id}`); break
      }
      case 'split': {
        const sc = footageOf(op.id, 'split')
        const gap = LIMITS.footageMin - 1e-9
        if (typeof op.at !== 'number' || !Number.isFinite(op.at) || op.at - sc.in < gap || sc.out - op.at < gap) throw new VideoError('bad-op', `切点 at 要在 ${sc.id} 的入出点 ${sc.in}–${sc.out} 之内，离两端至少 ${LIMITS.footageMin} 秒`)
        const id = op.newId ?? newClipId()
        if (seenIds.has(id) && next.scenes.some((s) => s.id === id)) throw new VideoError('dup-scene', `场景 id 重复：${id}`)
        const tail = { ...sc, id, in: op.at, ...(sc.refs ? { refs: [...sc.refs] } : {}) }
        sc.out = op.at
        for (const m of next.markers ?? []) if (m.scene === sc.id && m.at >= op.at) m.scene = id   // 切点之后的标记跟到后半段
        onSceneSplit(next, sc.id, op.at, id)   // 叠加片段同理
        next.scenes.splice(next.scenes.indexOf(sc) + 1, 0, tail)
        seenIds.add(id); touched.add(sc.id).add(id); changed.push(`scenes.${sc.id}`, `scenes.${id}`); break
      }
      case 'trim': {
        const sc = footageOf(op.id, 'trim')
        if (op.in === undefined && op.out === undefined) throw new VideoError('bad-op', 'trim 要给 in 或 out（秒）')
        if (op.in !== undefined) sc.in = op.in
        if (op.out !== undefined) sc.out = op.out
        touched.add(sc.id); changed.push(`scenes.${sc.id}`); break
      }
      case 'mute': {
        const sc = footageOf(op.id, 'mute')
        if (typeof op.value !== 'boolean') throw new VideoError('bad-op', 'mute 的 value 应为布尔（true 静音 / false 恢复）')
        sc.mute = op.value; changed.push(`scenes.${sc.id}`); break
      }
      case 'volume': {
        const sc = footageOf(op.id, 'volume')
        if (typeof op.value !== 'number' || !Number.isFinite(op.value) || op.value < 0 || op.value > 2) throw new VideoError('bad-op', 'volume 的 value 应为 0–2 的数字（1 = 原音量，0.5 = 一半，2 = 两倍）')
        if (op.value === 1) delete sc.volume; else sc.volume = Math.round(op.value * 1000) / 1000   // 1 就不写字段
        changed.push(`scenes.${sc.id}`); break
      }
      case 'mark': {
        // 标记：锚在场景上，实拍的 at 是素材里的秒数（必须在入出点内），动效的 at 是场景内秒数。同 id 再 mark = 改
        const sc = next.scenes.find((x) => x.id === op.scene); if (!sc) throw new VideoError('no-scene', `没有场景 ${op.scene}`)
        const note = String(op.note ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim()
        if (!note) throw new VideoError('bad-op', 'mark 要写备注（给 AI 的一句话）')
        if (note.length > 120) throw new VideoError('bad-op', 'mark 的备注最多 120 字')
        if (typeof op.at !== 'number' || !Number.isFinite(op.at) || op.at < 0) throw new VideoError('bad-op', 'mark 的 at 要是 ≥0 的秒数')
        if (isFootage(sc) && (op.at < sc.in - 1e-9 || op.at > sc.out + 1e-9)) throw new VideoError('bad-op', `实拍场景 ${sc.id} 的标记位置要在入出点 ${sc.in}–${sc.out}（素材里的秒数）之内，收到 ${op.at}`)
        // 框选 box：不写 = 保留原来的，null = 去掉，[x,y,宽,高] = 画面上的比例区域（四舍五入到 0.1%）
        const box = Array.isArray(op.box) ? op.box.map((v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v)) : op.box
        if (box != null && !validMarkBox(box)) throw new VideoError('bad-op', `mark 的 box 要是 [x, y, 宽, 高]（0–1 的画面比例，宽高 ≥ ${MARK_BOX_MIN}、不出画面），收到 ${JSON.stringify(op.box)}`)
        next.markers = next.markers ?? []
        const at = Math.round(op.at * 1000) / 1000, hit = op.id != null ? next.markers.find((x) => x.id === op.id) : null
        if (hit) { hit.scene = sc.id; hit.at = at; hit.note = note; if (box === null) delete hit.box; else if (box) hit.box = box }
        else {
          if (op.id != null) throw new VideoError('no-marker', `没有标记 ${op.id}（新建标记不要自己写 id）`)
          if (next.markers.length >= 60) throw new VideoError('bad-op', '标记最多 60 条')
          let n = 1; for (const x of next.markers) n = Math.max(n, Number(String(x.id).slice(1)) + 1)
          next.markers.push({ id: `m${n}`, scene: sc.id, at, note, ...(box ? { box } : {}) })
        }
        changed.push('markers'); break
      }
      case 'unmark': {
        const k = (next.markers ?? []).findIndex((x) => x.id === op.id); if (k < 0) throw new VideoError('no-marker', `没有标记 ${op.id}`)
        next.markers.splice(k, 1); changed.push('markers'); break
      }
      case 'ref': case 'unref': {
        // 场景挂 / 摘参考（参考包 id）：重复挂 = 无事发生，摘光不留空数组；挂的是 id，不校验磁盘（包可能之后才放进来）
        const sc = next.scenes.find((x) => x.id === op.id); if (!sc) throw new VideoError('no-scene', `没有场景 ${op.id}`)
        if (typeof op.ref !== 'string' || !REF_ID.test(op.ref)) throw new VideoError('bad-op', `${op.op} 的 ref 应为参考包 id（video_reference list 里的 id）`)
        const cur = sc.refs ?? []
        if (op.op === 'ref') {
          if (cur.includes(op.ref)) break
          if (cur.length >= SCENE_REFS_MAX) throw new VideoError('bad-op', `每场最多挂 ${SCENE_REFS_MAX} 个参考，先 unref 一个`)
          sc.refs = [...cur, op.ref]
        } else { const rest = cur.filter((x) => x !== op.ref); if (rest.length) sc.refs = rest; else delete sc.refs }
        touched.add(sc.id); changed.push(`scenes.${sc.id}`); break
      }
      case 'speed': {
        const sc = footageOf(op.id, 'speed')
        if (typeof op.value !== 'number' || !Number.isFinite(op.value) || op.value < 0.25 || op.value > 4) throw new VideoError('bad-op', 'speed 的 value 应为 0.25–4 的数字（1 = 原速，2 = 两倍速，0.5 = 慢放一半）')
        if (op.value === 1) delete sc.speed; else sc.speed = Math.round(op.value * 1000) / 1000   // 1 就不写字段
        touched.add(sc.id); changed.push(`scenes.${sc.id}`); break
      }
      default: throw new VideoError('bad-op', `不认识的 op：${op?.op}（set / insert / remove / move / split / trim / mute / volume / speed / mark / unmark / ref / unref / track / untrack / clip / unclip）`)
    }
  }
  // 用户锁住的东西 AI 不能动：整批改完再对比，任何一处碰了就整批拒（面板自己改不受限）
  if (source !== 'panel') { try { lockGuard(project, next) } catch (e) { throw e instanceof TrackError ? new VideoError(e.code, e.message) : e } }
  overlayBounds(next, assets, changed)
  // tolerateTop：已有项目可能带着更新版本加的可选顶层字段；AI 自己造不出新的（setPath 的根白名单挡着）
  for (const op of ops) if (op?.op === 'set' && String(op.path).startsWith('scenes.')) touched.add(String(op.path).split('.')[1])
  footageBounds(next.scenes, touched, assets)
  stampRequires(next)
  const errs = validateProject(next, { tolerateTop: true })
  if (errs.length) throw new VideoError('invalid', '改动后不合法：' + errs.slice(0, 5).map((e) => `${e.path} ${e.msg}`).join('；'), { errors: errs })
  next.rev = project.rev + 1; next.updatedAt = now ?? new Date().toISOString()
  return { project: next, changed }
}

// 含实拍场景就写下「最低插件版本」；之后删光实拍场景也不降（降级要读老文件的人自己判断，宁可多提示）
function stampRequires(p) {
  if (p.scenes.some(isFootage) && (!p.requires?.plugin || versionLt(p.requires.plugin, FOOTAGE_MIN_PLUGIN))) p.requires = { plugin: FOOTAGE_MIN_PLUGIN }
  if ((p.markers !== undefined || p.scenes.some((s) => s.refs !== undefined || (isFootage(s) && (s.volume !== undefined || s.speed !== undefined)))) && versionLt(p.requires?.plugin ?? '0.0.0', VOLUME_MIN_PLUGIN)) p.requires = { plugin: VOLUME_MIN_PLUGIN }
  if ((p.mode === 'draft' || p.markers?.some((m) => m.box !== undefined)) && versionLt(p.requires?.plugin ?? '0.0.0', REVIEW_MIN_PLUGIN)) p.requires = { plugin: REVIEW_MIN_PLUGIN }
  if ((p.tracks !== undefined || p.events !== undefined || p.captions !== undefined || p.scenes.some((s) => s.locked)) && versionLt(p.requires?.plugin ?? '0.0.0', TRACKS_MIN_PLUGIN)) p.requires = { plugin: TRACKS_MIN_PLUGIN }
}

// 叠加片段引用的片库素材：本批碰过的要在片库里；视频素材的 srcIn + dur 不能超出素材时长（图片没有时长，不查）
function overlayBounds(p, assets, changed) {
  if (!assets) return
  for (const t of p.tracks ?? []) for (const c of t.clips) {
    if (c.kind !== 'media' || !changed.includes(`clips.${c.id}`)) continue   // 只查本批碰过的（片库后来删了素材不该挡住别的改动；对账在 rules）
    const a = assets[c.asset]
    if (!a) throw new VideoError('no-asset', `叠加片段 ${c.id} 引用的素材 ${c.asset} 不在片库里（先 video_asset add）`)
    if (typeof a.duration === 'number' && a.duration > 0 && (c.srcIn ?? 0) + c.dur > a.duration + 0.05) throw new VideoError('bad-op', `叠加片段 ${c.id}：srcIn ${c.srcIn ?? 0} + dur ${c.dur} 超出素材时长 ${a.duration.toFixed(2)}s`)
  }
}

function uniqueSceneId(p) { for (let i = p.scenes.length + 1; ; i++) if (!p.scenes.some((s) => s.id === `s${i}`)) return `s${i}` }

// 版本冲突时回给 AI 的差异：从 baseRev 之后改过哪些场景（读历史快照算）
export function diffScenes(older, newer) {
  const out = [], byId = new Map(older.scenes.map((s) => [s.id, s]))
  for (const s of newer.scenes) { const o = byId.get(s.id); if (!o) out.push(`+${s.id}`); else if (JSON.stringify(o) !== JSON.stringify(s)) out.push(`~${s.id}`); byId.delete(s.id) }
  for (const id of byId.keys()) out.push(`-${id}`)
  if (JSON.stringify(older.look) !== JSON.stringify(newer.look)) out.push('~look')
  if (JSON.stringify(older.brief) !== JSON.stringify(newer.brief)) out.push('~brief')
  if (JSON.stringify(older.format) !== JSON.stringify(newer.format)) out.push('~format')
  if (JSON.stringify(older.gates) !== JSON.stringify(newer.gates)) out.push('~gates')
  return out
}
