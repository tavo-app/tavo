import {useCallback,useEffect,useRef,useState} from 'react'
import type {BotConversationKey,BotConversationParams} from '../../../../shared/botConversation'
import type {BotScopeDraft,BotScopeView} from '../../../../shared/botTextScope'
import {botChoiceParams} from './conversationModelChoice'
import {valueOf} from './botReplies'
const changed='eas:project-bot:text-scope-changed'
type Section='people'|'settings'
type Readout={tag:string;view:BotScopeView|null;notice:'error'|'saveError'|'saved'|'revoked'|null}
// Metadata only, read on an open disclosure or for the selected recipient. No timers and no write-on-open.
export function useBotTextScope(key:BotConversationKey,params:BotConversationParams,visible:boolean,selected:boolean,workStamp:string){
 const [section,setSection]=useState<Section|null>(null),[tick,bump]=useState(0),[saving,setSaving]=useState(false)
 const [out,setOut]=useState<Readout|null>(null)
 const tag=JSON.stringify([key.projectId,key.botId,key.conversationId,params.model??null,params.effort??null])
 const serial=useRef(0),active=useRef(true),writing=useRef(false),currentTag=useRef(tag),owner=useRef({})
 currentTag.current=tag
 const model=params.model,effort=params.effort,wanted=visible&&(section!==null||selected)
 const reload=useCallback(()=>{++serial.current;setOut(null);bump(n=>n+1)},[])
 useEffect(()=>{active.current=true;return ()=>{active.current=false;++serial.current}},[])
 useEffect(()=>{if(!visible){setSection(null);setOut(null)}},[visible])
 useEffect(()=>{
  if(!wanted)return
  const n=++serial.current
  let live=true
  setOut(null)
  window.api.projectBots.textScope(key,botChoiceParams({model,effort})).then(r=>{
   if(live&&n===serial.current)setOut({tag,view:valueOf(r),notice:null})
  }).catch(()=>{if(live&&n===serial.current)setOut({tag,view:null,notice:'error'})})
  return ()=>{live=false}
 },[key,tag,model,effort,tick,wanted,workStamp])
 useEffect(()=>{
  if(!wanted)return
  const listener=(e:Event)=>{const d=(e as CustomEvent).detail
   if(d?.projectId===key.projectId&&d.botId===key.botId&&d.owner!==owner.current&&!writing.current)reload()}
  // Cross-window changes are read under our own scope, not trusted messages or a background poll.
  const focus=()=>{if(!writing.current)reload()}
  window.addEventListener('focus',focus);window.addEventListener(changed,listener)
  const stop=window.api.projectBots.onProfileChanged(k=>{if(k.projectId===key.projectId&&k.botId===key.botId&&!writing.current)reload()})
  return ()=>{window.removeEventListener('focus',focus);window.removeEventListener(changed,listener);stop()}
 },[key,wanted,reload])
 const view=out?.tag===tag&&visible?out.view:null
 const notice=out?.tag===tag?out.notice:null
 function toggle(next:Section){
  if(section===next){setSection(null);return}
  reload();setSection(next)
 }
 async function save(draft:BotScopeDraft|null){
  if(writing.current||section!=='settings'||!visible||!view||draft&&!view.pin||draft===null&&!view.enabled)return
  const n=++serial.current
  writing.current=true;setSaving(true)
  try{
   const v=valueOf(await window.api.projectBots.saveTextScope(key,botChoiceParams({model,effort}),view.revision,view.pin,draft))
   // Notify other open panes to read their own metadata; the event itself conveys no trust.
   window.dispatchEvent(new CustomEvent(changed,{detail:{...key,owner:owner.current}}))
   if(active.current&&tag===currentTag.current&&n===serial.current)setOut({tag,view:v,notice:draft?'saved':'revoked'})
  }catch{if(active.current&&tag===currentTag.current&&n===serial.current)setOut({tag,view:null,notice:'saveError'})}
  finally{writing.current=false;if(active.current)setSaving(false)}
 }
 return {section:visible?section:null,view,notice,saving,toggle,close:()=>setSection(null),save,reload}
}
