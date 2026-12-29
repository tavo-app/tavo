import { TYPES, COMPONENTS } from '../catalog.mjs'
// 叠加轨片段在时间线上的位置（v3 S1；面板预览、导出、质检、给 AI 的摘要共用一份）。
// 锚在场景上的片段：实拍场景 at = 素材里的秒数（与标记同坐标，重排 / 切开 / 变速都跟得上），动效场景 at = 场景内秒数；
// 不锚场景的用 t（时间线绝对秒）。实拍锚点落在入出点之外（被裁掉了）时 start 为 null——片段还在，只是此刻不在片子里。
export function overlayTimes(project, tl) {
  const out = []
  for (const track of project.tracks ?? []) {
    for (const c of track.clips ?? []) {
      let start = null
      if (c.scene !== undefined) {
        const i = project.scenes.findIndex((s) => s.id === c.scene), s = project.scenes[i], sc = tl.scenes[i]
        if (s && sc) {
          if (s.kind === 'footage') { if (c.at >= s.in - 1e-9 && c.at <= s.out + 1e-9) start = sc.start + (c.at - s.in) / (s.speed ?? 1) }
          else start = sc.start + Math.min(c.at, Math.max(0, sc.end - sc.start))
        }
      } else if (typeof c.t === 'number') start = c.t
      const s3 = start == null ? null : Math.round(start * 1000) / 1000
      out.push({ track: track.id, id: c.id, kind: c.kind, start: s3, end: s3 == null ? null : Math.round((s3 + c.dur) * 1000) / 1000 })
    }
  }
  return out
}

// 叠加字卡（kind:'unit'）怎么画：拼一个只有这一场的小工程（动效单元类型、定长 = 片段时长、硬切），
// 用引擎的 transparent 模式出帧——底色 / 背景 / 后景色块 / 颗粒都不画，只留组件图形与文字。面板预览与导出共用。
export function unitProject(project, clip) {
  const d = TYPES['motion-unit'].defaults, comp = clip.component ?? 'title-card', cc = COMPONENTS[comp]
  const scene = {
    id: 'u1', role: 'unit', intent: '', text: clip.text ?? {}, component: comp,
    duration: { s: clip.dur, anchor: 'fixed' },
    layout: { composition: cc?.composition ?? d.composition, placement: cc?.placement ?? d.placement, ...(clip.layout ?? {}) },
    layers: { bg: 'solid', back: 'none', front: null, overlay: 'none' },
    motion: { enter: clip.motion?.enter ?? d.enter, unit: clip.motion?.unit ?? d.unit, hold: d.hold, exit: 'handoff' },
    transition: 'cut', shot: { size: 'medium' }, status: 'draft'
  }
  return { ...project, type: 'motion-unit', scenes: [scene], tracks: undefined, markers: undefined, music: null, brief: { ...project.brief, duration: undefined } }
}

// 叠加片段在成片画面上的矩形：素材按画面「完整放下」（contain）再乘 scale，中心落在 (x, y) 比例处；字卡的源尺寸就是整个画面
export function overlayRect(format, clip, srcW, srcH) {
  const W = format.w, H = format.h, base = Math.min(W / Math.max(1, srcW), H / Math.max(1, srcH)), k = base * (clip.scale ?? 1)
  const w = srcW * k, h = srcH * k, cx = (clip.x ?? 0.5) * W, cy = (clip.y ?? 0.5) * H
  return { x: cx - w / 2, y: cy - h / 2, w, h }
}

// 某一时刻正在显示的叠加片段（按轨道顺序从下到上；隐藏的轨道不算）
export function overlaysAt(project, tl, t, times = overlayTimes(project, tl)) {
  const hidden = new Set((project.tracks ?? []).filter((x) => x.hidden).map((x) => x.id))
  return times.filter((o) => o.start != null && !hidden.has(o.track) && t >= o.start - 1e-9 && t < o.end - 1e-9)
}

// 淡入淡出后的透明度：片段自己的 opacity × 轨道 opacity × 淡变系数
export function overlayAlpha(track, clip, local) {
  const f = clip.fade ?? {}, d = clip.dur
  let k = 1
  if (f.in > 0 && local < f.in) k = Math.min(k, local / f.in)
  if (f.out > 0 && local > d - f.out) k = Math.min(k, (d - local) / f.out)
  return Math.max(0, Math.min(1, (clip.opacity ?? 1) * (track.opacity ?? 1) * k))
}
