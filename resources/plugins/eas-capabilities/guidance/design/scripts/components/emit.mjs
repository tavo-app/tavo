// 把一个组件的预设（已吸附）写成产物片段：CSS 变量、DTCG 令牌、解析后的颜色、校验项。文档与预览见 report.mjs / preview.mjs。
import { RADIUS_NAMES, SPACE_SCALE, contrast, hexToOklch, hexToRgb } from '../derive.mjs'
import { isSolidNeutral, isSolidSemantic, resolveColor, ringCss, roleCss, roleHex, stepHex, strongOf } from './color.mjs'
import { COMPONENT_LABEL, SCHEMAS, THRESHOLDS, variantLabel, variantVar } from './vocab.mjs'

export const MODE_LABEL = { light: '亮', dark: '暗' }
export const SLOT_LABEL = { fill: '填充', text: '文字', border: '边框', shadow: '阴影', placeholder: '占位符', mark: '勾选标记', knob: '滑块', knobShadow: '滑块阴影' }
export const STATE_LABEL = { hover: '悬停', active: '按下', focus: '聚焦' }
const SLOT_VAR = { fill: 'fill', text: 'text', border: 'border', shadow: 'shadow', placeholder: 'placeholder', mark: 'mark', knob: 'knob', knobShadow: 'knob-shadow' }
export const COLOR_SLOTS = new Set(['fill', 'text', 'border', 'placeholder', 'mark', 'knob'])
/** 禁用「换灰」时会被换成灰底的填充角色：中性的（没有色相的）那些 */
const NEUTRAL_FILLS = new Set(['transparent', 'surface-1', 'surface-2', 'surface-3', 'border-strong', 'text-3'])
/** 颜色槽位用哪一条中性角色链（up / down 的落法） */
const SLOT_KIND = { fill: 'fill', knob: 'fill', text: 'text', placeholder: 'text', mark: 'text', border: 'border' }
/** 状态动作 up / down 产出的色阶令牌：--color-<有色阶的角色>-up|down */
const DIR_TOKEN = /^--color-(.+)-(up|down)$/

export const varName = (component, variant, slot, state) => `--c-${component}-${variantVar(variant)}-${SLOT_VAR[slot]}${state ? `-${state}` : ''}`
const shadowCss = (level) => (level === 'none' ? 'none' : `var(--shadow-${level})`)
const slotCss = (slot, role) => (slot === 'shadow' || slot === 'knobShadow' ? shadowCss(role) : roleCss(role))
const put = (obj, path, leaf) => { let o = obj; for (const k of path.slice(0, -1)) o = o[k] ??= {}; o[path[path.length - 1]] = leaf }

/** CSS 值 → DTCG 别名：var(--color-X) → {semantic.theme.<mode>.color.X} */
function tokenRef(css, mode) {
  const m = /^var\(--color-([\w-]+)\)$/.exec(css)
  return m ? `{semantic.theme.${mode}.color.${m[1]}}` : css
}
/** 阴影档位 → DTCG 别名：每个主题各指自己的 semantic.theme.<主题>.shadow.<档>（只有暗色的项目没有 light 这一套） */
function shadowToken(level, modes) {
  if (level === 'none') return { $type: 'shadow', $value: 'none' }
  const ref = (m) => `{semantic.theme.${m}.shadow.${level}}`
  const t = { $type: 'shadow', $value: ref(modes[0]) }
  if (modes.length > 1) t.$extensions = { 'eas.mode': Object.fromEntries(modes.slice(1).map((m) => [m, ref(m)])) }
  return t
}
function colorToken(cssByMode, modes) {
  const t = { $type: 'color', $value: tokenRef(cssByMode[modes[0]], modes[0]) }
  if (modes.length > 1) t.$extensions = { 'eas.mode': Object.fromEntries(modes.slice(1).map((m) => [m, tokenRef(cssByMode[m], m)])) }
  return t
}

