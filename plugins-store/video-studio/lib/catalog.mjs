// 视频导演台的规范目录：AI 只引用这里的 id，不写数值。
// 数值来源见 NOTICE.md 与 docs/video-plugin/research/03、04（M3 / Carbon 为 Apache-2.0；
// Fluent、react-spring、Magic UI、JIZURA 为 MIT）。名称中英双语，description 回给 AI，保持中文。

const n = (zh, en) => ({ zh, en })

// ── L1 视频类型 ───────────────────────────────────────────────
export const TYPES = {
  'kinetic-text': {
    name: n('动态文字', 'Kinetic text'),
    description: '以文字为主角的短片：金句、观点、歌词、开场标题。没有素材也能做',
    scenes: [3, 10],
    total: [6, 75],
    // 段落角色：钩子 → 铺垫 → 高潮 → 收束；每段时长区间（秒）与默认唤醒度（能量曲线）
    roles: {
      hook: { name: n('钩子', 'Hook'), duration: [1.4, 3.2], arousal: 0.7 },
      build: { name: n('铺垫', 'Build'), duration: [1.8, 4.5], arousal: 0.55 },
      peak: { name: n('高潮', 'Peak'), duration: [1.8, 4.5], arousal: 0.95 },
      resolve: { name: n('收束', 'Resolve'), duration: [2, 4.5], arousal: 0.4 }
    },
    arc: ['hook', 'build', 'build', 'peak', 'resolve'],
    defaults: { component: null, composition: 'center', placement: 'headline-sub', enter: 'rise', unit: 'char', hold: 'push', transition: 'camera-travel', back: 'blocks', bg: 'grid', overlay: 'grain' },
    required: ['title'],
    bans: { components: ['logo-sting'] }
  },
  'motion-unit': {
    name: n('动效单元', 'Motion units'),
    description: '可单独使用、也能拼进长片的图形单元：标题卡、大数字、下三分之一、Logo 定版、片尾卡、引言卡、要点列表',
    scenes: [1, 8],
    total: [2, 45],
    roles: {
      unit: { name: n('单元', 'Unit'), duration: [2.2, 6], arousal: 0.6 }
    },
    arc: ['unit'],
    defaults: { component: 'title-card', composition: 'center', placement: 'kicker-headline', enter: 'rise', unit: 'word', hold: 'push', transition: 'camera-travel', back: 'blocks', bg: 'solid', overlay: 'grain' },
    required: [],
    bans: {}
  }
}
// P1 未实现的类型只出现在目录里，方便 AI 告诉用户「还没有」
export const COMING_TYPES = {
  'product-promo': n('产品宣传片（P1.5）', 'Product promo (P1.5)'),
  explainer: n('知识科普（P2）', 'Explainer (P2)'),
  'talking-head-pack': n('口播图形包装（P2）', 'Talking-head graphics (P2)')
}

// ── L3 观感：情绪预设（只是好记的标签，落到效价 × 唤醒 × 风格质感）────────
export const MOODS = {
  calm: { name: n('沉静', 'Calm'), valence: 0.1, arousal: 0.15, style: 'none' },
  warm: { name: n('温暖', 'Warm'), valence: 0.6, arousal: 0.35, style: 'none' },
  confident: { name: n('自信专业', 'Confident'), valence: 0.35, arousal: 0.55, style: 'none' },
  playful: { name: n('活泼', 'Playful'), valence: 0.8, arousal: 0.75, style: 'none' },
  epic: { name: n('激昂', 'Epic'), valence: 0.5, arousal: 0.95, style: 'none' },
  tense: { name: n('紧张悬疑', 'Tense'), valence: -0.6, arousal: 0.7, style: 'none' },
  tech: { name: n('科技冷感', 'Tech'), valence: 0, arousal: 0.6, style: 'tech' },
  humor: { name: n('幽默', 'Humor'), valence: 0.9, arousal: 0.85, style: 'none' },
  luxury: { name: n('高级奢华', 'Luxury'), valence: 0.3, arousal: 0.2, style: 'luxury' },
  nostalgic: { name: n('怀旧', 'Nostalgic'), valence: 0.2, arousal: 0.3, style: 'retro' },
  lyrical: { name: n('抒情', 'Lyrical'), valence: 0.4, arousal: 0.3, style: 'none' },
  cyber: { name: n('故障赛博', 'Glitch'), valence: -0.2, arousal: 0.9, style: 'glitch' },
  solemn: { name: n('庄重', 'Solemn'), valence: -0.1, arousal: 0.25, style: 'none' },
  sad: { name: n('悲伤', 'Melancholy'), valence: -0.6, arousal: 0.2, style: 'none' }
}

