// 组件预设的词表与常量：随包索引、项目预设包、引擎三处共用。
// 改这里的词表要同步 references/component-preset-pack.md（给 AI 填预设包用的格式文档）与 scripts/design/ 下的测试。
export const INDEX_SCHEMA = 1

/** 尺寸档键：库自己的档位按它们记；映射到项目的小 / 中 / 大见 snap.mjs */
export const SIZE_KEYS = ['xs', 'sm', 'md', 'lg', 'xl']
export const TIER_KEYS = ['sm', 'md', 'lg']

/** 组件 → 阶段。本版引擎支持到 ENGINE_PHASE；引擎尚未支持的更高阶段组件在预设包里允许出现（校验只警告），引擎忽略；目前十个组件都已就绪，这条分支留给以后的阶段 */
export const ENGINE_PHASE = 3
export const COMPONENTS = { button: 1, input: 1, checkbox: 1, radio: 1, switch: 1, select: 2, tag: 2, card: 2, table: 3, modal: 3 }
export const COMPONENT_LABEL = { button: '按钮', input: '输入框', checkbox: '复选框', radio: '单选框', switch: '开关', select: '下拉选择器', tag: '标签', card: '卡片', table: '表格', modal: '对话框' }
/** 变体的中文名：文档、预览、提示都用它 */
export const VARIANT_LABEL = {
  button: { primary: '主要', default: '默认', outline: '线框', text: '文字', danger: '危险' },
  input: { default: '默认', error: '错误', disabled: '禁用' },
  checkbox: { unchecked: '未选', checked: '已选', indeterminate: '半选' },
  radio: { unchecked: '未选', checked: '已选' },
  switch: { off: '关', on: '开' },
  table: { head: '表头', cell: '单元格', row: '行' },
  modal: { panel: '面板', head: '头部' },
}
export const variantLabel = (component, variant) => VARIANT_LABEL[component]?.[variant] ?? variant
export const isReady = (c) => Object.hasOwn(COMPONENTS, c) && COMPONENTS[c] <= ENGINE_PHASE // 只认自有属性：constructor、toString 这类原型链上的名字不是组件
export const READY_COMPONENTS = Object.keys(COMPONENTS).filter(isReady)

/** 角色词表：只引用项目已有的颜色令牌（derive.mjs 的 themeVars）。transparent / none 不是令牌 */
const SEMANTIC = ['success', 'warning', 'danger', 'info']
export const ROLES = {
  fill: ['transparent', 'accent', 'accent-soft', 'accent-ui', ...SEMANTIC, ...SEMANTIC.map((s) => `${s}-soft`), 'surface-1', 'surface-2', 'surface-3', 'border-strong', 'text-3'],
  border: ['none', 'border', 'border-strong', 'accent', 'danger', 'success', 'warning'],
  text: ['on-accent', 'text-1', 'text-2', 'text-3', 'accent-text', 'danger', 'success', 'warning', 'info'],
  shadow: ['none', 'sm', 'md'],
}
/** 沿「强调程度」递增排列的中性角色链：状态动作 up / down 在中性色上沿链走一格 */
export const NEUTRAL_CHAINS = {
  fill: ['surface-1', 'surface-2', 'surface-3', 'border-strong', 'text-3'],
  border: ['border', 'border-strong', 'text-3'], // 走到 border-strong 还要更强（悬停时边框再深一档）就接着用 text-3
  text: ['text-3', 'text-2', 'text-1'],
}
/** 有色阶的角色 → 色系（up / down 取该色阶 ±1 档） */
export const FAMILY_OF = { accent: 'accent', 'accent-soft': 'accent', 'accent-ui': 'accent', 'accent-text': 'accent',
  success: 'success', 'success-soft': 'success', warning: 'warning', 'warning-soft': 'warning', danger: 'danger', 'danger-soft': 'danger', info: 'info', 'info-soft': 'info',
  // 引擎内部的角色：文字对填充的对比度不够时，色系文字改用深一档（暗色里亮一档）的 <角色>-strong，见 color.mjs
  'accent-text-strong': 'accent', 'success-strong': 'success', 'warning-strong': 'warning', 'danger-strong': 'danger', 'info-strong': 'info' }

/** 数值范围（闭区间）：预设包校验用 */
export const LIMITS = {
  height: [12, 96], padX: [0, 48], padY: [0, 32], fontSize: [9, 32], radius: [0, 64], borderWidth: [0, 4], weight: [300, 700],
  box: [10, 32], trackW: [20, 80], trackH: [12, 48], knob: [8, 40],
  size: [4, 48], headHeight: [24, 96], headPad: [0, 48], titleFontSize: [9, 32], titleWeight: [300, 700], // 阶段 2：箭头 / 关闭钮、卡片头部
  rowHeight: [20, 96], headWeight: [300, 700], columnBorder: [0, 4], gap: [0, 32], opacity: [0, 1], // 阶段 3：表格行高 / 表头字重 / 列线宽、对话框底部间距 / 遮罩不透明度

  focusWidth: [0, 8], focusOffset: [-4, 8], alpha: [0, 1],
}

/** 偏差与提醒的阈值（起点值，常量；改了要同步测试） */
export const THRESHOLDS = {
  logPx: 2, // ≤ 此值：只登记
  tablePx: 4, // ≤ 此值：写进偏差表；更大：触发「与形状 / 密度不搭」提醒
  radiusMismatch: 4, // 库的圆角与项目该组件默认圆角相差 ≥ 此值 → 与形状不搭
  heightMismatch: 4, // 库的中档高度与 ctl.md 相差 > 此值 → 与密度不搭
  fontMismatch: 3, // 库的中档字号与 fs-md 相差 ≥ 此值 → 与密度不搭
  stateDistinctL: 0.02, // 悬停 / 按下相对默认态的 OKLCH 明度差下限
  textContrast: 4.5, // 默认态的文字对填充
  stateTextContrast: 3, // 悬停 / 按下态的文字对填充（过渡态，沿用库「亮一档」的做法常落在 3 到 4.5 之间）
  ringContrast: 3,
  maxPackBytes: 200 * 1024,
}

