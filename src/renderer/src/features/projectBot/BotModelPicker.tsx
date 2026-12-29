import type {BotConversationParams} from '../../../../shared/botConversation'
import {useT} from '../../i18n'
import {ConversationModelPicker} from '../agentChat/ConversationModelPicker'
import {OmpModelMenu} from '../agentChat/OmpModelMenu'
import {botEngineName} from './botEngineName'
import {hasProviderMenu,resetChoice} from './botModelState.ts'
import type {useBotConversationModel} from './useBotConversationModel'

type Props={cliId:string;picker:ReturnType<typeof useBotConversationModel>;disabled:boolean;onChoose:(p:BotConversationParams)=>void}
/** The ordinary chat's chip and popover. An engine with several providers also gets the ordinary provider menu,
 * so another one can be signed in to and picked without leaving the conversation. The pick stays with it. */
export function BotModelPicker({cliId,picker,disabled,onChoose}:Props):JSX.Element{
  const t=useT(),{model,params,catalog}=picker,providers=hasProviderMenu(cliId),fallback=resetChoice(cliId,catalog)
  return <ConversationModelPicker model={{...model,showModel:true}} selected={params.model||''} effort={params.effort||''}
    defaultLabel={model.models.find(m=>m.id===catalog?.defaultModel)?.label} catalog={picker.status} onRefresh={picker.refresh}
    disabled={disabled} unavailableChoice={picker.invalid} maxHeight={providers?640:undefined}
    modelMenu={providers?<OmpModelMenu cli={{id:cliId,displayName:botEngineName(cliId)}} catalog={{models:model.models,modelCatalog:picker.shown}}
      value={params.model||catalog?.defaultModel} onRefreshModels={picker.refresh} onChange={id=>onChoose({model:id})}/>:undefined}
    recovery={picker.invalid?<button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-bot-model-reset={fallback.model??''} onClick={()=>onChoose(fallback)}>{t('teamUi.bot.chat.resetModel')}</button>
      :picker.state==='error'?<span className="ac-settings-label" role="status">{t('teamUi.bot.chat.modelLoadFailed')}</span>:undefined}
    onModel={id=>onChoose(id?{model:id}:{})} onEffort={effort=>onChoose({...params,effort:effort||undefined})}/>
}
