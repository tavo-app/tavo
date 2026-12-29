import {useEffect,useState} from 'react'
import type {BotConversationKey} from '../../../../shared/botConversation'
import type {BotMemberConversation} from '../../../../shared/botMemberConversation'

type Mode='start'|'stream'|'archive'|'pane'
export type MemberRead=BotMemberConversation|null|'unavailable'|undefined
/** Never invoke send/start. Retry a READ only while the visible run is waiting for admission
 * or its own member sheet is open. Live snapshots are in memory; closed history is read once. */
export function useBotMember(k:BotConversationKey,source?:string,rev?:string,id?:string,mode?:Mode):MemberRead {
  const token=JSON.stringify([k.projectId,k.botId,k.conversationId,source,rev,id,mode])
  const [snapshot,set]=useState<{token:string;value:MemberRead}>()
  useEffect(()=>{
    if(!source||!rev||!id||!mode)return
    let here=true,timer:ReturnType<typeof setTimeout>
    const read=async()=>{
      let value:MemberRead
      try{
        const r=await window.api.projectBots.readMember(k,source,rev,id)
        value=r.ok&&(!r.value||r.value.id===id)?r.value:'unavailable'
      }catch{value='unavailable'}
      if(!here)return
      set({token,value})
      if(mode!=='archive'&&value!=='unavailable'&&((!value&&mode!=='pane')||value?.state==='running'&&(mode==='pane'?value.live:mode==='stream'||!value.submitted)))timer=setTimeout(read,500)
    }
    void read()
    return ()=>{here=false;clearTimeout(timer)}
  },[k,source,rev,id,mode,token])
  return snapshot?.token===token?snapshot.value:undefined
}
