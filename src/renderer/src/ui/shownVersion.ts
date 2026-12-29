// 界面上显示的版本号：体验包显示成「试用 0.7.2」，其余原样（判定见 shared/buildVersion.ts）
import { t } from '../i18n.ts'
import { trialBase } from '../../../shared/buildVersion.ts'

/** prefix 加在数字前面（左下角水印写 `v`） */
export function shownVersion(prefix = ''): string {
  const v = window.api.build.version ?? ''
  const base = trialBase(v)
  return base ? t('settings.build.trial', { version: prefix + base }) : prefix + v
}
