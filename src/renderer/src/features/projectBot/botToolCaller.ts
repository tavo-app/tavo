import type {BotToolSnapshot} from '../../../../shared/botToolConversation.ts'
import type {BotConversationKey} from '../../../../shared/botConversation.ts'
/** key is added by main from the authenticated native Bot lease, never model tool args. */
export function botToolPaneMatch(pane:unknown,key:BotConversationKey|undefined):boolean {
 if(!pane||typeof pane!=='object'||!key)return false
 const p=pane as Record<string,unknown>
 return p.kind==='botConversation'&&p.projectId===key.projectId&&p.botId===key.botId&&p.conversationId===key.conversationId
}

/** Reject cold/stale projections instead of reporting their plugins as current tool grants. */
export function botToolPluginIds(key:BotConversationKey,view:BotToolSnapshot|null|undefined,sessionId:string|undefined):string[]|null {
 if(!sessionId||!view?.interactive||view.sessionId!==sessionId||view.projectId!==key.projectId||view.botId!==key.botId||view.conversationId!==key.conversationId)return null
 return view.view.plugins.filter(p=>p.status==='selected').map(p=>p.id)
}


type PaneLocator = import('../../../../shared/botToolConversation.ts').BotToolPane
const location = (key:BotConversationKey,pane:Pick<PaneLocator,'leafId'|'nodeId'>)=>
 JSON.stringify([key.projectId,key.botId,key.conversationId,pane.leafId,pane.nodeId])
const mounted=new Map<string,string>()
export function rememberBotToolMount(key:BotConversationKey,pane:PaneLocator,id:string){
 const at=location(key,pane);mounted.set(at,id)
 return ()=>{if(mounted.get(at)===id)mounted.delete(at)}
}
export function botToolMountFor(key:BotConversationKey,pane:Pick<PaneLocator,'leafId'|'nodeId'>){return mounted.get(location(key,pane))}
