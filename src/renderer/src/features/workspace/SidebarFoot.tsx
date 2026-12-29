import { useT } from '../../i18n.ts'
import { GearIcon } from '../../ui/Icons'
import { AccountMenu } from '../account/AccountMenu'
import { GettingStarted } from './firstRun/GettingStarted'

export function SidebarFoot({ rail = false }: { rail?: boolean }): JSX.Element {
  const tr = useT()
  const label = tr('settings.title')
  return (
    <div className={`sidebar-foot${rail ? ' is-rail' : ''}`}>
      <GettingStarted placement="split" rail={rail} />
      <button
        type="button"
        className="sidebar-new sidebar-foot-row"
        data-sidebar-settings=""
        aria-label={label}
        data-tip={rail ? label : undefined}
        onClick={() => window.dispatchEvent(new CustomEvent('eas:open-settings', { detail: {} }))}
      >
        <span className="sidebar-foot-icon"><GearIcon size={14} /></span>
        {!rail && <span>{label}</span>}
      </button>
      <AccountMenu placement={rail ? 'rail' : 'sidebar'} />
    </div>
  )
}
