// 叠加轨的改动与锁（v3 S1，0.8.0）。纯函数，被 project.applyOps 调用。
// ops：{op:'track', id?, role?, hidden?, locked?, opacity?}（不给 id = 新建）· {op:'untrack', id}
//      {op:'clip', id?, track?, kind?, ...字段}（不给 id = 新建；给 id = 只改写到的字段，写 null = 去掉该可选字段）· {op:'unclip', id}
// 锁：用户在面板锁住的场景 / 叠加片段 / 轨道，AI 的改动一律拒（lockGuard 在整批改完后对比前后，不靠每条 op 各自记得检查）。
import { TRACK_LIMITS, TRACK_ROLES, TRACK_ID, OVERLAY_CLIP_ID } from './schema.mjs'

export class TrackError extends Error { constructor(code, message) { super(message); this.code = code } }

const CLIP_FIELDS = { media: ['asset', 'srcIn'], unit: ['text', 'component', 'motion', 'layout'] }
const COMMON = ['scene', 'at', 't', 'dur', 'x', 'y', 'scale', 'opacity', 'fade', 'note']

function trackOf(p, id) { const t = (p.tracks ?? []).find((x) => x.id === id); if (!t) throw new TrackError('no-track', `没有轨道 ${id}`); return t }
export function findClip(p, id) { for (const t of p.tracks ?? []) { const i = t.clips.findIndex((c) => c.id === id); if (i >= 0) return { track: t, clip: t.clips[i], index: i } } return null }
function nextClipId(p) { let n = 0; for (const t of p.tracks ?? []) for (const c of t.clips) n = Math.max(n, Number(c.id.slice(1)) || 0); return `o${n + 1}` }
function nextTrackId(p) { for (let k = 1; ; k++) if (!(p.tracks ?? []).some((t) => t.id === `v${k}`)) return `v${k}` }

// 把一条 op 作用到 next 上（next 是副本）；source 不是 panel 时不许碰 locked 字段
export function applyTrackOp(next, op, { source = 'ai', changed }) {
  const ai = source !== 'panel'
  if (ai && Object.hasOwn(op, 'locked')) throw new TrackError('locked', '锁只有用户能在面板上加 / 去掉')
  switch (op.op) {
    case 'track': {
      next.tracks = next.tracks ?? []
      let t = op.id != null ? next.tracks.find((x) => x.id === op.id) : null
      if (!t) {
        if (next.tracks.length >= TRACK_LIMITS.tracks) throw new TrackError('bad-op', `轨道最多 ${TRACK_LIMITS.tracks} 条`)
        const id = op.id ?? nextTrackId(next)
        if (!TRACK_ID.test(id)) throw new TrackError('bad-op', '轨道 id 应为小写字母开头的短标识（≤12）')
        t = { id, role: op.role ?? 'overlay', clips: [] }; next.tracks.push(t)
      }
      if (op.role !== undefined) { if (!TRACK_ROLES.includes(op.role)) throw new TrackError('bad-op', `轨道 role 只认 ${TRACK_ROLES.join(' / ')}`); t.role = op.role }
      for (const k of ['hidden', 'locked']) if (op[k] !== undefined) { if (op[k]) t[k] = true; else delete t[k] }
      if (op.opacity !== undefined) { if (op.opacity === null || op.opacity === 1) delete t.opacity; else t.opacity = op.opacity }
      changed.push(`tracks.${t.id}`); return
    }
    case 'untrack': {
      const t = trackOf(next, op.id)
      next.tracks = next.tracks.filter((x) => x !== t)
      if (!next.tracks.length) delete next.tracks
      changed.push(`tracks.${op.id}`); return
    }
    case 'clip': {
      let hit = op.id != null ? findClip(next, op.id) : null
      if (op.id != null && !hit) throw new TrackError('no-clip', `没有叠加片段 ${op.id}（新建不要自己写 id）`)
      if (!hit) {
        if (!CLIP_FIELDS[op.kind]) throw new TrackError('bad-op', '新建叠加片段要写 kind：media（片库素材）或 unit（插件字卡）')
        next.tracks = next.tracks ?? []
        let t = op.track != null ? trackOf(next, op.track) : next.tracks.find((x) => x.role === 'overlay')
        if (!t) { t = { id: nextTrackId(next), role: 'overlay', clips: [] }; next.tracks.push(t) }
        const c = { id: nextClipId(next), kind: op.kind }
        t.clips.push(c); hit = { track: t, clip: c }
      } else if (op.kind !== undefined && op.kind !== hit.clip.kind) throw new TrackError('bad-op', 'kind 不能改（media 和 unit 是两种片段；要换请 unclip 再新建）')
      const c = hit.clip
      for (const k of [...COMMON, ...CLIP_FIELDS[c.kind], ...(ai ? [] : ['locked'])]) {
        if (!Object.hasOwn(op, k)) continue
        if (op[k] === null) delete c[k]; else c[k] = structuredClone(op[k])
      }
      if (op.scene !== undefined && op.scene !== null) delete c.t   // 锚定方式二选一：写了 scene 就去掉 t，写了 t 就去掉 scene/at
      if (op.t !== undefined && op.t !== null) { delete c.scene; delete c.at }
      if (op.track != null && op.track !== hit.track.id) {
        const to = trackOf(next, op.track)
        hit.track.clips = hit.track.clips.filter((x) => x !== c); to.clips.push(c)
      }
      changed.push(`clips.${c.id}`); return
    }
    case 'unclip': {
      const hit = findClip(next, op.id); if (!hit) throw new TrackError('no-clip', `没有叠加片段 ${op.id}`)
      hit.track.clips.splice(hit.index, 1); changed.push(`clips.${op.id}`); return
    }
  }
}

