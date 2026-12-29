import {useCallback,useEffect,useRef,useState} from 'react'
import type {BotConversationKey} from '../../../../shared/botConversation.ts'
import type {BotToolSnapshot,BotToolPane} from '../../../../shared/botToolConversation.ts'
import {collectLeaves} from '../../layout.ts'
import {useStore} from '../../store/index.ts'
import {useSubscription} from '../../ui/effects.ts'
import {BACKGROUND_WAKE_GRACE_MS,backgroundMarkFor} from '../notify/backgroundNotice.ts'
import type {BotBackground} from '../status/botActivity.ts'
import {botToolPaneMatch,rememberBotToolMount} from './botToolCaller.ts'
import {toolSnapshotNewer} from './botToolPresentation.ts'
/** What it left running in the background. Held for a few seconds after the last job ends: the CLI usually starts a
 *  follow-up turn right then, and letting go in between would flash an empty "done" (same grace as ordinary chats). */
export function useBotBackground(view:Pick<BotToolSnapshot['view'],'busy'|'background'>|undefined):BotBackground|null{
 const [held,setHeld]=useState<BotBackground|null>(null),live=view?backgroundMarkFor(view,0):null
 if(live&&(live.label!==held?.label||live.count!==held.count))setHeld({count:live.count,label:live.label})
 if(!live&&held&&view?.busy)setHeld(null)
 useSubscription(held&&!live?emit=>{const t=setTimeout(emit,BACKGROUND_WAKE_GRACE_MS);return ()=>clearTimeout(t)}:null,()=>setHeld(null))
 return held
}
/** No CLI parser/reducer here: use the same main ChatView as the normal chat. */
export function useBotToolConversation(key:BotConversationKey,{leafId,nodeId,frameId}:BotToolPane){
 const [snapshot,setSnapshot]=useState<BotToolSnapshot|null>(null),[mountId,setMountId]=useState<string>()
 const mount=useRef<string>(),eventSerial=useRef(0)
 const refresh=useCallback(async()=>{
  const serial=eventSerial.current,id=mount.current
  if(!window.api.projectBots.readToolConversation)return
  const result=await window.api.projectBots.readToolConversation(key,id)
  if(id===mount.current&&serial===eventSerial.current&&result.ok)setSnapshot(old=>toolSnapshotNewer(key,old,result.value))
 },[key])
 useEffect(()=>{
  let alive=true,forget:(()=>void)|undefined
  mount.current=undefined;setMountId(undefined);setSnapshot(null)
  const api=window.api.projectBots
  const off=api.onToolConversation?.(key,s=>{
   if(alive&&mount.current&&s.mountId===mount.current){eventSerial.current++;setSnapshot(old=>toolSnapshotNewer(key,old,s))}
  })
  const offProbe=api.onToolPaneQuery?.(q=>{
   if(!alive||q.pane.leafId!==leafId||q.pane.nodeId!==nodeId||q.pane.frameId!==frameId||
      key.projectId!==q.key.projectId||key.botId!==q.key.botId||key.conversationId!==q.key.conversationId)return
   const s=useStore.getState()
   const exact=s.tabs.flatMap(t=>collectLeaves(t.root).filter(l=>l.id===leafId).map(l=>({l,projectId:t.projectId})))
   if(exact.length!==1||!botToolPaneMatch(exact[0].l.pane,key))return
   if(nodeId){
    const frame=s.canvas.frames.find(f=>f.id===frameId&&f.projectId===key.projectId)
    if(!frame?.nodes.some(n=>n.id===nodeId&&n.leafId===leafId))return
   }else if(exact[0].projectId!==key.projectId)return
   api.replyToolPaneQuery(q.id)
  })
  const pane={leafId,nodeId,frameId}
  if(api.mountToolConversation)void api.mountToolConversation(key,pane).then(r=>{
   if(!r.ok)return
   if(!alive){void api.detachToolConversation(key,r.value);return}
   mount.current=r.value;setMountId(r.value);forget=rememberBotToolMount(key,pane,r.value)
   void refresh()
  }).catch(()=>{/* immutable old archive can still be read */})
  void refresh()
  return ()=>{
   alive=false;off?.();offProbe?.();forget?.();eventSerial.current++
   const id=mount.current;mount.current=undefined
   if(id)void api.detachToolConversation?.(key,id)
  }
 },[key,refresh,leafId,nodeId,frameId])
 return {snapshot,refresh,mountId}
}