/** 焦点环按 alpha 混合在背景上的对比度 */
export function ringContrast(alpha, mode, r) {
  const ring = hexToRgb(r.themes[mode].focusRing); const bg = hexToRgb(r.themes[mode].bg)
  const mix = ring.map((c, i) => Math.round(c * alpha + bg[i] * (1 - alpha)))
  const hex = (rgb) => '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('')
  return contrast(hex(mix), hex(bg))
}
/** 库的焦点环强度不够 3:1 就一档一档（5%）加深；加深了通过 onRaise 告诉调用方 */
function fixRingAlpha(alpha, modes, r, onRaise) {
  let a = alpha
  while (a < 1 && Math.min(...modes.map((m) => ringContrast(a, m, r))) < THRESHOLDS.ringContrast) a = Math.min(1, Math.round((a + 0.05) * 100) / 100)
  if (a !== alpha) onRaise(a)
  return a
}

/** 吸附后的几何值是不是都落在项目的阶梯上：高度 = 控件高度、字号 = 字阶、内边距 = 间距阶梯、圆角 = 圆角阶梯（或胶囊）、字重 = 字重档、边框宽 0 / 1、其余（方块、轨道、滑块）偶数 px */
function offScale(item, r) {
  const field = item.path[item.path.length - 1]; const to = item.to
  if (item.rule === 'ctl-tier' || item.rule === 'ctl') return !Object.values(r.ctl).includes(to)
  if (item.rule === 'fs-tier' || item.rule === 'font') return !Object.values(r.sizes).includes(to)
  if (item.rule === 'space') return !SPACE_SCALE.includes(to)
  if (item.rule === 'radius') return !(to === 'pill' || RADIUS_NAMES.some((n) => r.radius[n] === to))
  if (item.rule === 'even') return !(Number.isInteger(to) && to % 2 === 0)
  if (item.rule === 'opacity') return !(to >= 0 && to <= 1)
  if (field === 'height') return !Object.values(r.ctl).includes(to)
  if (field === 'fontSize') return !Object.values(r.sizes).includes(to)
  if (field === 'padX' || field === 'padY') return !SPACE_SCALE.includes(to)
  if (field === 'radius') return !(to === 0 || to === 'pill' || RADIUS_NAMES.some((n) => r.radius[n] === to)) // 0 = 方角（表格 / 对话框的库圆角为 0 时不吸成 4px）
  if (field === 'weight' || field === 'titleWeight' || field === 'headWeight') return !Object.values(r.weights).includes(to)
  if (field === 'borderWidth' || field === 'columnBorder') return !(to === 0 || to === 1)
  return !(Number.isInteger(to) && to % 2 === 0)
}
/** 同一字段在 sm / md / lg 上是不是严格递增（高度、轨道宽高）：返回不递增的字段说明 */
function notIncreasing(items) {
  const out = []
  for (const field of ['height', 'trackH', 'trackW']) {
    const seq = ['sm', 'md', 'lg'].map((t) => items.find((it) => it.path.length === 3 && it.path[1] === t && it.path[2] === field)).filter(Boolean)
    for (let i = 1; i < seq.length; i++) if (!(seq[i].to > seq[i - 1].to)) { out.push(`${field}：${seq.map((x) => `${x.path[1]}=${x.to}`).join(' / ')}`); break }
  }
  return out
}

/**
 * 一个组件的变量、令牌、解析后的颜色与校验。
 *  vars       { common, theme: { light, dark } }：值里引用项目的变量；动作结果随主题不同的放进对应主题块
 *  tokens     tokens.json 里 component.<组件> 下的对象；themeTokens 是要补进 semantic.theme.<主题>.color 的新令牌
 *  color      每个变体 × 槽位 × 主题的基础角色，与每个状态的解析结果（文档与预览用）
 */
