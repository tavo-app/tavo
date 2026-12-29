// 收藏分组的显示名：内置分组按界面语言翻，用户改过名的照用户写的。short 给工作栏凸起里 40px 宽的钮用（超出的由 CSS 省略）。
import type { useT } from '../../i18n'
import type { I18nKey } from '../../../../shared/i18n/index'

type Folder = { id: string; name: string; builtin?: boolean }
type Tr = ReturnType<typeof useT>
const BUILTIN: Record<string, { key: I18nKey; short?: I18nKey; zh: string }> = {
  motion: { key: 'web.folder.motion', zh: '动效' }, // i18n-allow: 与 browserRoutes.json 内置分组原名比对（用户改过名就不翻）
  design: { key: 'web.folder.design', zh: '设计' }, // i18n-allow: 同上
  office: { key: 'web.folder.office', zh: '办公' }, // i18n-allow: 同上
  servers: { key: 'web.folder.servers', short: 'web.folder.serversShort', zh: '服务器网站' }, // i18n-allow: 同上
  media: { key: 'web.folder.media', short: 'web.folder.mediaShort', zh: '自媒体平台' }, // i18n-allow: 同上
  spec: { key: 'web.folder.spec', short: 'web.folder.specShort', zh: '规范' }, // i18n-allow: 同上
  dev: { key: 'web.folder.dev', short: 'web.folder.devShort', zh: '开发' } // i18n-allow: 同上
}
const builtin = (f: Folder) => {
  const b = f.builtin ? BUILTIN[f.id] : undefined
  return b && f.name === b.zh ? b : undefined
}
export const favoriteFolderName = (tr: Tr, f: Folder): string => {
  const b = builtin(f)
  return b ? tr(b.key) : f.name
}
export const favoriteFolderShort = (tr: Tr, f: Folder): string => {
  const b = builtin(f)
  return b ? tr(b.short ?? b.key) : f.name
}
