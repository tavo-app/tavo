// 静态规范检查（在数据上做；成片帧质检在 engine/qc.mjs）。
// 每条：{id, level:'error'|'warn'|'info', scene?, msg, source}。error 阻止过闸门与导出成片。
import { TYPES, COMPONENTS, TRANSITIONS, THEMES, FONTS, SPEC } from './catalog.mjs'
import { PROFILES } from './profiles.mjs'
import { validateProject, isFootage, LIMITS } from './schema.mjs'
import { compileTimeline, roleRange, alignedMusicStart } from './engine/timeline.mjs'
import { layoutScene } from './engine/layout.mjs'
import { estimateMeasure } from './engine/text.mjs'

function luminance(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex); if (!m) return 0
  const c = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
export function contrast(a, b) { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

const estAt = (size, _w, _f, tracking) => estimateMeasure(size, tracking ?? 0)

// 每条问题同时带中英：msg / source 是中文（回给 AI），en.msg / en.source 给英文界面的面板显示
export function checkProject(project, { level = 'quick' } = {}) {
  const out = []
  const push = (id, lv, [zh, en], [srcZh, srcEn], scene) => out.push({ id, level: lv, ...(scene ? { scene } : {}), msg: zh, source: srcZh, en: { msg: en, source: srcEn } })
  for (const e of validateProject(project, { tolerateTop: true })) push('R1-schema', 'error', [`${e.path} ${e.msg}`, `${e.path}: invalid value`], ['结构', 'Schema'])
  if (out.length) return out
  const T = TYPES[project.type], prof = project.look.profile ? PROFILES[project.look.profile] : null
  const theme = THEMES[project.look.theme]
  const profSrc = (k) => [prof.sources[k], prof.sourcesEn?.[k] ?? prof.name.en]

  const hasClips = project.scenes.some(isFootage)   // 含实拍场景（3b）：类型建议的场数 / 总时长是给动效片的，不适用
  if (!hasClips && (project.scenes.length < T.scenes[0] || project.scenes.length > T.scenes[1])) push('R14-count', 'warn', [`${T.name.zh}建议 ${T.scenes[0]}–${T.scenes[1]} 场，现在 ${project.scenes.length} 场`, `${T.name.en} works best with ${T.scenes[0]}–${T.scenes[1]} scenes (now ${project.scenes.length})`], ['类型规范', 'Type guideline'])
  const tl = compileTimeline(project)
  if (!hasClips && (tl.total < T.total[0] || tl.total > T.total[1])) push('R14-total', 'warn', [`总时长 ${tl.total.toFixed(1)}s，${T.name.zh}建议 ${T.total[0]}–${T.total[1]}s`, `Total ${tl.total.toFixed(1)}s; ${T.name.en} works best at ${T.total[0]}–${T.total[1]}s`], ['类型规范', 'Type guideline'])

  if (contrast(theme.color.fg, theme.color.bg) < SPEC.contrast.body) push('R7-contrast', 'error', [`主题 ${project.look.theme} 正文对比度不足 4.5:1`, `Theme ${project.look.theme}: body text contrast below 4.5:1`], ['WCAG', 'WCAG'])
  if (contrast(theme.color.sub, theme.color.bg) < SPEC.contrast.large) push('R7-contrast', 'warn', [`主题 ${project.look.theme} 次要文字对比度不足 3:1`, `Theme ${project.look.theme}: secondary text contrast below 3:1`], ['WCAG', 'WCAG'])
  if (level === 'full' && Object.values(FONTS).some((f) => f.license === 'system')) push('R13-font', 'info', ['使用系统字体：在别的电脑上渲染字形可能不同', 'Uses system fonts: glyphs may differ on another computer'], ['字体授权', 'Font licensing'])

  const compSeq = []
  if (hasClips && tl.total > LIMITS.footageSeconds + 1e-6) push('R21-total', 'error', [`含实拍的项目总长最多 ${LIMITS.footageSeconds / 60} 分钟，现在 ${(tl.total / 60).toFixed(1)} 分钟（删掉一些片段）`, `A project with footage can be at most ${LIMITS.footageSeconds / 60} minutes (now ${(tl.total / 60).toFixed(1)})`], ['总时长', 'Total length'])
  if (hasClips && project.brief?.duration > 0) push('R19-ignored', 'info', ['含实拍场景时 brief.duration 不生效：实拍时长是你剪出来的，引擎不会去拉伸它', 'brief.duration is ignored when the project has footage — clip lengths are what you cut and are never stretched'], ['整片时长', 'Target length'])
  for (let i = 0; i < project.scenes.length; i++) {
    const s = project.scenes[i], sc = tl.scenes[i], t = s.text ?? {}
    if (isFootage(s)) continue   // 实拍场景没有文字 / 版式 / 动效，素材是否存在由 service 的 footageIssues 查（R20）
    const comp = s.component ? COMPONENTS[s.component] : null
    for (const f of [...(comp?.needs ?? []), ...(i === 0 || !comp ? T.required : [])]) {
      const v = t[f]; if (v == null || (Array.isArray(v) ? !v.length : !String(v).trim())) push('R2-text', 'error', [`缺少文字 ${f}`, `Missing text: ${f}`], comp ? [`组件 ${comp.name.zh}`, `Component: ${comp.name.en}`] : [`类型 ${T.name.zh}`, `Type: ${T.name.en}`], s.id)
    }
    if (T.bans?.components?.includes(s.component)) push('R2-component', 'error', [`${T.name.zh}不用组件 ${s.component}`, `${T.name.en} doesn't use the ${s.component} component`], ['类型禁令', 'Type rule'], s.id)
    if (s.component === 'logo-sting' && !project.brand?.logo && !t.title) push('R2-logo', 'error', ['Logo 定版需要 brand.logo（项目内图片路径）或至少一行标题', 'A logo sting needs brand.logo (an image in the project) or at least a title'], ['组件 Logo 定版', 'Component: Logo sting'], s.id)

    for (const n of tl.notes.filter((x) => x.scene === s.id && x.kind === 'too-short')) push('R3-read', 'warn', [`给的时长 ${n.want.toFixed(1)}s 读不完，至少 ${n.min.toFixed(1)}s（已按下限渲染）`, `${n.want.toFixed(1)}s is too short to read; needs at least ${n.min.toFixed(1)}s (rendered at the minimum)`], [`阅读速度：中文 ${SPEC.read.zhCharsPerSec} 字/秒`, `Reading speed: ${SPEC.read.enWordsPerSec} words/s`], s.id)
    const range = roleRange(project, s), D = sc.end - sc.start
    if (range && (D < range[0] - 0.3 || D > range[1] + 1.5)) push('R4-duration', 'info', [`这一场 ${D.toFixed(1)}s，「${T.roles[s.role]?.name.zh ?? s.role}」常见 ${range[0]}–${range[1]}s`, `This scene is ${D.toFixed(1)}s; a “${T.roles[s.role]?.name.en ?? s.role}” is usually ${range[0]}–${range[1]}s`], ['类型节奏', 'Type pacing'], s.id)

    for (const n of tl.notes.filter((x) => x.scene === s.id && (x.kind === 'transition' || x.kind === 'hold'))) {
      const key = n.kind === 'transition' ? 'transitions' : 'holds'
      const why = n.reason === 'profile' && prof ? profSrc(key) : n.reason === 'novelty' ? ['花哨转场默认禁用', 'Novelty transitions are off by default'] : [`风格质感 ${project.look.style} 不用 ${n.from}`, `Style ${project.look.style} doesn't use ${n.from}`]
      push(n.kind === 'transition' ? 'R5-transition' : 'R6-hold', n.reason === 'profile' ? 'warn' : 'info', [`${n.from} 已换成 ${n.to}`, `${n.from} replaced with ${n.to}`], why, s.id)
    }

    const lay = layoutScene(project, s, estAt)
    if (lay.overflow) push('R8-fit', 'error', [`文字太多，放不进 ${s.layout.composition} 版式（换满版 / 删字 / 拆成两场）`, `Too much text for the ${s.layout.composition} layout (use full-bleed, cut words, or split the scene)`], ['可读性：最小字高 2.8% 短边', 'Legibility: min text height 2.8% of the short side'], s.id)
    else if (lay.titleSize < lay.minSize * 1.4 && (t.title || t.number)) push('R8-small', 'warn', [`标题只有 ${Math.round(lay.titleSize)}px，偏小`, `Title is only ${Math.round(lay.titleSize)}px — too small`], ['可读性', 'Legibility'], s.id)
    const titleBlock = lay.blocks.find((b) => b.field === 'title')
    if (t.title && ([...t.title.replace(/\s/g, '')].length > (project.brief?.lang === 'en' ? 60 : 28) || (titleBlock && titleBlock.lines.length > 3))) push('R8-dense', 'warn', [`一屏字太多（${[...t.title].length} 字 / ${titleBlock?.lines.length ?? '?'} 行），拆成两场或把次要信息放副标`, `Too much text on one screen (${[...t.title].length} chars / ${titleBlock?.lines.length ?? '?'} lines); split it or move detail to the subtitle`], ['可读性：一个镜头只讲一件事', 'Legibility: one idea per shot'], s.id)
    if (prof?.require?.maxTextColors) {
      const colors = new Set(lay.blocks.map((b) => b.color))
      if (colors.size > prof.require.maxTextColors) push('R11-colors', 'error', [`同屏文字用了 ${colors.size} 种颜色`, `${colors.size} text colors on one screen`], profSrc('maxTextColors'), s.id)
    }
    compSeq.push(s.layout.composition)
  }

  for (let i = 2; i < project.scenes.length; i++) {
    const a = project.scenes.slice(i - 2, i + 1)
    if (a.some(isFootage)) continue
    if (a.every((x) => x.layout.composition === a[0].layout.composition && x.motion.enter === a[0].motion.enter)) push('R9-template', 'warn', [`${a.map((x) => x.id).join('、')} 构图和入场完全一样，容易像模板；中间换一个构图或给重点句一个大镜头`, `${a.map((x) => x.id).join(', ')} share layout and entrance — feels templated; vary one or give the key line a hero shot`], ['专业度评审：每片至少一个破格主镜头', 'Pro review: at least one hero shot per film'], a[2].id)
  }
  if (new Set(compSeq).size > 4) push('R9-scatter', 'info', [`全片用了 ${new Set(compSeq).size} 种构图，统一感会弱`, `${new Set(compSeq).size} different layouts — the film may feel scattered`], ['统一感：同段最多 3 版式', 'Consistency: ≤3 layouts per section'])
  for (const s of project.scenes) if (TRANSITIONS[s.transition]?.tier === 'novelty') push('R5-novelty', 'info', [`${s.transition} 是花哨转场，默认不用`, `${s.transition} is a novelty transition, off by default`], ['专业度评审', 'Pro review'], s.id)
  if (prof?.require?.textNotWithVisual) for (const s of project.scenes) if (s.component === 'logo-sting' && s.text?.title && s.text?.sub) push('R12-onething', 'info', ['Logo 定版同时放了标题和副标，一个镜头只讲一件事', 'The logo sting has both title and subtitle — one idea per shot'], profSrc('textNotWithVisual'), s.id)

  // 配乐（文件是否存在由 service 用 store.audioInfo 查，这里只看数据）
  const m = project.music
  if (m?.file && !m.bpm) push('R15-unanalyzed', 'warn', ['配乐还没分析：打开视频面板会自动分析', 'The music isn’t analyzed yet — opening the Video Director panel analyzes it'], ['对拍', 'Beat sync'])
  if (m?.bpm && (m.drift ?? 0) > 0.03) push('R16-drift', 'warn', [`配乐速度不稳（拍点残差 ${Math.round(m.drift * 1000)}ms），对拍只按段落`, `The music tempo drifts (${Math.round(m.drift * 1000)}ms residual); syncing by sections only`], ['对拍', 'Beat sync'])
  const long = tl.notes.find((x) => x.kind === 'too-long')
  if (long) push('R17-too-long', 'warn', [`片长 ${long.total}s 超过配乐可用长度 ${long.music}s（缩短场景、换更长的配乐或调早起点）`, `The film (${long.total}s) is longer than the usable music (${long.music}s) — shorten scenes, use longer music or start earlier`], ['对拍', 'Beat sync'])
  const tgt = tl.notes.find((x) => x.kind === 'target')
  if (tgt) push('R19-target', 'warn', tgt.reason === 'text'
    ? [`目标 ${tgt.target}s 放不下：按阅读下限至少要 ${tgt.total}s（减场景或删字；别为凑时长只改秒数）`, `${tgt.target}s target doesn’t fit: reading time needs at least ${tgt.total}s (cut scenes or words)`]
    : [`目标 ${tgt.target}s 没凑上（现在 ${tgt.total}s）：写了固定秒数 / 拍数的场景不参与自动调整`, `Missed the ${tgt.target}s target (now ${tgt.total}s): scenes with fixed seconds or beats aren’t auto-adjusted`], ['整片时长', 'Total length'])
  if (m?.bpm) {
    const off = tl.scenes.filter((x, i) => i > 0 && x.onBeat === 'beat').map((x) => x.id)
    if (off.length) push('R18-offbeat', 'info', [`${off.join('、')} 的冲击帧落在普通拍上（没落到强拍）`, `${off.join(', ')} land on a weak beat, not a downbeat`], ['对拍：冲击帧对强拍', 'Beat sync: hits on downbeats'])
    // 第一场：片头不肯为强拍空等，要靠挪配乐起点。直接给出该填的值，免得 AI 去翻引擎源码（2026-10-05 真实 AI 实测）
    if (tl.scenes[0]?.onBeat === 'beat') { const st = alignedMusicStart(project); if (st != null) push('R18-first', 'info', [`第一场落在普通拍上：把 music.start 设为 ${st}（或在面板点「对齐起点」）就落到强拍`, `Scene 1 lands on a weak beat: set music.start to ${st} (or click “Align start” in the panel)`], ['对拍：冲击帧对强拍', 'Beat sync: hits on downbeats']) }
  }

  return level === 'full' ? out : out.filter((x) => x.level !== 'info')
}

export function countErrors(issues) { return issues.filter((x) => x.level === 'error').length }
