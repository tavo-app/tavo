import { useSyncExternalStore } from 'react'
import { applyAvCursor, currentAvCursor, subscribeAvCursor } from '../../avCursorDom'
import { useT } from '../../i18n.ts'
import { HelpTip } from '../../ui/HelpTip'
import { Switch } from '../../ui/Switch'

/**
 * 设置 · 外观 · 界面元素里的「TAVO 指针」开关（2026-12-15，AV-03 交接包）。
 * 选中即生效、存在本机 localStorage（avCursorDom.ts）；样式与边界在 styles/av-cursor.css。
 */
export function AvCursorRow(): JSX.Element {
  const t = useT()
  const on = useSyncExternalStore(subscribeAvCursor, currentAvCursor) === 'on'
  return (
    <label className="cset-row">
      <Switch checked={on} onChange={(e) => applyAvCursor(e.target.checked ? 'on' : 'off')} />
      <span className="cset-rowname">
        {t('settings.avCursor.on')}
        <HelpTip text={t('settings.avCursor.help')} label={t('settings.avCursor.on')} />
      </span>
    </label>
  )
}
