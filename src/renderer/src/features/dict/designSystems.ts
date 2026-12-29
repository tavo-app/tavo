import { translate } from '../../../../shared/i18n/index.ts'
import { createDesignSearchIndex, searchDesignIndex, type DesignSearchIndex, type DesignSearchDocument } from './designRetrieval.ts'
import { designDescription, designDescriptionPrompt } from './designDescriptions.ts'
import { t, getLang } from '../../i18n.ts'
import dsEn from './design-systems.en.json' with { type: 'json' }

export interface DesignSystem {
  designSpec?: { text: string; textLite?: string; tokensCss: string; page: string }
  interfaceTypes?: string[]; classificationNote?: string
  /** 开源来源（kits-src 导入的才有）：名称、官网、许可证、版权署名 —— 均为专有名词，不翻译 */
  origin?: { name: string; url: string; license: string; attribution: string }
  /** 页面级演示（动效/交互作品）：目标是完整复刻预览里看到的整个页面，「完整设计系统」提示词换成复刻向的措辞 */
  replicate?: boolean
  slug: string; title: string; services: string[]; tone: string
  corpus: string; swatch: { n: string; v: string }[]; tokenCount: number; colorCount: number
}
/** lite 只对页面复刻套件（replicate）有意义：规范文本去掉页面脚本原文，提示词更短 */
export type DesignScope = 'colors' | 'system' | 'lite'
/** 预览页下面的「组件区」锚点：kits-src 导入的开源套件（带 origin）的 preview.html 都有 #components；抢救来的 307 套是原站页面，没有 */
export const COMPONENTS_ANCHOR = '#components'
export function designComponentsUrl(s: DesignSystem, previewUrl: string | undefined): string | undefined {
  return s.origin && previewUrl ? previewUrl.split('#')[0] + COMPONENTS_ANCHOR : undefined
}
export const interfaceTypeIds = ['all', 'website', 'webapp', 'mobile', 'desktop', 'hardware', 'component', 'unknown'] as const
type InterfaceTypeId = (typeof interfaceTypeIds)[number]
/** 界面类型的显示名。**调用时取**（语言可切换），不做成模块顶层常量 */
export function interfaceTypeLabel(id: string): string {
  const k = (interfaceTypeIds as readonly string[]).includes(id) ? (id as InterfaceTypeId) : 'unknown'
  return t(`dictUi.ds.type.${k}` as const)
}
export function designTypes(s: DesignSystem): string[] {
  return s.interfaceTypes?.length ? s.interfaceTypes : ['unknown']
}
export function designTypeLabel(s: DesignSystem): string {
  return designTypes(s).map(interfaceTypeLabel).join(' / ')
}

// ── 英文显示层 ─────────────────────────────────────────────────────────
// design-systems.json 不动（307 条是从选型库生成的）；英文界面下标题里的中文片段、分类名、
// 摘要标签按 design-systems.en.json 映射。映射不到的标题整段保留原文，不拼半中半英。
const EN = dsEn as unknown as {
  titleKit: [string, string]; titleSuffix: [string, string]
  titlePhrases: Record<string, string>; services: Record<string, string>; notes: Record<string, string>
  categoryLabel: [string, string]; corpus: [string, string][]
}
const CJK = /[\u4e00-\u9fff]/
const isEn = (): boolean => getLang() === 'en'

/** 标题的英文显示：「X 设计系统 Design Kit — …」→「X Design Kit — …」，「… · 中文 · 设计套件」→「… · Design Kit」 */
export function localizeDesignTitle(title: string, en = isEn()): string {
  if (!en || !CJK.test(title)) return title
  const parts = title.replace(EN.titleKit[0], EN.titleKit[1]).split(' · ')
  const out: string[] = []
  for (const p of parts) {
    if (!CJK.test(p)) out.push(p)
    else if (p === EN.titleSuffix[0]) out.push(EN.titleSuffix[1])
    else if (p in EN.titlePhrases) { if (EN.titlePhrases[p]) out.push(EN.titlePhrases[p]) }
    else return title
  }
  const r = out.join(' · ')
  return CJK.test(r) ? title : r
}
/** 卡片 / chip 上的短名（与中文界面同一套切法：先按原文切，再做英文映射） */
export function designShortName(s: DesignSystem, en = isEn()): string {
  return localizeDesignTitle(s.title.split(' Design')[0].split(' 设计系统')[0], en) // i18n-allow: 切分原始标题数据
}
export function designServiceLabel(service: string, en = isEn()): string {
  return en ? EN.services[service] ?? service : service
}
export function designNote(note: string | undefined, en = isEn()): string | undefined {
  return en && note ? EN.notes[note] ?? note : note
}
/** 摘要（corpus）的英文显示：标题行、分类行、各项标签 */
export function localizeDesignCorpus(corpus: string, en = isEn()): string {
  if (!en) return corpus
  return corpus.split('\n').map((line) => {
    if (line.startsWith('## ')) return '## ' + localizeDesignTitle(line.slice(3), true)
    if (line.startsWith(EN.categoryLabel[0]))
      return EN.categoryLabel[1] + line.slice(EN.categoryLabel[0].length).split(' / ').map((x) => designServiceLabel(x, true)).join(' / ')
    let l = line
    for (const [a, b] of EN.corpus) l = l.split(a).join(b)
    return l
  }).join('\n')
}

