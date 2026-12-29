/** A model may describe bounded text work. It cannot supply a capability, start flag or approval. */
import {archivedRepairRuns,boundDirectedIssue,type DirectedIssue,type DirectedRepair} from './botDirectedRepair.ts'
import {BOT_REHEARSAL_LIMITS} from './botRehearsal.ts'
import {validWorkerSnapshots,type WorkerSnapshot} from './botWorkerChoice.ts'
const LEGACY_MARKER='::EAS_PLAN_V1::'
export const PLAN_MARKER='::EAS_PLAN_V2::'
export const PROGRESS_MARKER='::EAS_PROGRESS_V1::'
export const PLAN_ROLES=['writer','scout','builder','inspector'] as const
export const PLAN_RUN_TEXT_LIMIT=16384
export type PlanRole=typeof PLAN_ROLES[number]
export type PlanStep={role:PlanRole;instruction:string;deliverable:string;after:null|0;needs?:number[]}
export type PlanBody={format?:'workflow-dag-v1';title:string;task:string;steps:PlanStep[]}
export type PlanResult={state:'running'|'delivered'|'passed'|'returned'|'failed'|'stopped';text?:string;issue?:DirectedIssue}
export type PlanRun=PlanResult & {id:string;index?:number;submitted?:true}
export type ScopeReviewReason='no-allowance'|'binding'|'roles'|'billing'|'budget'|'self-only'
export type PlanRecord={context?:{brief:string};workers?:WorkerSnapshot[];workflow?:{id:string;version:number};routePending?:true;origin?:'direct'|'automatic';reviewReason?:ScopeReviewReason;rev:string;guard:string;params:{model:string;effort?:string};body:PlanBody;
 repairVersion?:1;repairs?:DirectedRepair[];budget?:{limit:number;spent:number};phase:'paused'|'offered'|'superseded'|'dismissed'|'running'|'done'|'returned'|'failed'|'stopped';runs:PlanRun[]}
export const planUuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/.test(v)
const obj=(v:unknown,keys:string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&
 [null,Object.prototype].includes(Object.getPrototypeOf(v))&&Object.keys(v).every(k=>keys.includes(k))
const str=(v:unknown,n:number):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=n&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v)
const param=(v:unknown,n:number):v is string=>str(v,n)&&v===v.trim()&&!/[\x00-\x1f\x7f]/.test(v)
/** IPC structured clone preserves holes; JSON would turn them into null on disk. Call after bounding length. */
export function densePlanSlots(xs:readonly unknown[]){
 for(let i=0;i<xs.length;i++)if(!Object.hasOwn(xs,i))return false
 return true
}
export function validPlanBody(v:unknown):v is PlanBody {
 return obj(v,['title','task','steps'])&&str(v.title,160)&&str(v.task,4096)&&Array.isArray(v.steps)&&v.steps.length>=1&&v.steps.length<=2&&densePlanSlots(v.steps)&&
  v.steps.every((s,i)=>obj(s,['role','instruction','deliverable','after'])&&PLAN_ROLES.some(r=>r===s.role)&&
  str(s.instruction,1200)&&str(s.deliverable,600)&&(s.after===null||(i===1&&s.after===0)))&&new Set(v.steps.map(s=>s.role)).size===v.steps.length
}
/** Cheap lower bound on the private workflow library's 1 MiB envelope. No arbitrary
 * number of roles/edges. Bound auxiliary memory before allocating; the library separately
 * verifies the exact serialized UTF-8 bytes (including all stored versions). */
