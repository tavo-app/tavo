// 组件样式的文档产物：DESIGN-SYSTEM.md 的「组件样式」一节与 components.json。
import { COMPONENT_LABEL, SCHEMAS, variantLabel } from './vocab.mjs'
import { MODE_LABEL, SLOT_LABEL, STATE_LABEL } from './emit.mjs'

const tokenName = (css) => { const m = /^var\(--([\w-]+)\)$/.exec(css); return m ? `--${m[1]}` : css }
const px = (item) => (item ? item.to : '—')
const find = (snapped, v) => snapped.items.find((i) => i.var === v)
const sizesOf = (snapped, component, slot) => ['sm', 'md', 'lg'].map((t) => find(snapped, `--c-${component}-${slot}-${t}`)).filter(Boolean)
const join = (a) => (a.length ? a.join(' / ') : '—')

/** 一个状态里各槽位怎么变（以亮色为准；暗色里方向不同的由 components.json 记录） */
function describeState(perSlot) {
  const parts = []
  for (const [slot, byMode] of Object.entries(perSlot)) {
    const c = byMode.light ?? byMode.dark
    if (!c) continue
    const how = /-up\)$/.test(c.css) ? `亮一档（\`${tokenName(c.css)}\`）` : /-down\)$/.test(c.css) ? `暗一档（\`${tokenName(c.css)}\`）` : slot === 'shadow' || slot === 'knobShadow' ? `阴影 ${c.role}` : `换成 \`${tokenName(c.css)}\``
    parts.push(`${SLOT_LABEL[slot]}${how}`)
  }
  return parts.join('，') || '无变化'
}
function describeFocus(f) {
  if (!f) return '沿用通用焦点环'
  return `${f.kind === 'outline' ? `外描边 ${f.width}px、偏移 ${f.offset}px` : `外发光 ${f.width}px`}（强度 ${Math.round(f.alpha * 100)}%）`
}
const describeDisabled = (d) => (d === 'opacity' ? '降到 `opacity-disabled`' : d === 'recolor' ? '中性底换灰（`surface-2` 底、`text-3` 字），有色填充保持色相；都再降到 `opacity-muted`' : '—')

