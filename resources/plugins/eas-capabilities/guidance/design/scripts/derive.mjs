#!/usr/bin/env node
// derive.mjs — 由「锚点」推导完整设计系统。零依赖、不联网，只写 --out 指定的目录。
//
//   node derive.mjs --in anchors.json --out design-system/ [--preview] [--check]
//
// 输入锚点（anchors.json）：
//   name        项目名
//   platform    web | desktop | ios | android
//   tier        light | standard | full
//   theme       light | dark | both
//   density     compact | standard | comfortable
//   shape       sharp | balanced | soft          （同时决定圆角、阴影、动效性格）
//   accent      主色，6 位十六进制
//   kind        项目类型：app（默认，应用界面 / 后台 / 工具）| landing（官网、落地页、活动页）| reading（文章、文档、博客）
//               landing / reading 多出一组内容页面用的版式令牌（内容字阶、区块留白、容器宽、正文列宽、大按钮高度）；
//               不写或写 app 时，所有输出与没有这个字段时逐字节相同
//   neutral     follow（中性色带一点主色色相，默认）| none（纯灰）
//   lang        zh（默认）| en —— 决定 preview.html 的界面文字与 tokens.css 开头那段用法注释的语言，不影响令牌；项目是英文界面就写 en
//   fonts       { sans, mono }（可省，默认系统字体栈）
//   assumptions 声明的假设（字符串数组，原样写进 DESIGN-SYSTEM.md）
//   overrides   终确认时对单个推导值的覆盖：[{ key, value, reason }]，reason 必填，会登记为例外
//   components  组件样式（可省；标准档起；随包版才有）：{ lib?: "<库键>", picks?: { "<组件>": "<库键|derive>" } }
//               参考成熟库（或项目自备预设包 user:<名字>）的组件预设，吸附到本项目的令牌；规则与命令见 references/components.md。
//               没有这个字段时，所有输出与以前逐字节相同
//
// 输出：tokens.json（DTCG 三层）、tokens.css、DESIGN-SYSTEM.md、preview.html（--preview）、components.json（用了组件样式时）
// 任何校验失败 → 打印失败项并以退出码 1 结束，不静默放行。

import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

// 产物的内容或版式变了就加一（写在三个产物的开头）。components check 靠它分清「旧版脚本生成的」和「被手改的」。
//   2（2026-11-29）：tokens.css 开头加用法守则；轻档补控件高度 / 焦点环 / 状态透明度；DESIGN-SYSTEM.md 各档都有「控件与交互」「用法守则」。数值没变。
export const VERSION = '2'

/** 从 tokens.css / DESIGN-SYSTEM.md / tokens.json 的开头读出生成它的脚本版本；读不出返回 null */
export function generatedVersion(text) {
  const m = /(?:derive\.mjs|design-system-first)\s*(?:生成|推导生成|推导)?\s*[（(]\s*(?:版本|version)\s*([\w.]+)\s*[）)]/i.exec(String(text || '').slice(0, 600))
  return m ? m[1] : null
}

// ───────────────────────── 颜色（OKLCH ⇄ sRGB）─────────────────────────
const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
const toLin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4) }
const fromLin = (c) => {
  c = clamp(c, 0, 1)
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
  return Math.round(clamp(v, 0, 1) * 255)
}

export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex))
  if (!m) throw new Error(`颜色必须是 6 位十六进制，例如 #3b6fe0：收到 ${hex}`)
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
export const rgbToHex = ([r, g, b]) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')

export function hexToOklch(hex) {
  const [r, g, b] = hexToRgb(hex).map(toLin)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
  const C = Math.hypot(a, bb)
  const h = ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360
  return { L, C, h }
}

function oklchToLinear(L, C, hDeg) {
  const h = (hDeg * Math.PI) / 180
  const a = C * Math.cos(h)
  const b = C * Math.sin(h)
  const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3)
  const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3)
  const s = Math.pow(L - 0.0894841775 * a - 1.2914855480 * b, 3)
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ]
}

/** 超出 sRGB 色域时逐步降低彩度，亮度与色相保持不变 */
export function oklchToHex(L, C, h) {
  let c = C
  for (let i = 0; i < 60; i++) {
    const lin = oklchToLinear(L, c, h)
    if (lin.every((v) => v >= -0.0005 && v <= 1.0005)) return rgbToHex(lin.map(fromLin))
    c *= 0.94
  }
  return rgbToHex(oklchToLinear(L, 0, h).map(fromLin))
}

export const luminance = (hex) => {
  const [r, g, b] = hexToRgb(hex).map(toLin)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export function contrast(a, b) {
  const x = luminance(a)
  const y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}
const withAlpha = (hex, alpha) => hex + Math.round(clamp(alpha, 0, 1) * 255).toString(16).padStart(2, '0')

export const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]
const ACCENT_L = [0.97, 0.93, 0.87, 0.8, 0.72, 0.64, 0.56, 0.48, 0.4, 0.32, 0.24]
const ACCENT_C = [0.18, 0.35, 0.6, 0.8, 0.95, 1, 0.95, 0.85, 0.7, 0.55, 0.4]
const NEUTRAL_L = [0.985, 0.967, 0.922, 0.87, 0.708, 0.556, 0.439, 0.371, 0.269, 0.205, 0.145]
const SEMANTIC_HUE = { success: 150, warning: 85, danger: 25, info: 245 }

function ramp(hue, chroma, ls, cmul) {
  const out = {}
  STEPS.forEach((s, i) => { out[s] = oklchToHex(ls[i], chroma * cmul[i], hue) })
  return out
}

/** 从候选档位里取第一个对比度达标的；都不达标则返回对比度最高的并标记失败 */
function pickStep(rampObj, candidates, bg, min) {
  let best = null
  for (const s of candidates) {
    const c = contrast(rampObj[s], bg)
    if (c >= min) return { step: s, ok: true, ratio: c }
    if (!best || c > best.ratio) best = { step: s, ok: false, ratio: c }
  }
  return best
}

// ───────────────────────── 锚点 → 数值表 ─────────────────────────
export const DENSITY = {
  compact: { label: '紧凑', base: 13, step: 1.1, floor: 10, lineBody: 1.5, ctl: [24, 28, 32],
    gap: { group: 4, item: 8, section: 16, cardPad: 12, cardGap: 8 }, margin: { narrow: 12, dialog: 20, full: 24 } },
  standard: { label: '标准', base: 14, step: 1.125, floor: 10, lineBody: 1.55, ctl: [28, 32, 40],
    gap: { group: 6, item: 12, section: 20, cardPad: 16, cardGap: 12 }, margin: { narrow: 16, dialog: 24, full: 32 } },
  comfortable: { label: '舒展', base: 16, step: 1.15, floor: 11, lineBody: 1.6, ctl: [32, 40, 48],
    gap: { group: 8, item: 16, section: 24, cardPad: 20, cardGap: 16 }, margin: { narrow: 20, dialog: 32, full: 40 } },
}

export const SHAPE = {
  sharp: { label: '锐利利落', r0: 4, dur: [100, 160, 240, 360], spring: false, shadowA: [0.1, 0.14, 0.18] },
  balanced: { label: '适中克制', r0: 8, dur: [120, 200, 300, 450], spring: false, shadowA: [0.08, 0.12, 0.16] },
  soft: { label: '圆润柔和', r0: 12, dur: [150, 240, 350, 500], spring: true, shadowA: [0.06, 0.1, 0.14] },
}

// touchMin：触控目标下限；bodyMin：正文字号下限；floor：最小字号（Apple HIG 正文 17pt、最小 11pt；Material 正文 16sp、最小 12sp）
export const PLATFORM = {
  web: { touchMin: 0, bodyMin: 0, floor: 0 },
  desktop: { touchMin: 0, bodyMin: 0, floor: 0 },
  ios: { touchMin: 44, bodyMin: 17, floor: 11 },
  android: { touchMin: 48, bodyMin: 16, floor: 12 },
}

// 项目类型：内容页面的版式令牌。
// 基础字阶是给应用界面推的（标准密度最大 20px），做不了落地页的大标题，也没有区块留白、内容宽度、正文列宽——
// 2026-11-29 的真实模型评测里这些全靠模型现编，同一句话两次编得不一样（首屏标题 56 对 60，区块留白中位数 97 对 230），
// 审计还建议把大标题改成最近的令牌 20px。所以 landing / reading 多给一组；app（默认）什么都不加。
// 两种类型拿到的是同一组变量：这样在落地页和阅读页之间改类型，不会删掉页面已经引用的变量；差别只在开头的用法守则怎么写。
// 数值按密度分三档，取评测里模型自己选的范围（没有搬任何第三方的数值表）。写成 [下限, 上限] 的三项随屏宽缩放。
export const KINDS = ['app', 'landing', 'reading']
export const KIND_LABEL = { app: '应用界面', landing: '落地页', reading: '阅读页' }
export const CONTENT = {
  compact: { body: 15, lead: 16, subheading: 18, heading: 22, title: [26, 32], display: [32, 48], lhReading: 1.7, sectionY: [48, 64], container: 1080, measure: 680, aside: 224 },
  standard: { body: 16, lead: 18, subheading: 20, heading: 24, title: [28, 36], display: [36, 56], lhReading: 1.75, sectionY: [56, 80], container: 1160, measure: 720, aside: 240 },
  comfortable: { body: 18, lead: 20, subheading: 22, heading: 28, title: [32, 40], display: [40, 64], lhReading: 1.8, sectionY: [64, 96], container: 1240, measure: 760, aside: 256 },
}
// 随屏宽缩放的三项各自的斜率（视口宽度的百分之几）：窄屏停在下限，宽屏停在上限
const FLUID_VW = { title: 4, display: 6, sectionY: 8 }

export const SPACE_SCALE = [0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64]
export const SIZE_NAMES = ['2xs', 'xs', 'sm', 'md', 'lg', 'xl', '2xl']
export const RADIUS_NAMES = ['xs', 'sm', 'md', 'lg', 'xl', '2xl']
export const Z = { base: 0, raised: 10, sticky: 20, dropdown: 30, modal: 40, toast: 50, tooltip: 60 }
export const TIERS = ['light', 'standard', 'full']
const SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
const even = (n) => Math.round(n / 2) * 2

export function normalizeAnchors(raw) {
  const a = { name: 'design-system', platform: 'web', tier: 'standard', theme: 'both', density: 'standard',
    shape: 'balanced', neutral: 'follow', lang: 'zh', kind: 'app', assumptions: [], overrides: [], ...raw }
  const oneOf = (k, list) => { if (!list.includes(a[k])) throw new Error(`${k} 必须是 ${list.join(' | ')}，收到 ${a[k]}`) }
  oneOf('lang', ['zh', 'en']); oneOf('platform', Object.keys(PLATFORM)); oneOf('tier', TIERS); oneOf('theme', ['light', 'dark', 'both']); oneOf('kind', KINDS)
  oneOf('density', Object.keys(DENSITY)); oneOf('shape', Object.keys(SHAPE)); oneOf('neutral', ['follow', 'none'])
  hexToRgb(a.accent)
  a.fonts = { sans: SANS, mono: MONO, ...(raw.fonts || {}) }
  for (const o of a.overrides) {
    if (!o || !o.key || o.value === undefined) throw new Error('overrides 每项需要 key 与 value')
    if (!o.reason) throw new Error(`覆盖 ${o.key} 必须写理由（会登记为例外）`)
  }
  // 组件样式（随包版才有 components.mjs；这里只管形状，选择的详细校验在那边）
  if (a.components !== undefined) {
    if (!a.components || typeof a.components !== 'object' || Array.isArray(a.components)) throw new Error('components 要是对象：{ "lib": "<库键>", "picks": { "<组件>": "<库键|derive>" } }')
    if (a.tier === 'light') throw new Error('组件样式（components）需要标准档或以上；轻档请去掉 components')
  }
  return a
}

// ───────────────────────── 推导 ─────────────────────────
/**
 * 推导。opts.components 是随包版才有的组件样式注入对象（components.mjs 的 createInjector 返回的，带 applyPresets(result)）；
 * 锚点里没有 components 时它不起作用，输出与没有这个功能时逐字节相同。
 */
