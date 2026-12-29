import {randomUUID} from 'node:crypto'
import type {BotConversationKey} from '../../shared/botConversation.ts'
import type {BotToolPane,BotToolPaneQuery} from '../../shared/botToolConversation.ts'

/** Main asks the mounted workbench, not the sender of a Bot prompt, for pane facts. */
export function createBotPaneQueries<F extends object>(){
 const pending=new Map<string,{owner:number;frame:F;leaf:string;settle:(yes:boolean)=>void}>()
 function query(owner:number,frame:F,key:BotConversationKey,pane:BotToolPane,send:(q:BotToolPaneQuery)=>void){
  for(const p of pending.values())if(p.owner===owner&&p.leaf===pane.leafId)p.settle(false)
  if(pending.size>=64)return Promise.resolve(false)
  const id=randomUUID()
  return new Promise<boolean>(resolve=>{
   const settle=(yes:boolean)=>{clearTimeout(timer);pending.delete(id);resolve(yes)}
   const timer=setTimeout(()=>settle(false),1800);timer.unref()
   pending.set(id,{owner,frame,leaf:pane.leafId,settle})
   try{send({id,key,pane})}catch{settle(false)}
  })
 }
 function reply(frame:F|null,id:unknown,yes:unknown){
  const p=typeof id==='string'?pending.get(id):undefined
  if(yes===true&&p&&p.frame===frame)p.settle(true)
 }
 function drop(owner?:number){for(const p of pending.values())if(owner===undefined||p.owner===owner)p.settle(false)}
 return {query,reply,drop}
}
