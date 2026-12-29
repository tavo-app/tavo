// preview.html 里的「组件样式」面板：用项目令牌渲染各组件的各变体与状态（强制状态用内联样式，不依赖真实悬停）。
// 只引用生成的变量（--c-<组件>-…）与项目令牌；文字按锚点的 lang 出中文或英文。HTML 与主题无关，亮暗两个面板共用同一份，靠各自的变量作用域换色。
import { variantVar } from './vocab.mjs'
const T = {
  zh: {
    title: '组件样式', note: '参考成熟库的预设，按你的令牌吸附',
    comp: { button: '按钮', input: '输入框', checkbox: '复选框', radio: '单选框', switch: '开关', select: '下拉选择器', tag: '标签', card: '卡片', table: '表格', modal: '对话框' },
    state: { default: '默认', hover: '悬停', active: '按下', focus: '聚焦', disabled: '禁用' },
    variant: { primary: '主要', default: '默认', outline: '线框', text: '文字', danger: '危险', error: '错误', disabled: '禁用', unchecked: '未选', checked: '已选', indeterminate: '半选', off: '关', on: '开', panel: '面板', option: '选项', optionSelected: '已选选项', success: '成功', warning: '警告', self: '卡片', head: '头部', cell: '单元格', row: '行' },
    label: '按钮', placeholder: '请输入', pick: '请选择', optionA: '选项一', optionB: '选项二', optionC: '选项三', tag: '标签', cardTitle: '卡片标题', cardBody: '卡片内容',
    colName: '名称', colStatus: '状态', colOwner: '负责人', rowA: '项目甲', rowB: '项目乙', rowC: '项目丙', statusOn: '运行中', statusOff: '已停止', ownerA: '小李', ownerB: '小王', ownerC: '小张', empty: '暂无数据',
    modalTitle: '对话框标题', modalBody: '这里是对话框的内容。', cancel: '取消', ok: '确定', hoverRow: '悬停行',
  },
  en: {
    title: 'Components', note: 'Presets from a mature library, snapped to your tokens',
    comp: { button: 'Button', input: 'Input', checkbox: 'Checkbox', radio: 'Radio', switch: 'Switch', select: 'Select', tag: 'Tag', card: 'Card', table: 'Table', modal: 'Modal' },
    state: { default: 'Default', hover: 'Hover', active: 'Active', focus: 'Focus', disabled: 'Disabled' },
    variant: { primary: 'Primary', default: 'Default', outline: 'Outline', text: 'Text', danger: 'Danger', error: 'Error', disabled: 'Disabled', unchecked: 'Unchecked', checked: 'Checked', indeterminate: 'Indeterminate', off: 'Off', on: 'On', panel: 'Panel', option: 'Option', optionSelected: 'Selected option', success: 'Success', warning: 'Warning', self: 'Card', head: 'Head', cell: 'Cell', row: 'Row' },
    pick: 'Select', optionA: 'Option A', optionB: 'Option B', optionC: 'Option C', tag: 'Tag', cardTitle: 'Title', cardBody: 'Body',
    colName: 'Name', colStatus: 'Status', colOwner: 'Owner', rowA: 'Alpha', rowB: 'Beta', rowC: 'Gamma', statusOn: 'Running', statusOff: 'Stopped', ownerA: 'Lee', ownerB: 'Wang', ownerC: 'Zhang', empty: 'No data',
    modalTitle: 'Dialog title', modalBody: 'Dialog content goes here.', cancel: 'Cancel', ok: 'OK', hoverRow: 'Hover row',
    label: 'OK', placeholder: 'Name', // 英文样例字要短：面板只有 428px 宽，五个状态格摆不下就换行，难看
  },
}
export const previewText = (lang) => T[lang === 'en' ? 'en' : 'zh']