// 场景没了：锚在它上面的叠加片段一起走（同标记）；切开：锚点在切点之后的跟到后半段
export function onSceneRemoved(next, sceneId, changed) {
  for (const t of next.tracks ?? []) { const before = t.clips.length; t.clips = t.clips.filter((c) => c.scene !== sceneId); if (t.clips.length !== before) changed.push('tracks') }
}
export function onSceneSplit(next, sceneId, at, newId) {
  for (const t of next.tracks ?? []) for (const c of t.clips) if (c.scene === sceneId && c.at >= at) c.scene = newId
}

// 锁：整批改完后对比。AI 动了锁住的东西（改内容、删掉、挪轨道、往锁住的轨道里加）或改了锁本身 → 整批拒
const sansLock = (o) => { const { locked, ...rest } = o; return JSON.stringify(rest) }
export function lockGuard(prev, next) {
  const nextScenes = new Map(next.scenes.map((s) => [s.id, s]))
  for (const s of prev.scenes) {
    const n = nextScenes.get(s.id)
    if (s.locked && (!n || sansLock(n) !== sansLock(s))) throw new TrackError('locked', `场景 ${s.id} 被用户锁住了，不能改也不能删（用户可以在面板上解锁）`)
    if (n && !!n.locked !== !!s.locked) throw new TrackError('locked', '锁只有用户能在面板上加 / 去掉')
  }
  for (const s of next.scenes) if (s.locked && !prev.scenes.some((x) => x.id === s.id)) throw new TrackError('locked', '锁只有用户能在面板上加 / 去掉')
  const pt = new Map((prev.tracks ?? []).map((t) => [t.id, t])), nt = new Map((next.tracks ?? []).map((t) => [t.id, t]))
  for (const [id, t] of pt) {
    const n = nt.get(id)
    if (t.locked && (!n || n.clips.map((c) => c.id).join() !== t.clips.map((c) => c.id).join())) throw new TrackError('locked', `轨道 ${id} 被用户锁住了，不能删、也不能往里加或拿走片段`)
    if (n && (!!n.locked !== !!t.locked)) throw new TrackError('locked', '锁只有用户能在面板上加 / 去掉')
  }
  for (const [id, n] of nt) if (n.locked && !pt.has(id)) throw new TrackError('locked', '锁只有用户能在面板上加 / 去掉')
  const where = (p) => { const m = new Map(); for (const t of p.tracks ?? []) for (const c of t.clips) m.set(c.id, { t, c }); return m }
  const pc = where(prev), nc = where(next)
  for (const [id, { t, c }] of pc) {
    const n = nc.get(id), guarded = c.locked || t.locked
    if (guarded && (!n || n.t.id !== t.id || sansLock(n.c) !== sansLock(c))) throw new TrackError('locked', `叠加片段 ${id} 被用户锁住了（${c.locked ? '片段锁' : '整条轨道锁'}），不能改、挪或删`)
    if (n && !!n.c.locked !== !!c.locked) throw new TrackError('locked', '锁只有用户能在面板上加 / 去掉')
  }
  for (const [id, { c }] of nc) if (c.locked && !pc.has(id)) throw new TrackError('locked', '锁只有用户能在面板上加 / 去掉')
}

