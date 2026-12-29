// 几何吸附：把预设里的数值落到项目令牌阶梯上，并记录偏差与「与形状 / 密度不搭」的提醒。
// 随密度走的量（高、字号）按档位映射到项目的小 / 中 / 大，不取「最近」；形状类的量（圆角、字重、边框宽）取项目阶梯里最近的一档。
import { SPACE_SCALE, RADIUS_NAMES } from '../derive.mjs'
import { COMPONENT_LABEL, THRESHOLDS, TIER_KEYS } from './vocab.mjs'

const kebab = { height: 'height', padX: 'padx', padY: 'pady', fontSize: 'fs', radius: 'radius', weight: 'weight', borderWidth: 'border-width', box: 'box', trackW: 'track-w', trackH: 'track-h', knob: 'knob',
  size: 'size', headHeight: 'head-height', headPad: 'head-padx', titleFontSize: 'title-fs', titleWeight: 'title-weight',
  rowHeight: 'row-height', headWeight: 'head-weight', columnBorder: 'column-border-width', gap: 'gap', opacity: 'opacity' }
const even = (n) => Math.round(n / 2) * 2
const px = (n) => ({ $type: 'dimension', $value: `${n}px` })

/** 候选里取最接近的；距离相等取较小的（候选按升序给） */
function nearest(value, candidates) {
  return candidates.reduce((best, c) => (Math.abs(c.value - value) < Math.abs(best.value - value) ? c : best))
}
const levelOf = (by) => (by <= THRESHOLDS.logPx ? 'log' : by <= THRESHOLDS.tablePx ? 'table' : 'warn')

/** 项目的圆角候选：按像素值升序、同值取第一个名字 */
function radiusCandidates(r) {
  const seen = new Set()
  return RADIUS_NAMES.map((name) => ({ name, value: r.radius[name] })).filter((c) => (seen.has(c.value) ? false : seen.add(c.value))).sort((a, b) => a.value - b.value)
}


/**
 * 吸附规则（按规则名，不按字段名硬编码）：ctl-tier / fs-tier 按档位映射；space 取最近间距；ctl 取最近控件高；font 取最近字阶；even 偶数 px。
 * 默认：height→ctl-tier、fontSize→fs-tier、padX / padY→space，其余→even。标签不是控件（高度不跟密度档位走），卡片头部没有对应的项目令牌，选项行高跟密度（取最近的控件高）。
 */
const RULE_DEFAULT = { height: 'ctl-tier', fontSize: 'fs-tier', padX: 'space', padY: 'space', headPad: 'space' }
const RULE_OVERRIDE = { tag: { height: 'even', fontSize: 'font' }, card: { headHeight: 'even', titleFontSize: 'font' }, modal: { titleFontSize: 'font' } }
/** 一次性字段（选择器的箭头 / 面板 / 选项、标签的关闭钮、输入框的多行）的规则 */
const EXTRA_RULE = { select: { arrow: { size: 'even' }, panel: { radius: 'radius', padY: 'space' }, option: { height: 'ctl', padX: 'space', fontSize: 'font' } }, tag: { close: { size: 'even' } },
  table: { empty: { padY: 'space' } }, modal: { close: { size: 'even' }, footer: { gap: 'space' }, mask: { opacity: 'opacity' } } }
/** 一次性字段的变量名不是 --c-<组件>-<键>-<字段> 的：遮罩的值本身就是颜色，叫 --c-modal-mask */
const EXTRA_VAR = { 'modal.mask.opacity': '--c-modal-mask' }
const ruleOf = (component, field) => RULE_OVERRIDE[component]?.[field] ?? RULE_DEFAULT[field] ?? 'even'

/** 项目里该组件的「默认圆角」：设计流程现有的写法（按钮、输入框取 radius-sm），没有默认的组件不查 */
const DEFAULT_RADIUS_NAME = { button: 'sm', input: 'sm', select: 'sm', card: 'lg' } // 表格 / 对话框不提醒形状：成熟库的圆角（0–12px）本来就不是项目的 radius-md / xl，提醒会对每个库都触发