export function derive(rawAnchors, opts = {}) {
  const a = normalizeAnchors(rawAnchors)
  const d = DENSITY[a.density]
  const sh = SHAPE[a.shape]
  const plat = PLATFORM[a.platform]
  const touchMin = plat.touchMin
  const base = Math.max(d.base, plat.bodyMin)
  const floor = Math.max(d.floor, plat.floor)
  const baseNote = base > d.base ? `触屏平台：正文不低于 ${plat.bodyMin}（${a.platform === 'ios' ? 'Apple HIG 正文 17pt' : 'Material 正文 16sp'}），高于密度的 ${d.base}` : `密度=${d.label}：基础 ${d.base}px`
  const sources = {} // 语义键 → 出处说明

  // 字阶：base × step^k，k = -3..3，取整；保持严格递增
  const sizes = {}
  let prev = -Infinity
  SIZE_NAMES.forEach((n, i) => {
    const k = i - 3
    let v = Math.round(base * Math.pow(d.step, k))
    if (i === 0) v = Math.max(v, floor)
    v = Math.max(v, prev + 1)
    prev = v
    sizes[n] = v
    sources[`fontSize.${n}`] = `${baseNote} × ${d.step}^${k}，取整`
  })

  // 控件高度
  const mdH = Math.max(d.ctl[1], touchMin)
  const ctl = touchMin
    ? { sm: mdH - 8, md: mdH, lg: mdH + 8 }
    : { sm: d.ctl[0], md: d.ctl[1], lg: d.ctl[2] }
  for (const k of ['sm', 'md', 'lg']) {
    sources[`ctl.${k}`] = touchMin ? `触屏平台：中档不低于 ${touchMin}（Apple 44pt / Material 48dp），小档 −8、大档 +8` : `密度=${d.label}的控件高度三档`
  }

  // 圆角
  const radius = {}
  const mult = [0.5, 1, 1.5, 2, 3, 4]
  RADIUS_NAMES.forEach((n, i) => {
    radius[n] = even(sh.r0 * mult[i])
    sources[`radius.${n}`] = `形状=${sh.label}：基准 ${sh.r0}px × ${mult[i]}，取偶数`
  })

  // 间距（语义档）
  const gap = { ...d.gap }
  for (const k of Object.keys(gap)) sources[`gap.${k}`] = `密度=${d.label}的版式间距`
  const margin = { ...d.margin }
  for (const k of Object.keys(margin)) sources[`margin.${k}`] = `密度=${d.label}的页边距（${k === 'narrow' ? '窄面板 ≤480' : k === 'dialog' ? '弹窗·设置页 ≥700' : '全幅视图'}）`

  // 动效
  const dur = { fast: sh.dur[0], base: sh.dur[1], slow: sh.dur[2], slower: sh.dur[3] }
  for (const k of Object.keys(dur)) sources[`dur.${k}`] = `形状=${sh.label}的动效节奏`

  // 终确认时的覆盖（必须有理由，登记为例外）
  const exceptions = []
  const groups = { fontSize: sizes, ctl, radius, gap, margin, dur }
  for (const o of a.overrides) {
    const [g, k] = String(o.key).split('.')
    if (!groups[g] || groups[g][k] === undefined) throw new Error(`不支持覆盖 ${o.key}（可覆盖：fontSize / ctl / radius / gap / margin / dur 下已有的键）`)
    exceptions.push({ key: o.key, from: groups[g][k], to: Number(o.value), reason: o.reason })
    groups[g][k] = Number(o.value)
    sources[o.key] = `覆盖：${o.reason}（原推导值 ${exceptions[exceptions.length - 1].from}）`
  }

  // 内容页面的版式（类型不是 app 才有）。放在覆盖之后：正文不低于界面正文、大按钮比最高一档控件再高一档，都跟着覆盖后的值走
  let content = null
  if (a.kind !== 'app') {
    const c = CONTENT[a.density]
    // 触屏平台把正文抬到下限之后，后面几档依次让开，保持严格递增
    const up = (v, prev) => Math.max(v, prev + 1)
    const body = Math.max(c.body, plat.bodyMin, groups.fontSize.md)
    const lead = up(c.lead, body); const subheading = up(c.subheading, lead); const heading = up(c.heading, subheading)
    const titleMin = up(c.title[0], heading); const title = up(c.title[1], titleMin)
    const displayMin = up(c.display[0], titleMin); const display = up(c.display[1], Math.max(title, displayMin))
    content = {
      kind: a.kind,
      fontSize: { body, lead, subheading, heading, title, display },
      // 随屏宽缩放的三项：[下限, 上限]。网页 / 桌面在 tokens.css 里写成 clamp；原生平台没有视口单位，只给上限
      fluid: { title: [titleMin, title], display: [displayMin, display], sectionY: [...c.sectionY] },
      fluidCss: a.platform === 'web' || a.platform === 'desktop',
      lineHeight: { reading: c.lhReading, display: 1.15 },
      layout: { container: c.container, measure: c.measure, aside: c.aside },
      ctlXl: groups.ctl.lg + 8,
    }
    const why = `类型=${KIND_LABEL[a.kind]}、密度=${d.label}`
    for (const k of Object.keys(content.fontSize)) sources[`content.fontSize.${k}`] = `${why}的内容字阶${k === 'body' && body > c.body ? `；正文不低于${plat.bodyMin >= groups.fontSize.md ? '触屏平台的下限' : '界面正文'}，抬到 ${body}` : ''}`
    sources['content.sectionY'] = `${why}的区块留白`
    for (const k of Object.keys(content.layout)) sources[`content.layout.${k}`] = `${why}的版式宽度`
    sources['content.ctlXl'] = `比最高一档控件（${groups.ctl.lg}px）再高 8px，给首屏的主按钮`
  }

  // 颜色
  const ac = hexToOklch(a.accent)
  const accentC = clamp(ac.C, 0.04, 0.2)
  const neutralC = a.neutral === 'follow' ? 0.012 : 0
  const R = {
    neutral: ramp(ac.h, neutralC, NEUTRAL_L, NEUTRAL_L.map(() => 1)),
    accent: ramp(ac.h, accentC, ACCENT_L, ACCENT_C),
  }
  for (const [k, h] of Object.entries(SEMANTIC_HUE)) R[k] = ramp(h, 0.14, ACCENT_L, ACCENT_C)
  // 用户选的主色原样放进离它亮度最近的那一档，保证品牌色本身出现在色阶里
  const exactIdx = ACCENT_L.reduce((best, l, i) => (Math.abs(l - ac.L) < Math.abs(ACCENT_L[best] - ac.L) ? i : best), 0)
  const exactStep = STEPS[exactIdx]
  R.accent[exactStep] = a.accent.toLowerCase()
  const notes = []
  const WHITE = '#ffffff'
  const BLACK = '#000000'

  const themes = {}
  const colorChecks = []
  const buildTheme = (mode) => {
    const n = R.neutral
    const t = {}
    if (mode === 'light') {
      Object.assign(t, { bg: n[50], surface1: WHITE, surface2: n[100], surface3: n[200], border: n[200], borderStrong: n[300],
        text1: n[900], text2: n[700], text3: n[600] })
    } else {
      Object.assign(t, { bg: n[950], surface1: n[900], surface2: n[800], surface3: n[700], border: n[800], borderStrong: n[700],
        text1: n[50], text2: n[300], text3: n[400] })
    }
    const surf = t.surface1
    const darkText = n[950]
    const labelContrast = (hex) => Math.max(contrast(WHITE, hex), contrast(darkText, hex))
    // 按钮填充：你的主色优先；文字用白色（惯例）或深色，对比度都要 ≥ 4.5。
    // 暗色下填充还要与卡片拉开 ≥ 3（亮色填充在深底上才看得见）；亮色下填充靠文字标识，不要求与白卡片拉开（亮黄按钮是常见做法）。
    // 选法：① 主色本身白字够用 → 用它；② 白字差一点：把填充加深（最多 2 档）换白字，保持「白字按钮」的惯例；
    //       ③ 离得远（比如亮黄）：保留主色，文字改深色；④ 都不行再取对比度最高的。
    const fillOrder = [exactStep, ...(mode === 'light' ? [500, 600, 700, 800, 900] : [400, 300, 500, 600]).filter((x) => x !== exactStep)]
    const whiteOk = (st) => contrast(WHITE, R.accent[st]) >= 4.5
    const valid = (st) => labelContrast(R.accent[st]) >= 4.5 && (mode === 'light' || contrast(R.accent[st], surf) >= 3)
    const exactIdx = STEPS.indexOf(exactStep)
    let fillPick = null
    if (valid(exactStep) && whiteOk(exactStep)) fillPick = { step: exactStep, ok: true }
    if (!fillPick) {
      const darker = STEPS.slice(exactIdx + 1, exactIdx + 3).find((st) => whiteOk(st) && valid(st))
      if (darker !== undefined) fillPick = { step: darker, ok: true }
    }
    if (!fillPick && valid(exactStep)) fillPick = { step: exactStep, ok: true }
    if (!fillPick) {
      const st = fillOrder.find(valid)
      fillPick = st !== undefined ? { step: st, ok: true } : { step: fillOrder.reduce((b, x) => (labelContrast(R.accent[x]) > labelContrast(R.accent[b]) ? x : b), exactStep), ok: false }
    }
    t.accentFill = R.accent[fillPick.step]
    t.accentFillStep = fillPick.step
    // 文字颜色：白色够用就用白色（惯例），白色不够再用深色
    t.onAccent = contrast(WHITE, t.accentFill) >= 4.5 ? WHITE : contrast(darkText, t.accentFill) >= 4.5 ? darkText : (contrast(WHITE, t.accentFill) >= contrast(darkText, t.accentFill) ? WHITE : darkText)
    const modeName = mode === 'light' ? '亮色' : '暗色'
    const labelWord = t.onAccent === WHITE ? '白字' : '深色字'
    notes.push(fillPick.step === exactStep
      ? `${modeName}：你选的主色 ${a.accent} 原样用作强调填充（第 ${exactStep} 档），按钮上的文字用${labelWord}。`
      : `${modeName}：你选的主色落在第 ${exactStep} 档，但为了按钮文字${mode === 'dark' ? '与卡片' : ''}的对比度，强调填充改用第 ${fillPick.step} 档（${t.accentFill}），比你选的${fillPick.step > exactStep ? '更深' : '更亮'}，按钮上的文字用${labelWord}。`)
    const hoverStep = STEPS[Math.min(STEPS.indexOf(fillPick.step) + (mode === 'light' ? 1 : -1), STEPS.length - 1)]
    t.accentHover = R.accent[hoverStep]
    const txt = pickStep(R.accent, mode === 'light' ? [500, 600, 700, 800, 900] : [300, 400, 200], surf, 4.5)
    t.accentText = R.accent[txt.step]
    t.accentSoft = mode === 'light' ? R.accent[100] : R.accent[950]
    for (const k of Object.keys(SEMANTIC_HUE)) {
      const p = pickStep(R[k], mode === 'light' ? [500, 600, 700, 800, 900] : [300, 400, 200], surf, 4.5)
      t[k] = R[k][p.step]
      t[`${k}Soft`] = mode === 'light' ? R[k][100] : R[k][950]
      t[`${k}Step`] = p.step
    }
    // 没有文字的强调元素（开关、进度条、复选框、焦点环）靠颜色本身被看见：要与卡片和背景都拉开 ≥ 3
    const uiOrder = [fillPick.step, ...(mode === 'light' ? [500, 600, 700, 800, 900] : [400, 300, 500, 600]).filter((x) => x !== fillPick.step)]
    const uiContrast = (hex) => Math.min(contrast(hex, t.surface1), contrast(hex, t.bg))
    let uiStep = uiOrder.find((st) => uiContrast(R.accent[st]) >= 3)
    if (uiStep === undefined) uiStep = uiOrder.reduce((b, st) => (uiContrast(R.accent[st]) > uiContrast(R.accent[b]) ? st : b), uiOrder[0])
    t.accentUi = R.accent[uiStep]
    if (uiStep !== fillPick.step) notes.push(`${modeName}：按钮填充保留了你的主色；开关、进度条、焦点环这类没有文字的强调元素改用第 ${uiStep} 档（${t.accentUi}），因为主色与卡片的对比度不到 3:1，单靠颜色看不清。`)
    t.focusRing = t.accentUi
    const pairs = [
      ['正文 text-1 / 背景', t.text1, t.bg, 7],
      ['次要 text-2 / 背景', t.text2, t.bg, 4.5],
      ['说明 text-3 / 背景', t.text3, t.bg, 4.5],
      ['正文 text-1 / 卡片', t.text1, t.surface1, 7],
      ['说明 text-3 / 卡片', t.text3, t.surface1, 4.5],
      ['按钮文字 / 强调填充', t.onAccent, t.accentFill, 4.5],
      ['强调文字色 / 卡片', t.accentText, t.surface1, 4.5],
      ['强调界面元素色（开关、进度条）/ 卡片', t.accentUi, t.surface1, 3],
      ['焦点环 / 背景（界面元素）', t.focusRing, t.bg, 3],
      ['成功 / 卡片', t.success, t.surface1, 4.5],
      ['警告 / 卡片', t.warning, t.surface1, 4.5],
      ['危险 / 卡片', t.danger, t.surface1, 4.5],
      ['信息 / 卡片', t.info, t.surface1, 4.5],
    ]
    for (const [label, fg, bg, min] of pairs) {
      const ratio = contrast(fg, bg)
      colorChecks.push({ mode, label, fg, bg, min, ratio, ok: ratio >= min })
    }
    return t
  }
  const modes = a.theme === 'both' ? ['light', 'dark'] : [a.theme]
  for (const m of modes) themes[m] = buildTheme(m)

  // 阴影
  const shadowOffsets = [[1, 2], [4, 12], [12, 32]]
  const shadow = { light: {}, dark: {} }
  ;['sm', 'md', 'lg'].forEach((k, i) => {
    shadow.light[k] = { offsetY: shadowOffsets[i][0], blur: shadowOffsets[i][1], alpha: sh.shadowA[i] }
    shadow.dark[k] = { offsetY: shadowOffsets[i][0], blur: shadowOffsets[i][1], alpha: Math.min(0.6, sh.shadowA[i] * 3.5) }
  })

  const lineHeight = { body: d.lineBody, heading: 1.25 }
  const weights = { regular: 400, medium: 500, semibold: 600 }
  const breakpoints = a.platform === 'web' || a.platform === 'desktop' ? { sm: 640, md: 1024, lg: 1440 } : null
  const opacity = { disabled: 0.4, muted: 0.6, hover: 0.06, active: 0.1 }
  const focus = { width: 2, offset: 2 }
  const ease = { out: [0.2, 0.8, 0.2, 1], inOut: [0.4, 0, 0.2, 1], ...(sh.spring ? { spring: [0.34, 1.56, 0.64, 1] } : {}) }

  const result = { anchors: a, density: d, shape: sh, touchMin, base, floor, sizes: groups.fontSize, ctl: groups.ctl, radius: groups.radius,
    gap: groups.gap, margin: groups.margin, dur: groups.dur, ramps: R, notes, exactStep, themes, shadow, lineHeight, weights, breakpoints,
    opacity, focus, ease, z: Z, space: SPACE_SCALE, sources, exceptions, colorChecks, content, version: VERSION }
  result.checks = validate(result)
  result.tokens = buildTokens(result)
  if (a.components !== undefined) {
    if (!opts.components) throw new Error('锚点里有 components，但这个版本没有组件样式模块（缺 components.mjs）')
    result.components = opts.components.applyPresets(result)
    if (result.components) mergeComponents(result)
  }
  result.checks.push(...aliasChecks(result.tokens))
  return result
}

