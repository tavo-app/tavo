import {type Ref,useCallback,useEffect,useId,useImperativeHandle,useRef,useState} from 'react'
import type {BotConversationKey} from '../../../../shared/botConversation'
import type {NativeBatchAction,NativeBatchView} from '../../../../shared/botRelayProposal'
import {useT} from '../../i18n'
import {readContract,type HandoffIssue} from '../../../../../resources/agent-hooks/native-handoff-contract.mjs'
import {roleText} from '../../roleText'
import {useRoleCardOf} from '../team/useRoleCardOf'
import {valueOf} from './botReplies'
const live=['prepared','opened','claim-builder','building','review','accepted','claim-inspector','inspecting']
// Retain only an unresolved decision for this conversation/revision. Remounting must wait
// for it too; neither folding nor a read can cancel or replay its guarded IPC.
const pendingDecisions=new Map<string,Promise<NativeBatchView>>()
export type TextPanelNavigation={openUnstarted():Promise<boolean>}
export function NativeSubscriptionPanel({conversation,revision,navigation}:{conversation:BotConversationKey;revision:string;navigation?:Ref<TextPanelNavigation>}):JSX.Element{
 const t=useT(),id=useId(),[open,setOpen]=useState(false),[v,setV]=useState<NativeBatchView|null>(null),[error,setError]=useState<null|'unsettled'|'other'>(null),[busy,setBusy]=useState(false),[copied,setCopied]=useState(false)
 const [structured,setStructured]=useState(false),[rule,setRule]=useState('')
 const parsedRule=structured?readContract(rule):null
 const canPrepare=!structured||!!parsedRule?.canonical
 const issueText=(i:HandoffIssue)=>t(`teamUi.bot.sub.check.${i.code}`,{field:i.field??t('teamUi.bot.sub.check.unnamed'),expected:i.expected??''})
 const cardOf=useRoleCardOf(false)
 const name=(r:'builder'|'inspector')=>{const c=cardOf(r);return c?roleText(c,'name'):t(`roles.b.${r}.name`)}
 const names={builder:name('builder'),inspector:name('inspector')}
 const epoch=useRef(0),verified=useRef(false)
 const key=JSON.stringify([conversation.projectId,conversation.botId,conversation.conversationId,revision])
 const toggle=useRef<HTMLButtonElement>(null)
 // Imperative navigation, not a transport action. Refuse an old, busy or already-created
 // batch, including a package created in another window between rendering and the click.
 useImperativeHandle(navigation,()=>({async openUnstarted(){
  if(pendingDecisions.has(key))return false
  const generation=epoch.current
  try{const next=valueOf(await window.api.projectBots.nativeBatch(conversation,revision,'view'))
   if(epoch.current!==generation||pendingDecisions.has(key)||!toggle.current||!next.available||next.batch||next.command)return false
   setCopied(false);setError(null);setOpen(true)
   toggle.current.focus({preventScroll:true});toggle.current.scrollIntoView({block:'nearest'})
   return true
  }catch{return false}
 }}),[key,conversation,revision])
 useEffect(()=>{setStructured(false);setRule('')},[key])
 const request=useCallback(async(a:NativeBatchAction,digest?:string,contract?:string)=>{
   const write=a!=='view',prior=pendingDecisions.get(key)
   if(write&&(!verified.current||prior))return
   const n=++epoch.current
   let job:Promise<NativeBatchView>|undefined
   try{
     if(!write&&prior){try{await prior}catch{/* read the actual ledger, never replay the decision */}if(epoch.current!==n)return}
     if(write){verified.current=false;setBusy(true)}
     job=window.api.projectBots.nativeBatch(conversation,revision,a,digest,contract).then(valueOf)
     if(write)pendingDecisions.set(key,job)
     const next=await job
     if(epoch.current===n){verified.current=true;setV(next);setError(null)}
   }catch(e){if(epoch.current===n){verified.current=false;setError(e instanceof Error&&e.message==='batch-unsettled'?'unsettled':'other')}}
   finally{
     if(write&&job&&pendingDecisions.get(key)===job)pendingDecisions.delete(key)
     if(epoch.current===n)setBusy(false)
   }
 },[conversation,revision,key])
 useEffect(()=>{
   verified.current=false;setV(null);setError(null)
   if(open)void request('view')
   return()=>{++epoch.current;verified.current=false}
 },[open,request])
 const phase=v?.batch?.phase
 useEffect(()=>{if(!open||error||!phase||!live.includes(phase))return
   const refresh=()=>{if(!document.hidden&&verified.current&&!pendingDecisions.has(key))void request('view')}
   const timer=window.setInterval(refresh,phase==='prepared'||phase==='review'?6000:1500);window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh)
   return()=>{clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh)}
 },[open,phase,request,key,error])
 return <div className="pbot-check" data-subscription-panel>
   <button type="button" className="ui-btn ui-btn--sm" ref={toggle} aria-expanded={open} aria-controls={id} data-subscription-toggle onClick={()=>{++epoch.current;verified.current=false;setV(null);setError(null);setCopied(false);setOpen(!open)}}>{t('teamUi.bot.sub.title')}</button>
   {open&&<section id={id} className="pbot-check-result" data-subscription-body>
     <p>{t('teamUi.bot.sub.scope',names)}</p>
     {!v&&!error&&<p role="status">{t('teamUi.bot.relay.reason.checking')}</p>}
     {v?.reason&&<p role="status">{t(`teamUi.bot.sub.reason.${v.reason}`)}</p>}
     {v?.available&&!v.batch&&<>
       <label className="pbot-handoff-opt"><input type="checkbox" data-subscription-opt checked={structured} disabled={busy||!!error} onChange={e=>setStructured(e.target.checked)}/>{t('teamUi.bot.sub.opt',names)}</label>
       {structured&&<div className="pbot-binding-fields" data-subscription-editor>
         <label className="pbot-field"><span>{t('teamUi.bot.sub.fields')}</span><textarea data-subscription-rule value={rule} rows={3} maxLength={4096} spellCheck={false} disabled={busy||!!error} aria-describedby={id+'-guide'} aria-invalid={!!rule&&!!parsedRule?.issue} onChange={e=>setRule(e.target.value)}/></label>
         <p id={id+'-guide'}>{t('teamUi.bot.sub.guide')}</p>
         {!rule&&<button type="button" className="ui-btn ui-btn--sm" data-subscription-example disabled={busy||!!error} onClick={()=>setRule('{"status":["ready","blocked"],"note":"string"}')}>{t('teamUi.bot.sub.example')}</button>}
         {rule&&parsedRule?.issue&&<p role="status" data-subscription-rule-error>{issueText(parsedRule.issue)}</p>}
       </div>}
       <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" data-subscription-prepare disabled={busy||!!error||!canPrepare} onClick={()=>{if(canPrepare)void request('prepare',undefined,parsedRule?.canonical)}}>{t('teamUi.bot.sub.prepare')}</button>
     </>}
     {phase&&<p role="status" data-subscription-phase={phase}><strong>{t(phase==='review'&&v?.batch?.handoffCheck?.pass===false?'teamUi.bot.sub.held':`teamUi.bot.sub.phase.${phase}`,names)}</strong></p>}
     {v?.batch?.handoffCheck&&<div id={id+'-check'} role="status" data-subscription-check={v.batch.handoffCheck.pass?'pass':'blocked'}>
       <p>{t(v.batch.handoffCheck.pass?'teamUi.bot.sub.checkPass':'teamUi.bot.sub.checkFail',names)}</p>
       {!v.batch.handoffCheck.pass&&<ul>{v.batch.handoffCheck.issues.map((i,k)=><li key={k}>{issueText(i)}</li>)}</ul>}
     </div>}
     {v?.batch?.handoffContract&&<details><summary>{t('teamUi.bot.sub.sealed')}</summary><pre className="pbot-native-command">{v.batch.handoffContract}</pre></details>}
     {v?.batch?.formatCheck&&<p role="status" data-subscription-format>{v.batch.formatCheck.pass
       ?t('teamUi.bot.sub.formatPass')
       :t('teamUi.bot.sub.formatFail',{count:String(v.batch.formatCheck.nonemptyLines)})}</p>}
     {v?.command&&<><p>{t('teamUi.bot.sub.launch')}</p>
       <button type="button" className="ui-btn ui-btn--sm" data-subscription-copy onClick={async()=>{try{await navigator.clipboard.writeText(v.command!);setCopied(true)}catch{setCopied(false)}}}>{t(copied?'teamUi.bot.sub.copied':'teamUi.bot.sub.copy')}</button>
       <details><summary>{t('teamUi.bot.sub.command')}</summary><code className="pbot-native-command">{v.command}</code></details></>}
     {typeof v?.batch?.delivery==='string'&&<details key={v.batch.digest} open={phase==='review'||undefined}><summary>{t('teamUi.bot.sub.delivery',names)}</summary><pre className="pbot-native-command">{v.batch.delivery}</pre>{!v.batch.delivery.trim()&&<small>{t('teamUi.bot.sub.blank')}</small>}<small>SHA-256: {v.batch.digest}</small></details>}
     {phase==='review'&&v&&<div className="pbot-relay-actions"><button type="button" data-subscription-accept className="ui-btn ui-btn--sm ui-btn--primary" disabled={!v.available||busy||!!error||v.batch?.handoffCheck?.pass===false} aria-describedby={v.batch?.handoffCheck?id+'-check':undefined} onClick={()=>void request('accept',v.batch?.digest)}>{t('teamUi.bot.sub.accept',names)}</button>
       <button type="button" className="ui-btn ui-btn--sm" data-subscription-reject disabled={busy||!!error} onClick={()=>void request('reject',v.batch?.digest)}>{t('teamUi.bot.sub.reject')}</button></div>}
     {v?.batch?.result&&<p>{v.batch.result}</p>}
     {phase&&live.includes(phase)&&<button type="button" data-subscription-cancel className="ui-btn ui-btn--sm ui-btn--ghost" disabled={busy||!!error} onClick={()=>void request('cancel')}>{t('teamUi.bot.sub.cancel')}</button>}
     <details><summary>{t('teamUi.bot.sub.bounds')}</summary><p>{t('teamUi.bot.sub.usage')}</p><p>{t('teamUi.bot.sub.formatHint')}</p></details>
     {error&&<p role="alert">{t(error==='unsettled'?'teamUi.bot.sub.unsettled':'teamUi.bot.sub.error')} <button type="button" className="ui-btn ui-btn--sm" data-subscription-refresh onClick={()=>void request('view')}>{t('teamUi.bot.relay.recheck')}</button></p>}
   </section>}
 </div>
}
