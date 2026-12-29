// 时间线标记在时间线上的位置（引擎、面板、剪辑清单共用一份）。标记锚在「场景 + 位置」上：
// 实拍场景 = 素材里的秒数（所以重排 / 切开 / 变速都跟得上），动效场景 = 场景内的秒数。
// 实拍标记落在入出点之外（被裁掉了）时 t 为 null——还留着，只是此刻不在片子里。
export function markerTimes(project, tl) {
  return (project.markers ?? []).map((m) => {
    const i = project.scenes.findIndex((s) => s.id === m.scene), s = project.scenes[i], sc = tl.scenes[i]
    let t = null
    if (s && sc) {
      if (s.kind === 'footage') { if (m.at >= s.in - 1e-9 && m.at <= s.out + 1e-9) t = sc.start + (m.at - s.in) / (s.speed ?? 1) }
      else t = sc.start + Math.min(m.at, Math.max(0, sc.end - sc.start))
    }
    return { ...m, t: t == null ? null : Math.round(t * 1000) / 1000 }
  })
}