const GRAPH_WORK_BYTES=1024*1024
export function orderWorkflowSlots(slots:unknown,read:(s:unknown)=>{needs:unknown;chars:number}|null):number[]|null{
 if(!Array.isArray(slots)||!slots.length||slots.length*40>GRAPH_WORK_BYTES)return null
 // Each serialized row has at least 40 bytes of keys/punctuation even before the text.
 const parents:number[][]=[];let bytes=slots.length*40
 for(let i=0;i<slots.length;i++){
  if(!Object.hasOwn(slots,i))return null
  const row=read(slots[i]);if(!row||!Array.isArray(row.needs))return null
  const a=row.needs;bytes+=row.chars+a.length
  if(bytes>GRAPH_WORK_BYTES||a.length>=slots.length)return null
  const unique=new Set<number>()
  for(let j=0;j<a.length;j++){const n=a[j];if(!Object.hasOwn(a,j)||!Number.isSafeInteger(n)||n<0||n>=slots.length||unique.has(n))return null;unique.add(n)}
  parents.push(a)
 }
 // Iterative DFS preserves the existing node presentation order, even for forward references.
 const color=new Uint8Array(slots.length),out:number[]=[]
 for(let i=0;i<slots.length;i++){
  if(color[i])continue
  const stack=[{i,cursor:0}];color[i]=1
  while(stack.length){
   const tip=stack[stack.length-1],a=parents[tip.i]
   if(tip.cursor===a.length){color[tip.i]=2;out.push(tip.i);stack.pop();continue}
   const n=a[tip.cursor++];if(color[n]===1)return null
   if(!color[n]){color[n]=1;stack.push({i:n,cursor:0})}
  }
 }
 return out
}
/** Saved workflow only: explicit edges address original node indices, not array positions in the journal. */
export function validWorkflowPlanBody(v:unknown):v is PlanBody & {format:'workflow-dag-v1'} {
 return obj(v,['format','title','task','steps'])&&v.format==='workflow-dag-v1'&&str(v.title,160)&&str(v.task,4096)&&
   !!orderWorkflowSlots(v.steps,s=>obj(s,['role','instruction','deliverable','after','needs'])&&s.after===null&&PLAN_ROLES.some(role=>s.role===role)&&
     str(s.instruction,1200)&&str(s.deliverable,600)?{needs:s.needs,chars:s.instruction.length+s.deliverable.length}:null)
}
export function planNeeds(body:PlanBody,i:number):number[]{
 const step=body.steps[i]
 return body.format==='workflow-dag-v1'?[...(step?.needs??[])]:step?.after===0?[0]:[]
}
export function planRunAt(p:Pick<PlanRecord,'body'|'runs'>,i:number):PlanRun|undefined {
 return p.body.format==='workflow-dag-v1'?p.runs.find(r=>r.index===i):p.runs[i]
}
export const planRunSucceeded=(state:unknown)=>state==='delivered'||state==='passed'
function validRunResult(r:Record<string,unknown>,step:PlanStep){
 if(['delivered','passed','returned'].includes(String(r.state)))
  return str(r.text,PLAN_RUN_TEXT_LIMIT)&&(step.role==='inspector'?(r.state==='passed'||r.state==='returned'):r.state==='delivered')
 return (r.state==='running'||r.state==='failed'||r.state==='stopped')&&r.text===undefined
}
function validDagJournal(body:PlanBody,phase:unknown,runs:unknown[],budget:unknown,directed=false,priorPaid=0){
 const metered=budget!==undefined
 if(metered&&(!obj(budget,['spent','limit'])||!Number.isSafeInteger(budget.spent)||!Number.isSafeInteger(budget.limit)||
   Number(budget.spent)<0||Number(budget.spent)>Number(budget.limit)||Number(budget.limit)>body.steps.length+priorPaid))return false
 const bill=budget as PlanRecord['budget']
 let charged=priorPaid

 const byNode=new Map<number,unknown>()
 for(const r of runs){
  if(!obj(r,metered?['index','id','state','text','submitted',...(directed?['issue']:[])]:['index','id','state','text'])||!planUuid(r.id)||typeof r.index!=='number'||!Number.isSafeInteger(r.index)||
    r.index<0||r.index>=body.steps.length||byNode.has(r.index)||!validRunResult(r,body.steps[r.index]))return false
  if(r.issue!==undefined&&(r.state!=='returned'||!boundDirectedIssue(body,r.index,r.issue)))return false
  if(metered){
   if(r.submitted!==undefined&&r.submitted!==true)return false
   if(r.submitted)charged++
   if((planRunSucceeded(r.state)||r.state==='returned')&&!r.submitted)return false
  }
  // A successor cannot have been admitted without earlier durable evidence from every parent.
  if(!planNeeds(body,r.index).every(i=>planRunSucceeded(byNode.get(i))))return false
  byNode.set(r.index,r.state)
 }
 if(bill&&(charged!==bill.spent||runs.length+priorPaid>bill.limit))return false
 if(phase==='offered'||phase==='dismissed'||phase==='superseded')return !metered&&!runs.length
 if(phase==='paused')return !!bill&&bill.spent===bill.limit&&runs.length<body.steps.length&&[...byNode.values()].every(planRunSucceeded)
 if(!runs.length)return !!bill&&((phase==='running'&&bill.limit>0)||phase==='stopped'||phase==='failed')
 const states=[...byNode.values()],active=states.filter(s=>s==='running').length,returned=states.filter(s=>s==='returned').length,
  failed=states.filter(s=>s==='failed').length,successful=states.filter(planRunSucceeded).length,done=successful===body.steps.length
 if(phase==='running')return !done && active<=BOT_REHEARSAL_LIMITS.parallel && active+successful===runs.length
 if(active||done)return phase==='done'&&done
 if(phase==='returned')return returned===1&&!failed
 if(phase==='failed')return !returned&&failed<=1
 return phase==='stopped'&&!returned&&!failed
}
export function validPlanRecord(v:unknown):v is PlanRecord{
 if(!obj(v,['rev','guard','body','params','phase','runs','origin','reviewReason','routePending','workflow','workers','context','budget','repairVersion','repairs'])||!planUuid(v.rev)||typeof v.guard!=='string'||!/^[a-f0-9]{64}$/.test(v.guard)||
   !obj(v.params,['model','effort'])||!param(v.params.model,512)||(v.params.effort!==undefined&&!param(v.params.effort,48))||(!validPlanBody(v.body)&&!validWorkflowPlanBody(v.body)))return false
 if(v.routePending!==undefined&&(v.routePending!==true||v.phase!=='offered'||v.reviewReason!==undefined))return false
 if(v.context!==undefined&&(!obj(v.context,['brief'])||!str(v.context.brief,1200)))return false
 if(v.workers!==undefined&&(!validWorkerSnapshots(v.workers,v.body.steps)||!densePlanSlots(v.workers)||v.origin||v.routePending))return false
 if(v.workflow!==undefined&&(!obj(v.workflow,['id','version'])||!planUuid(v.workflow.id)||!Number.isSafeInteger(v.workflow.version)||Number(v.workflow.version)<1||v.routePending||v.origin!==undefined))return false
 if(v.origin!==undefined&&v.origin!=='direct'&&v.origin!=='automatic')return false
 if(v.reviewReason!==undefined&&!['no-allowance','binding','roles','budget','billing','self-only'].includes(String(v.reviewReason)))return false
 const {phase,runs,body}=v
 if(!Array.isArray(runs)||runs.length>body.steps.length||!densePlanSlots(runs)||new Set(runs.map(r=>r?.id)).size!==runs.length)return false
 if(v.repairVersion!==undefined&&(v.repairVersion!==1||body.format!=='workflow-dag-v1'||
    !v.budget&&!['offered','dismissed','superseded'].includes(String(phase))))return false
 if(v.repairs!==undefined){
  if(v.repairVersion!==1||!v.budget||!v.workflow||v.reviewReason!==undefined)return false
  const past=archivedRepairRuns(body,runs,v.repairs)
  if(!past||!validDagJournal(body,'returned',past,{spent:past.length,limit:past.length},true))return false
  return validDagJournal(body,phase,runs,v.budget,true,2)
 }
 if(body.format==='workflow-dag-v1')return !!v.workflow&&v.reviewReason===undefined&&validDagJournal(body,phase,runs,v.budget,v.repairVersion===1)
 if(v.budget!==undefined)return false
 for(const [i,r] of runs.entries()){
  if(!obj(r,['id','state','text'])||!planUuid(r.id))return false
  if(!validRunResult(r,body.steps[i]))return false
  if(i<runs.length-1&&!['delivered','passed'].includes(String(r.state)))return false
 }
 const last=runs.at(-1)?.state
 if(['offered','superseded','dismissed'].includes(String(phase)))return !runs.length
 if(!runs.length)return false
 if(phase==='running')return last==='running'||(runs.length<body.steps.length&&(last==='passed'||last==='delivered'))
 if(phase==='done')return runs.length===body.steps.length&&(last==='passed'||last==='delivered')
 if(phase==='stopped'||phase==='failed')return last===phase||(runs.length<body.steps.length&&(last==='passed'||last==='delivered'))
 return phase==='returned'&&last==='returned'
}
const markers=[LEGACY_MARKER,PLAN_MARKER,PROGRESS_MARKER]
const fence=/^`{3}(?:json|text)?[^\S\r\n]*\r?\n/iu
export function visibleCoordinatorText(s:string){
 const start=s.trimStart(),f=start.match(fence)
 // Wait for at most a short language tag; ordinary Markdown is released as soon as disambiguated.
 if(!f&&['```','```json','```text'].some(t=>t.startsWith(start.trimEnd().toLowerCase())))return ''
 const payload=f?start.slice(f[0].length).trimStart():start
 return !payload||markers.some(m=>m.startsWith(payload)||payload.startsWith(m))?'':s
}
/** Only transient coordinator output; evidence and the fallback are not archived as work or authorization. */
export type OfferBasis={kind:'assigned'|'independent'|'separate'|'mapped';quotes:string[]}
export function validOfferBasis(v:unknown):v is OfferBasis{
 return obj(v,['kind','quotes'])&&(v.kind==='assigned'||v.kind==='independent'||v.kind==='separate'||v.kind==='mapped')&&
  Array.isArray(v.quotes)&&v.quotes.length>=1&&v.quotes.length<=3&&v.quotes.every(q=>param(q,240)&&q.length>=2)&&new Set(v.quotes).size===v.quotes.length
}
export type CoordinatorAnswer=
 |{reply:string;body?:never;progress?:never;basis?:never;replyIfSolo?:never;declined?:true}
 |{reply:string;body:PlanBody;progress?:never;basis:OfferBasis;replyIfSolo:string;declined?:never}
 |{reply:'';body?:never;progress:string[];basis?:never;replyIfSolo?:never;declined?:never}