// 风格质感：管字距、颗粒、调色、允许的转场；不管节奏（节奏归情绪）
export const STYLES = {
  none: { name: n('无', 'None'), tracking: 0, grain: 0.04, tint: null, transitions: null },
  luxury: { name: n('奢华', 'Luxury'), tracking: 0.08, grain: 0.05, tint: null, transitions: ['camera-travel', 'dissolve'] },
  retro: { name: n('复古胶片', 'Retro film'), tracking: 0.02, grain: 0.14, tint: '#e9c79a', transitions: ['dissolve', 'camera-travel', 'block-wipe'] },
  tech: { name: n('科技冷', 'Tech'), tracking: 0.04, grain: 0.03, tint: '#9ec5ff', transitions: ['camera-travel', 'whip', 'block-wipe'], noBounce: true },
  glitch: { name: n('故障', 'Glitch'), tracking: 0.02, grain: 0.08, tint: null, transitions: ['whip', 'block-wipe', 'cut'], stepped: 12 }
}

// 主题：色彩角色 + 字体角色。字体都是系统字体（license: system），跨平台可能不同，见 rules R13
const SYS_CJK = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif'
const SYS_LATIN = '"SF Pro Display","Helvetica Neue",Arial'
export const THEMES = {
  ink: { name: n('墨夜', 'Ink'), dark: true, color: { bg: '#0d0f14', surface: '#171b23', fg: '#f3f5f8', sub: '#a7adb8', accent: '#a2b9e0', accent2: '#f2c46b', block: ['#a2b9e0', '#f2c46b', '#e8836b'] } },
  paper: { name: n('纸白', 'Paper'), dark: false, color: { bg: '#f4f1ea', surface: '#e9e4d8', fg: '#1b1b1f', sub: '#5d5a55', accent: '#d9482b', accent2: '#2f5d8c', block: ['#d9482b', '#2f5d8c', '#e9b949'] } },
  mono: { name: n('黑白', 'Mono'), dark: true, color: { bg: '#000000', surface: '#141414', fg: '#ffffff', sub: '#9a9a9a', accent: '#ffffff', accent2: '#9a9a9a', block: ['#ffffff', '#3a3a3a', '#9a9a9a'] } },
  ocean: { name: n('深海', 'Ocean'), dark: true, color: { bg: '#0b1d3a', surface: '#11284d', fg: '#ffffff', sub: '#a9bddb', accent: '#5ec2ff', accent2: '#ffd166', block: ['#5ec2ff', '#ffd166', '#ef6f6c'] } },
  sunrise: { name: n('晨光', 'Sunrise'), dark: false, color: { bg: '#fff4e6', surface: '#ffe6c7', fg: '#2a1a12', sub: '#7a5a48', accent: '#ff6b35', accent2: '#2ec4b6', block: ['#ff6b35', '#2ec4b6', '#ffbf69'] } }
}
export const FONTS = {
  display: { family: `${SYS_LATIN},${SYS_CJK}`, weight: 800, license: 'system' },
  body: { family: `${SYS_LATIN},${SYS_CJK}`, weight: 500, license: 'system' },
  mono: { family: 'ui-monospace,"SF Mono",Menlo,monospace', weight: 600, license: 'system' }
}

