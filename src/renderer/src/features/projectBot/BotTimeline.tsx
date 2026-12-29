import {useCallback,useEffect,useId,useMemo,useRef,useState} from 'react'
import type {BotConversationKey,BotConversationTurn} from '../../../../shared/botConversation'
import type {BotTimelinePage,BotTimelineRow,RoleReceipt} from '../../../../shared/botTimeline'
import {useT} from '../../i18n'
import {roleText} from '../../roleText'
import {RoleFaceFrame} from '../../ui/mascot/RoleFace'
import {roleFaceOf} from '../../ui/mascot/roleFaceOf'
import {useRoleCardOf} from '../team/useRoleCardOf'
import {valueOf} from './botReplies'
import {BotReading} from './BotReading'

const inFlight=(r:BotTimelineRow)=>['dispatch','build','review','externalReview','released','inspect'].includes(r.stage)
const empty:BotTimelinePage={rows:[],nextCursor:null}
// No background project scan: a persisted visible conversation reads its bounded first page.
// Older pages are explicit; only verified live stages poll. Focus repairs missed external changes.
function useFeed(k:BotConversationKey,enabled:boolean,panelOpen:boolean,visible:boolean){
 const [observed,setObserved]=useState(false),[current,setCurrent]=useState<BotTimelineRow|null>(null)
 const [page,setPage]=useState(empty),[failed,setFailed]=useState(false),[loading,setLoading]=useState(false)
 const seq=useRef(0),cache=useRef(empty),older=useRef(false)
 const read=useCallback(async(more=false)=>{
  if(!enabled||more&&!cache.current.nextCursor)return
  const serial=++seq.current;setLoading(true)
  try{
   const p=valueOf(await window.api.projectBots.readConversationTimeline(k,more?cache.current.nextCursor:null))
   if(serial!==seq.current)return
   if(!more){setObserved(true);setCurrent(p.rows.find(r=>r.current)??null)}
   const prev=cache.current
   const next=more?{rows:[...prev.rows,...p.rows.filter(r=>!prev.rows.some(x=>x.id===r.id))],nextCursor:p.nextCursor}:
    older.current&&p.nextCursor&&prev.rows.some(r=>r.id===p.rows.at(-1)?.id)?
      {rows:[...p.rows,...prev.rows.slice(prev.rows.findIndex(r=>r.id===p.rows.at(-1)?.id)+1).filter(r=>r.source!=='proposal'&&!p.rows.some(x=>x.id===r.id))],nextCursor:prev.nextCursor}:p
   older.current=more||(!more&&next!==p);cache.current=next
   setPage(old=>JSON.stringify(old)===JSON.stringify(next)?old:next);setFailed(false)
  }catch{if(serial===seq.current)setFailed(true)}
  finally{if(serial===seq.current)setLoading(false)}
 },[enabled,k])
 useEffect(()=>{
  if(!enabled)return
  void read()
  const focus=()=>{if(visible&&!document.hidden)void read()}
  window.addEventListener('focus',focus);document.addEventListener('visibilitychange',focus)
  return ()=>{seq.current++;window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',focus)}
 },[enabled,read,panelOpen,visible])
 const active=!!current&&inFlight(current)
 useEffect(()=>{
  if(!enabled||loading||(!active&&!(panelOpen&&visible)))return
  // Known open batch only. Keep observing it after switching panes; historical pages do not create timers.
  const timer=setTimeout(()=>void read(),failed?6500:active?1800:3000);return ()=>clearTimeout(timer)
 },[active,enabled,panelOpen,visible,loading,failed,read])
 return {page,read,failed,loading,current,observed}
}
export function ReceiptChip({who,receipt}:{who:import('../../../../shared/botCoordinatorPlan').PlanRole;receipt:RoleReceipt}){
 const t=useT(),card=useRoleCardOf(false)(who),id=useId(),[open,setOpen]=useState(false)
 const name=card?roleText(card,'name'):t(`roles.b.${who}.name`),text=receipt.text
 const contents=<><span className="pbot-tl-face"><RoleFaceFrame {...roleFaceOf(card)} size={24}/></span><b>{name}</b></>
 return <div className="pbot-tl-role" data-timeline-role={who} data-state={receipt.state}>
   {text?<button type="button" className="pbot-tl-chip" aria-expanded={open} aria-controls={id} aria-label={t('teamUi.bot.tl.readRole',{role:name})} onClick={()=>setOpen(v=>!v)}>{contents}<small>{t('teamUi.bot.tl.expand')}</small></button>:
    <span className="pbot-tl-chip">{contents}</span>}
   <span className="pbot-tl-state">{t(`teamUi.bot.tl.state.${receipt.state}`)}</span>
   {text&&open&&<div className="pbot-tl-original" id={id}><BotReading text={text} label={t('teamUi.bot.tl.original')} source/></div>}
 </div>
}
function Batch({row,canAct,onDecide,busy,onInspect}:{row:BotTimelineRow;canAct:boolean;busy:boolean;onDecide:(r:BotTimelineRow,a:'accept'|'reject')=>void;onInspect?:()=>void}){
 const t=useT(),d=row.decision
 return <article className="pbot-tl-batch" data-bot-timeline={row.stage} data-timeline-id={row.id} aria-label={t('teamUi.bot.tl.task')}>
  <header><strong>{row.title||t('teamUi.bot.tl.task')}</strong><span role="status">{t(`teamUi.bot.tl.stage.${row.stage}`)}</span></header>
  <ReceiptChip who="builder" receipt={row.builder}/><ReceiptChip who="inspector" receipt={row.inspector}/>
  {row.note&&<p className="pbot-tl-summary">{row.note}</p>}
  {d&&<div className="pbot-tl-gate"><small>{t(d.accept?'teamUi.bot.tl.gate':'teamUi.bot.tl.mismatch')}</small>
    <div><button type="button" className="ui-btn ui-btn--sm ui-btn--primary" data-tl-accept disabled={!canAct||busy||!d.accept} onClick={()=>onDecide(row,'accept')}>{t('teamUi.bot.tl.release')}</button>
    <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-tl-reject disabled={!canAct||busy} onClick={()=>onDecide(row,'reject')}>{t('teamUi.bot.tl.reject')}</button></div></div>}
  {!d&&row.stage==='externalReview'&&<small>{t('teamUi.bot.tl.existingReview')}</small>}
  {onInspect&&(row.source==='claude-file'||row.source==='subscription')&&row.revision&&(row.stage==='released'||row.stage==='dispatch'&&row.builder.state==='ready')&&<button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={onInspect}>{t('teamUi.bot.tl.launchSteps')}</button>}
 </article>
}
export function useBotTimeline(k:BotConversationKey,enabled:boolean,panelOpen:boolean,turns:BotConversationTurn[],onInspect:(()=>void)|undefined,visible:boolean){
 const t=useT(),feed=useFeed(k,enabled,panelOpen,visible),acting=useRef(false),alive=useRef(true)
 const [busy,setBusy]=useState(false),[actionError,setActionError]=useState(false)
 useEffect(()=>{alive.current=true;return ()=>{alive.current=false}},[])
 const grouped=useMemo(()=>{
   const slot=new Map(turns.map((v,i)=>[v.requestId,2*i+(v.reply?2:1)]))
   const same=new Map<number,BotTimelineRow[]>(),early:BotTimelineRow[]=[]
   for(const r of [...feed.page.rows].reverse()){
     const seq=r.originRequestId?slot.get(r.originRequestId):undefined
     if(seq===undefined)early.push(r)
     else{const group=same.get(seq)??[];group.push(r);same.set(seq,group)}
   }
   return {early,same}
 },[turns,feed.page.rows])
 async function decide(r:BotTimelineRow,a:'accept'|'reject'){
   const d=r.decision;if(!visible||!enabled||acting.current||feed.failed||!r.revision||!d||(a==='accept'&&!d.accept))return
   acting.current=true;setBusy(true);setActionError(false)
   const rev=r.revision
   try{
     const reply=d.route==='subscription'?await window.api.projectBots.nativeBatch(k,rev,a,d.digest):await window.api.projectBots.claudeFile(k,rev,a,d.digest)
     if(!reply.ok)throw Error()
   }catch{if(alive.current)setActionError(true)}
   finally{if(alive.current)await feed.read();acting.current=false;if(alive.current)setBusy(false)}
 }
 const batch=(r:BotTimelineRow)=><Batch key={r.id} row={r} canAct={enabled&&visible&&!feed.failed} busy={busy} onDecide={(r,a)=>void decide(r,a)} onInspect={onInspect}/>
 const refresh=useCallback(()=>{void feed.read()},[feed.read])
 const auxiliary=feed.failed||actionError||feed.page.nextCursor||grouped.early.length
 const intro=enabled&&visible&&auxiliary?<div className="pbot-tl-intro">
   {feed.failed&&<p role="alert">{t('teamUi.bot.tl.unavailable')} <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={refresh}>{t('teamUi.bot.relay.recheck')}</button></p>}
   {actionError&&<p role="alert">{t('teamUi.bot.tl.actionError')}</p>}
   {!!grouped.early.length&&(turns.length?<details className="pbot-tl-legacy"><summary>{t('teamUi.bot.tl.earlier',{n:grouped.early.length})}</summary>{grouped.early.map(batch)}</details>:grouped.early.map(batch))}
   {feed.page.nextCursor&&<button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" disabled={busy||feed.loading} onClick={()=>void feed.read(true)}>{t('teamUi.bot.tl.more')}</button>}
 </div>:null
 return {intro,rows:feed.page.rows,current:feed.current,observed:feed.observed,failed:feed.failed,hasBatches:feed.page.rows.length>0,afterTurn:(seq:number)=>enabled&&visible?grouped.same.get(seq)?.map(batch):null,refresh}
}