/** 把组件样式并入令牌与校验：被套用的组件整个替换通用的组件层写法；新增的主题颜色令牌（-up / -down / on-<色系>）补进各主题 */
function mergeComponents(r) {
  const c = r.components
  // 卡片原有的 gap（卡片之间的间距）是布局值、不来自库：套用卡片预设后仍保留
  const keepGap = r.tokens.component.card?.gap
  Object.assign(r.tokens.component, c.componentTokens)
  if (keepGap && c.componentTokens.card) r.tokens.component.card.gap = keepGap
  for (const [mode, toks] of Object.entries(c.themeTokens)) Object.assign(r.tokens.semantic.theme[mode].color, toks)
  r.checks.push(...c.checks)
}

// ───────────────────────── 校验 ─────────────────────────
function validate(r) {
  const out = []
  const add = (id, label, ok, detail = '') => out.push({ id, label, ok, detail })
  const sizes = SIZE_NAMES.map((n) => r.sizes[n])
  add('font-int', '字号都是整数 px', sizes.every(Number.isInteger), sizes.join(' / '))
  add('font-mono', '字阶严格递增、相邻档不重合', sizes.every((v, i) => i === 0 || v > sizes[i - 1]), sizes.join(' / '))
  add('font-base', '基础字号落在字阶中档', r.sizes.md === r.base || r.exceptions.some((e) => e.key === 'fontSize.md'), `md=${r.sizes.md}，基础=${r.base}`)
  add('font-floor', `最小字号 ≥ ${r.floor}px`, sizes[0] >= r.floor || r.exceptions.some((e) => e.key.startsWith('fontSize.')), `${sizes[0]}px`)
  if (PLATFORM[r.anchors.platform].bodyMin) add('font-body-min', `触屏平台正文 ≥ ${PLATFORM[r.anchors.platform].bodyMin}`, r.sizes.md >= PLATFORM[r.anchors.platform].bodyMin, `md=${r.sizes.md}`)
  const ctl = ['sm', 'md', 'lg'].map((k) => r.ctl[k])
  add('ctl-even', '控件高度都是偶数 px', ctl.every((v) => v % 2 === 0), ctl.join(' / '))
  add('ctl-mono', '控件高度三档递增', ctl[0] < ctl[1] && ctl[1] < ctl[2], ctl.join(' / '))
  if (r.touchMin) add('ctl-touch', `触屏平台中档控件 ≥ ${r.touchMin}`, r.ctl.md >= r.touchMin, `md=${r.ctl.md}`)
  const rad = RADIUS_NAMES.map((n) => r.radius[n])
  add('radius-even', '圆角都是偶数 px', rad.every((v) => v % 2 === 0), rad.join(' / '))
  add('radius-mono', '圆角各档严格递增', rad.every((v, i) => i === 0 || v > rad[i - 1]), rad.join(' / '))
  const gaps = Object.entries({ ...r.gap, ...r.margin })
  add('gap-scale', '版式间距都在间距阶梯里', gaps.every(([k, v]) => SPACE_SCALE.includes(v) || r.exceptions.some((e) => e.key.endsWith('.' + k))), gaps.map(([k, v]) => `${k}=${v}`).join(' '))
  add('gap-order', '组内 < 同组条目 < 区块之间', r.gap.group < r.gap.item && r.gap.item < r.gap.section, `${r.gap.group} < ${r.gap.item} < ${r.gap.section}`)
  add('gap-card', '卡片间距 ≤ 区块间距', r.gap.cardGap <= r.gap.section, `${r.gap.cardGap} ≤ ${r.gap.section}`)
  add('margin-order', '页边距由窄到宽递增', r.margin.narrow <= r.margin.dialog && r.margin.dialog <= r.margin.full, `${r.margin.narrow} ≤ ${r.margin.dialog} ≤ ${r.margin.full}`)
  const zs = Object.values(r.z)
  add('z-order', 'z-index 7 层递增、间隔 10', zs.length === 7 && zs.every((v, i) => i === 0 || v - zs[i - 1] === 10), zs.join(' / '))
  const durs = ['fast', 'base', 'slow', 'slower'].map((k) => r.dur[k])
  add('dur-mono', '动效时长 4 档递增', durs.every((v, i) => i === 0 || v > durs[i - 1]), durs.join(' / '))
  for (const c of r.colorChecks) add(`contrast-${c.mode}`, `[${c.mode === 'light' ? '亮' : '暗'}] ${c.label} ≥ ${c.min}:1`, c.ok, `${c.ratio.toFixed(2)}:1`)
  if (r.content) {
    const c = r.content
    const fs = ['body', 'lead', 'subheading', 'heading', 'title', 'display'].map((k) => c.fontSize[k])
    add('content-mono', '内容字阶严格递增（正文 < 导语 < 三级标题 < 二级标题 < 标题 < 展示标题）', fs.every((v, i) => Number.isInteger(v) && (i === 0 || v > fs[i - 1])), fs.join(' / '))
    add('content-body', '内容页面的正文不小于界面正文', c.fontSize.body >= r.sizes.md, `${c.fontSize.body} ≥ ${r.sizes.md}`)
    const fl = c.fluid
    add('content-fluid', '随屏宽缩放的三项下限小于上限，缩到最小时标题仍大于二级标题、展示标题仍大于标题',
      Object.values(fl).every(([lo, hi]) => lo < hi) && fl.title[0] > c.fontSize.heading && fl.display[0] > fl.title[0],
      `标题 ${fl.title.join('–')} · 展示标题 ${fl.display.join('–')} · 区块留白 ${fl.sectionY.join('–')}`)
    const perLine = c.layout.measure / c.fontSize.body
    add('content-measure', '正文列宽合每行 38–48 个汉字', perLine >= 38 && perLine <= 48, `${c.layout.measure} ÷ ${c.fontSize.body} ≈ ${perLine.toFixed(1)}`)
    add('content-layout', '侧栏 + 正文列放得进容器；留白与宽度都是偶数 px', c.layout.aside + c.layout.measure <= c.layout.container && [...Object.values(c.layout), ...fl.sectionY].every((v) => v % 2 === 0),
      `${c.layout.aside} + ${c.layout.measure} ≤ ${c.layout.container}`)
    add('content-ctl', '首屏主按钮比最高一档控件再高、偶数 px', c.ctlXl > r.ctl.lg && c.ctlXl % 2 === 0, `${c.ctlXl} > ${r.ctl.lg}`)
  }
  return out
}

function aliasChecks(tokens) {
  const out = []
  const bad = []
  const walk = (node, p) => {
    if (node && typeof node === 'object') {
      if ('$value' in node) {
        const vals = [node.$value]
        for (const v of vals) if (typeof v === 'string' && /^\{.+\}$/.test(v)) {
          try { resolve(tokens, v) } catch (e) { bad.push(`${p.join('.')} → ${v}（${e.message}）`) }
        }
        return
      }
      for (const [k, v] of Object.entries(node)) if (!k.startsWith('$')) walk(v, [...p, k])
    }
  }
  walk(tokens, [])
  out.push({ id: 'alias', label: 'tokens.json 里的别名都能解析、无循环', ok: bad.length === 0, detail: bad.slice(0, 3).join('；') })
  return out
}

export function resolve(tokens, ref, seen = new Set()) {
  const m = /^\{(.+)\}$/.exec(ref)
  if (!m) return ref
  if (seen.has(ref)) throw new Error('别名循环')
  seen.add(ref)
  let node = tokens
  for (const part of m[1].split('.')) {
    if (!node || typeof node !== 'object' || !(part in node)) throw new Error(`找不到 ${m[1]}`)
    node = node[part]
  }
  if (!node || !('$value' in node)) throw new Error(`${m[1]} 不是令牌`)
  return typeof node.$value === 'string' && /^\{.+\}$/.test(node.$value) ? resolve(tokens, node.$value, seen) : node.$value
}

// ───────────────────────── DTCG tokens.json ─────────────────────────
const px = (n) => ({ $type: 'dimension', $value: `${n}px` })
const ms = (n) => ({ $type: 'duration', $value: `${n}ms` })

