import {useCallback,useEffect,useState} from 'react'
import type {CliInfo} from '../../../../shared/agentChat'
import {supportsBotToolChat} from '../../../../shared/botToolConversation'
import {CLI_SETUP_CHANGED} from './cliSetupSignal'
import {probeCliAuth,setupEntries} from './setupEntries'
import type {AuthProbe} from './ompAuthProbe'

/** Selected-engine discovery only. No polling, login attempt or automatic installation.
 *  Both callers are project Bots, so the list keeps only engines a Bot can use. A Bot already pinned to any other engine
 *  gets no entry: no sign-in prompt for something that signing in would not fix; the panel says the engine is unsupported. */
export function useCliSetupEntries(selectedId:string|undefined,enabled:boolean) {
 const [clis,setClis]=useState<CliInfo[]>([]),[state,setState]=useState<'loading'|'ok'|'failed'>('loading')
 const [revision,bump]=useState(0),[probes,setProbes]=useState<Record<string,AuthProbe|null|undefined>>({})
 const refresh=useCallback(()=>bump(v=>v+1),[])
 useEffect(()=>{
  if(!enabled)return
  let live=true;setState('loading');setProbes({})
  void window.api.agentChat.listClis().then(xs=>{if(live){setClis(xs.filter(c=>c.chatSupported&&supportsBotToolChat(c.id)));setState('ok')}},()=>{if(live)setState('failed')})
  return ()=>{live=false}
 },[enabled,revision])
 useEffect(()=>{
  const cli=clis.find(c=>c.id===selectedId)
  if(!enabled||state!=='ok'||!cli?.available)return
  let live=true;setProbes(old=>({...old,[cli.id]:undefined}))
  void probeCliAuth(cli,window.api,revision>0).then(p=>{if(live)setProbes(old=>({...old,[cli.id]:p}))})
  return ()=>{live=false}
 },[clis,selectedId,enabled,state,revision])
 useEffect(()=>{
  if(!enabled)return
  window.addEventListener(CLI_SETUP_CHANGED,refresh)
  return ()=>window.removeEventListener(CLI_SETUP_CHANGED,refresh)
 },[enabled,refresh])
 useEffect(()=>{
  if(enabled&&clis.find(c=>c.id===selectedId)?.auth==='provider-key')return window.api.omp.onStatusChanged(refresh)
 },[enabled,clis,selectedId,refresh])
 return {clis,state,refresh,entry:setupEntries(clis,probes,selectedId).find(e=>e.current)}
}
