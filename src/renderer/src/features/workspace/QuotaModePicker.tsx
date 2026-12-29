import { useId, useSyncExternalStore } from 'react'
import { useT } from '../../i18n.ts'
import { HelpTip } from '../../ui/HelpTip'
import { OptionTiles, type OptionTile } from '../../ui/OptionTiles'
import { QUOTA_MODES, type QuotaMode } from '../quota/quotaMode'
import { readQuotaMode, setQuotaMode, subscribeQuotaMode } from '../quota/quotaModeStore'
import { QuotaPreview } from '../quota/QuotaRing'

export function QuotaModePicker(): JSX.Element {
  const t = useT()
  const headId = useId()
  const mode = useSyncExternalStore(subscribeQuotaMode, readQuotaMode)
  const options: OptionTile[] = QUOTA_MODES.map((m) => ({
    value: m,
    label: t(`settings.quota.mode.${m}` as const),
    preview: <span className="cset-quota-sample"><QuotaPreview mode={m} /></span>
  }))
  return (
    <>
      <div className="cset-sizes-head">
        {/* id 只挂在名字文字上，不挂在整个标题上：组名取这段文字，不把「?」按钮的名字（「关于 X 的说明」）也念进去 */}
        <span className="cset-rowname"><span id={headId}>{t('settings.quota.mode')}</span><HelpTip text={t('settings.quota.hint')} label={t('settings.quota.mode')} /></span>
      </div>
      <OptionTiles
        variant="preview"
        activation="manual"
        options={options}
        value={mode}
        onChange={(v) => setQuotaMode(v as QuotaMode)}
        ariaLabelledBy={headId}
        className="cset-quota"
        hook={{ 'data-quota-modes': '' }}
      />
    </>
  )
}