function buildTokens(r) {
  const P = { color: {}, space: {}, fontSize: {}, radius: {}, duration: {}, z: {} }
  P.color.white = { $type: 'color', $value: '#ffffff' }
  for (const [name, rp] of Object.entries(r.ramps)) {
    P.color[name] = {}
    for (const s of STEPS) P.color[name][s] = { $type: 'color', $value: rp[s] }
  }
  for (const s of SPACE_SCALE) P.space[s] = px(s)
  const sizeVals = new Set(Object.values(r.sizes)); for (const v of sizeVals) P.fontSize[v] = px(v)
  const radVals = new Set(Object.values(r.radius)); for (const v of radVals) P.radius[v] = px(v)
  for (const v of new Set(Object.values(r.dur))) P.duration[v] = ms(v)
  for (const [k, v] of Object.entries(r.z)) P.z[k] = { $type: 'number', $value: v }
  const ref = (path) => `{primitive.${path}}`
  const spaceRef = (v) => (SPACE_SCALE.includes(v) ? ref(`space.${v}`) : null)
  const semantic = { fontSize: {}, lineHeight: {}, fontWeight: {}, radius: {}, space: {}, ctl: {}, duration: {}, ease: {}, opacity: {}, focus: {}, z: {} }
  for (const n of SIZE_NAMES) {
    if (!P.fontSize[r.sizes[n]]) P.fontSize[r.sizes[n]] = px(r.sizes[n])
    semantic.fontSize[n] = { $type: 'dimension', $value: ref(`fontSize.${r.sizes[n]}`) }
  }
  semantic.lineHeight.body = { $type: 'number', $value: r.lineHeight.body }
  semantic.lineHeight.heading = { $type: 'number', $value: r.lineHeight.heading }
  for (const [k, v] of Object.entries(r.weights)) semantic.fontWeight[k] = { $type: 'fontWeight', $value: v }
  for (const n of RADIUS_NAMES) {
    if (!P.radius[r.radius[n]]) P.radius[r.radius[n]] = px(r.radius[n])
    semantic.radius[n] = { $type: 'dimension', $value: ref(`radius.${r.radius[n]}`) }
  }
  semantic.radius.pill = { $type: 'dimension', $value: '9999px' }
  for (const [k, v] of Object.entries({ ...r.gap, ...Object.fromEntries(Object.entries(r.margin).map(([m, x]) => [`margin-${m}`, x])) })) {
    const sr = spaceRef(v)
    if (!sr && !P.space[v]) P.space[v] = px(v)
    semantic.space[k] = { $type: 'dimension', $value: sr || ref(`space.${v}`) }
  }
  for (const k of ['sm', 'md', 'lg']) semantic.ctl[k] = px(r.ctl[k])
  if (r.touchMin) semantic.ctl.touchMin = px(r.touchMin)
  for (const [k, v] of Object.entries(r.dur)) {
    if (!P.duration[v]) P.duration[v] = ms(v)
    semantic.duration[k] = { $type: 'duration', $value: `{primitive.duration.${v}}` }
  }
  for (const [k, v] of Object.entries(r.ease)) semantic.ease[k] = { $type: 'cubicBezier', $value: v }
  for (const [k, v] of Object.entries(r.opacity)) semantic.opacity[k] = { $type: 'number', $value: v }
  semantic.focus.width = px(r.focus.width)
  semantic.focus.offset = px(r.focus.offset)
  for (const k of Object.keys(r.z)) semantic.z[k] = { $type: 'number', $value: `{primitive.z.${k}}` }
  // 内容页面的版式：类型不是 app 才有这一组（没有时 tokens.json 与以前逐字节相同）。随屏宽缩放的三项记成上限加一个 *Min
  if (r.content) {
    const c = r.content
    semantic.content = {
      fontSize: { ...Object.fromEntries(Object.entries(c.fontSize).map(([k, v]) => [k, px(v)])), titleMin: px(c.fluid.title[0]), displayMin: px(c.fluid.display[0]) },
      lineHeight: { reading: { $type: 'number', $value: c.lineHeight.reading }, display: { $type: 'number', $value: c.lineHeight.display } },
      layout: { ...Object.fromEntries(Object.entries(c.layout).map(([k, v]) => [k, px(v)])), sectionY: px(c.fluid.sectionY[1]), sectionYMin: px(c.fluid.sectionY[0]) },
      ctl: { xl: px(c.ctlXl) },
    }
  }

  const theme = {}
  for (const [mode, t] of Object.entries(r.themes)) {
    const pick = (name, hex, aliasPath) => ({ $type: 'color', $value: aliasPath || hex })
    const c = {}
    const nref = (step) => ref(`color.neutral.${step}`)
    const findStep = (rampName, hex) => STEPS.find((s) => r.ramps[rampName][s] === hex)
    const alias = (rampName, hex) => {
      if (hex === '#ffffff') return ref('color.white')
      const s = findStep(rampName, hex)
      return s ? ref(`color.${rampName}.${s}`) : hex
    }
    c.bg = pick('bg', t.bg, alias('neutral', t.bg))
    c['surface-1'] = pick('s1', t.surface1, alias('neutral', t.surface1))
    c['surface-2'] = pick('s2', t.surface2, alias('neutral', t.surface2))
    c['surface-3'] = pick('s3', t.surface3, alias('neutral', t.surface3))
    c.border = pick('b', t.border, alias('neutral', t.border))
    c['border-strong'] = pick('bs', t.borderStrong, alias('neutral', t.borderStrong))
    c['text-1'] = pick('t1', t.text1, alias('neutral', t.text1))
    c['text-2'] = pick('t2', t.text2, alias('neutral', t.text2))
    c['text-3'] = pick('t3', t.text3, alias('neutral', t.text3))
    c.accent = pick('a', t.accentFill, alias('accent', t.accentFill))
    c['accent-hover'] = pick('ah', t.accentHover, alias('accent', t.accentHover))
    c['accent-ui'] = pick('au', t.accentUi, alias('accent', t.accentUi))
    c['accent-text'] = pick('at', t.accentText, alias('accent', t.accentText))
    c['accent-soft'] = pick('as', t.accentSoft, alias('accent', t.accentSoft))
    c['on-accent'] = pick('oa', t.onAccent, t.onAccent === '#ffffff' ? ref('color.white') : alias('neutral', t.onAccent))
    for (const k of Object.keys(SEMANTIC_HUE)) {
      c[k] = pick(k, t[k], alias(k, t[k]))
      c[`${k}-soft`] = pick(k, t[`${k}Soft`], alias(k, t[`${k}Soft`]))
    }
    c['focus-ring'] = pick('f', t.focusRing, alias('accent', t.focusRing))
    theme[mode] = { color: c, shadow: {} }
    for (const k of ['sm', 'md', 'lg']) {
      const s = r.shadow[mode][k]
      theme[mode].shadow[k] = { $type: 'shadow', $value: { color: withAlpha('#000000', s.alpha), offsetX: '0px', offsetY: `${s.offsetY}px`, blur: `${s.blur}px`, spread: '0px' } }
    }
  }

  const component = {}
  if (r.anchors.tier !== 'light') {
    const padX = { sm: 8, md: 12, lg: 16 }
    for (const k of Object.keys(padX)) if (!P.space[padX[k]]) P.space[padX[k]] = px(padX[k])
    component.button = {
      height: { sm: { $type: 'dimension', $value: '{semantic.ctl.sm}' }, md: { $type: 'dimension', $value: '{semantic.ctl.md}' }, lg: { $type: 'dimension', $value: '{semantic.ctl.lg}' } },
      radius: { $type: 'dimension', $value: '{semantic.radius.sm}' },
      paddingX: { sm: { $type: 'dimension', $value: '{primitive.space.8}' }, md: { $type: 'dimension', $value: '{primitive.space.12}' }, lg: { $type: 'dimension', $value: '{primitive.space.16}' } },
      fontSize: { $type: 'dimension', $value: '{semantic.fontSize.md}' },
      fontWeight: { $type: 'fontWeight', $value: '{semantic.fontWeight.medium}' },
    }
    component.input = { height: { $type: 'dimension', $value: '{semantic.ctl.md}' }, radius: { $type: 'dimension', $value: '{semantic.radius.sm}' }, fontSize: { $type: 'dimension', $value: '{semantic.fontSize.md}' } }
    component.card = { radius: { $type: 'dimension', $value: '{semantic.radius.lg}' }, padding: { $type: 'dimension', $value: '{semantic.space.cardPad}' }, gap: { $type: 'dimension', $value: '{semantic.space.cardGap}' } }
    component.popover = { radius: { $type: 'dimension', $value: '{semantic.radius.md}' } }
    component.dialog = { radius: { $type: 'dimension', $value: '{semantic.radius.xl}' } }
    component.chip = { radius: { $type: 'dimension', $value: '{semantic.radius.pill}' }, height: { $type: 'dimension', $value: '{semantic.ctl.sm}' }, fontSize: { $type: 'dimension', $value: '{semantic.fontSize.sm}' } }
  }
  const tokens = { $description: `由 design-system-first/derive.mjs 推导（版本 ${VERSION}）。三层：primitive → semantic → component；颜色按主题分在 semantic.theme.*。`,
    primitive: P, semantic: { ...semantic, theme }, component }
  return tokens
}

// ───────────────────────── tokens.css ─────────────────────────
const f = (n) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(3))))

function commonVars(r) {
  const v = {}
  for (const n of SIZE_NAMES) v[`--fs-${n}`] = `${r.sizes[n]}px`
  v['--lh-body'] = f(r.lineHeight.body); v['--lh-heading'] = f(r.lineHeight.heading)
  for (const [k, x] of Object.entries(r.weights)) v[`--fw-${k}`] = String(x)
  for (const n of RADIUS_NAMES) v[`--radius-${n}`] = `${r.radius[n]}px`
  v['--radius-pill'] = '9999px'
  for (const s of SPACE_SCALE) v[`--space-${s}`] = `${s}px`
  for (const [k, x] of Object.entries(r.gap)) v[`--gap-${k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}`] = `${x}px`
  for (const [k, x] of Object.entries(r.margin)) v[`--margin-${k}`] = `${x}px`
  for (const k of ['sm', 'md', 'lg']) v[`--ctl-h-${k}`] = `${r.ctl[k]}px`
  if (r.touchMin) v['--touch-min'] = `${r.touchMin}px`
  for (const [k, x] of Object.entries(r.dur)) v[`--dur-${k}`] = `${x}ms`
  for (const [k, x] of Object.entries(r.ease)) v[`--ease-${k}`] = `cubic-bezier(${x.join(', ')})`
  for (const [k, x] of Object.entries(r.opacity)) v[`--opacity-${k}`] = f(x)
  v['--focus-width'] = `${r.focus.width}px`; v['--focus-offset'] = `${r.focus.offset}px`
  for (const [k, x] of Object.entries(r.z)) v[`--z-${k}`] = String(x)
  if (r.breakpoints) for (const [k, x] of Object.entries(r.breakpoints)) v[`--bp-${k}`] = `${x}px`
  v['--font-sans'] = r.anchors.fonts.sans; v['--font-mono'] = r.anchors.fonts.mono
  if (r.content) {
    const c = r.content
    // 网页 / 桌面：下限到上限之间随视口宽度走；原生平台只给上限
    const fluid = (k) => (c.fluidCss ? `clamp(${c.fluid[k][0]}px, ${FLUID_VW[k]}vw, ${c.fluid[k][1]}px)` : `${c.fluid[k][1]}px`)
    for (const k of ['body', 'lead', 'subheading', 'heading']) v[`--fs-${k}`] = `${c.fontSize[k]}px`
    v['--fs-title'] = fluid('title'); v['--fs-display'] = fluid('display')
    v['--lh-reading'] = f(c.lineHeight.reading); v['--lh-display'] = f(c.lineHeight.display)
    v['--section-y'] = fluid('sectionY')
    v['--container'] = `${c.layout.container}px`; v['--measure'] = `${c.layout.measure}px`; v['--aside-w'] = `${c.layout.aside}px`
    v['--ctl-h-xl'] = `${c.ctlXl}px`
  }
  return v
}