/** 按规则名把一个数值落到项目令牌上，返回条目（不含 path / var，由调用方补）。tier 只在 *-tier 规则里用 */
function byRule(rule, field, v, tier, r, nameOf, pathOf) {
  const base = (patch) => ({ rule, path: pathOf ? pathOf(field, tier) : undefined, var: nameOf ? nameOf(field, tier) : undefined, from: v, ...patch })
  if (rule === 'ctl-tier') return base({ css: `var(--ctl-h-${tier})`, dtcg: { $type: 'dimension', $value: `{semantic.ctl.${tier}}` }, to: r.ctl[tier] })
  if (rule === 'fs-tier') return base({ css: `var(--fs-${tier})`, dtcg: { $type: 'dimension', $value: `{semantic.fontSize.${tier}}` }, to: r.sizes[tier] })
  if (rule === 'space') { const c = nearest(v, SPACE_SCALE.map((value) => ({ value }))); return base({ css: `var(--space-${c.value})`, dtcg: { $type: 'dimension', $value: `{primitive.space.${c.value}}` }, to: c.value }) }
  if (rule === 'ctl') { const c = nearest(v, Object.entries(r.ctl).map(([name, value]) => ({ name, value })).sort((a, b) => a.value - b.value)); return base({ css: `var(--ctl-h-${c.name})`, dtcg: { $type: 'dimension', $value: `{semantic.ctl.${c.name}}` }, to: c.value }) }
  if (rule === 'font') { const c = nearest(v, Object.entries(r.sizes).map(([name, value]) => ({ name, value })).sort((a, b) => a.value - b.value)); return base({ css: `var(--fs-${c.name})`, dtcg: { $type: 'dimension', $value: `{semantic.fontSize.${c.name}}` }, to: c.value }) }
  if (rule === 'radius') { const c = nearest(v, radiusCandidates(r)); return base({ css: `var(--radius-${c.name})`, dtcg: { $type: 'dimension', $value: `{semantic.radius.${c.name}}` }, to: c.value }) }
  if (rule === 'opacity') { const to = Math.round(v * 100) / 100; return base({ css: `color-mix(in srgb, #000 ${Math.round(to * 100)}%, transparent)`, dtcg: { $type: 'number', $value: to }, to }) } // 遮罩：黑色按不透明度混合
  const to = even(v) // even：没有对应的项目令牌，取偶数 px 原样落下
  return base({ css: `${to}px`, dtcg: px(to), to })
}

/**
 * 把一个组件的预设吸附到项目上。
 * 返回 { items, deviations, alignment, notes }
 *   items      几何条目 { path, var, css, dtcg, from, to }：path 是 component.<组件> 之下的路径，var 是 tokens.css 变量名
 *   deviations 偏差 { component, slot, from, to, by, level }，level = log | table | warn
 *   alignment  { component, kind: 'shape' | 'density', message }
 *   notes      给人看的补充说明（例如库的 xs 档并入了 sm）
 */
