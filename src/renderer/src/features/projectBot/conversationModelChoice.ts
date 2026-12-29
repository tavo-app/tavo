import type { BotConversationParams } from '../../../../shared/botConversation'

type Reader = Pick<Storage, 'getItem'>
type Writer = Pick<Storage, 'setItem'>
const keyOf=(scope:string)=>'eas:project-bot:next-model:v1:'+scope

// An explicit {} means “follow default”, and is distinct from no preference. Never store the draft or an execution identity.
export function readBotChoice(storage: Reader, scope:string):BotConversationParams|null {
  try {
    const raw=storage.getItem(keyOf(scope))
    if(raw===null)return null
    const p=JSON.parse(raw)
    if(!p || typeof p!=='object' || Array.isArray(p) || ['model','effort'].some(k=>p[k]!==undefined && (typeof p[k]!=='string' || !p[k]))) return null
    return botChoiceParams(p)
  } catch { return null }
}
export const botChoiceParams=(p:BotConversationParams):BotConversationParams=>({
  ...(p.model ? {model:p.model} : {}), ...(p.effort ? {effort:p.effort} : {})
})
export function writeBotChoice(storage: Writer,scope:string,p:BotConversationParams):void {
  storage.setItem(keyOf(scope),JSON.stringify(botChoiceParams(p)))
}
export const choiceStorageKey=keyOf