function themeVars(r, mode) {
  const t = r.themes[mode]
  const v = {
    '--color-bg': t.bg, '--color-surface-1': t.surface1, '--color-surface-2': t.surface2, '--color-surface-3': t.surface3,
    '--color-border': t.border, '--color-border-strong': t.borderStrong,
    '--color-text-1': t.text1, '--color-text-2': t.text2, '--color-text-3': t.text3,
    '--color-accent': t.accentFill, '--color-accent-hover': t.accentHover, '--color-accent-ui': t.accentUi, '--color-accent-text': t.accentText,
    '--color-accent-soft': t.accentSoft, '--color-on-accent': t.onAccent, '--color-focus-ring': t.focusRing,
  }
  for (const k of Object.keys(SEMANTIC_HUE)) { v[`--color-${k}`] = t[k]; v[`--color-${k}-soft`] = t[`${k}Soft`] }
  for (const k of ['sm', 'md', 'lg']) {
    const s = r.shadow[mode][k]
    v[`--shadow-${k}`] = `0 ${s.offsetY}px ${s.blur}px ${withAlpha('#000000', s.alpha)}`
  }
  return v
}
const block = (sel, vars, indent = '') => `${indent}${sel} {\n${Object.entries(vars).map(([k, x]) => `${indent}  ${k}: ${x};`).join('\n')}\n${indent}}`

/**
 * 用法守则：写在 tokens.css 开头，也进 DESIGN-SYSTEM.md。
 * 为什么放在令牌文件里：真实模型评测（2026-11-29，6 次）里 DESIGN-SYSTEM.md 一次都没被打开，模型只读 tokens.css；
 * 写在文档里的用法到不了它。只写评测里看到模型没做到的几条（状态、控件高度、图标、令牌里没有的尺寸），不写成设计教程。
 * 每条是一个字符串数组（一条里的多行）；语言跟锚点的 lang 走。
 */
export function usageRules(r) {
  const en = r.anchors.lang === 'en'
  // 悬停 / 按下的叠层：亮色界面叠深色、暗色界面叠浅色；只有一套主题时直接说那一种
  const modes = Object.keys(r.themes)
  const overlayEn = modes.length > 1 ? 'an overlay (dark on the light theme, light on the dark theme)' : modes[0] === 'dark' ? 'a light overlay' : 'a dark overlay'
  const overlayZh = modes.length > 1 ? '遮罩（亮色界面叠深色，暗色界面叠浅色）' : modes[0] === 'dark' ? '浅色' : '深色'
  // 窄屏那一条：只有网页 / 桌面有断点才写。为什么要有：导航有了矢量图标以后，模型在窄屏常把侧栏收成「只留图标的窄条」，
  // 2026-11-30 的复测里后台三次有两次因此横向溢出——一次是几栏的固定宽度加起来超过屏宽，一次是装内容的那一栏没写 min-width: 0 被撑开
  const narrow = !r.breakpoints ? [] : [en
    ? [`No horizontal scrolling on narrow screens: below ${r.breakpoints.sm}px collapse a multi-pane layout (sidebar, main, detail) into one column;`,
      'put wide content such as a table in its own horizontally scrollable container; give the content column of a grid or flex layout min-width: 0.']
    : [`窄屏不出现横向滚动：多栏布局（侧栏、主区、详情）在 ${r.breakpoints.sm}px 以下收成一列；`,
      '表格这类宽内容放进自己能横向滚动的容器；网格和弹性布局里装内容的那一栏写 min-width: 0。']]
  // 第一条跟项目类型走：内容页面先说清那组版式令牌各用在哪，再说还缺别的怎么办
  const kind = r.content?.kind
  const fluidNote = r.content?.fluidCss
  // 内容页面的两种用法都写上（一个项目里常常既有落地页又有文章页，两种类型拿到的本来就是同一组变量），本项目的类型排在前面
  const pageLines = en ? {
    landing: 'landing page: hero headline --fs-display (line-height --lh-display), section titles --fs-title, card titles --fs-subheading, intro --fs-lead, body --fs-body; the hero call-to-action is --ctl-h-xl tall',
    reading: 'articles and docs: body --fs-body with --lh-reading, article title --fs-title, second-level headings --fs-heading, third-level --fs-subheading, intro --fs-lead; a table of contents or sidebar is --aside-w wide',
  } : {
    landing: '落地页：首屏大标题 --fs-display（行高 --lh-display），区块标题 --fs-title，卡片标题 --fs-subheading，导语 --fs-lead，正文 --fs-body；首屏的主按钮高 --ctl-h-xl',
    reading: '文章与文档：正文 --fs-body 配 --lh-reading，文章标题 --fs-title，二级标题 --fs-heading，三级标题 --fs-subheading，导语 --fs-lead；目录或侧栏宽 --aside-w',
  }
  const other = kind === 'landing' ? 'reading' : 'landing'
  const first = !kind ? (en ? [
    'Use var(--…) for color, type size, spacing, radius, shadow and duration. For a size the tokens lack, register a named variable in :root',
    'at the top of your page stylesheet with a one-line reason. No scattered literals, and no calc(token * factor) written straight into a declaration.',
    'Building a landing page or an article page? Set "kind" to "landing" or "reading" in design-system/anchors.json and derive again first:',
    'you get a set of headline sizes, section spacing and content widths instead of inventing them.',
  ] : [
    '颜色、字号、间距、圆角、阴影、时长都用 var(--…)。令牌里没有的尺寸，在页面样式开头的 :root 里登记成具名变量并写一句原因；',
    '不要散写字面值，也不要把 calc(令牌 × 系数) 直接写进声明。',
    '要做落地页或文章页：先把 design-system/anchors.json 的 kind 改成 landing 或 reading 重新推导，',
    '会多出一组大标题字号、区块留白和内容宽度，不用自己现编。',
  ]) : (en ? [
    `Use var(--…) for color, type size, spacing, radius, shadow and duration. This project is a ${kind === 'landing' ? 'landing page' : 'reading page'}; content pages take their layout from this set:`,
    pageLines[kind],
    pageLines[other],
    `layout: pad each section vertically with --section-y, keep content within --container and running text within --measure${fluidNote ? ' (--fs-display, --fs-title and --section-y already scale with the viewport: write no media queries for them)' : ''}`,
    'anything else the tokens lack: register a named variable in :root at the top of your page stylesheet with a one-line reason; no scattered literals, no calc(token * factor) written straight into a declaration',
  ] : [
    `颜色、字号、间距、圆角、阴影、时长都用 var(--…)。这个项目是${KIND_LABEL[kind]}，内容页面的版式用下面这组：`,
    pageLines[kind],
    pageLines[other],
    `版式：每个区块上下留白 --section-y，内容不宽过 --container，成段的文字不宽过 --measure${fluidNote ? '（--fs-display、--fs-title、--section-y 已经随屏宽缩放，不用再为它们写媒体查询）' : ''}`,
    '还缺别的尺寸：在页面样式开头的 :root 里登记成具名变量并写一句原因；不要散写字面值，也不要把 calc(令牌 × 系数) 直接写进声明',
  ])
  const out = en ? [
    first,
    ['Give every clickable control all of its states:',
      `hover: --color-accent-hover on the primary button; elsewhere --color-surface-2 or ${overlayEn} at --opacity-hover`,
      'pressed: one step stronger than hover, or the same overlay at --opacity-active',
      'keyboard focus: outline: var(--focus-width) solid var(--color-focus-ring); outline-offset: var(--focus-offset)',
      'disabled: opacity: var(--opacity-disabled); drop the hover feedback and the pointer cursor',
      'loading: treat as disabled and show a spinner, keep the width; error: a --color-danger border with one line of reason below'],
    [`Take button and input heights from --ctl-h-sm / --ctl-h-md / --ctl-h-lg instead of sizing each control.${r.touchMin ? ' Keep every tap target at least --touch-min.' : ''}`],
    ['Use inline SVG for icons, not emoji (emoji render differently on every system).'],
    ['Transition only the properties that change; durations from --dur-*, easing from --ease-out. Reduced motion is handled at the end of this file.'],
    ...narrow,
  ] : [
    first,
    ['可点的控件把状态写全：',
      `悬停：主按钮用 --color-accent-hover，其余换 --color-surface-2 或叠一层 --opacity-hover 的${overlayZh}`,
      '按下：比悬停再重一档，或同样的叠层换成 --opacity-active',
      '键盘焦点：outline: var(--focus-width) solid var(--color-focus-ring); outline-offset: var(--focus-offset)',
      '禁用：opacity: var(--opacity-disabled)，去掉悬停反馈和手型指针',
      '加载中：按禁用处理并显示转圈，宽度不变；出错：--color-danger 的边框，下面跟一行原因'],
    [`按钮、输入框的高度用 --ctl-h-sm / --ctl-h-md / --ctl-h-lg，不要每个控件自己定。${r.touchMin ? '点击热区不小于 --touch-min。' : ''}`],
    ['图标用内联 SVG，不用表情符号（各系统上长得不一样）。'],
    ['过渡只列会变的属性，时长用 --dur-*，缓动用 --ease-out；减弱动态效果已在本文件末尾统一处理。'],
    ...narrow,
  ]
  return out
}

function cssHeader(r) {
  const en = r.anchors.lang === 'en'
  const first = en
    ? `Generated by design-system-first/derive.mjs (version ${VERSION}). Do not edit by hand; change the anchors and regenerate.`
    : `由 design-system-first/derive.mjs 生成（版本 ${VERSION}），不要手改；改锚点后重新生成。`
  const lines = usageRules(r).flatMap((rule, i) => rule.map((line, j) => (j === 0 ? `${i + 1}. ${line}` : `   ${line}`)))
  return ['/* ' + first, ' *', ` * ${en ? 'Before writing pages:' : '写页面前先看这几条：'}`, ...lines.map((l) => ` * ${l}`), ' */'].join('\n')
}

export function buildCss(r) {
  const parts = [cssHeader(r)]
  const modes = Object.keys(r.themes)
  const common = commonVars(r)
  // 轻档只省层级（z-index）：控件高度、焦点环、状态透明度从 2026-11-29 起各档都带——评测里轻档的页面按钮高度每次不一样、
  // 禁用态自己写了个 0.45，都是因为令牌文件里没有这几样可引用
  if (r.anchors.tier === 'light') for (const k of Object.keys(r.z).map((z) => `--z-${z}`)) delete common[k]
  const cv = r.components?.cssVars // 组件样式的变量（没有时下面的展开都是空对象，输出不变）
  const themed = (mode) => ({ ...themeVars(r, mode), ...(cv ? cv.theme[mode] : {}) })
  if (modes.length === 1) {
    parts.push(block(':root', { ...common, ...(cv ? cv.common : {}), ...themed(modes[0]) }))
  } else {
    parts.push(block(':root', { ...common, ...(cv ? cv.common : {}), ...themed('light') }))
    parts.push(block(':root[data-theme="dark"]', themed('dark')))
    parts.push('@media (prefers-color-scheme: dark) {\n' + block(':root:not([data-theme="light"])', themed('dark'), '  ') + '\n}')
  }
  parts.push(`@media (prefers-reduced-motion: reduce) {\n  :root {\n${Object.keys(r.dur).map((k) => `    --dur-${k}: 0.01ms;`).join('\n')}\n  }\n}`)
  return parts.join('\n\n') + '\n'
}

// ───────────────────────── DESIGN-SYSTEM.md ─────────────────────────
const TIER_LABEL = { light: '轻', standard: '标准', full: '完整' }
const PLAT_LABEL = { web: 'Web', desktop: '桌面应用', ios: 'iOS', android: 'Android' }