export const PREVIEW_CSS = `.cmp{display:grid;gap:var(--gap-section)}
.cmp-block{display:grid;gap:var(--space-8)}.cmp-block>b{font-size:var(--fs-2xs);color:var(--color-text-3);font-weight:var(--fw-medium)}
.cmp-row{display:flex;flex-wrap:wrap;gap:var(--gap-item);align-items:flex-end}
.cmp-cell{display:grid;gap:var(--space-4);justify-items:start}.cmp-cell>code{font-size:var(--fs-2xs)}
.cmp-btn,.cmp-input{display:inline-flex;align-items:center;box-sizing:border-box;white-space:nowrap}.cmp-btn{justify-content:center}
.cmp-input{min-width:var(--space-64);color:var(--color-text-3)}
.cmp-check{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box}.cmp-check svg{width:70%;height:70%}.cmp-check i{display:block;border-radius:50%;width:40%;height:40%}
.cmp-sw{position:relative;display:inline-block;box-sizing:border-box}.cmp-sel{display:inline-flex;align-items:center;box-sizing:border-box;min-width:var(--space-64);white-space:nowrap}.cmp-panel{display:inline-grid;box-sizing:border-box;min-width:var(--space-64)}.cmp-opt{display:flex;align-items:center;box-sizing:border-box;white-space:nowrap}
.cmp-tag{display:inline-flex;align-items:center;gap:var(--space-4);box-sizing:border-box;white-space:nowrap}.cmp-card{display:grid;box-sizing:border-box;min-width:var(--space-64)}.cmp-card>div{display:flex;align-items:center;box-sizing:border-box}
.cmp-table{display:inline-grid;box-sizing:border-box;min-width:var(--space-64);overflow:hidden}.cmp-tr{display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}.cmp-tr>span{display:flex;align-items:center;box-sizing:border-box;white-space:nowrap}
.cmp-mask{display:grid;place-items:center;box-sizing:border-box;padding:var(--space-16)}.cmp-modal{display:grid;box-sizing:border-box;width:100%;max-width:280px;overflow:hidden}.cmp-modal>div{display:flex;align-items:center;box-sizing:border-box}
.cmp-sw i{position:absolute;top:50%;transform:translateY(-50%);display:block;border-radius:50%}`

/** 这个变体在某个状态下用到的变量 → 内联样式片段。has(变量名) 判断变量是否存在 */
function colors(has, component, variant, state, slots) {
  const out = {}
  for (const slot of slots) {
    const base = `--c-${component}-${variantVar(variant)}-${slot}`
    const st = state === 'hover' || state === 'active' || state === 'focus' ? `${base}-${state}` : null
    const dis = state === 'disabled' ? `${base}-disabled` : null
    out[slot] = dis && has(dis) ? `var(${dis})` : st && has(st) ? `var(${st},var(${base}))` : has(base) ? `var(${base})` : null
  }
  return out
}
const focusStyle = (has, component) => (has(`--c-${component}-focus-outline`) ? `outline:var(--c-${component}-focus-outline);outline-offset:var(--c-${component}-focus-offset);box-shadow:var(--c-${component}-focus-shadow);` : '')
const disabledStyle = (has, component) => (has(`--c-${component}-disabled-opacity`) ? `opacity:var(--c-${component}-disabled-opacity);` : '')
const STATES = ['default', 'hover', 'active', 'focus', 'disabled']
/**
 * 这一列要不要摆：默认态总摆；悬停 / 按下 / 聚焦要这个变体真的有对应的变量（移动端库没有悬停，摆出来只是重复默认态）；
 * 聚焦还有一种情况：库有焦点环（Arco 的输入框没有环，但聚焦会换底色与边框，靠槽位变量认）；禁用要有禁用的变量或透明度
 */
function stateShown(has, component, variant, state, slots) {
  if (state === 'default') return true
  if (state === 'disabled') return has(`--c-${component}-disabled-opacity`) || slots.some((slot) => has(`--c-${component}-${variant}-${slot}-disabled`))
  if (state === 'focus' && has(`--c-${component}-focus-outline`)) return true
  return slots.some((slot) => has(`--c-${component}-${variant}-${slot}-${state}`))
}

function cell(caption, inner) { return `<div class="cmp-cell">${inner}<code>${caption}</code></div>` }

