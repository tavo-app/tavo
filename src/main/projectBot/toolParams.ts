import {validateParams} from '../../shared/phoneParams.ts'
import type {BotModelCatalog,BotConversationParams} from '../../shared/botConversation.ts'
import {modelParams} from './modelParams.ts'
import {fail} from './ownedFiles.ts'
/** Same native catalog membership/effort rules as ordinary chat. Empty means CLI/default selector. */
export function toolParams(catalog:BotModelCatalog,input:BotConversationParams):BotConversationParams {
 const p=modelParams(input)
 if(Object.keys(p).length&&!validateParams(p,catalog.models,catalog.effortLevels,p.model??catalog.defaultModel).ok)fail('invalid-model')
 return {...p,...(!p.model&&catalog.defaultModel?{model:catalog.defaultModel}:{})}
}