export function buildMarkdown(r) {
  const a = r.anchors
  const L = []
  const src = (k) => r.sources[k] || ''
  L.push(`# ${a.name} 设计系统`, '')
  L.push(`> 由 design-system-first 推导生成（版本 ${VERSION}）。令牌源文件 \`tokens.json\`（DTCG 三层），\`tokens.css\` 由它生成，不要手改。`, '')
  L.push('## 锚点与档位', '', '| 锚点 | 取值 |', '| --- | --- |',
    `| 平台 | ${PLAT_LABEL[a.platform]} |`, `| 档位 | ${TIER_LABEL[a.tier]} |`, `| 主题 | ${a.theme === 'both' ? '亮暗两套' : a.theme === 'dark' ? '仅暗色' : '仅亮色'} |`,
    `| 密度 | ${r.density.label} |`, `| 形状与动效 | ${r.shape.label} |`, `| 主色 | \`${a.accent}\` |`,
    // 类型是 app（默认）时不出这一行：不带类型的锚点，文档与以前逐字节相同
    ...(r.content ? [`| 类型 | ${KIND_LABEL[a.kind]} |`] : []), '')
  L.push('### 主色说明', '', ...r.notes.map((x) => `- ${x}`), '')
  if (a.assumptions.length) { L.push('### 声明的假设（没问过用户、按默认定的）', '', ...a.assumptions.map((x) => `- ${x}`), '') }
  L.push('## 字阶', '', '| 令牌 | 值 | 用途 | 出处 |', '| --- | --- | --- | --- |')
  const roles = { '2xs': '角标、极小说明', xs: '说明小字、表头', sm: '次要正文、标签', md: '正文、按钮、输入框', lg: '小标题、强调正文', xl: '标题', '2xl': '页面大标题' }
  for (const n of SIZE_NAMES) L.push(`| \`--fs-${n}\` | ${r.sizes[n]}px | ${roles[n]} | ${src(`fontSize.${n}`)} |`)
  L.push('', `字重：400 / 500 / 600；行高：正文 ${r.lineHeight.body}，标题 ${r.lineHeight.heading}。`, '')
  L.push('## 间距', '', `阶梯（2px 栅格、只许偶数）：${SPACE_SCALE.join(' / ')}。`, '')
  L.push('## 圆角', '', '| 令牌 | 值 | 出处 |', '| --- | --- | --- |', ...RADIUS_NAMES.map((n) => `| \`--radius-${n}\` | ${r.radius[n]}px | ${src(`radius.${n}`)} |`), '| `--radius-pill` | 9999px | 胶囊 |', '')
  L.push('嵌套规则：内层圆角 = 外层圆角 − 内边距，下限 4px。', '')
  L.push('## 颜色', '', `主色 \`${a.accent}\`（OKLCH 色相 ${hexToOklch(a.accent).h.toFixed(0)}°），生成 11 档（50–950）；中性色${a.neutral === 'follow' ? '带主色色相' : '为纯灰'}；成功 / 警告 / 危险 / 信息色相固定、亮度与主色阶梯对齐。语义一旦分配不换。`, '')
  for (const [mode, t] of Object.entries(r.themes)) {
    L.push(`### ${mode === 'light' ? '亮色' : '暗色'}`, '', '| 令牌 | 值 |', '| --- | --- |',
      ...[['bg', t.bg], ['surface-1', t.surface1], ['surface-2', t.surface2], ['surface-3', t.surface3], ['border', t.border], ['text-1', t.text1], ['text-2', t.text2], ['text-3', t.text3],
        ['accent', t.accentFill], ['accent-ui', t.accentUi], ['accent-text', t.accentText], ['on-accent', t.onAccent], ['success', t.success], ['warning', t.warning], ['danger', t.danger], ['info', t.info]]
        .map(([k, v]) => `| \`--color-${k}\` | \`${v}\` |`), '')
  }
  L.push('## 阴影与层级', '', '亮色靠投影分层；暗色主要靠表面明度分层，投影只辅助。', '', '| 令牌 | 亮色 | 暗色 |', '| --- | --- | --- |',
    ...['sm', 'md', 'lg'].map((k) => `| \`--shadow-${k}\` | 0 ${r.shadow.light[k].offsetY}px ${r.shadow.light[k].blur}px α${r.shadow.light[k].alpha} | 0 ${r.shadow.dark[k].offsetY}px ${r.shadow.dark[k].blur}px α${f(r.shadow.dark[k].alpha)} |`), '')
  L.push('## 动效', '', '| 令牌 | 时长 | 用途 |', '| --- | --- | --- |',
    `| \`--dur-fast\` | ${r.dur.fast}ms | 悬停、按下反馈 |`, `| \`--dur-base\` | ${r.dur.base}ms | 展开、切换 |`, `| \`--dur-slow\` | ${r.dur.slow}ms | 面板、弹层进场 |`, `| \`--dur-slower\` | ${r.dur.slower}ms | 整页转场 |`, '',
    `缓动：\`--ease-out\`（进场与反馈）、\`--ease-inOut\`（位移）${r.ease.spring ? '、`--ease-spring`（只给小控件）' : ''}。跟手类交互（拖拽，小于 100ms）不进阶梯。\`prefers-reduced-motion\` 已在 tokens.css 里全局覆盖。`, '')
  if (r.breakpoints) L.push('## 断点', '', `sm ${r.breakpoints.sm} / md ${r.breakpoints.md} / lg ${r.breakpoints.lg}。`, '')
  // 控件高度、焦点环、状态透明度各档都有（轻档从 2026-11-29 起也带）；层级、功能区标准、状态矩阵、版式模板、守卫仍从标准档起
  L.push('## 控件与交互', '', '| 令牌 | 值 | 出处 |', '| --- | --- | --- |', ...['sm', 'md', 'lg'].map((k) => `| \`--ctl-h-${k}\` | ${r.ctl[k]}px | ${src(`ctl.${k}`)} |`))
  if (r.touchMin) L.push(`| \`--touch-min\` | ${r.touchMin}px | 触控目标下限；视觉小于它的控件要把点击热区扩到它 |`)
  L.push('', `焦点环：${r.focus.width}px 实线、主色、偏移 ${r.focus.offset}px。透明度：禁用 ${r.opacity.disabled} / 弱化 ${r.opacity.muted} / 悬停叠层 ${r.opacity.hover} / 按下叠层 ${r.opacity.active}。`, '')
  if (r.content) {
    const c = r.content
    const fl = (k) => (c.fluidCss ? `${c.fluid[k][0]}–${c.fluid[k][1]}px，随屏宽缩放` : `${c.fluid[k][1]}px`)
    L.push(`## 内容页面的版式（类型：${KIND_LABEL[a.kind]}）`, '',
      '基础字阶是给应用界面用的；落地页、阅读页这类内容页面另有下面这一组。落地页和阅读页拿到的是同一组变量，在两者之间改类型不会少变量。', '',
      '| 令牌 | 值 | 用在哪 | 出处 |', '| --- | --- | --- | --- |',
      `| \`--fs-display\` | ${fl('display')} | 落地页首屏的大标题（行高 \`--lh-display\` ${c.lineHeight.display}） | ${src('content.fontSize.display')} |`,
      `| \`--fs-title\` | ${fl('title')} | 落地页的区块标题、文章标题 | ${src('content.fontSize.title')} |`,
      `| \`--fs-heading\` | ${c.fontSize.heading}px | 二级标题 | ${src('content.fontSize.heading')} |`,
      `| \`--fs-subheading\` | ${c.fontSize.subheading}px | 三级标题、卡片标题 | ${src('content.fontSize.subheading')} |`,
      `| \`--fs-lead\` | ${c.fontSize.lead}px | 导语 | ${src('content.fontSize.lead')} |`,
      `| \`--fs-body\` | ${c.fontSize.body}px | 内容页面的正文（阅读页配行高 \`--lh-reading\` ${c.lineHeight.reading}） | ${src('content.fontSize.body')} |`,
      `| \`--section-y\` | ${fl('sectionY')} | 每个区块上下的留白 | ${src('content.sectionY')} |`,
      `| \`--container\` | ${c.layout.container}px | 内容的最大宽度 | ${src('content.layout.container')} |`,
      `| \`--measure\` | ${c.layout.measure}px | 成段文字、正文列的最大宽度（约每行 ${Math.round(c.layout.measure / c.fontSize.body)} 个汉字） | ${src('content.layout.measure')} |`,
      `| \`--aside-w\` | ${c.layout.aside}px | 目录、侧栏的宽度 | ${src('content.layout.aside')} |`,
      `| \`--ctl-h-xl\` | ${c.ctlXl}px | 首屏的主按钮 | ${src('content.ctlXl')} |`, '')
  }
  L.push('## 用法守则', '', '同样的几条写在 `tokens.css` 开头，写页面前先看。', '',
    // 以「：」结尾的一条后面跟的是分项（各种状态），其余是同一句话折了行
    ...usageRules({ ...r, anchors: { ...a, lang: 'zh' } }).flatMap((rule, i) => (rule[0].endsWith('：')
      ? rule.map((line, j) => (j === 0 ? `${i + 1}. ${line}` : `   - ${line}`))
      : [`${i + 1}. ${rule.join('')}`])), '')
  if (a.tier !== 'light') {
    L.push('z-index：' + Object.entries(r.z).map(([k, v]) => `${k}=${v}`).join(' / ') + '。', '')
    L.push('## 功能区标准', '', '| 功能区 | 字号 · 字重 | 高 | 圆角 | 内边距 |', '| --- | --- | --- | --- | --- |',
      `| 按钮 sm / md / lg | \`fs-md\` · 500 | ${r.ctl.sm} / ${r.ctl.md} / ${r.ctl.lg} | \`radius-sm\` | 8 / 12 / 16 |`,
      `| 输入框 | \`fs-md\` · 400 | ${r.ctl.md} | \`radius-sm\` | 12 |`,
      `| 芯片 / 标签 | \`fs-sm\` · 500 | ${r.ctl.sm} | pill | 8 |`,
      `| 卡片 | — | — | \`radius-lg\` | ${r.gap.cardPad} |`,
      `| 菜单 / 浮层 | \`fs-md\` | — | \`radius-md\` | 6–8 |`,
      `| 弹窗 | — | — | \`radius-xl\` | ${r.gap.cardPad + 4} |`,
      '| 标题 | `fs-xl` / `fs-2xl` · 600 | — | — | — |',
      '| 说明小字 | `fs-xs` · 400 · `text-3` | — | — | — |', '')
    L.push('## 状态矩阵', '', '每格是确定写法，引用上面的令牌。', '',
      '| 功能区 | hover | active | focus | disabled | loading | error | selected |', '| --- | --- | --- | --- | --- | --- | --- | --- |',
      '| 主按钮 | `accent-hover` | 再叠 `opacity-active` 暗层 | 焦点环 | `opacity-disabled` | 禁用 + 转圈，宽度不变 | — | — |',
      '| 次按钮 | `surface-2` | `surface-3` | 焦点环 | `opacity-disabled` | 同主按钮 | — | — |',
      '| 输入框 | `border-strong` | — | 焦点环 + `accent` 边框 | `opacity-disabled` | — | `danger` 边框 + 下方一行原因 | — |',
      '| 导航 / 菜单项 | 叠 `opacity-hover` | 叠 `opacity-active` | 焦点环 | `opacity-disabled` | — | — | `accent-soft` 底 + `accent-text` |',
      '| 可点击卡片 | `shadow-md` 或 `border-strong` | `shadow-sm` | 焦点环 | `opacity-disabled` | 骨架占位 | `danger` 边框 | `accent` 边框 |',
      '| 芯片 | 叠 `opacity-hover` | 叠 `opacity-active` | 焦点环 | `opacity-disabled` | — | — | `accent-soft` 底 |', '')
    if (r.components) L.push(...r.components.markdown)
    L.push('## 页面版式模板', '', '组内永远小于组间。', '', '| 页面类别 | 页边距 | 区块之间 | 同组条目之间 | 组内 | 卡片内边距 | 卡片之间 |', '| --- | --- | --- | --- | --- | --- | --- |',
      ...[['窄面板 ≤480', r.margin.narrow], ['弹窗·设置页 ≥700', r.margin.dialog], ['全幅视图', r.margin.full]].map(([n, m]) => `| ${n} | ${m} | ${r.gap.section} | ${r.gap.item} | ${r.gap.group} | ${r.gap.cardPad} | ${r.gap.cardGap} |`), '')
    L.push('## 守卫（标准档起）', '', '- 新文件里样式的字面值（颜色、字号、圆角、间距、阴影、z-index、动效时长）为零，一律引用令牌。', '- 旧文件按基线只减不增：把 `design-audit` 的 `audit.mjs`（单文件、零依赖）拷进项目，例如 `scripts/design-audit.mjs`，守卫就跑在项目自己的检查命令里，不依赖任何外部安装路径：', '', '  ```bash', '  # 第一次：把现状记为基线', '  node scripts/design-audit.mjs . --tokens design-system/tokens.css --baseline design-system/.audit-baseline.json --update-baseline', '  # 之后每次检查（接进项目的检查命令或 CI）：比基线多了就退出码 1', '  node scripts/design-audit.mjs . --tokens design-system/tokens.css --baseline design-system/.audit-baseline.json', '  ```', '', '- 例外单一来源登记：在问题所在行写 `ds-ignore: 理由`，理由必填；没登记的例外就是违规。', '')
  }
  if (a.tier === 'full') {
    L.push('## 无障碍对比度（完整档）', '', '| 主题 | 配对 | 对比度 | 要求 | 结果 |', '| --- | --- | --- | --- | --- |',
      ...r.colorChecks.map((c) => `| ${c.mode === 'light' ? '亮' : '暗'} | ${c.label} | ${c.ratio.toFixed(2)}:1 | ≥ ${c.min}:1 | ${c.ok ? '通过' : '未通过'} |`), '')
    L.push('## 多语言与长度（完整档）', '', '- 英文通常比中文长 30%–50%，按钮、标签、表头要留余量，不用固定宽度。', '- 术语走统一词典，同一概念只有一个叫法。', '')
    L.push('## 变更记录', '', '| 日期 | 改了什么 | 为什么 | 迁移了多少处 |', '| --- | --- | --- | --- |', '| | 初版（推导生成） | | |', '')
  }
  L.push('## 例外登记', '')
  if (r.exceptions.length) L.push('| 键 | 推导值 | 覆盖为 | 理由 |', '| --- | --- | --- | --- |', ...r.exceptions.map((e) => `| \`${e.key}\` | ${e.from} | ${e.to} | ${e.reason} |`), '')
  else L.push('暂无。', '')
  L.push('## 推导校验', '', '| 检查 | 结果 | 详情 |', '| --- | --- | --- |', ...r.checks.map((c) => `| ${c.label} | ${c.ok ? '通过' : '**未通过**'} | ${c.detail} |`), '')
  return L.join('\n')
}