function designSearchTypeLabels(system: DesignSystem): string {
  return designTypes(system).flatMap(id => {
    const key = (interfaceTypeIds as readonly string[]).includes(id) ? id as InterfaceTypeId : 'unknown'
    return [id, ...(['zh', 'en'] as const).map(lang => translate(lang, `dictUi.ds.type.${key}`))]
  }).join(' ')
}
const searchIndexes = new WeakMap<DesignSystem[], { signature: string; index: DesignSearchIndex }>()
export function findDesignSystems(rows: DesignSystem[], query: string, tone: string, type = 'all'): DesignSystem[] {
  if (!query.trim()) return rows.filter(s => (tone === 'all' || s.tone === tone) && (type === 'all' || designTypes(s).includes(type)))
  const documents: DesignSearchDocument[] = rows.map(s => ({
    key: s.slug, title: s.title, tone: s.tone, types: designTypes(s),
    fields: [
      { text: s.slug + ' ' + s.title + ' ' + localizeDesignTitle(s.title, true), weight: 11 },
      { text: s.services.flatMap(x => [x, designServiceLabel(x, true)]).join(' '), weight: 3 },
      { text: designSearchTypeLabels(s), weight: 1 },
      ...[false, true].flatMap(en => {
        const d = designDescription(s.slug, en)
        return d ? [{ text: d.tasks, weight: 6 }, { text: d.officialContext, weight: 4 },
          { text: d.character, weight: 3 }, { text: d.reuse, weight: 2 }] : []
      }),
    ],
  }))
  // Signature includes mutable input rows; type labels index both languages; no stale array-identity cache.
  const signature = JSON.stringify(documents)
  let cached = searchIndexes.get(rows)
  if (!cached || cached.signature !== signature) {
    cached = { signature, index: createDesignSearchIndex(documents) }
    searchIndexes.set(rows, cached)
  }
  const bySlug = new Map(rows.map(s => [s.slug, s]))
  return searchDesignIndex(cached.index, query, tone, type).map(slug => bySlug.get(slug)!)
}
/** Only explicit adaptation citations receive this guard; it is not resident guidance. */
function adaptationGuard(): string {
  return '\n\n' + t('dictUi.ds.prompt.adaptationGuard')
}
/** Source download/security and the selected identity stay unchanged; full page recreation is not adaptation. */
export function designSourcePrompt(s: DesignSystem, source: { label: string; url: string; path: string }): string {
  return t('dictUi.ds.prompt.source', source) + (s.replicate ? '' : adaptationGuard())
}
/** 发给 AI 的设计参考提示词。创作参考是「AI 提示词不翻」的例外：英文界面发英文；只配色不扩为场景布局；主动适配引用附带主题/对比度约束 */
export function designPrompt(s: DesignSystem, scope: DesignScope): string {
  const en = isEn()
  const heading = t('dictUi.ds.prompt.heading', { title: localizeDesignTitle(s.title, en) }) + '\n'
  const corpus = localizeDesignCorpus(s.corpus, en)
  // 页面复刻：保护项目设计基因的措辞（specFirst / footer）与「完整复刻所见页面」相反，这类套件单独一套模板
  if (scope !== 'colors' && s.replicate) {
    const text = scope === 'lite' ? (s.designSpec?.textLite ?? s.designSpec?.text ?? '') : (s.designSpec?.text ?? '')
    return heading + '\n' + t('dictUi.ds.prompt.replicateFirst', { title: localizeDesignTitle(s.title, en) }) + '\n\n' +
      (s.designSpec ? t('dictUi.ds.prompt.replicateSpecBody', { text, css: s.designSpec.tokensCss }) : corpus + '\n\n' + t('dictUi.ds.prompt.noSpec')) +
      '\n\n' + t('dictUi.ds.prompt.replicateFooter')
  }
  if (scope !== 'colors') return heading + '\n' + (s.designSpec ? t('dictUi.ds.prompt.specFirst') : corpus) +
    (s.designSpec ? '\n\n' + t('dictUi.ds.prompt.specBody', { text: s.designSpec.text, css: s.designSpec.tokensCss }) : '\n\n' + t('dictUi.ds.prompt.noSpec')) +
    '\n\n' + t('dictUi.ds.prompt.footer') + designDescriptionPrompt(s.slug) + adaptationGuard()
  const keyLine = s.corpus.split('\n').find(line => line.includes('关键色板')) ?? '' // i18n-allow: 按原始数据里的中文标签找行
  const key = localizeDesignCorpus(keyLine, en)
  const colors = s.swatch.map(c => t('dictUi.ds.prompt.swatch', { n: c.n, v: c.v })).join('\n')
  return heading + '\n' + t('dictUi.ds.prompt.colorsOnly') + '\n' + key + '\n' + colors +
    '\n\n' + t('dictUi.ds.prompt.colorsFooter') + adaptationGuard()
}
export function previewColors(s: DesignSystem): { background: string; color: string } {
  const match = s.corpus.match(/背景 (.*?) \/ 文字 (.*?) \/ /) // i18n-allow: 解析原始数据里的中文标签
  return { background: match?.[1] || (s.tone === 'dark' ? '#202124' : '#fafafa'), color: match?.[2] || (s.tone === 'dark' ? '#e2e4ea' : '#202124') }
}