export function snapComponent(component, preset, r) {
  const items = []; const deviations = []; const alignment = []; const notes = []
  const add = (item, slotLabel) => {
    items.push(item)
    if (typeof item.from === 'number' && typeof item.to === 'number' && item.from !== item.to) {
      const by = Math.abs(item.to - item.from)
      const isWeight = /weight$/i.test(slotLabel) // 字重差一档 100 不是 100px：不带单位，也不算要留意的大偏差
      deviations.push({ component, slot: slotLabel, from: item.from, to: item.to, by, ...(isWeight ? { unit: '' } : {}), level: isWeight ? 'log' : levelOf(by) })
    }
  }
  const name = (slot, size) => `--c-${component}-${kebab[slot]}${size ? `-${size}` : ''}`
  const pathOf = (slot, size) => (size ? ['size', size, slot] : [slot])

  // 尺寸档
  const sizes = preset.sizes || {}
  for (const tier of TIER_KEYS) {
    const s = sizes[tier]
    if (!s) continue
    for (const field of Object.keys(s)) {
      const v = s[field]
      const label = `${field}（${tier}）`
      const it = byRule(ruleOf(component, field), field, v, tier, r, name, pathOf)
      add(it, label)
    }
  }
  if (preset.merged?.length) notes.push(`${COMPONENT_LABEL[component]}：库的 ${preset.merged.join(' / ')} 档并入相邻的小 / 大档（本版本只有小 / 中 / 大三档）`)

  // 形状类
  const shape = preset.shape || {}
  if ('radius' in shape && shape.radius === 0 && (component === 'table' || component === 'modal')) {
    items.push({ path: ['radius'], var: name('radius'), css: '0px', dtcg: px(0), from: 0, to: 0 }) // 方角表格 / 对话框：圆角阶梯里没有 0，不能吸成 4px
  } else if ('radius' in shape) {
    const refSize = sizes.md?.height ?? sizes.md?.box ?? sizes.md?.trackH
    if (shape.radius === 'pill' || (refSize && shape.radius >= refSize / 2)) {
      items.push({ path: ['radius'], var: name('radius'), css: 'var(--radius-pill)', dtcg: { $type: 'dimension', $value: '{semantic.radius.pill}' }, from: shape.radius, to: 'pill' })
    } else {
      const c = nearest(shape.radius, radiusCandidates(r))
      add({ path: ['radius'], var: name('radius'), css: `var(--radius-${c.name})`, dtcg: { $type: 'dimension', $value: `{semantic.radius.${c.name}}` }, from: shape.radius, to: c.value }, 'radius')
    }
  }
  for (const wf of ['weight', 'titleWeight', 'headWeight']) if (wf in shape) {
    const c = nearest(shape[wf], Object.entries(r.weights).map(([n, value]) => ({ name: n, value })).sort((a, b) => a.value - b.value))
    add({ path: [wf], var: name(wf), css: `var(--fw-${c.name})`, dtcg: { $type: 'fontWeight', $value: `{semantic.fontWeight.${c.name}}` }, from: shape[wf], to: c.value }, wf)
  }
  if ('borderWidth' in shape) {
    const to = shape.borderWidth >= 0.5 ? 1 : 0 // 项目只有 1px 与无边框两种：半像素的发丝线（iOS 风格）按 1px 画，不能变成没有边框
    add({ path: ['borderWidth'], var: name('borderWidth'), css: `${to}px`, dtcg: px(to), from: shape.borderWidth, to }, 'borderWidth')
  }
  if ('columnBorder' in shape) {
    const to = shape.columnBorder >= 0.5 ? 1 : 0 // 同边框宽：半像素发丝线按 1px 画
    add({ path: ['columnBorder'], var: name('columnBorder'), css: `${to}px`, dtcg: px(to), from: shape.columnBorder, to }, 'columnBorder')
  }
  // 多行输入框的纵向内边距等一次性字段
  if (component === 'input' && preset.textarea?.padY !== undefined) {
    const c = nearest(preset.textarea.padY, SPACE_SCALE.map((value) => ({ value })))
    add({ path: ['textarea', 'padY'], var: '--c-input-textarea-pady', css: `var(--space-${c.value})`, dtcg: { $type: 'dimension', $value: `{primitive.space.${c.value}}` }, from: preset.textarea.padY, to: c.value }, 'textarea.padY')
  }

  // 阶段 2 的一次性字段：选择器的箭头 / 面板 / 选项、标签的关闭钮
  for (const [key, fields] of Object.entries(EXTRA_RULE[component] || {})) {
    for (const [field, rule] of Object.entries(fields)) {
      const v = preset[key]?.[field]
      if (v === undefined) continue
      const it = byRule(rule, field, v, null, r)
      add({ ...it, path: [key, field], var: EXTRA_VAR[`${component}.${key}.${field}`] ?? `--c-${component}-${key}-${kebab[field]}` }, `${key}.${field}`)
    }
  }

  // 与形状 / 密度不搭的提醒（比的是库的原值，不是吸附后的值）
  const label = COMPONENT_LABEL[component]
  const defRadius = DEFAULT_RADIUS_NAME[component]
  if (defRadius && typeof shape.radius === 'number' && Math.abs(shape.radius - r.radius[defRadius]) >= THRESHOLDS.radiusMismatch) {
    alignment.push({ component, kind: 'shape', message: `${label}：库的圆角 ${shape.radius}px，项目里${label}默认圆角 ${r.radius[defRadius]}px，相差 ${Math.abs(shape.radius - r.radius[defRadius])}px，与你选的形状不搭` })
  }
  const md = sizes.md
  if (md && typeof md.height === 'number' && component !== 'switch' && component !== 'tag') {
    if (Math.abs(md.height - r.ctl.md) > THRESHOLDS.heightMismatch) alignment.push({ component, kind: 'density', message: `${label}：库的中档高度 ${md.height}px，项目控件中档 ${r.ctl.md}px，相差 ${Math.abs(md.height - r.ctl.md)}px，与你选的密度不搭` })
    else if (typeof md.fontSize === 'number' && Math.abs(md.fontSize - r.sizes.md) >= THRESHOLDS.fontMismatch) alignment.push({ component, kind: 'density', message: `${label}：库的中档字号 ${md.fontSize}px，项目正文 ${r.sizes.md}px，相差 ${Math.abs(md.fontSize - r.sizes.md)}px，与你选的密度不搭` })
  }
  return { items, deviations, alignment, notes }
}
