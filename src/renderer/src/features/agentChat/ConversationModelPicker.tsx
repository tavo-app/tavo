import type { ReactNode } from 'react'
import type { ModelCatalogState } from '../../../../shared/agentChat'
import { knownModelLabel } from '../../../../shared/modelBadge'
import { useT } from '../../i18n'
import { ChipIcon, RefreshIcon } from '../../ui/Icons'
import { ComposerSettings } from './ComposerSettings'
import { EffortSlider } from './EffortSlider'
import { effortLabel } from './effortLabel'
import type { ToolbarModel } from './toolbarModel'

export interface ConversationModelPickerProps {
  model: Pick<ToolbarModel, 'models' | 'showModel' | 'effortLevels' | 'showEffort'>
  selected: string
  effort: string
  actual?: string | null
  defaultLabel?: string
  catalog?: ModelCatalogState
  disabled?: boolean
  unavailableChoice?: boolean
  maxHeight?: number
  modelMenu?: ReactNode
  after?: ReactNode
  onModel: (model: string) => void
  onEffort: (effort: string) => void
  onRefresh?: () => void
  recovery?: ReactNode
  /** 模型清单下面的一行（普通对话的「登录 X，用自己的模型」，AddAccountRow）。Bot 的对话不给 */
  account?: ReactNode
}

/** Ordinary and Bot chats share the badge, popover, model field and capability-based effort scale.
 * The provider menu (sign in to another one, then pick) is a slot: both fill it only for an engine with several providers. */
export function ConversationModelPicker({
  model, selected, effort, actual, defaultLabel, catalog, disabled, unavailableChoice, maxHeight, modelMenu, after, onModel, onEffort, onRefresh, recovery, account
}: ConversationModelPickerProps): JSX.Element {
  const t = useT()
  const pending = !!selected && selected !== actual
  const modelLabel = knownModelLabel({ models: model.models, selected, actual }) || (defaultLabel || t('chat.model.followCli'))
  const tier = effort ? effortLabel(t, effort, model.effortLevels)
    : model.showEffort && (selected || actual || defaultLabel) ? t('chat.effort.followCli') : ''
  const label = tier ? `${modelLabel} · ${tier}` : modelLabel
  return <span className="ac-model-execution" data-chat-model-picker><ComposerSettings label={label} disabled={disabled} maxHeight={maxHeight}>
    {model.showModel && <>
      <span className="ac-settings-label">{t('chat.tb.useModel')}</span>
      {modelMenu ?? <div className={`ac-param-control${selected ? ' pending' : ''}`}
        data-tip={actual ? t(pending ? 'chat.tb.modelTipChange' : 'chat.tb.modelTipCur', { model: actual }) : selected ? t('chat.tb.modelTipNext') : undefined}>
        <ChipIcon size={12}/>
        <select className="ac-param-select" data-chat-model-select aria-label={t('chat.slash.chatModelAria')} value={selected} onChange={e=>onModel(e.target.value)}>
          <option value="">{catalog?.status === 'loading' && !model.models.length ? t('chat.tb.loadingModels') : defaultLabel || t('chat.model.followCli')}</option>
          {selected && !model.models.some(m=>m.id===selected) && <option value={selected} disabled={unavailableChoice}>{selected}</option>}
          {model.models.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      </div>}
    </>}
    {onRefresh && catalog && <button className="ac-icon-button" type="button" disabled={catalog.status === 'loading'}
      onClick={onRefresh} aria-label={t('chat.tb.refreshModels')} data-tip={t('chat.tb.refreshModels')}><RefreshIcon size={16}/></button>}
    {recovery}
    {account}
    {model.showEffort && <>
      <span className="ac-settings-label">{t('chat.tb.effort')}</span>
      <EffortSlider showCatalogId={false} levels={model.effortLevels} value={effort} onChange={onEffort}/>
    </>}
  </ComposerSettings>{after}</span>
}
