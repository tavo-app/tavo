import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import type {PlanCardRef} from '../../../../shared/agentChat'
import type {CloudTestEvidence,ManualPreset,ManualTestPreview} from '../../../../shared/manualCloudTests'
import type {T} from '../../../../shared/i18n'
import {appendDraftTo} from '../../store/draftTargets'
import {focusInputOf} from '../../store/inputFocusTargets'
import {useInterval} from '../../ui/effects.ts'

type Origin=PlanCardRef&{planId:string;stepId:string}
const waiting=(s:CloudTestEvidence['state'])=>['unknown','stop-unconfirmed','running','accepted'].includes(s)
const btn='ui-btn ui-btn--sm ui-btn--ghost'
// The parent keys this component by authenticated pane + plan version + step + grants.
// A preview can never survive switching context. None of these controls start a chat.
export function ManualTestStart({origin,version,presets,allowed,pending,t}:{origin:Origin;version:number;presets:ManualPreset[];allowed:boolean;pending:boolean;t:T}){
 const [preset,setPreset]=useState(presets[0]?.id??''),[ticket,setTicket]=useState<ManualTestPreview>(),[note,setNote]=useState(''),[busy,setBusy]=useState(false)
 const review=useRef<HTMLButtonElement>(null),scope=useRef<HTMLParagraphElement>(null),nextFocus=useRef<'review'|'scope'>()
 useLayoutEffect(()=>{const target=nextFocus.current==='review'?review.current:nextFocus.current==='scope'?scope.current:null
  if(target?.closest('details')?.open)target.focus({preventScroll:true})
  nextFocus.current=undefined
 },[ticket])
 const lock=useRef(false),mounted=useRef(false)
 // 过期记在那一份确认单上，换一份就不算；还剩多久在收到它的那一刻算好
 const [left,setLeft]=useState(0),[over,setOver]=useState<ManualTestPreview>(),expired=!!ticket&&over===ticket
 useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false}},[])
 useInterval(()=>setOver(ticket),ticket&&!expired?left:null)
 const go=async(submit:boolean)=>{
  if(lock.current||pending||!allowed)return
  if(submit&&(!ticket||Date.now()>=ticket.expires)){setOver(ticket);return}
  lock.current=true;setBusy(true);setNote('')
  try{
   const r=await window.api.agentChat.planCloudTest(submit?{...origin,action:'submit',expectedVersion:version,id:ticket!.id}:{...origin,action:'preview',expectedVersion:version,preset})
   if(!mounted.current)return
   if(!r.ok){setTicket(undefined);setNote(r.error==='unsupported'?t('cloud.manual.legacy'):t(`cloud.error.${r.error}`))}
   else if(r.action==='preview'){nextFocus.current='scope';setLeft(Math.max(0,r.preview.expires-Date.now()));setTicket(r.preview)}
   else if(r.action==='submit'){setTicket(undefined);setNote(t(r.run.observation==='received'?'cloud.manual.recorded':'cloud.error.unknown'))}
  }catch{if(mounted.current){setTicket(undefined);setNote(t('cloud.error.unknown'))}}
  finally{lock.current=false;if(mounted.current)setBusy(false)}
 }
 return <details className="ac-cloud-manual" data-cloud-start={origin.stepId} onToggle={e=>{if(!e.currentTarget.open&&!lock.current){setTicket(undefined);setNote('')}}}>
  <summary>{t('cloud.manual.start')}</summary>
  {!allowed?<p>{t('cloud.manual.personal')}</p>:pending?<p>{t('cloud.error.pending')}</p>:!ticket?
   <div className="ac-cloud-buttons"><label>{t('cloud.manual.preset')} <select className="ui-input" aria-label={t('cloud.manual.preset')} value={preset} onChange={e=>setPreset(e.target.value)} disabled={busy}>{presets.map(p=><option key={p.id} value={p.id}>{p.id} · v{p.version}</option>)}</select></label>
   <button type="button" className={btn} ref={review} data-cloud-preview="" disabled={busy||!preset} onClick={()=>void go(false)}>{t('cloud.manual.preview')}</button></div>:
   <div className="ac-cloud-scope">
    <p tabIndex={-1} ref={scope}>{t('cloud.manual.scope',{node:ticket.node,preset:ticket.presetId,version:ticket.version,seconds:ticket.maxSeconds})}</p>
    <p>{t('cloud.manual.runtime',{runtime:ticket.nodeVersion,entry:ticket.entry})}</p>
    <p>{t('cloud.manual.files',{count:ticket.files.length})}</p>
    <ul>{ticket.files.map(f=><li key={f}><code>{f}</code></li>)}</ul>
    {expired&&<p role="status">{t('cloud.manual.expired')}</p>}
    <div className="ac-cloud-buttons"><button type="button" className="ui-btn ui-btn--sm" data-cloud-submit="" onClick={()=>void go(true)} disabled={busy||expired}>{t('cloud.manual.submit')}</button>
    <button type="button" className={btn} onClick={()=>{nextFocus.current='review';setTicket(undefined)}} disabled={busy}>{t('cloud.manual.back')}</button></div>
   </div>}
  {busy&&ticket&&<p role="status">{t('cloud.manual.submitting')}</p>}
  {note&&<p role="status">{note}</p>}
 </details>
}

export function ReceiptActions({run,owner,leafId,t}:{run:CloudTestEvidence;owner:PlanCardRef;leafId?:string;t:T}){
 const [confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[note,setNote]=useState('')
 const lock=useRef(false),inFlight=waiting(run.state)
 const act=async(action:'cancel'|'status')=>{
  if(lock.current)return;lock.current=true;setBusy(true);setConfirm(false);setNote('')
  try{const r=await window.api.agentChat.planCloudTest({...owner,planId:run.planId,stepId:run.stepId,id:run.id,action})
   setNote(!r.ok?t(`cloud.error.${r.error}`):r.action===action?t(r.run.observation==='received'?'cloud.manual.checked':r.run.observation==='stop-unconfirmed'?'cloud.evidence.stop-unconfirmed':'cloud.error.unknown'):'')
  }catch{setNote(t('cloud.error.unknown'))}finally{lock.current=false;setBusy(false)}
 }
 // Compose only from structured fields; raw logs, failure names and commands are never inserted.
 const draft=()=>{if(!leafId)return
  const ok=appendDraftTo(leafId,t('cloud.manual.draft',{id:run.id,state:t(`cloud.evidence.${run.state}`),code:run.exitCode??'—'}))
  setNote(t(ok?'cloud.manual.drafted':'cloud.manual.noComposer'));if(ok)focusInputOf(leafId)
 }
 return <div className="ac-cloud-buttons">
  {inFlight&&<><button type="button" className={btn} data-cloud-check="" disabled={busy} onClick={()=>void act('status')}>{t('cloud.manual.check')}</button>
   {confirm?<><span>{t('cloud.manual.stopQuestion')}</span><button type="button" data-cloud-stop-confirm="" className="ui-btn ui-btn--sm ui-btn--danger" disabled={busy} onClick={()=>void act('cancel')}>{t('cloud.manual.stopConfirm')}</button>
    <button type="button" className={btn} disabled={busy} onClick={()=>setConfirm(false)}>{t('cloud.manual.keep')}</button></>:<button type="button" className={btn} data-cloud-stop="" disabled={busy} onClick={()=>setConfirm(true)}>{t('cloud.manual.stop')}</button>}</>}
  {!inFlight&&leafId&&<button type="button" className={btn} data-cloud-draft="" onClick={draft}>{t('cloud.manual.prepare')}</button>}
  {note&&<span role="status">{note}</span>}
 </div>
}
