// What the model chip of a Bot conversation may offer and say, worked out without React.
// Display only: the main process checks every choice again on the actual send.
import type {ChatModelOption,ModelCatalogState} from '../../../../shared/agentChat.ts'
import type {BotConversationParams,BotModelCatalog} from '../../../../shared/botConversation.ts'
import type {BotDirectTarget,BotScopeView} from '../../../../shared/botTextScope.ts'
import {botTextTransport} from '../../../../shared/botTextTransport.ts'
import {toolbarModel,type ToolbarModel} from '../agentChat/toolbarModel.ts'

export type CatalogRead='loading'|'ready'|'error'
export interface BotModelState {
  /** Every connected provider's models, the unusable ones included: hiding them would look like a failed sign-in. */
  model:ToolbarModel
  /** This read, for the refresh button. */
  status:ModelCatalogState
  /** The answer on display. A refresh behind an open menu must not blank it. */
  shown:ModelCatalogState
  invalid:boolean
  /** Invalid because this provider's login cannot be pinned to one account, not because the model is gone. */
  unverified:boolean
}
// The provider menu resets itself whenever it is handed another array: one answer, one array.
const merged=new WeakMap<BotModelCatalog,ChatModelOption[]>()
function listed(c:BotModelCatalog){
  if(!c.unverified?.length)return c.models
  let all=merged.get(c)
  if(!all)merged.set(c,all=[...c.models,...c.unverified])
  return all
}
export function botModelState(catalog:BotModelCatalog|null,read:CatalogRead,params:BotConversationParams):BotModelState{
  const usable=toolbarModel({contextUsage:false,approval:[],...catalog},undefined,params.model||catalog?.defaultModel)
  const answer=catalog?.modelCatalog??{status:'ready' as const,source:'none' as const}
  // A provider connected a moment ago is not in the previous answer yet: wait for this read before calling it gone.
  const judged=!!catalog&&read!=='loading',known=(rows:readonly ChatModelOption[]|undefined)=>!!rows?.some(m=>m.id===params.model)
  return {
    model:catalog?{...usable,models:listed(catalog)}:usable,
    status:read==='ready'?answer:{status:read,source:catalog?.modelCatalog?.source??'none'},
    shown:catalog?answer:{status:read,source:'none'},
    invalid:judged&&(!!params.model&&!known(catalog.models)||!!params.effort&&!usable.effortLevels.some(e=>e.id===params.effort)),
    unverified:judged&&!!params.model&&known(catalog.unverified)
  }
}
export const blockedModelKey=(s:Pick<BotModelState,'invalid'|'unverified'>)=>
  !s.invalid?null:s.unverified?'teamUi.bot.chat.unverifiedModel' as const:'teamUi.bot.chat.invalidModel' as const

/** One engine, many providers behind its own broker: the only kind where a conversation can be given another provider. */
export const hasProviderMenu=(engine:string)=>botTextTransport(engine)==='broker-oneshot'
/** There the default has to be named. An unnamed one means "nobody chose it", and a conversation never moves to another account on that. */
export const resetChoice=(engine:string,catalog:BotModelCatalog|null):BotConversationParams=>
  hasProviderMenu(engine)&&catalog?.defaultModel?{model:catalog.defaultModel}:{}
export const resumeKey=<K extends string>(engine:string|undefined,key:K)=>
  key==='teamUi.bot.chat.engineChanged'&&engine&&hasProviderMenu(engine)?'teamUi.bot.chat.engineChangedPick' as const:key

/** The named worker moves along with a model the user picks here. Any other change of its binding (a role edited,
 * an account or default changed elsewhere) still asks for the recipient again, and the host re-checks both. */
export const followsPick=(view:BotScopeView|null,recipient:BotDirectTarget|undefined,from:BotConversationParams,to:BotConversationParams)=>
  !!recipient&&!!view?.pin&&view.pin===recipient.pin&&(from.model!==to.model||from.effort!==to.effort)