export function coordinatorFinal(s:string,allowed:readonly PlanRole[]):CoordinatorAnswer{
 let input=s.trimStart()
 const f=input.match(fence)
 if(f){
  const payload=input.slice(f[0].length).trim()
  if(!markers.some(m=>payload.startsWith(m)))return {reply:s}
  if(!/\r?\n`{3}$/u.test(payload))throw Object.assign(Error('plan-invalid'),{code:'plan-invalid'})
  input=payload.replace(/\r?\n`{3}$/u,'').trimEnd()
 }
 if(input.startsWith(PROGRESS_MARKER)){
  try{
   const v:unknown=JSON.parse(input.slice(PROGRESS_MARKER.length))
   if(obj(v,['refs'])&&Array.isArray(v.refs)&&v.refs.length<=11&&v.refs.every(x=>typeof x==='string'&&/^[pd][1-9]$/.test(x))&&new Set(v.refs).size===v.refs.length)
    return {reply:'',progress:v.refs}
  }catch{/* invalid readback can never become an offer */}
  throw Object.assign(Error('plan-invalid'),{code:'plan-invalid'})
 }
 if(input.startsWith(LEGACY_MARKER))return {reply:'',declined:true}
 if(!input.startsWith(PLAN_MARKER))return {reply:s}
 try{
  const v:unknown=JSON.parse(input.slice(PLAN_MARKER.length))
  if(obj(v,['basis','replyIfSolo','plan'])&&str(v.replyIfSolo,4096)&&visibleCoordinatorText(v.replyIfSolo)&&
     validPlanBody(v.plan)&&v.plan.steps.every(step=>allowed.includes(step.role))){
   if(!validOfferBasis(v.basis))return {reply:v.replyIfSolo,declined:true}
   return {reply:v.plan.title,body:v.plan,basis:v.basis,replyIfSolo:v.replyIfSolo}
  }
 }catch{/* no recovery, authorization or retry from a malformed envelope */}
 throw Object.assign(Error('plan-invalid'),{code:'plan-invalid'})
}
/** Deliberately narrow. Questions, quoted speech, negation and generic assent are ordinary chat. */
export const isPlanConsent=(s:string)=>/^(?:按这版开始[。！!]?|start this plan[.!]?)$/i.test(s.trim())
