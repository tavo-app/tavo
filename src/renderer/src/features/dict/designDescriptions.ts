import descriptions from '../../../../../resources/plugins/eas-capabilities/guidance/design/references/selection-descriptions.json' with { type: 'json' }
import { getLang, t } from '../../i18n.ts'

type Localized = { zh: string; en: string }
interface Profile {
  id: string; name: string; slugs: string[]
  officialContext: Localized; character: Localized; tasks: Localized
  boundaries: Localized; reuse: Localized; snapshotNote: Localized
  sources: string[]; checkedAt: string
}
const data = descriptions as { schema: number; assessmentNote: Localized; profiles: Profile[] }
const bySlug = new Map(data.profiles.flatMap(profile => profile.slugs.map(slug => [slug, profile] as const)))
/** 精确 slug 映射；没有人工补充的条目返回 null，不按品牌名猜，也不混用移动/深浅色。 */
export function designDescription(slug: string, en = getLang() === 'en') {
  const profile = bySlug.get(slug)
  if (!profile) return null
  const lang = en ? 'en' : 'zh'
  return {
    id: profile.id, name: profile.name, officialContext: profile.officialContext[lang],
    character: profile.character[lang], tasks: profile.tasks[lang], boundaries: profile.boundaries[lang],
    reuse: profile.reuse[lang], snapshotNote: profile.snapshotNote[lang],
    assessmentNote: data.assessmentNote[lang], sources: profile.sources, checkedAt: profile.checkedAt,
  }
}
/** 仅在用户主动引用完整设计参考时附带这一条；只配色和页面复刻的原有范围不扩张。 */
export function designDescriptionPrompt(slug: string): string {
  const d = designDescription(slug)
  if (!d) return ''
  return '\n\n## ' + t('dictUi.ds.description.title') + ' · ' + d.name + '\n' +
    [
      [t('dictUi.ds.description.position'), d.officialContext],
      [t('dictUi.ds.description.character'), d.character],
      [t('dictUi.ds.description.tasks'), d.tasks],
      [t('dictUi.ds.description.boundaries'), d.boundaries],
      [t('dictUi.ds.description.reuse'), d.reuse],
      [t('dictUi.ds.description.snapshot'), d.snapshotNote],
    ].map(([label, value]) => label + ': ' + value).join('\n') + '\n' + d.assessmentNote + '\n' +
    t('dictUi.ds.description.application') + '\n' + t('dictUi.ds.description.sources') + ': ' +
    d.sources.join(' · ') + '\n' + t('dictUi.ds.description.checkedAt', { date: d.checkedAt })
}