// ───────────────────────── preview.html ─────────────────────────
// 规格表式版式：每个面板（亮 / 暗）自上而下是同一套分区，分区 = 左侧窄标签列 + 右侧内容，分区之间一条细线；
// 内容里所有东西都落在等分网格上（色阶 11 等分、圆角 6 等分、阴影 3 等分），字阶与间距用「名称 | 数值 | 样本」对齐成列。
// 页面自己只用生成的令牌和间距阶梯上的值，不写别的字面值——预览页本身就是这套令牌的第一个使用者。
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')

const PV_TEXT = {
  zh: {
    title: '设计系统预览', light: '亮色', dark: '暗色', accent: '主色', density: '密度', shape: '形状', neutral: '中性',
    color: '色彩', ramps: '色阶', semantic: '语义色', surface: '表面与文字', type: '字阶', spacing: '间距', radius: '圆角', shadow: '阴影',
    controls: '控件', sample: '组件示例', contrast: '对比度', pair: '配对', ratio: '对比度', need: '要求', result: '结果',
    success: '成功', warning: '警告', danger: '危险', info: '信息', ok: '通过', no: '未通过',
    bg: '背景', s1: '卡片', s2: '次级', s3: '三级', specimen: '设计系统 Design System 0123',
    small: '小', primary: '主按钮', secondary: '次按钮', large: '大', disabled: '禁用', input: '输入框', chip: '芯片', chipSel: '选中',
    cardTitle: '卡片标题', cardBody: '正文用 text-2，说明用 text-3，强调文字用 accent-text。', cardAction: '确认',
    content: '内容字阶',
  },
  en: {
    title: 'Design system preview', light: 'Light', dark: 'Dark', accent: 'Accent', density: 'Density', shape: 'Shape', neutral: 'Neutral',
    color: 'Color', ramps: 'Ramps', semantic: 'Semantic', surface: 'Surface & text', type: 'Type scale', spacing: 'Spacing', radius: 'Radius', shadow: 'Shadow',
    controls: 'Controls', sample: 'Sample', contrast: 'Contrast', pair: 'Pair', ratio: 'Ratio', need: 'Min', result: 'Result',
    success: 'Success', warning: 'Warning', danger: 'Danger', info: 'Info', ok: 'Pass', no: 'Fail',
    bg: 'Background', s1: 'Card', s2: 'Raised', s3: 'Higher', specimen: 'Design System 0123 Aa',
    small: 'Small', primary: 'Primary', secondary: 'Secondary', large: 'Large', disabled: 'Disabled', input: 'Input', chip: 'Chip', chipSel: 'Selected',
    cardTitle: 'Card title', cardBody: 'Body uses text-2, captions use text-3, emphasis uses accent-text.', cardAction: 'Confirm',
    content: 'Content type',
  },
}
// 推导结果里的标签是中文（写进 DESIGN-SYSTEM.md 用）；英文预览按这张表换
const PV_EN = {
  '紧凑': 'Compact', '标准': 'Standard', '舒展': 'Comfortable', '锐利利落': 'Sharp', '适中克制': 'Balanced', '圆润柔和': 'Soft',
  '正文 text-1 / 背景': 'Body text-1 / background', '次要 text-2 / 背景': 'Secondary text-2 / background', '说明 text-3 / 背景': 'Caption text-3 / background',
  '正文 text-1 / 卡片': 'Body text-1 / card', '说明 text-3 / 卡片': 'Caption text-3 / card', '按钮文字 / 强调填充': 'Button label / accent fill',
  '强调文字色 / 卡片': 'Accent text / card', '强调界面元素色（开关、进度条）/ 卡片': 'Accent UI (switch, progress) / card', '焦点环 / 背景（界面元素）': 'Focus ring / background (UI)',
  '成功 / 卡片': 'Success / card', '警告 / 卡片': 'Warning / card', '危险 / 卡片': 'Danger / card', '信息 / 卡片': 'Info / card',
}

