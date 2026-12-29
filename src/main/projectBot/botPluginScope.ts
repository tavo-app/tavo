import {createHash} from 'node:crypto'
import type {BotConversationKey} from '../../shared/botConversation.ts'
import type {CapabilityContext} from '../capabilitySessions.ts'

/** Extract only Eas-host shims actually assembled for this process (including a selected system plugin). */
export function assembledBotPluginNames(servers:readonly {name:string;env?:Record<string,string>}[]):string[]{
 return servers.filter(s=>s.env?.EAS_PLUGIN===s.name).map(s=>s.name)
}
export function scopeBotPlugin(
 ctx:CapabilityContext,key:BotConversationKey|undefined,leaseId:string,plugin:unknown,shim:unknown,enabled:boolean
){
 if(!enabled||!key||!ctx.agentSessionId||!ctx.project||typeof plugin!=='string'||!ctx.botPlugins?.includes(plugin)||
   typeof shim!=='string'||! /^[a-f0-9]{16}$/.test(shim)||! /^[a-f0-9]{32}$/.test(leaseId))return null
 const hash=createHash('sha256').update(JSON.stringify([plugin,shim])).digest('hex')
 return {shimId:`bot-${leaseId}-${hash}`,caller:{...ctx,botConversation:key}}
}
/** Async work cannot publish into a replacement pane/account/plugin generation. */
export async function withCurrentBotPlugin<T>(check:()=>unknown,run:()=>Promise<T>):Promise<T>{
 check();const result=await run();check();return result
}