/**
 * 每个组件的记录结构。验证器（validate.mjs）与 references/component-preset-pack.md 都以它为准。
 *   sizes    { <档>: { <字段>: [下限, 上限] } }：档位键是项目的 sm / md / lg（TIER_KEYS）；字段 = 几何数值
 *   shape    { <字段>: [下限, 上限] | 'pill' 允许的圆角取值 }
 *   variants { names, slots（每个变体可写的槽位及其词表）, states（可写的状态） }
 *   extra    组件独有的一次性字段（如多行输入框的纵向内边距）
 */
const SLOT_VOCAB = { fill: 'fill', text: 'text', border: 'border', shadow: 'shadow', placeholder: 'text', mark: 'text', knob: 'fill', knobShadow: 'shadow' }
export { SLOT_VOCAB }
export const SCHEMAS = {
  button: {
    sizes: { fields: ['height', 'padX', 'fontSize'] }, shape: ['radius', 'weight', 'borderWidth'],
    variants: { names: ['primary', 'default', 'outline', 'text', 'danger'], slots: ['fill', 'text', 'border', 'shadow'], states: ['hover', 'active'] },
  },
  input: {
    sizes: { fields: ['height', 'padX', 'fontSize'] }, shape: ['radius', 'borderWidth'],
    variants: { names: ['default', 'error', 'disabled'], slots: ['fill', 'text', 'border', 'placeholder', 'shadow'], states: ['hover', 'focus'] },
    extra: { textarea: ['padY'] },
  },
  checkbox: {
    sizes: { fields: ['box'], keys: ['md'] }, shape: ['radius', 'borderWidth'],
    variants: { names: ['unchecked', 'checked', 'indeterminate'], slots: ['fill', 'border', 'mark'], states: ['hover', 'active'] },
  },
  radio: {
    sizes: { fields: ['box'], keys: ['md'] }, shape: ['radius', 'borderWidth'],
    variants: { names: ['unchecked', 'checked'], slots: ['fill', 'border', 'mark'], states: ['hover', 'active'] },
  },
  switch: {
    sizes: { fields: ['trackW', 'trackH', 'knob'] }, shape: [],
    variants: { names: ['off', 'on'], slots: ['fill', 'knob', 'knobShadow'], states: ['hover'] },
  },
  // ── 阶段 2 ──
  select: {
    // 触发器同输入框；下拉面板、选项、箭头是一次性字段；panel / option / optionSelected 是「静态」变体（没有焦点 / 禁用）
    sizes: { fields: ['height', 'padX', 'fontSize'] }, shape: ['radius', 'borderWidth'],
    variants: { names: ['default', 'disabled', 'panel', 'option', 'optionSelected'], slots: ['fill', 'text', 'border', 'placeholder', 'shadow'], states: ['hover', 'focus'], static: ['panel', 'option', 'optionSelected'] },
    extra: { arrow: ['size'], panel: ['radius', 'padY'], option: ['height', 'padX', 'fontSize'] },
  },
  tag: {
    // 标签不是控件：库没有尺寸属性时只有 md；没有状态
    sizes: { fields: ['height', 'padX', 'fontSize'] }, shape: ['radius', 'borderWidth'],
    variants: { names: ['default', 'success', 'warning', 'error'], slots: ['fill', 'text', 'border'], states: [] },
    extra: { close: ['size'] },
  },
  card: {
    sizes: { fields: ['padX', 'headHeight', 'headPad', 'titleFontSize'] }, shape: ['radius', 'borderWidth', 'titleWeight'],
    variants: { names: ['self', 'head'], slots: ['fill', 'border', 'shadow'], states: [] },
  },
  // ── 阶段 3 ──
  table: {
    // 行高 / 表头高不跟控件档位走；表头 / 单元格 / 行都是「静态」变体（没有焦点 / 禁用），行只有悬停；列线宽 0 = 只有行线
    sizes: { fields: ['rowHeight', 'headHeight', 'padX', 'fontSize'] }, shape: ['radius', 'borderWidth', 'headWeight', 'columnBorder'],
    variants: { names: ['head', 'cell', 'row'], slots: ['fill', 'text', 'border'], states: ['hover'], static: ['head', 'cell', 'row'] },
    extra: { empty: ['padY'] },
  },
  modal: {
    // 宽度不存；遮罩颜色固定黑色，只记不透明度；没有关闭钮的库（移动端）不写 close
    sizes: { fields: ['padX', 'titleFontSize'], keys: ['md'] }, shape: ['radius', 'borderWidth', 'titleWeight'],
    variants: { names: ['panel', 'head'], slots: ['fill', 'text', 'border', 'shadow'], states: [], static: ['panel', 'head'] },
    extra: { close: ['size'], footer: ['gap'], mask: ['opacity'] },
  },
}
/** 变体名转 CSS 变量名里的写法：驼峰转 kebab（optionSelected → option-selected），其余原样 */
export const variantVar = (variant) => variant.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
export const FOCUS_KINDS = ['outline', 'shadow']
export const DISABLED_KINDS = ['opacity', 'recolor']
export const MODES = ['light', 'dark']
