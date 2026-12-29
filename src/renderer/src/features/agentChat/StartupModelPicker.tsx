import { ComposerSettings } from './ComposerSettings'
import { RunWherePicker } from './RunWherePicker'
import { EffortSlider } from './EffortSlider'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { shouldDropModelChoice } from './startupParams'
import type { AgentChatModelCatalog, CliInfo } from '../../../../shared/agentChat'
import { useT } from '../../i18n.ts'
import { RefreshIcon } from '../../ui/Icons'
import { startupParams, type StartupChoice } from './startupParams'
import { OmpModelMenu } from './OmpModelMenu'
import { AddAccountRow } from './AddAccountRow'
import { effortLabel } from './effortLabel'
import { modelBadgeLabel } from '../../../../shared/modelBadge'

interface StartupModelControlsProps {
  cli: CliInfo
  cwd: string
  /** 新对话「在哪跑」选的机器；null = 本机 */
  cloudMachine?: string | null
  hideModelSettings?: boolean
  cloudAllowed?: boolean
  onCloudChange: (machine: string | null) => void
  choice?: StartupChoice
  roleModel?: string
  roleEffort?: string
  agentLeafId?: string
  disabled: boolean
  actions?: ReactNode
  /** 放在整排控件最左边（分屏的「＋」），不给 = 没有 */
  lead?: ReactNode
  /** 分屏：CLI / 角色 / 分支芯片（方案 B 从头部搬来），放在「＋」后面、模型前面 */
  chips?: ReactNode
  /** 这个对话用的账号（非默认才有）：Codex 的可用模型按账号不同，要拿这个账号去问 */
  accountId?: string
  /** 「重新检测」/ 刚登录完会加一：订阅升级后不用等缓存过期，换成这次强制重读 */
  authRevision?: number
  onChange: (choice: StartupChoice) => void
  onUnavailable?: (model: string) => void
  /** 「登录 X，用自己的模型」那一行（AddAccountRow）：打开这家的登录面板。不给 = 没有这一行 */
  onAddAccount?: () => void
}