function buttonRows(a, has, t) {
  const rows = []
  for (const variant of Object.keys(a.preset.variants || {})) {
    const cells = STATES.filter((s) => stateShown(has, 'button', variant, s, ['fill', 'text', 'border', 'shadow'])).map((state) => {
      const c = colors(has, 'button', variant, state, ['fill', 'text', 'border', 'shadow'])
      const style = `height:var(--c-button-height-md);padding:0 var(--c-button-padx-md);border-radius:var(--c-button-radius);font:var(--c-button-weight) var(--c-button-fs-md) var(--font-sans);border:var(--c-button-border-width) solid ${c.border ?? 'transparent'};background:${c.fill ?? 'transparent'};color:${c.text ?? 'inherit'};box-shadow:${c.shadow ?? 'none'};${state === 'focus' ? focusStyle(has, 'button') : ''}${state === 'disabled' ? disabledStyle(has, 'button') : ''}`
      return cell(t.state[state], `<span class="cmp-btn" style="${style}">${t.label}</span>`)
    })
    rows.push(`<div class="cmp-row">${cells.join('')}<code>${t.variant[variant] ?? variant}</code></div>`)
  }
  return rows
}
function inputRows(a, has, t) {
  const rows = []
  for (const variant of Object.keys(a.preset.variants || {})) {
    const states = variant === 'default' ? STATES.filter((s) => s !== 'active') : variant === 'disabled' ? ['disabled'] : ['default']
    const cells = states.filter((s) => stateShown(has, 'input', variant, s, ['fill', 'text', 'border', 'placeholder', 'shadow'])).map((state) => {
      const c = colors(has, 'input', variant, state, ['fill', 'text', 'border', 'placeholder', 'shadow'])
      const style = `height:var(--c-input-height-md);padding:0 var(--c-input-padx-md);border-radius:var(--c-input-radius);font:var(--fs-md) var(--font-sans);border:var(--c-input-border-width) solid ${c.border ?? 'transparent'};background:${c.fill ?? 'transparent'};color:${c.placeholder ?? c.text ?? 'inherit'};box-shadow:${c.shadow ?? 'none'};${state === 'focus' ? focusStyle(has, 'input') : ''}${state === 'disabled' ? disabledStyle(has, 'input') : ''}`
      return cell(t.state[state], `<span class="cmp-input" style="${style}">${t.placeholder}</span>`)
    })
    rows.push(`<div class="cmp-row">${cells.join('')}<code>${t.variant[variant] ?? variant}</code></div>`)
  }
  return rows
}
function checkRows(a, has, t, component) {
  const rows = []
  for (const variant of Object.keys(a.preset.variants || {})) {
    const cells = STATES.filter((s) => s !== 'active' && stateShown(has, component, variant, s, ['fill', 'border', 'mark'])).map((state) => {
      const c = colors(has, component, variant, state, ['fill', 'border', 'mark'])
      const round = component === 'radio' ? 'border-radius:var(--c-radio-radius);' : `border-radius:var(--c-${component}-radius);`
      const style = `width:var(--c-${component}-box-md);height:var(--c-${component}-box-md);${round}border:var(--c-${component}-border-width) solid ${c.border ?? 'transparent'};background:${c.fill ?? 'transparent'};${state === 'focus' ? focusStyle(has, component) : ''}${state === 'disabled' ? disabledStyle(has, component) : ''}`
      const mark = c.mark ?? 'currentColor'
      const inner = variant === 'checked' ? (component === 'radio' ? `<i style="background:${mark}"></i>` : `<svg viewBox="0 0 12 12"><path d="M2.5 6.2l2.2 2.2 4.8-5" fill="none" stroke="${mark}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`)
        : variant === 'indeterminate' ? `<svg viewBox="0 0 12 12"><path d="M3 6h6" fill="none" stroke="${mark}" stroke-width="1.6" stroke-linecap="round"/></svg>` : ''
      return cell(t.state[state], `<span class="cmp-check" style="${style}">${inner}</span>`)
    })
    rows.push(`<div class="cmp-row">${cells.join('')}<code>${t.variant[variant] ?? variant}</code></div>`)
  }
  return rows
}
function switchRows(a, has, t) {
  const rows = []
  for (const variant of Object.keys(a.preset.variants || {})) {
    const cells = ['default', 'hover', 'focus', 'disabled'].filter((s) => stateShown(has, 'switch', variant, s, ['fill', 'knob', 'knobShadow'])).map((state) => {
      const c = colors(has, 'switch', variant, state, ['fill', 'knob', 'knobShadow'])
      const style = `width:var(--c-switch-track-w-md);height:var(--c-switch-track-h-md);border-radius:var(--radius-pill);background:${c.fill ?? 'var(--color-surface-3)'};${state === 'focus' ? focusStyle(has, 'switch') : ''}${state === 'disabled' ? disabledStyle(has, 'switch') : ''}`
      const side = variant === 'on' ? 'right' : 'left'
      const knob = `${side}:calc((var(--c-switch-track-h-md) - var(--c-switch-knob-md)) / 2);width:var(--c-switch-knob-md);height:var(--c-switch-knob-md);background:${c.knob ?? 'var(--color-surface-1)'};box-shadow:${c.knobShadow ?? 'none'}`
      return cell(t.state[state], `<span class="cmp-sw" style="${style}"><i style="${knob}"></i></span>`)
    })
    rows.push(`<div class="cmp-row">${cells.join('')}<code>${t.variant[variant] ?? variant}</code></div>`)
  }
  return rows
}
function selectRows(a, has, t) {
  const rows = []
  const trig = ['fill', 'text', 'border', 'placeholder', 'shadow']
  const states = (v) => (v === 'default' ? STATES.filter((s) => s !== 'active') : ['disabled'])
  for (const variant of ['default', 'disabled'].filter((v) => a.preset.variants?.[v])) {
    const cells = states(variant).filter((s) => stateShown(has, 'select', variant, s, trig)).map((state) => {
      const c = colors(has, 'select', variant, state, trig)
      const style = `height:var(--c-select-height-md);padding:0 var(--c-select-padx-md);border-radius:var(--c-select-radius);font:var(--fs-md) var(--font-sans);border:var(--c-select-border-width) solid ${c.border ?? 'transparent'};background:${c.fill ?? 'transparent'};color:${c.placeholder ?? c.text ?? 'inherit'};${state === 'focus' ? focusStyle(has, 'select') : ''}${state === 'disabled' ? disabledStyle(has, 'select') : ''}`
      return cell(t.state[state], `<span class="cmp-sel" style="${style}">${t.pick}</span>`)
    })
    rows.push(`<div class="cmp-row">${cells.join('')}<code>${t.variant[variant] ?? variant}</code></div>`)
  }
  if (a.preset.variants?.panel) {
    const pn = colors(has, 'select', 'panel', 'default', ['fill', 'border', 'shadow'])
    const opt = (name, variant, state, text) => {
      const c = colors(has, 'select', variant, state, ['fill', 'text'])
      return `<span class="cmp-opt" style="height:var(--c-select-option-height);padding:0 var(--c-select-option-padx);font-size:var(--c-select-option-fs);background:${c.fill ?? 'transparent'};color:${c.text ?? 'inherit'}">${text}</span>`
    }
    const panel = `<span class="cmp-panel" style="padding:var(--c-select-panel-pady) 0;border-radius:var(--c-select-panel-radius);background:${pn.fill ?? 'transparent'};border:var(--c-select-border-width) solid ${pn.border ?? 'transparent'};box-shadow:${pn.shadow ?? 'none'}">${opt('a', 'option', 'default', t.optionA)}${opt('b', 'option', 'hover', t.optionB)}${opt('c', 'optionSelected', 'default', t.optionC)}</span>`
    rows.push(`<div class="cmp-row">${cell(t.variant.panel, panel)}<code>${t.variant.option} · ${t.state.hover} · ${t.variant.optionSelected}</code></div>`)
  }
  return rows
}
function tagRows(a, has, t) {
  const cells = ['default', 'success', 'warning', 'error'].filter((v) => a.preset.variants?.[v]).map((variant) => {
    const c = colors(has, 'tag', variant, 'default', ['fill', 'text', 'border'])
    const style = `height:var(--c-tag-height-md);padding:0 var(--c-tag-padx-md);border-radius:var(--c-tag-radius);font-size:var(--c-tag-fs-md);border:var(--c-tag-border-width) solid ${c.border ?? 'transparent'};background:${c.fill ?? 'transparent'};color:${c.text ?? 'inherit'}`
    const close = has('--c-tag-close-size') ? `<svg viewBox="0 0 10 10" style="width:var(--c-tag-close-size);height:var(--c-tag-close-size)"><path d="M2 2l6 6M8 2L2 8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none"/></svg>` : ''
    return cell(t.variant[variant] ?? variant, `<span class="cmp-tag" style="${style}">${t.tag}${variant === 'default' ? close : ''}</span>`)
  })
  return [`<div class="cmp-row">${cells.join('')}</div>`]
}
function cardRows(a, has, t) {
  const s = colors(has, 'card', 'self', 'default', ['fill', 'border', 'shadow'])
  const h = colors(has, 'card', 'head', 'default', ['fill', 'border'])
  const head = `<div style="height:var(--c-card-head-height-md);padding:0 var(--c-card-head-padx-md);font:var(--c-card-title-weight) var(--c-card-title-fs-md) var(--font-sans);background:${h.fill ?? 'transparent'};border-bottom:var(--c-card-border-width) solid ${h.border ?? 'transparent'}">${t.cardTitle}</div>`
  const body = `<div style="padding:var(--c-card-padx-md);font-size:var(--fs-md)">${t.cardBody}</div>`
  const card = `<span class="cmp-card" style="border-radius:var(--c-card-radius);border:var(--c-card-border-width) solid ${s.border ?? 'transparent'};background:${s.fill ?? 'transparent'};box-shadow:${s.shadow ?? 'none'};overflow:hidden">${head}${body}</span>`
  return [`<div class="cmp-row">${cell(t.variant.self, card)}</div>`]
}
function tableRows(a, has, t) {
  const sz = (v) => (has(`${v}-md`) ? `var(${v}-md)` : `var(${v}-sm)`)
  const hd = colors(has, 'table', 'head', 'default', ['fill', 'text', 'border'])
  const cl = colors(has, 'table', 'cell', 'default', ['fill', 'text', 'border'])
  const rowNow = colors(has, 'table', 'row', 'default', ['fill']).fill
  const rowHover = colors(has, 'table', 'row', 'hover', ['fill']).fill
  const cols = (cells, base, extra) => cells.map((x, i) => `<span style="${base}${i > 0 ? `;border-left:var(--c-table-column-border-width) solid ${cl.border ?? 'transparent'}` : ''}${extra}">${x}</span>`).join('')
  const pad = `padding:0 ${sz('--c-table-padx')};font-size:${sz('--c-table-fs')}`
  const head = `<div class="cmp-tr">${cols([t.colName, t.colStatus, t.colOwner], `${pad};height:${sz('--c-table-head-height')};font-weight:var(--c-table-head-weight);background:${hd.fill ?? 'transparent'};color:${hd.text ?? 'inherit'};border-bottom:var(--c-table-border-width) solid ${hd.border ?? 'transparent'}`, '')}</div>`
  const row = (cells, bg) => `<div class="cmp-tr">${cols(cells, `${pad};height:${sz('--c-table-row-height')};background:${bg ?? cl.fill ?? 'transparent'};color:${cl.text ?? 'inherit'};border-bottom:var(--c-table-border-width) solid ${cl.border ?? 'transparent'}`, '')}</div>`
  const table = `<span class="cmp-table" style="border-radius:var(--c-table-radius);border:var(--c-table-border-width) solid ${hd.border ?? 'transparent'}">${head}${row([t.rowA, t.statusOn, t.ownerA], rowNow)}${row([t.rowB, t.statusOff, t.ownerB], rowHover)}${row([t.rowC, t.statusOn, t.ownerC], rowNow)}</span>`
  const empty = has('--c-table-empty-pady') ? `<span class="cmp-table" style="border-radius:var(--c-table-radius);border:var(--c-table-border-width) solid ${hd.border ?? 'transparent'};background:${cl.fill ?? 'transparent'};color:var(--color-text-3);padding:var(--c-table-empty-pady) var(--space-16);justify-items:center">${t.empty}</span>` : ''
  return [`<div class="cmp-row">${cell(`${t.variant.head} · ${t.variant.row} · ${t.state.hover}`, table)}${empty ? cell(t.empty, empty) : ''}</div>`]
}
function modalRows(a, has, t) {
  const pn = colors(has, 'modal', 'panel', 'default', ['fill', 'border', 'shadow'])
  const hd = colors(has, 'modal', 'head', 'default', ['text', 'border'])
  const pad = has('--c-modal-padx-md') ? 'var(--c-modal-padx-md)' : 'var(--space-16)'
  const close = has('--c-modal-close-size') ? `<span style="display:inline-grid;place-items:center;width:max(var(--c-modal-close-size),24px);height:max(var(--c-modal-close-size),24px);flex:none"><svg viewBox="0 0 10 10" style="width:14px;height:14px"><path d="M2 2l6 6M8 2L2 8" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" fill="none"/></svg></span>` : ''
  const btn = (label, primary) => `<span class="cmp-btn" style="height:var(--ctl-h-sm);padding:0 var(--space-12);border-radius:var(--radius-sm);font-size:var(--fs-sm);${primary ? 'background:var(--color-accent);color:var(--color-on-accent);border:1px solid transparent' : 'background:var(--color-surface-1);color:var(--color-text-1);border:1px solid var(--color-border-strong)'}">${label}</span>`
  const head = `<div style="justify-content:space-between;padding:var(--space-12) ${pad};color:${hd.text ?? 'inherit'};border-bottom:var(--c-modal-border-width) solid ${hd.border ?? 'transparent'};font:var(--c-modal-title-weight) var(--c-modal-title-fs-md) var(--font-sans)"><span>${t.modalTitle}</span>${close}</div>`
  const body = `<div style="padding:var(--space-16) ${pad};font-size:var(--fs-md);color:var(--color-text-2)">${t.modalBody}</div>`
  const foot = `<div style="justify-content:flex-end;gap:var(--c-modal-footer-gap,var(--space-8));padding:var(--space-12) ${pad}">${btn(t.cancel, false)}${btn(t.ok, true)}</div>`
  const modal = `<span class="cmp-modal" style="border-radius:var(--c-modal-radius);border:var(--c-modal-border-width) solid ${pn.border ?? 'transparent'};background:${pn.fill ?? 'transparent'};box-shadow:${pn.shadow ?? 'none'}">${head}${body}${foot}</span>`
  const mask = has('--c-modal-mask') ? `linear-gradient(var(--c-modal-mask),var(--c-modal-mask)),var(--color-bg)` : 'var(--color-bg)'
  return [`<div class="cmp-row"><div class="cmp-mask" style="background:${mask};width:100%;border-radius:var(--radius-md)">${modal}</div></div>`]
}
const BUILDERS = { table: tableRows, modal: modalRows, button: buttonRows, input: inputRows, checkbox: (a, h, t) => checkRows(a, h, t, 'checkbox'), radio: (a, h, t) => checkRows(a, h, t, 'radio'), switch: switchRows, select: selectRows, tag: tagRows, card: cardRows }

/** 整个「组件样式」分区的内部 HTML（不含外层 section） */
export function renderComponentsBody(applied, allVarNames, lang) {
  const t = previewText(lang)
  const has = (name) => allVarNames.has(name)
  return `<div class="cmp">${applied.map((a) => `<div class="cmp-block"><b>${t.comp[a.component]}</b>${BUILDERS[a.component](a, has, t).join('')}</div>`).join('')}</div>`
}
