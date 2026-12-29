// 设置 › 隐私与扩展：改进计划的开关、换编号、删数据（2026-12-23）。和匿名统计是两个分开的开关（那个在「权限与安全」）。
// 编号只显示前四位。关掉开关 = 退出并请服务器删数据，和「删除」同一条路。
import { useState } from 'react'
import { useT } from '../../i18n.ts'
import { useStore } from '../../store'
import { useRequest } from '../../ui/effects'
import { HelpTip } from '../../ui/HelpTip'
import { Switch } from '../../ui/Switch'
import { SettingFold } from '../workspace/SettingFold'
import { setImprove, type ImproveState } from './improveApi'

export function ImproveSettings({ statsOn }: { statsOn: boolean }): JSX.Element {
  const tr = useT()
  const toast = useStore((s) => s.showSpaceToast)
  const first = useRequest('state', () => window.api.telemetry.improve('state'))
  const [now, setNow] = useState<ImproveState | null>(null)
  const [busy, setBusy] = useState(false)
  const state = now ?? first.data
  const on = !!state?.on
  const run = (act: () => Promise<ImproveState>, said?: 'settings.improve.resetDone' | 'settings.improve.deleteDone'): void => {
    setBusy(true)
    act().then((s) => { setNow(s); if (said) toast({ text: tr(said), actions: [] }) }, () => toast({ text: tr('settings.improve.failed'), actions: [] })).finally(() => setBusy(false))
  }
  return (
    <>
      <label className="cset-row">
        <Switch data-setting="improve" checked={on} disabled={busy || !state} onChange={(e) => run(() => setImprove(e.target.checked))} />
        <span className="cset-rowname">
          {tr('settings.improve.row')}
          <HelpTip text={`${tr('settings.improve.join.sent')}\n${tr('settings.improve.join.never')}`} label={tr('settings.improve.row')} />
        </span>
      </label>
      {/* 同意前必须看到的那一句常驻（15d 第三节） */}
      <div className="cset-sub" data-improve-line="">
        {on ? tr('settings.improve.idLine', { id: state?.id ?? '' }) : tr('settings.improve.offLine')}
        {on && !statsOn && ` ${tr('settings.improve.statsOff')}`}
      </div>
      {on && (
        <SettingFold label={tr('settings.improve.manage')} hook="improve">
          <div className="cset-row">
            <span className="cset-rowname">{tr('settings.improve.reset')}<HelpTip text={tr('settings.improve.resetHelp')} label={tr('settings.improve.reset')} /></span>
            <button type="button" className="ui-btn ui-btn--sm" data-improve="reset" disabled={busy} onClick={() => run(() => window.api.telemetry.improve('reset'), 'settings.improve.resetDone')}>{tr('settings.improve.resetGo')}</button>
          </div>
          <div className="cset-row">
            <span className="cset-rowname">{tr('settings.improve.delete')}<HelpTip text={tr('settings.improve.deleteHelp')} label={tr('settings.improve.delete')} /></span>
            <button type="button" className="ui-btn ui-btn--sm ui-btn--danger" data-improve="delete" disabled={busy} onClick={() => run(() => setImprove(false), 'settings.improve.deleteDone')}>{tr('settings.improve.deleteGo')}</button>
          </div>
        </SettingFold>
      )}
    </>
  )
}
