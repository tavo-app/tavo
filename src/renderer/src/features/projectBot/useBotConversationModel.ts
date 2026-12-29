import { useState } from 'react'
import type { BotConversationKey, BotConversationParams } from '../../../../shared/botConversation'
import { readBotChoice, writeBotChoice, choiceStorageKey, botChoiceParams } from './conversationModelChoice'
import { botModelState, hasProviderMenu, type CatalogRead } from './botModelState'
import { valueOf } from './botReplies'
import { useRequest, useSubscription } from '../../ui/effects.ts'

const choiceChanged = 'eas:project-bot:next-model-changed'
const onStorage=(emit:(e:StorageEvent)=>void)=>{window.addEventListener('storage',emit);return ()=>window.removeEventListener('storage',emit)}
const onChoice=(emit:(e:Event)=>void)=>{window.addEventListener(choiceChanged,emit);return ()=>window.removeEventListener(choiceChanged,emit)}

/** Only a human preference. The host validates and freezes it again on the actual send.
 * Loading/refreshing this menu never starts a chat or sends a transcript. */
export function useBotConversationModel(key: BotConversationKey, scope:string, engine:string|undefined, isReady:boolean, last?:BotConversationParams) {
  const [chosen,setChosen]=useState<BotConversationParams|null>(()=>readBotChoice(localStorage,scope))
  useSubscription(onStorage,e=>{if(e.key===choiceStorageKey(scope) || e.key===null)setChosen(readBotChoice(localStorage,scope))})
  useSubscription(onChoice,e=>{const d=(e as CustomEvent<{scope:string;params:BotConversationParams}>).detail;if(d?.scope===scope)setChosen(d.params)})
  const read=useRequest(isReady?JSON.stringify([key.projectId,key.botId,key.conversationId]):null,
    async()=>valueOf(await window.api.projectBots.conversationModels({projectId:key.projectId,botId:key.botId})))
  const catalog=read.data??null,refresh=read.reload
  const state:CatalogRead=!isReady||read.loading?'loading':read.error?'error':'ready'
  // The menu that signed in refreshes its own conversation only. The others share those accounts and may be the ones
  // waiting for another provider, so each re-reads its list once any sign-in in this window finishes.
  const follows=!!engine&&hasProviderMenu(engine)
  useSubscription(follows?(emit:(s:unknown)=>void)=>window.api.omp.onLogin(emit):null,s=>{if((s as {phase?:string}).phase==='done')refresh()})
  const params=chosen ?? last ?? {}
  const choose=(next:BotConversationParams)=>{
    const params=botChoiceParams(next)
    setChosen(params)
    try { writeBotChoice(localStorage,scope,params) } catch { /* Still usable in this window when storage is full. */ }
    window.dispatchEvent(new CustomEvent(choiceChanged,{detail:{scope,params}}))
  }
  return { params, catalog, state, refresh, choose, ...botModelState(catalog,state,params) }
}