/** The parent owns the action-row frame; only these configuration controls remount per role/CLI/account. */
export function StartupModelPicker({ cli, hideModelSettings = false, cloudAllowed = true, cloudMachine = null, onCloudChange, choice, roleModel, roleEffort, disabled, actions, lead, chips, accountId, authRevision = 0, onChange, onUnavailable, onAddAccount, agentLeafId }: StartupModelControlsProps): JSX.Element {
  const t = useT()
  const [catalog, setCatalog] = useState<AgentChatModelCatalog>({models:cli.capabilities.models ?? [],modelCatalog:{status:'loading',source:'none'}})
  const [refresh, setRefresh] = useState(0)
  // 切账号后旧选择不在新账号的清单里：只在读到真清单时清回默认并提示一次（读失败 / 兜底清单不清，避免网络抖动误清用户的选择）
  const [dropped, setDropped] = useState<string | null>(null)
  const unavailableNotice = useRef(onUnavailable)
  unavailableNotice.current = onUnavailable
  useEffect(() => {
    if (hideModelSettings) return // Role edits live in the card; do not auto-write from a hidden picker.
    let active = true
    setCatalog(c => ({...c, modelCatalog:{...c.modelCatalog,status:'loading'}}))
    void window.api.agentChat.modelCatalog(cli.id, refresh > 0 || authRevision > 0, false, accountId).then(result => {
      if (!active) return
      setCatalog(result)
    }).catch(() => {
      if (active) setCatalog(c => ({...c,modelCatalog:{...c.modelCatalog,status:'error',note:t('chat.startupModel.readFail')}}))
    })
    return () => { active = false }
  }, [cli.id, refresh, accountId, authRevision, hideModelSettings])
  // 新 agent 登录完 / 检测完，主进程推这一下之前已经把它报的清单记下了：重读一次，登好的模型当场就在
  const acp = !!cli.acp
  useEffect(() => acp ? window.api.agentChat.onAcpAuthChanged(p => { if (p.cli === cli.id) setRefresh(n => n + 1) }) : undefined, [acp, cli.id])
  useEffect(() => {
    const model = choice?.model
    if (!model || hideModelSettings || disabled) return
    if (shouldDropModelChoice(model, catalog, cli.auth === 'provider-key')) {
      setDropped(model)
      unavailableNotice.current?.(model)
    } else setDropped(null)
  }, [choice?.model, catalog, cli.auth, hideModelSettings, disabled])
  const value = choice ?? {model:'',effort:''}
  const params = startupParams(choice, roleModel, roleEffort)
  const levels = catalog.models.find(m => m.id === params.model)?.effortLevels
    ?? (cli.capabilities.effortLevels?.length ? cli.capabilities.effortLevels : undefined)
    ?? catalog.models.find(m => (m.effortLevels?.length ?? 0) > 0)?.effortLevels
    ?? []
  const { status, source, note } = catalog.modelCatalog
  // 清单里没有的 id（重开的对话记的是 CLI 报的完整 id、而清单只有别名）：Claude 的认成「Opus 5.5」，别的原样
  const modelLabel = catalog.models.find(m => m.id === params.model)?.label ?? modelBadgeLabel({ selectedLabel: undefined, actualId: params.model, pending: false, fallback: '' })
  const effortName = params.effort ? effortLabel(t, params.effort, levels) : ''
  const effortSummary = effortName || (modelLabel && levels.length ? t('chat.effort.followCli') : '')
  const settingsLabel = [modelLabel || t('chat.model.followCli'), effortSummary].filter(Boolean).join(' · ')
  return <>
      {lead}
      {chips && <span className="ac-startup-chips">{chips}</span>}
      <span className="ac-model-execution">{!hideModelSettings && <ComposerSettings label={settingsLabel} disabled={disabled} maxHeight={cli.auth === 'provider-key' ? 640 : undefined}>
      <span className="ac-settings-label">{t('chat.startupModel.useModel')}</span>
      {cli.auth === 'provider-key' ? (
        <OmpModelMenu
          agentLeafId={agentLeafId}
          cli={cli}
          catalog={catalog}
          value={params.model}
          disabled={disabled}
          onRefreshModels={() => setRefresh(n => n + 1)}
          onChange={(model) => onChange({ model, effort: '' })}
        />
      ) : (
        <label><select aria-label={t('chat.startupModel.ariaModel')} className="ac-param-select" value={value.model} disabled={disabled} onChange={e => onChange({model:e.target.value,effort:''})}>
          <option value="">{roleModel ? catalog.models.find(m => m.id === roleModel)?.label ?? roleModel : t('chat.model.followCli')}</option>
          {value.model && !catalog.models.some(m => m.id === value.model) && <option value={value.model}>{value.model}</option>}
          {catalog.models.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select></label>
      )}
    <div className="ac-startup-summary" role="status" title={note}>
      {modelLabel ? t('chat.startupModel.summaryModel', { model: modelLabel }) : t('chat.startupModel.summaryCli')}
      {effortSummary ? ` · ${effortSummary}` : ''}
      {dropped && !value.model ? t('chat.startupModel.droppedModel', { model: dropped }) : ''}
      {status === 'loading' ? t('chat.startupModel.loadingModels') : status === 'error' ? t('chat.startupModel.loadFailed') : ''}
      {source === 'cache' ? t('chat.startupModel.cached') : source === 'fallback' ? t('chat.startupModel.builtin') : ''}
    </div>
      {onAddAccount && <AddAccountRow cli={cli} disabled={disabled} onAdd={onAddAccount} />}
      <div className="ac-startup-effort" data-startup-effort>
        {levels.length > 0 && <span className="ac-settings-label">{t('chat.startupModel.effort')}</span>}
        <EffortSlider levels={levels} value={value.effort} onChange={effort => onChange({...value,effort})} />
        <button type="button" className="ac-icon-button" aria-label={t('chat.startupModel.refreshAria')} data-tip={t('chat.startupModel.refreshTip')} disabled={disabled || status === 'loading'} onClick={() => setRefresh(n=>n+1)}><RefreshIcon size={16} /></button>
      </div>
      </ComposerSettings>}<RunWherePicker supported={cloudAllowed && cli.capabilities.cloudExecution === 'gateway-v1'} cli={cli.id} selected={cloudMachine} onChange={onCloudChange} disabled={disabled} /></span>
      {actions}
  </>
}