// ── L5 版式三表：构图（重心在哪）/ 文字落位（字怎么排）/ 组件（是什么东西）──────
// 区域都是安全区内的归一化坐标 [x, y, w, h]
export const COMPOSITIONS = {
  center: { name: n('居中', 'Center'), text: [0.12, 0.2, 0.76, 0.6], visual: null, align: 'center' },
  'thirds-left': { name: n('三分 · 左', 'Thirds left'), text: [0, 0.18, 0.58, 0.64], visual: [0.62, 0.1, 0.38, 0.8], align: 'left' },
  'thirds-right': { name: n('三分 · 右', 'Thirds right'), text: [0.42, 0.18, 0.58, 0.64], visual: [0, 0.1, 0.38, 0.8], align: 'left' },
  'golden-left': { name: n('黄金 · 左', 'Golden left'), text: [0, 0.3, 0.62, 0.5], visual: [0.66, 0, 0.34, 1], align: 'left' },
  'top-heavy': { name: n('上重', 'Top heavy'), text: [0, 0, 0.9, 0.55], visual: [0, 0.62, 1, 0.38], align: 'left' },
  'bottom-band': { name: n('底部字带', 'Bottom band'), text: [0, 0.66, 0.8, 0.34], visual: [0, 0, 1, 0.6], align: 'left' },
  'full-bleed': { name: n('满版大字', 'Full bleed'), text: [0, 0.04, 1, 0.92], visual: null, align: 'center' }
}
export const PLACEMENTS = {
  'headline-only': { name: n('只有标题', 'Headline only'), fields: ['title'] },
  'headline-sub': { name: n('标题 + 副标', 'Headline + sub'), fields: ['title', 'sub'] },
  'kicker-headline': { name: n('小标签 + 标题', 'Kicker + headline'), fields: ['kicker', 'title', 'sub'] },
  'number-unit': { name: n('数字 + 单位', 'Number + unit'), fields: ['number', 'unit', 'sub'] },
  quote: { name: n('引言', 'Quote'), fields: ['title', 'attribution'] },
  list: { name: n('要点列表', 'List'), fields: ['title', 'body'] },
  lines: { name: n('逐行', 'Lines'), fields: ['body'] }
}
export const COMPONENTS = {
  'title-card': { name: n('标题卡', 'Title card'), placement: 'kicker-headline', composition: 'center', needs: ['title'] },
  'big-number': { name: n('大数字', 'Big number'), placement: 'number-unit', composition: 'thirds-left', needs: ['number'] },
  'lower-third': { name: n('下三分之一', 'Lower third'), placement: 'headline-sub', composition: 'bottom-band', needs: ['title'], layers: { back: 'none' } },
  'logo-sting': { name: n('Logo 定版', 'Logo sting'), placement: 'headline-only', composition: 'center', needs: [], asset: 'logo' },
  'end-card': { name: n('片尾卡', 'End card'), placement: 'kicker-headline', composition: 'center', needs: ['title'] },
  quote: { name: n('引言卡', 'Quote card'), placement: 'quote', composition: 'center', needs: ['title'] },
  list: { name: n('要点列表', 'List'), placement: 'list', composition: 'thirds-left', needs: ['body'] }
}

// ── L6 动效：入场（带预备 / 过冲 / 落定）、停留、出场、转场 ─────────────
// 字段：dir 方向向量（字高为单位），scale 起始缩放，blur 起始模糊（字高倍），clip 遮罩方向，
// anticipation 反向预备占比，overshootBias 过冲偏置（乘情绪过冲），tracking 起始字距（em）
export const ENTERS = {
  rise: { name: n('上浮', 'Rise'), dir: [0, 0.6], anticipation: 0.08, overshootBias: 1 },
  drop: { name: n('下落', 'Drop'), dir: [0, -0.8], anticipation: 0.1, overshootBias: 1.3 },
  slide: { name: n('侧滑', 'Slide'), dir: [-1, 0], anticipation: 0.1, overshootBias: 1 },
  pop: { name: n('弹出', 'Pop'), scale: 0.2, anticipation: 0, overshootBias: 1.6 },
  stamp: { name: n('砸入', 'Stamp'), scale: 2.4, anticipation: 0, overshootBias: 0.8, impact: true },
  wipe: { name: n('遮罩擦出', 'Mask wipe'), clip: 'up', anticipation: 0, overshootBias: 0 },
  'blur-focus': { name: n('虚焦对焦', 'Blur focus'), blur: 0.5, scale: 1.08, anticipation: 0, overshootBias: 0, tracking: 0.3 },
  'track-in': { name: n('字距收拢', 'Track in'), tracking: 0.6, anticipation: 0, overshootBias: 0.4 },
  typewriter: { name: n('打字', 'Typewriter'), stepped: true, anticipation: 0, overshootBias: 0 },
  flip: { name: n('翻起', 'Flip'), flip: true, dir: [0, 0.3], anticipation: 0.05, overshootBias: 1.1 }
}
export const UNITS = { char: n('逐字', 'Per char'), word: n('逐词', 'Per word'), line: n('逐行', 'Per line'), block: n('整体', 'Whole block') }
export const HOLDS = {
  push: { name: n('缓推', 'Slow push'), description: '落定后持续缓慢推近，画面不停住' },
  drift: { name: n('漂移', 'Drift'), description: '轻微横向漂移' },
  breathe: { name: n('呼吸', 'Breathe'), description: '极小幅缩放起伏' },
  still: { name: n('静止', 'Still'), description: '完全静止（风格档案 eas-promo 禁用）' }
}
export const EXITS = {
  handoff: { name: n('交接', 'Hand off'), description: '交给下一场接管，不做逆序退场（默认）' },
  fade: { name: n('淡出', 'Fade'), description: '加速淡出，时长约入场的 60%' },
  sink: { name: n('下沉', 'Sink'), description: '加速下沉并淡出' },
  'wipe-out': { name: n('擦除', 'Wipe out'), description: '遮罩擦除' }
}
export const TRANSITIONS = {
  'camera-travel': { name: n('镜头穿行', 'Camera travel'), tier: 'core', description: '相机在同一个世界画布里移到下一场' },
  whip: { name: n('甩镜', 'Whip pan'), tier: 'core', description: '快速甩镜，带方向性拖影' },
  dissolve: { name: n('溶解', 'Dissolve'), tier: 'core', description: '交叉溶解' },
  'block-wipe': { name: n('色块擦屏', 'Block wipe'), tier: 'core', description: '纯色彩块扫屏，带印刷网点' },
  cut: { name: n('硬切', 'Cut'), tier: 'core', description: '直接切换' },
  flash: { name: n('闪白', 'Flash'), tier: 'novelty', description: '闪白（默认禁用，光敏风险）' },
  iris: { name: n('圈入圈出', 'Iris'), tier: 'novelty', description: '圆形遮罩（默认禁用）' }
}