// 两个版本的叠加轨差在哪（给 AI 看）：每个动过的片段一行，写清哪个字段从多少变成多少
const show = (v) => (v === undefined ? '无' : typeof v === 'string' ? v : JSON.stringify(v))
const fieldDiff = (a, b, skip) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !skip.includes(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => `${k} ${show(a[k])}→${show(b[k])}`).join('，')
export function diffTracks(prev, next) {
  const clips = (p) => new Map((p.tracks ?? []).flatMap((t) => t.clips.map((c) => [c.id, { t: t.id, c }]))), pc = clips(prev), nc = clips(next)
  const pt = new Map((prev.tracks ?? []).map((t) => [t.id, t])), nt = new Map((next.tracks ?? []).map((t) => [t.id, t])), out = []
  for (const [id, t] of nt) { const o = pt.get(id), d = o ? fieldDiff(o, t, ['clips']) : ''; if (!o) out.push(`+轨道 ${id}`); else if (d) out.push(`轨道 ${id} ${d}`) }
  for (const id of pt.keys()) if (!nt.has(id)) out.push(`-轨道 ${id}`)
  for (const [id, { t, c }] of nc) {
    const o = pc.get(id); if (!o) { out.push(`+${id}`); continue }
    const d = [...(o.t !== t ? [`轨道 ${o.t}→${t}`] : []), fieldDiff(o.c, c, [])].filter(Boolean).join('，')
    if (d) out.push(`${id} ${d}`)
  }
  for (const id of pc.keys()) if (!nc.has(id)) out.push(`-${id}`)
  return out
}

// 给 AI 的摘要：每个叠加片段一行
export function summarizeTracks(project, times) {
  if (!project.tracks?.length) return {}
  const at = new Map(times.map((o) => [o.id, o]))
  const rows = []
  for (const t of project.tracks) {
    rows.push(`轨道 ${t.id}（${t.role}${t.hidden ? '，已隐藏' : ''}${t.locked ? '，用户锁定：别改' : ''}${t.opacity != null ? `，不透明度 ${t.opacity}` : ''}）`)
    for (const c of t.clips) {
      const o = at.get(c.id), what = c.kind === 'media' ? `素材 "${c.asset.slice(0, 10)}"` : `字卡${c.component ? ' ' + c.component : ''} "${String(c.text?.title ?? c.text?.number ?? (c.text?.body ?? [])[0] ?? '').slice(0, 20)}"`
      const anchor = c.scene !== undefined ? `${c.scene}+${c.at}s` : `t=${c.t}s`
      rows.push([c.id, what, anchor, `${c.dur}s`, o?.start == null ? '此刻不在片子里（锚点被裁掉）' : `${o.start}–${o.end}s`, `位置 ${c.x ?? 0.5},${c.y ?? 0.5} 缩放 ${c.scale ?? 1}`, ...(c.locked ? ['用户锁定：别改'] : []), ...(c.note ? [`备注 ${c.note}`] : [])].join(' | '))
    }
  }
  return { tracksNote: '叠加轨压在主画面（scenes）之上；片段锚在场景上，scene+at 同标记的坐标。改用 video_patch 的 clip / unclip / track', tracks: rows }
}