export function emitComponent(component, preset, snapped, r) {
  const modes = Object.keys(r.themes)
  const common = {}; const theme = Object.fromEntries(modes.map((m) => [m, {}]))
  const tokens = {}; const themeTokens = Object.fromEntries(modes.map((m) => [m, {}]))
  const color = {}; const checks = []; const notes = []
  const schema = SCHEMAS[component]
  const lab = COMPONENT_LABEL[component]
  const extra = (m, name, hex) => { theme[m][name] = hex; themeTokens[m][name.replace(/^--color-/, '')] = { $type: 'color', $value: hex } }

  for (const it of snapped.items) { common[it.var] = it.css; put(tokens, it.path, it.dtcg) }

  const lowBase = []; const lowState = []; const flat = []
  for (const [variant, rec] of Object.entries(preset.variants || {})) {
    // 实心的语义色填充（危险按钮等）配 on-accent 文字时，换成这个色系自己的 on-<色系>：深色模式里语义色是亮色，白字不够
    let textRole = rec.text === 'on-accent' && (isSolidSemantic(rec.fill) || isSolidNeutral(rec.fill)) ? `on-${rec.fill}` : rec.text
    // 色系文字压在淡色 / 灰色填充上对比度不到 4.5：改用深一档（暗色里亮一档）的 <角色>-strong，保留「彩色文字」的样子
    if ('fill' in rec && 'text' in rec && variant !== 'disabled' && strongOf(textRole)) {
      const worst = (role) => Math.min(...modes.map((m) => contrast(roleHex(role, m, r), roleHex(rec.fill, m, r) || r.themes[m].surface1)))
      const stronger = strongOf(textRole)
      if (worst(textRole) < THRESHOLDS.textContrast && worst(stronger) > worst(textRole)) {
        notes.push(`${lab}（${variantLabel(component, variant)}）：文字（${textRole}）压在 ${rec.fill} 上对比度只有 ${worst(textRole).toFixed(2)}:1，已改用深一档的 ${stronger}（${worst(stronger).toFixed(2)}:1）`)
        textRole = stronger
      }
    }
    if (textRole !== rec.text) for (const m of modes) extra(m, `--color-${textRole}`, roleHex(textRole, m, r))
    const base = { ...rec, ...('text' in rec ? { text: textRole } : {}) }
    color[variant] = { base: {}, states: {} }

    for (const slot of schema.variants.slots) {
      if (!(slot in base)) continue
      const role = base[slot]
      common[varName(component, variant, slot)] = slotCss(slot, role)
      color[variant].base[slot] = Object.fromEntries(modes.map((m) => [m, { role, css: slotCss(slot, role), hex: COLOR_SLOTS.has(slot) ? roleHex(role, m, r) : null }]))
      put(tokens, [variant, slot], COLOR_SLOTS.has(slot) ? colorToken(Object.fromEntries(modes.map((m) => [m, roleCss(role)])), modes) : shadowToken(role, modes))
    }
    // 默认态：文字对填充 ≥ 4.5
    if ('text' in base && 'fill' in base && variant !== 'disabled') {
      for (const m of modes) {
        const ratio = contrast(roleHex(base.text, m, r), roleHex(base.fill, m, r) || r.themes[m].surface1)
        if (ratio < THRESHOLDS.textContrast) lowBase.push(`${variant} 默认（${MODE_LABEL[m]}）${ratio.toFixed(2)}:1`)
      }
    }

    for (const [state, byMode] of Object.entries(rec.states || {})) {
      const perSlot = {}
      for (const m of modes) {
        const moves = byMode[m] || {}
        const resolved = {}
        for (const slot of schema.variants.slots) {
          if (!(slot in base) || moves[slot] == null) continue
          const mv = moves[slot]
          if (!COLOR_SLOTS.has(slot)) { if (mv.startsWith('shadow:')) resolved[slot] = { role: mv.slice(7), css: shadowCss(mv.slice(7)), extra: {} }; continue }
          const c = resolveColor(base[slot], mv, SLOT_KIND[slot], m, r)
          if (c.flipped) notes.push(`${lab}（${variantLabel(component, variant)}）的${STATE_LABEL[state]}${SLOT_LABEL[slot]}：${base[slot]} 在色阶上已经到头，库的方向（${mv === 'up' ? '亮' : '暗'}一档）走不动，改成相反方向（在${MODE_LABEL[m]}色主题里）`)
          if (c.css !== roleCss(base[slot])) resolved[slot] = c
        }
        // 文字对填充：状态态要求 ≥ 3；按库的方向（亮一档）不够时，试一次相反方向，仍不够就记下来让校验报错
        if ('text' in base && 'fill' in base && variant !== 'disabled') {
          const hexOf = (slot) => resolved[slot]?.hex ?? roleHex(base[slot], m, r)
          const ratioNow = () => contrast(hexOf('text'), hexOf('fill') || r.themes[m].surface1)
          if (ratioNow() < THRESHOLDS.stateTextContrast && (moves.fill === 'up' || moves.fill === 'down')) {
            const flipped = resolveColor(base.fill, moves.fill === 'up' ? 'down' : 'up', 'fill', m, r)
            const keep = resolved.fill
            resolved.fill = flipped
            if (ratioNow() >= THRESHOLDS.stateTextContrast) notes.push(`${lab}（${variantLabel(component, variant)}）的${STATE_LABEL[state]}填充按库的方向（${moves.fill === 'up' ? '亮' : '暗'}一档）与文字的对比度不到 3:1，已改成相反方向（在${MODE_LABEL[m]}色主题里）`)
            else resolved.fill = keep
          }
          if (ratioNow() < THRESHOLDS.stateTextContrast) lowState.push(`${variant} ${STATE_LABEL[state]}（${MODE_LABEL[m]}）${ratioNow().toFixed(2)}:1`)
        }
        for (const [slot, c] of Object.entries(resolved)) { (perSlot[slot] ??= {})[m] = c; for (const [k, v] of Object.entries(c.extra || {})) extra(m, k, v) }
      }
      for (const [slot, byM] of Object.entries(perSlot)) {
        const name = varName(component, variant, slot, state)
        const cssBy = Object.fromEntries(modes.map((m) => [m, byM[m]?.css ?? slotCss(slot, base[slot])]))
        if (modes.every((m) => cssBy[m] === cssBy[modes[0]])) common[name] = cssBy[modes[0]]
        else for (const m of modes) theme[m][name] = cssBy[m]
        put(tokens, [variant, state, slot], COLOR_SLOTS.has(slot) ? colorToken(cssBy, modes) : { $type: 'shadow', $value: cssBy[modes[0]] })
      }
      color[variant].states[state] = perSlot
      // 这个状态在项目的所有主题里都没有声明动作（只在另一个主题里有，例如只有暗色的项目遇到只有亮色动作的悬停）：不是「没有可见变化」，是这个项目里没有这个状态
      const declared = modes.some((m) => Object.keys(byMode[m] || {}).length > 0)
      if (declared && Object.keys(perSlot).length === 0) flat.push(`${variant} ${STATE_LABEL[state]}`)
    }
  }

  // 状态动作的方向在亮暗两套里可以不同（Semi：亮色悬停暗一档、暗色亮一档），--color-<角色>-up|down 于是只在用到它的主题里产出；
  // 但 DESIGN-SYSTEM.md 的状态矩阵与 components.json 按名字列出它们，页面会直接引用——只在一个主题块里有的话，另一个主题里会静默继承 :root 的值。
  // 所以任一主题里产出过的，每个主题都要有：缺的那个主题里按同一方向取该主题色阶上的相邻一档（到头夹住）
  const dirTokens = new Set(modes.flatMap((m) => Object.keys(theme[m]).filter((n) => DIR_TOKEN.test(n))))
  for (const name of dirTokens) {
    const [, role, dir] = DIR_TOKEN.exec(name)
    for (const m of modes) if (!(name in theme[m])) extra(m, name, stepHex(role, dir, m, r))
  }

  // 焦点环
  if (preset.focus) {
    const f = preset.focus
    const alpha = fixRingAlpha(f.alpha, modes, r, (a) => notes.push(`${lab}的焦点环按库的样式只有 ${Math.round(f.alpha * 100)}% 的强度，对背景的对比度不到 3:1，已加深到 ${Math.round(a * 100)}%`))
    const ring = ringCss(alpha)
    common[`--c-${component}-focus-outline`] = f.kind === 'outline' ? `${f.width}px solid ${ring}` : 'none'
    common[`--c-${component}-focus-offset`] = `${f.kind === 'outline' ? f.offset : 0}px`
    common[`--c-${component}-focus-shadow`] = f.kind === 'shadow' ? `0 0 0 ${f.width}px ${ring}` : 'none'
    put(tokens, ['focus'], { $type: 'other', $value: { kind: f.kind, width: `${f.width}px`, offset: `${f.offset}px`, alpha } })
    color.focus = { kind: f.kind, width: f.width, offset: f.offset, alpha }
  }
  // 禁用
  if (preset.disabled) {
    color.disabled = preset.disabled.kind
    if (preset.disabled.kind === 'opacity') common[`--c-${component}-disabled-opacity`] = 'var(--opacity-disabled)'
    else {
      // 换灰的写法：中性底的变体换成 surface-2 底、text-3 字；有色填充的变体（主要 / 危险 / 已选 / 开）保持色相，只降透明度。
      // 项目里 text-3 仍是可读的三级文字，光换色看不出「禁用」，所以两种情况都再叠一层「弱化」透明度
      common[`--c-${component}-disabled-opacity`] = 'var(--opacity-muted)'
      for (const [variant, rec] of Object.entries(preset.variants || {})) {
        if (schema.variants.static?.includes(variant)) continue // 下拉面板 / 选项没有禁用态
        if (!('fill' in rec) || !NEUTRAL_FILLS.has(rec.fill)) continue
        common[`${varName(component, variant, 'fill')}-disabled`] = rec.fill === 'transparent' ? 'transparent' : 'var(--color-surface-2)'
        if ('text' in rec) common[`${varName(component, variant, 'text')}-disabled`] = 'var(--color-text-3)'
      }
    }
  }

  checks.push({ id: `cmp-contrast-text:${component}`, label: `${lab}：文字对填充（默认 ≥ ${THRESHOLDS.textContrast}，悬停 / 按下 ≥ ${THRESHOLDS.stateTextContrast}）`, ok: lowBase.length + lowState.length === 0, detail: lowBase.length + lowState.length ? [...lowBase, ...lowState].join('；') : '通过' })
  if (preset.focus) {
    const worst = Math.min(...modes.map((m) => ringContrast(color.focus.alpha, m, r)))
    checks.push({ id: `cmp-contrast-ring:${component}`, label: `${lab}：焦点环对背景 ≥ ${THRESHOLDS.ringContrast}`, ok: worst >= THRESHOLDS.ringContrast, detail: `${worst.toFixed(2)}:1` })
  }
  checks.push({ id: `cmp-state-distinct:${component}`, label: `${lab}：悬停 / 按下相对默认态可辨`, ok: flat.length === 0, detail: flat.length ? `没有可见变化：${flat.join('、')}` : '通过' })
  // 下面三项构造上成立，是给以后改吸附规则的人留的回归保险：吸附后的尺寸档递增、几何值都在项目阶梯上、每个被套用的槽位都有变量
  const notMono = notIncreasing(snapped.items)
  checks.push({ id: `cmp-size-mono:${component}`, label: `${lab}：吸附后的尺寸档严格递增`, ok: notMono.length === 0, detail: notMono.length ? notMono.join('；') : '通过' })
  const off = snapped.items.filter((it) => offScale(it, r)).map((it) => `${it.var} = ${it.to}`)
  checks.push({ id: `cmp-on-scale:${component}`, label: `${lab}：吸附后的几何值都在项目阶梯上`, ok: off.length === 0, detail: off.length ? off.join('；') : '通过' })
  const noVar = []
  for (const [variant, rec] of Object.entries(preset.variants || {})) for (const slot of schema.variants.slots) if (slot in rec && !(varName(component, variant, slot) in common)) noVar.push(varName(component, variant, slot))
  checks.push({ id: `cmp-vars-complete:${component}`, label: `${lab}：每个被套用的槽位都有变量`, ok: noVar.length === 0, detail: noVar.length ? `缺：${noVar.join('、')}` : '通过' })
  return { vars: { common, theme }, tokens, themeTokens, color, checks, notes }
}

export { hexToOklch }