// ── L5 七层的可选内容 ─────────────────────────────────────────
export const LAYERS = {
  bg: { solid: n('纯色', 'Solid'), gradient: n('渐变', 'Gradient'), grid: n('艺术网格', 'Art grid'), dots: n('点阵', 'Dots') },
  back: { none: n('无', 'None'), blocks: n('纯色彩块', 'Color blocks'), rings: n('细线圆环', 'Line rings'), bars: n('色带', 'Color bars') },
  front: { none: n('无', 'None'), 'corner-marks': n('取景器边饰', 'Corner marks'), confetti: n('小彩片', 'Confetti chips') },
  overlay: { none: n('无', 'None'), grain: n('胶片颗粒', 'Film grain'), vignette: n('暗角', 'Vignette'), halftone: n('印刷网点', 'Halftone') }
}
export const SHOTS = { wide: n('远景', 'Wide'), medium: n('中景', 'Medium'), close: n('近景', 'Close'), extreme: n('特写', 'Extreme close') }
export const ASPECTS = { '16:9': [1920, 1080], '9:16': [1080, 1920], '1:1': [1080, 1080], '4:5': [1080, 1350], '3:4': [1080, 1440] }

// ── 规范数值（EBU R95、WCAG、阅读速度）───────────────────────────
export const SPEC = {
  safe: { title: 0.05, action: 0.035 },              // EBU R95：标题安全区每边 5%、动作安全区 3.5%
  contrast: { body: 4.5, large: 3 },                 // WCAG
  read: { zhCharsPerSec: 9, enWordsPerSec: 3, min: 1.2 },  // 中文 9 字/秒为调研值，未实测
  minFontRatio: 0.028,                               // 字高不小于短边 2.8%，否则判太小
  maxEnterShare: 0.36, minHoldShare: 0.08, maxExitShare: 0.3,  // JIZURA 时间分配
  staggerSpread: [0.45, 0.62],
  flashPerSec: 3,                                    // WCAG 2.3.1
  freezeSec: 0.4,
  overlayMaxOpacity: 0.35
}

// ── 目录查询（给 video_catalog 用：列表只回 id + 一句话 + 标签）─────────────
const KINDS = { types: TYPES, moods: MOODS, styles: STYLES, themes: THEMES, compositions: COMPOSITIONS, placements: PLACEMENTS, components: COMPONENTS, enters: ENTERS, holds: HOLDS, exits: EXITS, transitions: TRANSITIONS }
export const CATALOG_KINDS = [...Object.keys(KINDS), 'layers', 'profiles']

export function listCatalog(kind, profiles) {
  if (kind === 'layers') return Object.fromEntries(Object.entries(LAYERS).map(([k, v]) => [k, Object.keys(v)]))
  if (kind === 'profiles') return Object.values(profiles).map((p) => ({ id: p.id, name: p.name.zh, summary: p.summary }))
  const table = KINDS[kind]
  if (!table) throw Error(`未知目录：${kind}。可选：${CATALOG_KINDS.join('、')}`)
  const rows = Object.entries(table).map(([id, v]) => ({ id, name: v.name?.zh, ...(v.description ? { summary: v.description } : {}), ...(v.tier === 'novelty' ? { disabledByDefault: true } : {}) }))
  if (kind === 'types') for (const [id, name] of Object.entries(COMING_TYPES)) rows.push({ id, name: name.zh, notYet: true })
  return rows
}

export function catalogDetails(kind, ids, profiles) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 5) throw Error('详情一次点名 1–5 个 id')
  const table = kind === 'profiles' ? profiles : KINDS[kind]
  if (!table) throw Error(`未知目录：${kind}`)
  return ids.map((id) => { if (!table[id]) throw Error(`${kind} 里没有 ${id}`); return { id, ...table[id] } })
}

export function entryName(table, id, lang) { const e = table[id]; return e ? (e.name?.[lang] ?? e.name?.zh ?? id) : id }