export function buildPreview(r) {
  const lang = r.anchors.lang === 'en' ? 'en' : 'zh'
  const T = PV_TEXT[lang]
  const tr = (s) => (lang === 'en' ? PV_EN[s] ?? s : s)
  const modes = Object.keys(r.themes)
  const common = commonVars(r)
  const cv = r.components?.cssVars
  const scoped = modes.map((m) => block(`.pv[data-theme="${m}"]`, { ...common, ...(cv ? cv.common : {}), ...themeVars(r, m), ...(cv ? cv.theme[m] : {}) })).join('\n')
  const ramp = (name) => `<div class="ramp" title="${name}">${STEPS.map((s) => `<div><i style="background:${r.ramps[name][s]}" title="${name} ${s} ${r.ramps[name][s]}"></i><span>${s}</span></div>`).join('')}</div>`
  const sec = (title, note, body) => `<section class="sec"><h3>${title}${note ? `<small>${note}</small>` : ''}</h3><div class="body">${body}</div></section>`
  const panel = (m) => `<div class="pv" data-theme="${m}">
<header class="head"><div><h2>${esc(r.anchors.name)}</h2><p class="cap">${T.accent} <code>${r.anchors.accent}</code> · ${T.density} ${tr(r.density.label)} · ${T.shape} ${tr(r.shape.label)}</p></div><span class="mode">${m === 'light' ? T.light : T.dark}</span></header>
${sec(T.ramps, '', `<div class="rl"><b>${T.accent}</b>${ramp('accent')}</div><div class="rl"><b>${T.neutral}</b>${ramp('neutral')}</div>`)}
${sec(T.semantic, '', `<div class="g4">${['success', 'warning', 'danger', 'info'].map((k) => `<div class="tile sem" style="background:var(--color-${k}-soft);color:var(--color-${k})"><i style="background:var(--color-${k})"></i>${T[k]}</div>`).join('')}</div>`)}
${sec(T.surface, '', `<div class="g4">${[['bg', 'color-bg'], ['s1', 'color-surface-1'], ['s2', 'color-surface-2'], ['s3', 'color-surface-3']].map(([k, v]) => `<div class="tile surf" style="background:var(--${v})"><b>${T[k]}</b><span style="color:var(--color-text-1)">text-1</span><span style="color:var(--color-text-2)">text-2</span><span style="color:var(--color-text-3)">text-3</span></div>`).join('')}</div>`)}
${sec(T.type, `${r.sizes['2xs']}–${r.sizes['2xl']}px`, `<div class="ty">${SIZE_NAMES.slice().reverse().map((n) => `<div class="tr"><code>${n}</code><span class="num">${r.sizes[n]}px</span><span class="sm" style="font-size:var(--fs-${n});line-height:var(--lh-heading)">${T.specimen}</span></div>`).join('')}</div>`)}
${r.content ? sec(T.content, `${r.content.fontSize.body}–${r.content.fontSize.display}px`, `<div class="ty c">${['display', 'title', 'heading', 'subheading', 'lead', 'body'].map((n) => `<div class="tr"><code>${n}</code><span class="num">${r.content.fluid[n] && r.content.fluidCss ? r.content.fluid[n].join('–') : r.content.fontSize[n]}px</span><span class="sm" style="font-size:var(--fs-${n});line-height:var(--lh-heading)">${T.specimen}</span></div>`).join('')}</div><p class="cap"><code>section-y</code> ${r.content.fluidCss ? r.content.fluid.sectionY.join('–') : r.content.fluid.sectionY[1]}px · <code>container</code> ${r.content.layout.container}px · <code>measure</code> ${r.content.layout.measure}px · <code>aside-w</code> ${r.content.layout.aside}px · <code>ctl-h-xl</code> ${r.content.ctlXl}px</p>`) + '\n' : ''}${sec(T.spacing, '2px', `<div class="sp">${SPACE_SCALE.filter((s) => s).map((s) => `<div class="cell"><span class="sq" style="width:${s}px;height:${s}px" title="${s}px"></span><code>${s}</code></div>`).join('')}</div>`)}
${sec(T.radius, '', `<div class="g6">${RADIUS_NAMES.map((n) => `<div class="cell"><span class="rd" style="border-radius:var(--radius-${n})"></span><code>${n}</code><span class="num">${r.radius[n]}px</span></div>`).join('')}</div>`)}
${sec(T.shadow, '', `<div class="g3">${['sm', 'md', 'lg'].map((k) => `<div class="cell"><span class="sh" style="box-shadow:var(--shadow-${k})"></span><code>${k}</code></div>`).join('')}</div>`)}
${sec(T.controls, `${r.ctl.sm} / ${r.ctl.md} / ${r.ctl.lg}px`, `<div class="g3 ctl"><div class="cell"><button class="btn pri" style="height:var(--ctl-h-sm)">${T.small}</button><code>sm · ${r.ctl.sm}px</code></div><div class="cell"><button class="btn pri" style="height:var(--ctl-h-md)">${T.primary}</button><code>md · ${r.ctl.md}px</code></div><div class="cell"><button class="btn pri" style="height:var(--ctl-h-lg)">${T.large}</button><code>lg · ${r.ctl.lg}px</code></div></div>
<div class="g3 ctl"><div class="cell"><button class="btn" style="height:var(--ctl-h-md)">${T.secondary}</button><code>secondary</code></div><div class="cell"><button class="btn pri" disabled style="height:var(--ctl-h-md);opacity:var(--opacity-disabled)">${T.disabled}</button><code>disabled · ${r.opacity.disabled}</code></div><div class="cell"><input placeholder="${T.input}" style="height:var(--ctl-h-md)"><code>input</code></div></div>
<div class="g3 ctl"><div class="cell"><span class="chip">${T.chip}</span><code>chip</code></div><div class="cell"><span class="chip sel">${T.chipSel}</span><code>chip · selected</code></div><div class="cell"><span class="focus"></span><code>focus ${r.focus.width}/${r.focus.offset}px</code></div></div>`)}
${sec(T.sample, '', `<div class="card"><b>${T.cardTitle}</b><p>${T.cardBody}</p><button class="btn pri" style="height:var(--ctl-h-md)">${T.cardAction}</button></div>`)}${r.components ? '\n' + sec(r.components.preview.title, r.components.preview.note, r.components.preview.body) : ''}
${sec(T.contrast, '', `<table class="ct"><colgroup><col><col style="width:72px"><col style="width:56px"><col style="width:64px"></colgroup><tr><th>${T.pair}</th><th>${T.ratio}</th><th>${T.need}</th><th>${T.result}</th></tr>${r.colorChecks.filter((c) => c.mode === m).map((c) => `<tr><td>${esc(tr(c.label))}</td><td class="num">${c.ratio.toFixed(2)}:1</td><td class="num">≥ ${c.min}</td><td class="${c.ok ? 'ok' : 'no'}">${c.ok ? T.ok : T.no}</td></tr>`).join('')}</table>`)}
</div>`
  return `<!doctype html>
<html lang="${lang === 'en' ? 'en' : 'zh-CN'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(r.anchors.name)} · ${T.title}</title>
<style>
${scoped}
*,*::before,*::after{box-sizing:border-box}
body{margin:0;background:#808080;font-family:var(--font-sans,sans-serif)}
.wrap{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,480px),1fr))}
.pv{background:var(--color-bg);color:var(--color-text-1);padding:var(--margin-full);font-family:var(--font-sans);font-size:var(--fs-md);line-height:var(--lh-body);min-width:0}
code,.num{font-family:var(--font-mono);font-size:var(--fs-xs);color:var(--color-text-3);font-variant-numeric:tabular-nums}
.head{display:flex;justify-content:space-between;align-items:flex-start;gap:var(--gap-section);padding-bottom:var(--gap-section);border-bottom:1px solid var(--color-border-strong)}
.head h2{margin:0;font-size:var(--fs-xl);line-height:var(--lh-heading);font-weight:var(--fw-semibold)}
.cap{margin:var(--space-4) 0 0;color:var(--color-text-3);font-size:var(--fs-xs)}.cap code{color:var(--color-text-2)}
.mode{font-size:var(--fs-xs);color:var(--color-text-2);border:1px solid var(--color-border-strong);border-radius:var(--radius-pill);padding:var(--space-2) var(--space-12);white-space:nowrap}
.sec{display:grid;grid-template-columns:88px minmax(0,1fr);column-gap:var(--gap-section);padding:var(--gap-section) 0;border-bottom:1px solid var(--color-border)}
.sec:last-child{border-bottom:0}
.sec>h3{margin:0;font-size:var(--fs-xs);line-height:var(--lh-body);color:var(--color-text-2);font-weight:var(--fw-medium)}
.sec>h3 small{display:block;color:var(--color-text-3);font-weight:var(--fw-regular);font-variant-numeric:tabular-nums}
.body{min-width:0;display:grid;gap:var(--gap-group)}
.rl{display:grid;gap:var(--space-4)}.rl>b{font-size:var(--fs-2xs);color:var(--color-text-3);font-weight:var(--fw-medium)}
.ramp{display:grid;grid-template-columns:repeat(11,minmax(0,1fr));gap:0}
.ramp i{display:block;height:var(--space-32);outline:1px solid var(--color-border);outline-offset:-1px}.ramp>div:first-child i{border-radius:var(--radius-sm) 0 0 var(--radius-sm)}.ramp>div:last-child i{border-radius:0 var(--radius-sm) var(--radius-sm) 0}
.ramp span{display:block;text-align:center;font-size:var(--fs-2xs);color:var(--color-text-3);font-variant-numeric:tabular-nums;margin-top:var(--space-2)}
.g3,.g4,.g6{display:grid;gap:var(--gap-item)}.g3{grid-template-columns:repeat(3,minmax(0,1fr))}.g4{grid-template-columns:repeat(4,minmax(0,1fr))}.g6{grid-template-columns:repeat(6,minmax(0,1fr))}
.tile{border-radius:var(--radius-md);padding:var(--space-12);min-height:var(--space-48);font-size:var(--fs-sm)}
.sem{display:flex;align-items:center;gap:var(--space-8);font-weight:var(--fw-medium)}.sem i{width:var(--space-8);height:var(--space-8);border-radius:50%;flex:none}
.surf{border:1px solid var(--color-border);display:grid;gap:var(--space-2);align-content:start}.surf b{font-size:var(--fs-2xs);color:var(--color-text-3);font-weight:var(--fw-medium)}.surf span{font-size:var(--fs-xs)}
.ty{display:grid}.tr{display:grid;align-items:baseline;border-bottom:1px solid var(--color-border);padding:var(--space-4) 0}.tr:last-child{border-bottom:0}
.ty .tr{grid-template-columns:36px 44px minmax(0,1fr);column-gap:var(--gap-item)}.ty .sm{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}${r.content ? '\n.ty.c .tr{grid-template-columns:88px 64px minmax(0,1fr)}.ty.c .num{white-space:nowrap}.ty.c+.cap{margin:var(--gap-item) 0 0}' : ''}
.sp{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));align-items:end;gap:var(--gap-section) var(--gap-item)}
.sq{display:block;background:var(--color-accent-ui);border-radius:var(--radius-xs)}
.cell{display:grid;justify-items:center;align-content:start;gap:var(--space-8)}
.rd{display:block;width:var(--space-48);height:var(--space-48);border:1px solid var(--color-border-strong);background:var(--color-surface-1)}
.sh{display:block;width:100%;height:var(--space-48);background:var(--color-surface-1);border:1px solid var(--color-border);border-radius:var(--radius-md)}
.ctl .cell{justify-items:stretch;align-content:end}.ctl .cell code{justify-self:start}.ctl .chip{justify-self:start}.ctl .focus{justify-self:start}
.btn{border:1px solid var(--color-border-strong);background:var(--color-surface-2);color:var(--color-text-1);border-radius:var(--radius-sm);padding:0 var(--space-12);font:var(--fw-medium) var(--fs-md) var(--font-sans);cursor:pointer;transition:background-color var(--dur-fast) var(--ease-out)}
.btn.pri{background:var(--color-accent);border-color:var(--color-accent);color:var(--color-on-accent)}.btn.pri:hover{background:var(--color-accent-hover)}
input{width:100%;min-width:0;border:1px solid var(--color-border-strong);background:var(--color-surface-1);color:var(--color-text-1);border-radius:var(--radius-sm);padding:0 var(--space-12);font:var(--fs-md) var(--font-sans)}input:focus{outline:var(--focus-width) solid var(--color-focus-ring);outline-offset:var(--focus-offset)}
.chip{border-radius:var(--radius-pill);padding:var(--space-2) var(--space-12);background:var(--color-surface-2);font-size:var(--fs-sm);line-height:var(--lh-body)}.chip.sel{background:var(--color-accent-soft);color:var(--color-accent-text)}
.focus{display:block;width:var(--space-32);height:var(--space-24);border-radius:var(--radius-sm);background:var(--color-surface-1);outline:var(--focus-width) solid var(--color-focus-ring);outline-offset:var(--focus-offset);margin:var(--focus-offset)}
.card{background:var(--color-surface-1);border:1px solid var(--color-border);border-radius:var(--radius-lg);box-shadow:var(--shadow-sm);padding:var(--gap-card-pad)}
.card b{font-size:var(--fs-lg);font-weight:var(--fw-semibold)}.card p{margin:var(--gap-group) 0 var(--gap-item);color:var(--color-text-2);font-size:var(--fs-md)}
.ct{width:100%;border-collapse:collapse;font-size:var(--fs-xs);table-layout:fixed}.ct th,.ct td{text-align:left;padding:var(--space-4) var(--space-6);border-bottom:1px solid var(--color-border);overflow-wrap:anywhere}.ct th{color:var(--color-text-3);font-weight:var(--fw-medium)}.ct .num{color:var(--color-text-2)}
.ok{color:var(--color-success)}.no{color:var(--color-danger);font-weight:var(--fw-semibold)}${r.components ? '\n' + r.components.preview.css : ''}
</style></head><body><div class="wrap">${modes.map(panel).join('')}</div></body></html>
`
}

// ───────────────────────── CLI ─────────────────────────
/** 这份 components.json 是不是推导自己生成的（components/report.mjs buildComponentsJson 的形状：version 1 + anchors.components + index.sha256）。
 *  认不出就当是项目自己的文件——shadcn 的配置也叫 components.json，--out 写成项目根（--out .）时就会撞上 */
export function isDerivedComponentsJson(text) {
  try {
    const j = JSON.parse(text)
    return !!j && typeof j === 'object' && !Array.isArray(j) && j.version === 1 &&
      !!j.anchors && typeof j.anchors === 'object' && 'components' in j.anchors && !!j.index && typeof j.index.sha256 === 'string'
  } catch { return false }
}

/** 写产物之前先看 --out 里有没有撞名的别人家文件：用了组件样式、而那里已经有一份不是推导生成的 components.json → 抛错（exit 2），一个文件都不写 */
export function assertOutputWritable(r, outDir) {
  if (!r.components) return
  const file = path.join(outDir, 'components.json')
  let text
  try { text = fs.readFileSync(file, 'utf8') } catch { return }
  if (isDerivedComponentsJson(text)) return
  throw Object.assign(new Error(`${file} 已经有一份不是推导生成的 components.json（看起来是项目自己的配置，比如 shadcn 的），不覆盖它；一个产物都没写 → 把 --out 指向 design-system/ 再跑`), { exit: 2 })
}

export function writeAll(r, outDir, { preview = false } = {}) {
  assertOutputWritable(r, outDir)
  fs.mkdirSync(outDir, { recursive: true })
  const files = { 'tokens.json': JSON.stringify(r.tokens, null, 2) + '\n', 'tokens.css': buildCss(r), 'DESIGN-SYSTEM.md': buildMarkdown(r) }
  if (preview) files['preview.html'] = buildPreview(r)
  if (r.components) files['components.json'] = JSON.stringify(r.components.componentsJson, null, 2) + '\n'
  else {
    // 锚点里已经不用组件样式：上一次留下的 components.json 过期了，一并清掉——**只清推导自己生成的**（2026-11-30 审查 S-8：
    // --out 写成项目根时，以前会把项目自己的 components.json（shadcn 配置）删掉）
    const stale = path.join(outDir, 'components.json')
    let text = null
    try { text = fs.readFileSync(stale, 'utf8') } catch { /* 没有 */ }
    if (text !== null && isDerivedComponentsJson(text)) fs.rmSync(stale, { force: true })
  }
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(outDir, name), body)
  return Object.keys(files)
}

async function main(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined }
  const inFile = get('--in')
  if (!inFile) { console.error('用法：node derive.mjs --in anchors.json --out design-system/ [--preview] [--check]'); process.exit(2) }
  let r
  try {
    const raw = JSON.parse(fs.readFileSync(inFile, 'utf8'))
    let components
    if (raw.components !== undefined) {
      // 组件样式模块只在随包版里；公开仓库里没有这个文件，带 components 的锚点会在下面的 derive 里报「没有组件样式模块」
      const mod = await import('./components.mjs').catch((e) => (e.code === 'ERR_MODULE_NOT_FOUND' ? null : Promise.reject(e)))
      if (mod) {
        try { components = mod.createInjector({ anchorsPath: inFile, components: raw.components }) } catch (e) {
          if (e.exit) { console.error(e.message); for (const d of e.details || []) console.error(`  ${d}`); process.exit(e.exit) }
          throw e
        }
      }
    }
    r = derive(raw, { components })
  } catch (e) { console.error(`输入有问题：${e.message}`); process.exit(2) }
  const failed = r.checks.filter((c) => !c.ok)
  for (const c of r.checks) console.log(`${c.ok ? '通过' : '未通过'}  ${c.label}${c.detail ? `  ${c.detail}` : ''}`)
  for (const n of r.notes) console.log(`说明  ${n}`)
  if (!argv.includes('--check')) {
    const out = get('--out') || 'design-system'
    let names
    try { names = writeAll(r, out, { preview: argv.includes('--preview') }) } catch (e) {
      if (e.exit) { console.error(e.message); process.exit(e.exit) }
      throw e
    }
    console.log(`\n已写入 ${out.replace(/[\\/]+$/, '')}/：${names.join('、')}`)
    // 这一行是写给接着要画页面的 AI 的：它跑完推导只会去读 tokens.css，用法就放在那个文件的开头
    console.log('写页面前先读 tokens.css 开头的几条用法（状态怎么写全、控件高度、图标、令牌里没有的尺寸怎么办）。')
  }
  if (failed.length) { console.error(`\n有 ${failed.length} 项未通过，不要把这套值当终稿。`); process.exit(1) }
}

const isMain = (() => { try { return !!process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href } catch { return false } })()
if (isMain) main(process.argv.slice(2)).catch((e) => { console.error(e); process.exit(2) })