/** DESIGN-SYSTEM.md 的「组件样式」一节（行数组） */
export function buildMarkdownSection({ applied, fallbacks, alignment }) {
  const L = ['## 组件样式', '',
    '> 参考成熟库的组件预设，按你的令牌吸附生成：几何落在项目阶梯上，颜色是项目的颜色角色，亮暗自动跟随。变量在 `tokens.css` 里（`--c-<组件>-…`），页面只引用变量；没有 `-hover` / `-active` 变量的槽位，状态下沿用基础值，例如 `var(--c-button-primary-fill-hover, var(--c-button-primary-fill))`。生成物不手改：改锚点里的 `components` 后重新推导。', '',
    '| 组件 | 来源 | 需要留意的吸附偏差（> 2px） | 回落到推导的部分 |', '| --- | --- | --- | --- |']
  for (const a of applied) {
    const big = a.snapped.deviations.filter((d) => d.level !== 'log').map((d) => `${d.slot} ${d.from}→${d.to}（${d.by}${d.unit ?? 'px'}）`)
    const small = a.snapped.deviations.filter((d) => d.level === 'log').length
    const gaps = (a.preset.gaps || []).map((g) => `${g.path}：${g.reason}`)
    L.push(`| ${COMPONENT_LABEL[a.component]} | ${a.lib.name} ${a.lib.version}${a.lib.source === 'project' ? '（项目自备，未经黄金样本校准）' : ''} | ${big.length ? big.join('；') : '无'}${small ? `（另有 ${small} 处 ≤ 2px，见 components.json）` : ''} | ${gaps.length ? gaps.join('；') : '—'} |`)
  }
  for (const f of fallbacks) L.push(`| ${COMPONENT_LABEL[f.component]} | 跟随推导 | — | ${f.reason} |`)
  L.push('')
  const notes = [...alignment.map((x) => x.message), ...applied.flatMap((a) => [...a.snapped.notes, ...a.emitted.notes])]
  if (notes.length) L.push('### 提醒与说明', '', ...notes.map((n) => `- ${n}`), '')
  L.push('### 功能区标准（预设）', '', '被套用的组件按预设给出；没有列出的功能区沿用上面通用的「功能区标准」。', '',
    '| 功能区 | 字号 · 字重 | 尺寸 | 圆角 | 内边距 | 边框 |', '| --- | --- | --- | --- | --- | --- |')
  for (const a of applied) {
    const lab = COMPONENT_LABEL[a.component]; const s = a.snapped
    const radius = find(s, `--c-${a.component}-radius`)?.css
    const bw = find(s, `--c-${a.component}-border-width`)?.css
    if (a.component === 'button' || a.component === 'input') {
      L.push(`| ${lab} ${sizesOf(s, a.component, 'height').map((i) => i.var.split('-').pop()).join(' / ')} | ${join(sizesOf(s, a.component, 'fs').map((i) => `\`${tokenName(i.css)}\``))}${find(s, `--c-${a.component}-weight`) ? ` · \`${tokenName(find(s, `--c-${a.component}-weight`).css)}\`` : ''} | 高 ${join(sizesOf(s, a.component, 'height').map((i) => px(i)))} | ${radius ? `\`${tokenName(radius)}\`` : '—'} | ${join(sizesOf(s, a.component, 'padx').map((i) => `\`${tokenName(i.css)}\``))} | ${bw ?? '—'} |`)
    } else if (a.component === 'checkbox' || a.component === 'radio') {
      L.push(`| ${lab} | — | 方块 ${px(find(s, `--c-${a.component}-box-md`))}px | ${radius ? `\`${tokenName(radius)}\`` : '—'} | — | ${bw ?? '—'} |`)
    } else if (a.component === 'select') {
      L.push(`| ${lab} ${sizesOf(s, 'select', 'height').map((i) => i.var.split('-').pop()).join(' / ')} | ${join(sizesOf(s, 'select', 'fs').map((i) => `\`${tokenName(i.css)}\``))} | 触发器同输入框；选项高 ${px(find(s, '--c-select-option-height'))}px，面板圆角 ${find(s, '--c-select-panel-radius') ? `\`${tokenName(find(s, '--c-select-panel-radius').css)}\`` : '—'} | ${radius ? `\`${tokenName(radius)}\`` : '—'} | 选项 ${join([find(s, '--c-select-option-padx')].filter(Boolean).map((i) => i.to))} | ${bw ?? '—'} |`)
    } else if (a.component === 'tag') {
      L.push(`| ${lab} ${sizesOf(s, 'tag', 'height').map((i) => i.var.split('-').pop()).join(' / ')} | ${join(sizesOf(s, 'tag', 'fs').map((i) => `\`${tokenName(i.css)}\``))} | 高 ${join(sizesOf(s, 'tag', 'height').map((i) => i.to))}${find(s, '--c-tag-close-size') ? `，关闭钮 ${px(find(s, '--c-tag-close-size'))}px` : ''} | ${radius ? `\`${tokenName(radius)}\`` : '—'} | ${join(sizesOf(s, 'tag', 'padx').map((i) => i.to))} | ${bw ?? '—'} |`)
    } else if (a.component === 'card') {
      L.push(`| ${lab} | 标题 ${join(sizesOf(s, 'card', 'title-fs').map((i) => `\`${tokenName(i.css)}\``))} | 头高 ${join(sizesOf(s, 'card', 'head-height').map((i) => i.to))} | ${radius ? `\`${tokenName(radius)}\`` : '—'} | ${join(sizesOf(s, 'card', 'padx').map((i) => i.to))} | ${bw ?? '—'} |`)
    } else if (a.component === 'table') {
      const row = sizesOf(s, 'table', 'row-height'); const hd = sizesOf(s, 'table', 'head-height'); const cb = find(s, '--c-table-column-border-width')
      L.push(`| ${lab} ${row.map((i) => i.var.split('-').pop()).join(' / ')} | ${join(sizesOf(s, 'table', 'fs').map((i) => `\`${tokenName(i.css)}\``))}${find(s, '--c-table-head-weight') ? ` · 表头 \`${tokenName(find(s, '--c-table-head-weight').css)}\`` : ''} | 行高 ${join(row.map((i) => i.to))}，表头高 ${join(hd.map((i) => i.to))} | ${radius ? `\`${tokenName(radius)}\`` : '—'} | ${join(sizesOf(s, 'table', 'padx').map((i) => `\`${tokenName(i.css)}\``))} | 行线 ${bw ?? '—'}，列线 ${cb ? cb.css : '—'} |`)
    } else if (a.component === 'modal') {
      const mask = find(s, '--c-modal-mask'); const close = find(s, '--c-modal-close-size'); const gap = find(s, '--c-modal-footer-gap')
      L.push(`| ${lab} | 标题 ${join(sizesOf(s, 'modal', 'title-fs').map((i) => `\`${tokenName(i.css)}\``))} | ${close ? `关闭钮 ${close.to}px，` : ''}遮罩不透明度 ${mask ? mask.to : '—'}${gap ? `，底部按钮间距 \`${tokenName(gap.css)}\`` : ''} | ${radius ? `\`${tokenName(radius)}\`` : '—'} | ${join(sizesOf(s, 'modal', 'padx').map((i) => `\`${tokenName(i.css)}\``))} | ${bw ?? '—'} |`)
    } else if (a.component === 'switch') {
      const w = sizesOf(s, 'switch', 'track-w'); const h = sizesOf(s, 'switch', 'track-h'); const k = sizesOf(s, 'switch', 'knob')
      L.push(`| ${lab} ${w.map((i) => i.var.split('-').pop()).join(' / ')} | — | 轨道 ${w.map((i, n) => `${i.to}×${h[n]?.to ?? '—'}`).join(' / ')}，滑块 ${join(k.map((i) => i.to))} | 胶囊 | — | — |`)
    }
  }
  L.push('', '### 状态矩阵（预设）', '', '亮色为准；亮暗两套各自按库的方向解析，细节在 `components.json`。', '',
    '| 功能区 | hover | active | focus | disabled |', '| --- | --- | --- | --- | --- |')
  for (const a of applied) {
    const lab = COMPONENT_LABEL[a.component]
    for (const [variant, c] of Object.entries(a.emitted.color)) {
      if (!c || !c.states) continue
      const hv = c.states.hover ? describeState(c.states.hover) : '沿用基础值'
      const ac = c.states.active ? describeState(c.states.active) : '沿用基础值'
      // 下拉面板 / 选项这类「静态」变体没有焦点与禁用；标签、卡片不可聚焦：写「—」，免得读文档的 AI 给它们加焦点环
      const schema = SCHEMAS[a.component]; const isStatic = schema.variants.static?.includes(variant)
      const focus = isStatic || !schema.variants.states.length ? '—' : describeFocus(a.emitted.color.focus)
      L.push(`| ${lab} · ${variantLabel(a.component, variant)} | ${hv} | ${ac} | ${focus} | ${isStatic ? '—' : describeDisabled(a.emitted.color.disabled)} |`)
    }
  }
  L.push('')
  return L
}

/** components.json：推导结果（生成物，不手改）。vars 是 tokens.css 里全部组件变量的精确表，守卫用它比对 */
export function buildComponentsJson({ anchorsComponents, indexInfo, packs, applied, fallbacks, alignment, vars }) {
  return {
    version: 1,
    anchors: { components: anchorsComponents },
    index: { schema: indexInfo.schema, sha256: indexInfo.sha256, packs: packs.map((p) => ({ lib: p.lib, file: p.file, sha256: p.sha256 })) },
    applied: Object.fromEntries(applied.map((a) => [a.component, { lib: a.lib.key, name: a.lib.name, version: a.lib.version, source: a.lib.source, deviations: a.snapped.deviations, notes: [...a.snapped.notes, ...a.emitted.notes], gaps: a.preset.gaps || [] }])),
    fallbacks,
    alignment,
    vars,
  }
}

export { MODE_LABEL, STATE_LABEL }
